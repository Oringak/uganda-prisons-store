import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Lock,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Square,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { adminFetch, formatDateTime } from '../utils/api';
import { decryptE2eeText, encryptE2eeText } from '../utils/e2ee';

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function makePrivateRoomKey(a, b) {
  const [x, y] = [Number(a), Number(b)].sort((m, n) => m - n);
  return `dm_${x}_${y}`;
}

export default function AdminChatroom({ currentAdmin, onAvatarUpdated, onToast }) {
  const [admins, setAdmins] = useState([]);
  const [me, setMe] = useState(currentAdmin);
  const [roomType, setRoomType] = useState('broadcast'); // 'broadcast' | 'private'
  const [peerAdmin, setPeerAdmin] = useState(null);
  const [messages, setMessages] = useState([]);
  const [decryptedMap, setDecryptedMap] = useState({});
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  // Voice Note recording
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const mediaRecRef = useRef(null);
  const recChunksRef = useRef([]);
  const recTimerRef = useRef(null);

  // WebRTC Private Voice & Video Calls
  const [callState, setCallState] = useState(null); // { callId, type, role, peerName, status }
  const [incomingCall, setIncomingCall] = useState(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const appliedIceRef = useRef(0);
  const msgEndRef = useRef(null);

  async function loadDirectory() {
    try {
      const res = await adminFetch('/api/admin/chat/directory');
      setAdmins(res.admins || []);
      if (res.me) setMe(res.me);
    } catch {
      // ignore
    }
  }

  async function loadMessages() {
    try {
      const qs = new URLSearchParams({ room_type: roomType });
      if (roomType === 'private' && peerAdmin) qs.set('peer_id', String(peerAdmin.id));
      const res = await adminFetch(`/api/admin/chat/messages?${qs.toString()}`);
      const list = res.messages || [];
      setMessages(list);

      // Decrypt E2EE private messages in browser
      const roomKey = res.roomKey || 'all_admins';
      const nextDec = {};
      for (const m of list) {
        if (Number(m.encrypted) === 1 && m.ciphertext && m.iv) {
          nextDec[m.id] = await decryptE2eeText(m.ciphertext, m.iv, roomKey);
        }
      }
      setDecryptedMap((prev) => ({ ...prev, ...nextDec }));
    } catch {
      // silent poll
    }
  }

  useEffect(() => {
    loadDirectory();
    const dirTimer = setInterval(loadDirectory, 15000);
    return () => clearInterval(dirTimer);
  }, []);

  useEffect(() => {
    loadMessages();
    const t = setInterval(loadMessages, 3000);
    return () => clearInterval(t);
  }, [roomType, peerAdmin?.id]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Poll incoming calls & active WebRTC call signaling
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const qs = callState?.callId ? `?call_id=${encodeURIComponent(callState.callId)}` : '';
        const res = await adminFetch(`/api/admin/chat/calls/poll${qs}`);

        if (res.incoming && !callState) {
          setIncomingCall(res.incoming);
        } else if (!res.incoming && incomingCall && !callState) {
          setIncomingCall(null);
        }

        const act = res.activeCall;
        if (act && callState && pcRef.current) {
          if (act.status === 'ended' || act.status === 'rejected') {
            onToast(act.status === 'rejected' ? 'Call was declined.' : 'Call ended.');
            cleanupCall();
            return;
          }
          if (callState.role === 'caller' && act.answer_sdp && !pcRef.current.currentRemoteDescription) {
            const ans = JSON.parse(act.answer_sdp);
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(ans));
            setCallState((prev) => (prev ? { ...prev, status: 'connected' } : prev));
          }
          const remoteIceCol = callState.role === 'caller' ? act.callee_ice_json : act.caller_ice_json;
          let iceList = [];
          try { iceList = JSON.parse(remoteIceCol || '[]'); } catch { iceList = []; }
          while (appliedIceRef.current < iceList.length) {
            const cand = iceList[appliedIceRef.current];
            appliedIceRef.current += 1;
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // ignore late ICE
            }
          }
        }
      } catch {
        // silent poll
      }
    }, 2000);
    return () => clearInterval(t);
  }, [callState, incomingCall]);

  async function handleAvatarUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('avatar', file);
      const res = await adminFetch('/api/admin/profile/avatar', { method: 'POST', body: fd });
      setMe((prev) => ({ ...prev, avatar_url: res.avatar_url }));
      if (onAvatarUpdated) onAvatarUpdated(res.avatar_url);
      onToast('Admin profile picture updated!');
      loadDirectory();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleSendText(e) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      const isPrivate = roomType === 'private' && peerAdmin;
      const roomKey = isPrivate ? makePrivateRoomKey(me.id, peerAdmin.id) : 'all_admins';
      let payload = {
        room_type: isPrivate ? 'private' : 'broadcast',
        recipient_id: isPrivate ? peerAdmin.id : null,
        message_type: 'text',
        body_text: text.trim(),
        encrypted: false,
      };
      if (isPrivate) {
        const enc = await encryptE2eeText(text.trim(), roomKey);
        payload = { ...payload, ...enc };
      }
      await adminFetch('/api/admin/chat/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setText('');
      loadMessages();
    } catch (err) {
      onToast(err.message);
    } finally {
      setSending(false);
    }
  }

  async function startVoiceRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(recChunksRef.current, { type: 'audio/webm' });
        const dur = recSeconds;
        setRecSeconds(0);
        if (blob.size < 400) return;
        const fd = new FormData();
        const isPrivate = roomType === 'private' && peerAdmin;
        fd.append('room_type', isPrivate ? 'private' : 'broadcast');
        if (isPrivate) fd.append('recipient_id', String(peerAdmin.id));
        fd.append('message_type', 'voice');
        fd.append('audio_duration_sec', String(Math.max(1, dur)));
        fd.append('encrypted', isPrivate ? '1' : '0');
        fd.append('audio', new File([blob], `voice-${Date.now()}.webm`, { type: 'audio/webm' }));
        try {
          await adminFetch('/api/admin/chat/messages', { method: 'POST', body: fd });
          onToast(isPrivate ? 'Encrypted private voice note sent!' : 'Broadcast voice note sent to all admins!');
          loadMessages();
        } catch (err) {
          onToast(err.message);
        }
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      onToast('Microphone access is needed to record voice notes.');
    }
  }

  function stopVoiceRecording() {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    setRecording(false);
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      mediaRecRef.current.stop();
    }
  }

  function cleanupCall() {
    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
    } catch {
      // ignore
    }
    localStreamRef.current = null;
    pcRef.current = null;
    appliedIceRef.current = 0;
    setCallState(null);
    setIncomingCall(null);
    setMicMuted(false);
    setCamOff(false);
  }

  async function startPrivateCall(type) {
    if (!peerAdmin) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
      localStreamRef.current = stream;
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;
      appliedIceRef.current = 0;

      stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
      pc.ontrack = (ev) => {
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = ev.streams[0];
      };

      const pendingIce = [];
      let activeCallId = '';
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        if (activeCallId) {
          adminFetch(`/api/admin/chat/calls/${encodeURIComponent(activeCallId)}/ice`, {
            method: 'POST',
            body: JSON.stringify({ candidate: ev.candidate, role: 'caller' }),
          }).catch(() => {});
        } else {
          pendingIce.push(ev.candidate);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const res = await adminFetch('/api/admin/chat/calls/start', {
        method: 'POST',
        body: JSON.stringify({
          callee_id: peerAdmin.id,
          call_type: type,
          offer_sdp: JSON.stringify(offer),
        }),
      });
      activeCallId = res.call.call_id;
      for (const c of pendingIce) {
        adminFetch(`/api/admin/chat/calls/${encodeURIComponent(activeCallId)}/ice`, {
          method: 'POST',
          body: JSON.stringify({ candidate: c, role: 'caller' }),
        }).catch(() => {});
      }

      setCallState({ callId: activeCallId, type, role: 'caller', peerName: peerAdmin.name, status: 'ringing' });
      setTimeout(() => {
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      }, 150);
    } catch (err) {
      cleanupCall();
      onToast(`Could not start ${type} call: ${err.message}`);
    }
  }

  async function acceptIncomingCall() {
    if (!incomingCall) return;
    try {
      const type = incomingCall.call_type;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
      localStreamRef.current = stream;
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;
      appliedIceRef.current = 0;

      stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
      pc.ontrack = (ev) => {
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = ev.streams[0];
      };
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          adminFetch(`/api/admin/chat/calls/${encodeURIComponent(incomingCall.call_id)}/ice`, {
            method: 'POST',
            body: JSON.stringify({ candidate: ev.candidate, role: 'callee' }),
          }).catch(() => {});
        }
      };

      const offer = JSON.parse(incomingCall.offer_sdp);
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await adminFetch(`/api/admin/chat/calls/${encodeURIComponent(incomingCall.call_id)}/answer`, {
        method: 'POST',
        body: JSON.stringify({ answer_sdp: JSON.stringify(answer) }),
      });

      setCallState({
        callId: incomingCall.call_id,
        type,
        role: 'callee',
        peerName: incomingCall.caller_name,
        status: 'connected',
      });
      setIncomingCall(null);
      setTimeout(() => {
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      }, 150);
    } catch (err) {
      cleanupCall();
      onToast(`Could not answer call: ${err.message}`);
    }
  }

  async function hangUpOrReject(targetCallId, reason = 'ended') {
    const cid = targetCallId || callState?.callId || incomingCall?.call_id;
    if (cid) {
      adminFetch(`/api/admin/chat/calls/${encodeURIComponent(cid)}/end`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }).catch(() => {});
    }
    cleanupCall();
  }

  function renderAvatar(adm, size = 34) {
    if (adm?.avatar_url) {
      return (
        <img
          src={adm.avatar_url}
          alt={adm.name}
          style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', border: '2px solid #e5b82a', flexShrink: 0 }}
        />
      );
    }
    const initials = String(adm?.name || 'A').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          background: '#9e1b4d',
          color: '#fff',
          fontWeight: 800,
          fontSize: size * 0.38,
          display: 'grid',
          placeItems: 'center',
          border: '2px solid #e5b82a',
          flexShrink: 0,
        }}
      >
        {initials}
      </div>
    );
  }

  return (
    <div>
      {/* INCOMING PRIVATE CALL BANNER */}
      {incomingCall && !callState && (
        <div
          className="panel-card"
          style={{
            background: 'linear-gradient(135deg, #164785, #9e1b4d)',
            color: '#fff',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <strong>Incoming Encrypted {incomingCall.call_type === 'video' ? 'Video' : 'Voice'} Call from {incomingCall.caller_name}</strong>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>End-to-End Encrypted WebRTC Private Admin Call</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-gold btn-sm" onClick={acceptIncomingCall}>
              <Phone size={14} /> Accept Call
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => hangUpOrReject(incomingCall.call_id, 'rejected')}>
              <PhoneOff size={14} /> Decline
            </button>
          </div>
        </div>
      )}

      {/* ACTIVE ENCRYPTED VOICE / VIDEO CALL PANEL */}
      {callState && (
        <div className="panel-card" style={{ background: '#141619', color: '#fff', border: '2px solid #e5b82a' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
            <div>
              <span className="status-badge badge-green"><Lock size={11} style={{ display: 'inline' }} /> E2EE {callState.type.toUpperCase()} CALL</span>{' '}
              <strong>{callState.peerName}</strong> — <span>{callState.status.toUpperCase()}</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ color: '#fff', borderColor: '#666' }}
                onClick={() => {
                  const next = !micMuted;
                  localStreamRef.current?.getAudioTracks().forEach((tr) => (tr.enabled = !next));
                  setMicMuted(next);
                }}
              >
                {micMuted ? <MicOff size={14} /> : <Mic size={14} />} {micMuted ? 'Unmute' : 'Mute'}
              </button>
              {callState.type === 'video' && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ color: '#fff', borderColor: '#666' }}
                  onClick={() => {
                    const next = !camOff;
                    localStreamRef.current?.getVideoTracks().forEach((tr) => (tr.enabled = !next));
                    setCamOff(next);
                  }}
                >
                  {camOff ? <VideoOff size={14} /> : <Video size={14} />} {camOff ? 'Cam On' : 'Cam Off'}
                </button>
              )}
              <button type="button" className="btn btn-danger btn-sm" onClick={() => hangUpOrReject(callState.callId, 'ended')}>
                <PhoneOff size={14} /> End Call
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: callState.type === 'video' ? '2fr 1fr' : '1fr', gap: 10 }}>
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              style={{
                width: '100%',
                maxHeight: 280,
                background: '#000',
                borderRadius: 10,
                display: callState.type === 'video' ? 'block' : 'none',
              }}
            />
            {callState.type === 'voice' && (
              <audio ref={remoteVideoRef} autoPlay />
            )}
            {callState.type === 'video' && (
              <video ref={localVideoRef} autoPlay muted playsInline style={{ width: '100%', maxHeight: 200, background: '#222', borderRadius: 10 }} />
            )}
          </div>
        </div>
      )}

      {/* MAIN ADMIN CHATROOM WORKSPACE */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 290px) 1fr', gap: 16 }}>
        {/* Left Directory & My Profile Avatar */}
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--border)', marginBottom: 12 }}>
            {renderAvatar(me, 44)}
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: '0.86rem' }}>{me?.name}</strong>
              <label style={{ fontSize: '0.73rem', color: '#9e1b4d', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Camera size={12} /> Upload Profile Picture
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarUpload} />
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={() => { setRoomType('broadcast'); setPeerAdmin(null); }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: 10,
              borderRadius: 10,
              border: roomType === 'broadcast' ? '2px solid #9e1b4d' : '1px solid var(--border)',
              background: roomType === 'broadcast' ? '#fdf2f6' : '#fff',
              cursor: 'pointer',
              marginBottom: 12,
              textAlign: 'left',
            }}
          >
            <Users size={18} color="#9e1b4d" />
            <div>
              <strong style={{ fontSize: '0.84rem', display: 'block' }}>All Administrators Room</strong>
              <span style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>Group texts &amp; voice notes</span>
            </div>
          </button>

          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ink-muted)', marginBottom: 8 }}>
            PRIVATE ENCRYPTED CHATS &amp; CALLS
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 400, overflowY: 'auto' }}>
            {admins
              .filter((a) => Number(a.id) !== Number(me?.id))
              .map((adm) => (
                <button
                  key={adm.id}
                  type="button"
                  onClick={() => { setRoomType('private'); setPeerAdmin(adm); }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 9,
                    padding: 8,
                    borderRadius: 9,
                    border: roomType === 'private' && peerAdmin?.id === adm.id ? '2px solid #164785' : '1px solid var(--border)',
                    background: roomType === 'private' && peerAdmin?.id === adm.id ? '#eef4ff' : '#fff',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  {renderAvatar(adm, 32)}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {adm.name}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>
                      {adm.online ? '🟢 Online' : '⚪ Offline'} • {adm.role}
                    </div>
                  </div>
                </button>
              ))}
          </div>
        </div>

        {/* Right Chat Window */}
        <div className="panel-card" style={{ marginBottom: 0, display: 'flex', flexDirection: 'column', minHeight: 540 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--border)', marginBottom: 10 }}>
            <div>
              <strong style={{ fontSize: '0.96rem', color: 'var(--ups-black)' }}>
                {roomType === 'broadcast' ? 'All Administrators Broadcast Chatroom' : `Private E2EE Chat — ${peerAdmin?.name}`}
              </strong>
              <div style={{ fontSize: '0.74rem', color: '#15803d', fontWeight: 700 }}>
                <Lock size={12} style={{ display: 'inline', marginRight: 4 }} />
                {roomType === 'broadcast'
                  ? 'Visible to all authenticated Uganda Prisons Administrators'
                  : 'End-to-End Encrypted (AES-GCM 256-bit) • Messages & Calls Private'}
              </div>
            </div>
            {roomType === 'private' && peerAdmin && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => startPrivateCall('voice')}>
                  <Phone size={14} /> Voice Call
                </button>
                <button type="button" className="btn btn-gold btn-sm" onClick={() => startPrivateCall('video')}>
                  <Video size={14} /> Video Call
                </button>
              </div>
            )}
          </div>

          <div style={{ flex: 1, maxHeight: 380, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: 10, background: '#f4f5f7', borderRadius: 10, marginBottom: 10 }}>
            {messages.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--ink-muted)', marginTop: 40, fontSize: '0.84rem' }}>
                No messages yet. Send a text message or record a voice note below!
              </div>
            ) : (
              messages.map((m) => {
                const isMine = Number(m.sender_id) === Number(me?.id);
                const content = Number(m.encrypted) === 1 ? decryptedMap[m.id] || 'Decrypting...' : m.body_text;
                return (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: isMine ? 'flex-end' : 'flex-start',
                      maxWidth: '80%',
                      display: 'flex',
                      gap: 8,
                      flexDirection: isMine ? 'row-reverse' : 'row',
                      alignItems: 'flex-end',
                    }}
                  >
                    {renderAvatar({ name: m.sender_name, avatar_url: m.sender_avatar }, 28)}
                    <div
                      style={{
                        background: isMine ? '#9e1b4d' : '#ffffff',
                        color: isMine ? '#ffffff' : '#141619',
                        padding: '9px 12px',
                        borderRadius: 12,
                        boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                      }}
                    >
                      <div style={{ fontSize: '0.7rem', opacity: 0.8, marginBottom: 3 }}>
                        <strong>{m.sender_name}</strong> ({m.sender_role}) • {formatDateTime(m.created_at)}
                        {Number(m.encrypted) === 1 && ' 🔒'}
                      </div>
                      {m.message_type === 'voice' && m.audio_url ? (
                        <div>
                          <audio controls src={m.audio_url} style={{ maxWidth: 240, height: 34 }} />
                          <div style={{ fontSize: '0.7rem', opacity: 0.85 }}>Voice Note ({m.audio_duration_sec || 1}s)</div>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.85rem', whiteSpace: 'pre-wrap' }}>{content}</div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={msgEndRef} />
          </div>

          <form onSubmit={handleSendText} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              className="input"
              placeholder={
                roomType === 'broadcast'
                  ? 'Message all administrators...'
                  : `Send end-to-end encrypted message to ${peerAdmin?.name || ''}...`
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {!recording ? (
              <button type="button" className="btn btn-gold btn-sm" onClick={startVoiceRecording} title="Record Voice Note">
                <Mic size={15} /> Voice
              </button>
            ) : (
              <button type="button" className="btn btn-danger btn-sm" onClick={stopVoiceRecording}>
                <Square size={14} /> Stop ({recSeconds}s)
              </button>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={sending}>
              <Send size={14} /> Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
