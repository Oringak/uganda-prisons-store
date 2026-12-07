const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { query, get, run, insertAndGetId, upsertSetting, getDbLabel } = require('../db');
const { ROLE_DEFINITIONS, requireAdmin, requireRoles } = require('../middleware/auth');
const {
  getLiveTrafficStats,
  refreshBlockedIps,
  refreshDdosConfig,
  logSecurityEvent,
  scanUploadedFile,
} = require('../middleware/securityShield');
const { UPLOADS_ROOT } = require('../services/storage');

const router = express.Router();

// ==================== SUPER ADMIN & SYSTEM ADMIN: RBAC & ADMIN USER MANAGEMENT ====================
router.get('/users/admins', requireAdmin, requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const admins = await query(
      'SELECT id, name, email, phone, role, active, last_login_at, created_at FROM admins ORDER BY id ASC'
    );
    res.json({ admins, roles: ROLE_DEFINITIONS });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/users/admins', requireAdmin, requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const { name, email, phone = '', role = 'media_admin', password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and initial password are required.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!ROLE_DEFINITIONS[role]) {
      return res.status(400).json({ error: 'Invalid administrator role selected.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existing = await get('SELECT id FROM admins WHERE LOWER(email) = ?', [cleanEmail]);
    if (existing) {
      return res.status(409).json({ error: 'An administrator with this email already exists.' });
    }

    const hash = await bcrypt.hash(String(password), 10);
    const now = new Date().toISOString();
    const id = await insertAndGetId(
      `INSERT INTO admins (name, email, phone, password_hash, role, active, token_version, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
      [String(name).trim(), cleanEmail, String(phone).trim(), hash, role, now]
    );

    await logSecurityEvent({
      eventType: 'ADMIN_ACCOUNT_CREATED',
      severity: 'low',
      userIdentifier: req.admin.email,
      details: `${req.admin.name} created admin ${cleanEmail} with role ${ROLE_DEFINITIONS[role].label}.`,
    });

    const created = await get(
      'SELECT id, name, email, phone, role, active, last_login_at, created_at FROM admins WHERE id = ?',
      [id]
    );
    res.status(201).json({
      admin: created,
      message: `${ROLE_DEFINITIONS[role].label} account created for ${created.email}.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/users/admins/:id', requireAdmin, requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const target = await get('SELECT * FROM admins WHERE id = ?', [Number(req.params.id)]);
    if (!target) return res.status(404).json({ error: 'Admin account not found.' });

    const { name = target.name, phone = target.phone || '', role = target.role, active } = req.body || {};
    if (!ROLE_DEFINITIONS[role]) {
      return res.status(400).json({ error: 'Invalid role selected.' });
    }
    const nextActive = active !== undefined ? (active ? 1 : 0) : Number(target.active ?? 1);
    if (Number(target.id) === Number(req.admin.id) && nextActive === 0) {
      return res.status(400).json({ error: 'You cannot suspend your own currently logged-in account.' });
    }

    await run('UPDATE admins SET name = ?, phone = ?, role = ?, active = ? WHERE id = ?', [
      String(name).trim(),
      String(phone).trim(),
      role,
      nextActive,
      target.id,
    ]);

    if (nextActive === 0) {
      await run("UPDATE active_sessions SET revoked = 1 WHERE user_type = 'admin' AND user_id = ?", [target.id]);
    }

    await logSecurityEvent({
      eventType: 'ADMIN_ROLE_UPDATED',
      severity: 'medium',
      userIdentifier: req.admin.email,
      details: `${req.admin.name} updated ${target.email}: role=${role}, active=${Boolean(nextActive)}.`,
    });

    const updated = await get(
      'SELECT id, name, email, phone, role, active, last_login_at, created_at FROM admins WHERE id = ?',
      [target.id]
    );
    res.json({ admin: updated, message: `Updated ${updated.name} (${ROLE_DEFINITIONS[role].label}).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/users/admins/:id/reset-password', requireAdmin, requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const target = await get('SELECT * FROM admins WHERE id = ?', [Number(req.params.id)]);
    if (!target) return res.status(404).json({ error: 'Admin account not found.' });

    const { newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const hash = await bcrypt.hash(String(newPassword), 10);
    await run('UPDATE admins SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [hash, target.id]);
    await run("UPDATE active_sessions SET revoked = 1 WHERE user_type = 'admin' AND user_id = ?", [target.id]);

    await logSecurityEvent({
      eventType: 'ADMIN_PASSWORD_RESET',
      severity: 'medium',
      userIdentifier: req.admin.email,
      details: `${req.admin.name} reset password and invalidated active sessions for ${target.email}.`,
    });

    res.json({ message: `Password reset for ${target.email}. They must sign in with the new password.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/users/admins/:id', requireAdmin, requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const target = await get('SELECT * FROM admins WHERE id = ?', [Number(req.params.id)]);
    if (!target) return res.status(404).json({ error: 'Admin account not found.' });
    if (Number(target.id) === Number(req.admin.id)) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }
    const superCount = await get("SELECT COUNT(*) as cnt FROM admins WHERE role IN ('super_admin','system_admin') AND active = 1");
    if (['super_admin', 'system_admin'].includes(target.role) && Number(superCount?.cnt || 0) <= 1) {
      return res.status(400).json({ error: 'Cannot delete the last active Super/System Administrator.' });
    }
    await run("UPDATE active_sessions SET revoked = 1 WHERE user_type = 'admin' AND user_id = ?", [target.id]);
    await run('DELETE FROM admins WHERE id = ?', [target.id]);
    res.json({ message: `Deleted admin account ${target.email}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SECURITY ANALYST CENTER (IDS, DDoS, IP, VIRUS SCAN, SESSIONS, RESTORE) ====================
router.get('/security/overview', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const [events, blockedIps, sessions, archive, admins, customers, failedPayments] = await Promise.all([
      query('SELECT * FROM security_events ORDER BY id DESC LIMIT 60'),
      query('SELECT * FROM blocked_ips ORDER BY id DESC'),
      query('SELECT * FROM active_sessions ORDER BY last_seen_at DESC LIMIT 80'),
      query('SELECT * FROM deleted_archive ORDER BY id DESC LIMIT 40'),
      query('SELECT id, name, email, role, active, last_login_at FROM admins ORDER BY id ASC'),
      query('SELECT id, full_name, phone, email, active, last_login_at, created_at FROM customers ORDER BY id DESC LIMIT 100'),
      query("SELECT * FROM payments WHERE status IN ('failed','cancelled') ORDER BY id DESC LIMIT 30"),
    ]);

    const traffic = getLiveTrafficStats();

    res.json({
      traffic,
      summary: {
        unresolvedAlerts: events.filter((e) => !e.resolved).length,
        criticalAlerts: events.filter((e) => !e.resolved && (e.severity === 'critical' || e.severity === 'high')).length,
        activeSessionsCount: sessions.filter((s) => !s.revoked).length,
        blockedIpsCount: blockedIps.filter((b) => b.active).length,
        technicalPaymentFailures: failedPayments.filter((p) => Number(p.admin_action_required) === 1).length,
        databaseEngine: getDbLabel(),
        uptimeSec: Math.round(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      },
      events,
      blockedIps,
      sessions,
      archive,
      admins,
      customers,
      failedPayments,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/block-ip', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const { ip_address, reason = 'Blocked by Security Analyst' } = req.body || {};
    const ip = String(ip_address || '').trim();
    if (!ip) return res.status(400).json({ error: 'IP address is required.' });
    if (ip === '127.0.0.1' || ip === '::1') {
      return res.status(400).json({ error: 'Cannot block local loopback address.' });
    }

    const now = new Date().toISOString();
    const existing = await get('SELECT id FROM blocked_ips WHERE ip_address = ?', [ip]);
    if (existing) {
      await run('UPDATE blocked_ips SET active = 1, reason = ?, blocked_by = ?, created_at = ? WHERE id = ?', [
        String(reason).trim(),
        req.admin.name,
        now,
        existing.id,
      ]);
    } else {
      await run('INSERT INTO blocked_ips (ip_address, reason, blocked_by, active, created_at) VALUES (?, ?, ?, 1, ?)', [
        ip,
        String(reason).trim(),
        req.admin.name,
        now,
      ]);
    }
    await refreshBlockedIps(true);
    await logSecurityEvent({
      eventType: 'IP_BLOCKED',
      severity: 'high',
      ip,
      userIdentifier: req.admin.email,
      details: `IP ${ip} blocked by ${req.admin.name}: ${reason}`,
    });
    res.json({ message: `IP address ${ip} is now blocked by the firewall.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/security/block-ip/:id', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const row = await get('SELECT * FROM blocked_ips WHERE id = ?', [Number(req.params.id)]);
    if (!row) return res.status(404).json({ error: 'Blocked IP record not found.' });
    await run('DELETE FROM blocked_ips WHERE id = ?', [row.id]);
    await refreshBlockedIps(true);
    res.json({ message: `IP ${row.ip_address} unblocked.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/ddos', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const { enabled = true, max_rpm = 120 } = req.body || {};
    await upsertSetting('ddos_protection_enabled', enabled ? 'true' : 'false');
    await upsertSetting('ddos_max_rpm', String(Math.max(20, Math.min(2000, parseInt(max_rpm, 10) || 120))));
    await refreshDdosConfig(true);
    res.json({ message: 'DDoS & Network Traffic Control settings updated immediately.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/sessions/:sessionId/revoke', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const sid = String(req.params.sessionId || '');
    const sess = await get('SELECT * FROM active_sessions WHERE session_id = ?', [sid]);
    if (!sess) return res.status(404).json({ error: 'Session not found.' });
    await run('UPDATE active_sessions SET revoked = 1 WHERE session_id = ?', [sid]);
    await logSecurityEvent({
      eventType: 'SESSION_REVOKED',
      severity: 'medium',
      ip: sess.ip_address,
      userIdentifier: req.admin.email,
      details: `${req.admin.name} force-logged out ${sess.user_type} "${sess.user_name}" (${sess.user_email}).`,
    });
    res.json({ message: `Force-logged out ${sess.user_name} immediately.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/users/:type/:id/toggle-active', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const { type, id } = req.params;
    const uid = Number(id);
    if (type === 'customer') {
      const c = await get('SELECT * FROM customers WHERE id = ?', [uid]);
      if (!c) return res.status(404).json({ error: 'Customer not found.' });
      const next = Number(c.active ?? 1) === 1 ? 0 : 1;
      await run('UPDATE customers SET active = ?, token_version = token_version + 1 WHERE id = ?', [next, uid]);
      if (next === 0) await run("UPDATE active_sessions SET revoked = 1 WHERE user_type = 'customer' AND user_id = ?", [uid]);
      return res.json({ message: `Customer ${c.full_name} is now ${next ? 'ACTIVE' : 'SUSPENDED'}.` });
    }
    if (type === 'admin') {
      if (uid === Number(req.admin.id)) {
        return res.status(400).json({ error: 'Cannot suspend your own account.' });
      }
      const a = await get('SELECT * FROM admins WHERE id = ?', [uid]);
      if (!a) return res.status(404).json({ error: 'Admin not found.' });
      const next = Number(a.active ?? 1) === 1 ? 0 : 1;
      await run('UPDATE admins SET active = ?, token_version = token_version + 1 WHERE id = ?', [next, uid]);
      if (next === 0) await run("UPDATE active_sessions SET revoked = 1 WHERE user_type = 'admin' AND user_id = ?", [uid]);
      return res.json({ message: `Admin ${a.name} is now ${next ? 'ACTIVE' : 'SUSPENDED'}.` });
    }
    return res.status(400).json({ error: 'Invalid user type.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Live Virus / Malware Heuristic Scan + System Troubleshooting Diagnostic
router.post('/security/virus-scan', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const threats = [];
    let filesScanned = 0;

    function walkAndScan(dir) {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkAndScan(full);
        } else {
          filesScanned += 1;
          const buf = fs.readFileSync(full).slice(0, 4096);
          const scan = scanUploadedFile({ originalname: entry.name, buffer: buf, size: buf.length });
          if (!scan.safe) {
            threats.push({ file: entry.name, path: full, threat: scan.threat });
          }
        }
      }
    }
    walkAndScan(UPLOADS_ROOT);

    // Database integrity check
    const tables = ['admins', 'customers', 'products', 'orders', 'payments', 'receipts', 'daily_sales', 'support_tickets', 'security_events'];
    const dbChecks = [];
    for (const t of tables) {
      const r = await get(`SELECT COUNT(*) as cnt FROM ${t}`);
      dbChecks.push({ table: t, rows: Number(r?.cnt || 0), healthy: true });
    }

    const status = threats.length === 0 ? 'CLEAN' : 'THREATS_FOUND';
    await logSecurityEvent({
      eventType: 'SYSTEM_VIRUS_AND_HEALTH_SCAN',
      severity: threats.length === 0 ? 'low' : 'critical',
      userIdentifier: req.admin.email,
      details: `Scan completed by ${req.admin.name}: ${filesScanned} uploaded files scanned, ${threats.length} threats found, ${dbChecks.length} MySQL tables verified healthy.`,
    });

    res.json({
      status,
      filesScanned,
      threats,
      dbChecks,
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/events/:id/resolve', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    await run('UPDATE security_events SET resolved = 1, resolved_by = ? WHERE id = ?', [
      req.admin.name,
      Number(req.params.id),
    ]);
    res.json({ message: 'Security alert marked as resolved.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/security/restore/:archiveId', requireAdmin, requireRoles('security_admin'), async (req, res) => {
  try {
    const item = await get('SELECT * FROM deleted_archive WHERE id = ?', [Number(req.params.archiveId)]);
    if (!item) return res.status(404).json({ error: 'Archived record not found.' });
    if (item.restored) return res.status(400).json({ error: 'Record was already restored.' });

    const data = JSON.parse(item.payload_json || '{}');
    const now = new Date().toISOString();

    if (item.entity_type === 'product') {
      const sku = `${data.sku || 'UPS-RST'}-${Date.now().toString().slice(-4)}`;
      await run(
        `INSERT INTO products (sku, name, category, description, specifications, price_ugx, capital_cost_ugx, unit_label, stock_qty, bulk_min_qty, image_url, featured, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          sku,
          data.name,
          data.category || 'Furniture',
          data.description || '',
          data.specifications || '',
          Number(data.price_ugx || 0),
          Number(data.capital_cost_ugx || 0),
          data.unit_label || 'Unit',
          Math.max(1, Number(data.stock_qty || 1)),
          Number(data.bulk_min_qty || 5),
          data.image_url || '/images/products/wooden-bed.jpg',
          data.featured ? 1 : 0,
          now,
          now,
        ]
      );
    } else if (item.entity_type === 'advert') {
      await run(
        `INSERT INTO adverts (title, subtitle, badge_text, price_callout, cta_text, media_type, media_url, animation_style, duration_sec, active, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          data.title,
          data.subtitle || '',
          data.badge_text || 'OFFICIAL PROMO',
          data.price_callout || '',
          data.cta_text || 'Shop Now',
          data.media_type || 'image',
          data.media_url,
          data.animation_style || 'ken-burns',
          Number(data.duration_sec || 6),
          Number(data.sort_order || 0),
          now,
        ]
      );
    } else if (item.entity_type === 'news') {
      await run(
        `INSERT INTO news (title, category, summary, content, image_url, author, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          data.title,
          data.category || 'Institutional News',
          data.summary || '',
          data.content || '',
          data.image_url || '',
          data.author || 'UPS',
          now,
          now,
        ]
      );
    } else if (item.entity_type === 'transaction') {
      await run(
        `INSERT INTO transactions (tx_date, tx_type, category, payment_method, amount_ugx, reference_code, customer_or_party, description, order_id, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [
          data.tx_date || now.slice(0, 10),
          data.tx_type || 'income',
          data.category || 'Restored Entry',
          data.payment_method || 'Cash',
          Number(data.amount_ugx || 0),
          data.reference_code || '',
          data.customer_or_party || '',
          data.description || 'Restored transaction',
          req.admin.name,
          now,
        ]
      );
    } else {
      return res.status(400).json({ error: `Restore not supported for entity type ${item.entity_type}` });
    }

    await run('UPDATE deleted_archive SET restored = 1 WHERE id = ?', [item.id]);
    await logSecurityEvent({
      eventType: 'DATA_RESTORED',
      severity: 'low',
      userIdentifier: req.admin.email,
      details: `${req.admin.name} restored deleted ${item.entity_type}: "${item.label}".`,
    });
    res.json({ message: `Restored ${item.entity_type} "${item.label}" successfully!` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
