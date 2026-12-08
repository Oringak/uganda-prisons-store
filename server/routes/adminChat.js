const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const { query, get, run, insertAndGetId } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { uploadMediaFile } = require('../services/storage');
const { scanUploadedFile } = require('../middleware/securityShield');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

// ALL 6 admin roles can access the internal Admin Chatroom & Profile Avatar upload
router.use(requireAdmin);

function privateRoomKey(idA, idB) {
  const [a, b] = [Number(idA), Number(idB)].sort((x, y) => x - y);
  return `dm_${a}_${b}`;
}

// ==================== ADMIN PROFILE AVATAR UPLOAD ====================
router.post('/profile/avatar', upload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please select an image file for your profile picture.' });
    const scan = scanUploadedFile(req.file);
    if (!scan.safe) return res.status(400).json({ error: `Security Blocked: ${scan.threat}` });

    const uploaded = await uploadMediaFile(req.file, 'admin-avatars');
    await run('UPDATE admins SET avatar_url = ? WHERE id = ?', [uploaded.url, req.admin.id]);
    const updated = await get('SELECT id, name, email, role, avatar_url FROM admins WHERE id = ?', [req.admin.id]);
    res.json({ admin: updated, avatar_url: uploaded.url, message: 'Admin profile picture updated!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== ADMIN DIRECTORY (FOR CHAT & PRIVATE CALLS) ====================
router.get('/chat/directory', async (req, res) => {
  try {
    const [admins, sessions] = await Promise.all([
      query('SELECT id, name, email, phone, role, avatar_url, active, last_login_at FROM admins WHERE active = 1 ORDER BY id ASC'),
      query("SELECT user_id, MAX(last_seen_at) as last_seen FROM active_sessions WHERE user_type = 'admin' AND revoked = 0 GROUP BY user_id"),
    ]);
    const now = Date.now();
    const seenMap = new Map(sessions.map((s) => [Number(s.user_id), s.last_seen]));
    const list = admins.map((a) => {
      const lastSeen = seenMap.get(Number(a.id)) || a.last_login_at || '';
      const online = lastSeen ? now - new Date(lastSeen).getTime() < 5 * 60 * 1000 : false;
      return { ...a, online, last_seen_at: lastSeen };
    });
    res.json({ admins: list, me: list.find((x) => Number(x.id) === Number(req.admin.id)) || req.admin });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== MESSAGES (ALL-ADMINS BROADCAST + PRIVATE E2EE) ====================
router.get('/chat/messages', async (req, res) => {
  try {
    const { room_type = 'broadcast', peer_id } = req.query;
    let roomKey = 'all_admins';
    if (room_type === 'private' && peer_id) {
      roomKey = privateRoomKey(req.admin.id, peer_id);
    }
    const messages = await query(
      'SELECT * FROM admin_chat_messages WHERE room_key = ? ORDER BY id DESC LIMIT 80',
      [roomKey]
    );
    res.json({ roomKey, messages: messages.reverse() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/chat/messages', upload.single('audio'), async (req, res) => {
  try {
    const {
      room_type = 'broadcast',
      recipient_id = null,
      message_type = 'text',
      body_text = '',
      ciphertext = '',
      iv = '',
      encrypted = '0',
      audio_duration_sec = 0,
    } = req.body || {};

    const me = await get('SELECT id, name, role, avatar_url FROM admins WHERE id = ?', [req.admin.id]);
    const isPrivate = room_type === 'private' && recipient_id;
    const roomKey = isPrivate ? privateRoomKey(me.id, recipient_id) : 'all_admins';
    const isEnc = encrypted === true || encrypted === 'true' || encrypted === '1' || encrypted === 1 ? 1 : 0;

    let audioUrl = '';
    if (req.file) {
      const scan = scanUploadedFile(req.file);
      if (!scan.safe) return res.status(400).json({ error: `Security Blocked: ${scan.threat}` });
      const uploaded = await uploadMediaFile(req.file, 'admin-voice');
      audioUrl = uploaded.url;
    }

    if (!body_text && !ciphertext && !audioUrl) {
      return res.status(400).json({ error: 'Message content or voice note is required.' });
    }

    const now = new Date().toISOString();
    const id = await insertAndGetId(
      `INSERT INTO admin_chat_messages (
        room_type, room_key, sender_id, sender_name, sender_role, sender_avatar,
        recipient_id, message_type, body_text, ciphertext, iv, encrypted, audio_url, audio_duration_sec, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        isPrivate ? 'private' : 'broadcast',
        roomKey,
        me.id,
        me.name,
        me.role,
        me.avatar_url || '',
        isPrivate ? Number(recipient_id) : null,
        audioUrl ? 'voice' : message_type,
        isEnc ? '' : String(body_text).trim(),
        isEnc ? String(ciphertext) : '',
        isEnc ? String(iv) : '',
        isEnc,
        audioUrl,
        parseInt(audio_duration_sec, 10) || 0,
        now,
      ]
    );

    const msg = await get('SELECT * FROM admin_chat_messages WHERE id = ?', [id]);
    res.status(201).json({ message: msg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== PRIVATE WEBRTC VOICE & VIDEO CALL SIGNALING (DTLS-SRTP E2EE) ====================
router.post('/chat/calls/start', async (req, res) => {
  try {
    const { callee_id, call_type = 'voice', offer_sdp } = req.body || {};
    if (!callee_id || !offer_sdp) {
      return res.status(400).json({ error: 'Recipient admin and WebRTC offer SDP are required.' });
    }
    const me = await get('SELECT id, name, avatar_url FROM admins WHERE id = ?', [req.admin.id]);
    const callee = await get('SELECT id, name FROM admins WHERE id = ?', [Number(callee_id)]);
    if (!callee) return res.status(404).json({ error: 'Recipient administrator not found.' });

    const callId = `CALL-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
    const now = new Date().toISOString();

    await run(
      `INSERT INTO admin_call_signals (
        call_id, caller_id, caller_name, caller_avatar, callee_id, callee_name,
        call_type, status, offer_sdp, answer_sdp, caller_ice_json, callee_ice_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ringing', ?, '', '[]', '[]', ?, ?)`,
      [
        callId,
        me.id,
        me.name,
        me.avatar_url || '',
        callee.id,
        callee.name,
        call_type === 'video' ? 'video' : 'voice',
        typeof offer_sdp === 'string' ? offer_sdp : JSON.stringify(offer_sdp),
        now,
        now,
      ]
    );

    const call = await get('SELECT * FROM admin_call_signals WHERE call_id = ?', [callId]);
    res.status(201).json({ call });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/chat/calls/poll', async (req, res) => {
  try {
    const { call_id } = req.query;
    const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();

    const incoming = await get(
      `SELECT * FROM admin_call_signals
       WHERE callee_id = ? AND status = 'ringing' AND created_at >= ?
       ORDER BY id DESC LIMIT 1`,
      [req.admin.id, cutoff]
    );

    let activeCall = null;
    if (call_id) {
      activeCall = await get('SELECT * FROM admin_call_signals WHERE call_id = ?', [String(call_id)]);
    }

    res.json({ incoming: incoming || null, activeCall: activeCall || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/chat/calls/:callId/answer', async (req, res) => {
  try {
    const { answer_sdp } = req.body || {};
    const call = await get('SELECT * FROM admin_call_signals WHERE call_id = ?', [req.params.callId]);
    if (!call) return res.status(404).json({ error: 'Call not found.' });

    await run(
      `UPDATE admin_call_signals SET status = 'active', answer_sdp = ?, updated_at = ? WHERE call_id = ?`,
      [typeof answer_sdp === 'string' ? answer_sdp : JSON.stringify(answer_sdp), new Date().toISOString(), call.call_id]
    );
    const updated = await get('SELECT * FROM admin_call_signals WHERE call_id = ?', [call.call_id]);
    res.json({ call: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/chat/calls/:callId/ice', async (req, res) => {
  try {
    const { candidate, role = 'caller' } = req.body || {};
    const call = await get('SELECT * FROM admin_call_signals WHERE call_id = ?', [req.params.callId]);
    if (!call) return res.status(404).json({ error: 'Call not found.' });

    const col = role === 'callee' ? 'callee_ice_json' : 'caller_ice_json';
    let list = [];
    try { list = JSON.parse(call[col] || '[]'); } catch { list = []; }
    if (candidate) list.push(candidate);

    await run(`UPDATE admin_call_signals SET ${col} = ?, updated_at = ? WHERE call_id = ?`, [
      JSON.stringify(list),
      new Date().toISOString(),
      call.call_id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/chat/calls/:callId/end', async (req, res) => {
  try {
    const { reason = 'ended' } = req.body || {};
    const st = reason === 'rejected' ? 'rejected' : 'ended';
    await run(`UPDATE admin_call_signals SET status = ?, updated_at = ? WHERE call_id = ?`, [
      st,
      new Date().toISOString(),
      req.params.callId,
    ]);
    res.json({ ok: true, status: st });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
