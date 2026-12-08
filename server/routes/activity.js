const express = require('express');
const { query, run } = require('../db');
const { optionalCustomer, requireAdmin } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');

const publicActivityRouter = express.Router();
const adminActivityRouter = express.Router();

// Lightweight client-side customer / guest activity tracking
publicActivityRouter.post('/track', optionalCustomer, async (req, res) => {
  try {
    const {
      category = 'shopping',
      action_type = 'PAGE_VIEW',
      summary = '',
      customer_name = '',
      customer_phone = '',
      metadata = {},
    } = req.body || {};

    if (!action_type) return res.status(400).json({ error: 'action_type required' });

    const isCust = Boolean(req.customer);
    await logActivity({
      req,
      actorType: isCust ? 'customer' : 'guest',
      actorId: req.customer?.id || null,
      actorName: req.customer?.full_name || customer_name || 'Guest Visitor',
      actorContact: req.customer?.phone || customer_phone || '',
      actorRole: isCust ? 'customer' : 'guest',
      category,
      actionType: String(action_type).toUpperCase(),
      summary: summary || `${req.customer?.full_name || 'Guest Visitor'} performed ${action_type}`,
      metadata,
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin Real-Time Activity Feed (accessible to ALL authenticated admins so any admin knows what users/customers do!)
adminActivityRouter.use(requireAdmin);

adminActivityRouter.get('/feed', async (req, res) => {
  try {
    const { actor_type = 'all', category = 'all', search = '', unread_only = 'false', limit = '120' } = req.query;
    const maxRows = Math.min(300, Math.max(20, parseInt(limit, 10) || 120));
    const all = await query(`SELECT * FROM activity_logs ORDER BY id DESC LIMIT ${maxRows}`);

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayRows = all.filter((r) => String(r.created_at || '').slice(0, 10) === todayStr);
    const unreadCount = all.filter((r) => Number(r.is_read) === 0).length;

    const stats = {
      unreadCount,
      todayTotal: todayRows.length,
      todayCustomerActions: todayRows.filter((r) => r.actor_type === 'customer' || r.actor_type === 'guest').length,
      todayAdminActions: todayRows.filter((r) => r.actor_type === 'admin').length,
      todayOrdersAndPayments: todayRows.filter((r) => r.action_category === 'order' || r.action_category === 'payment').length,
      latestId: all[0]?.id || 0,
      latestSummary: all[0]?.summary || '',
    };

    let rows = all;
    if (actor_type !== 'all') {
      if (actor_type === 'customers_all') {
        rows = rows.filter((r) => r.actor_type === 'customer' || r.actor_type === 'guest');
      } else {
        rows = rows.filter((r) => r.actor_type === actor_type);
      }
    }
    if (category !== 'all') {
      rows = rows.filter((r) => r.action_category === category);
    }
    if (unread_only === 'true') {
      rows = rows.filter((r) => Number(r.is_read) === 0);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          (r.actor_name || '').toLowerCase().includes(q) ||
          (r.actor_contact || '').toLowerCase().includes(q) ||
          (r.action_type || '').toLowerCase().includes(q) ||
          (r.summary || '').toLowerCase().includes(q) ||
          (r.ip_address || '').toLowerCase().includes(q)
      );
    }

    res.json({ activities: rows, stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

adminActivityRouter.post('/mark-read', async (req, res) => {
  try {
    const { id } = req.body || {};
    if (id) {
      await run('UPDATE activity_logs SET is_read = 1 WHERE id = ?', [Number(id)]);
    } else {
      await run('UPDATE activity_logs SET is_read = 1 WHERE is_read = 0');
    }
    res.json({ ok: true, message: 'All live activity notifications marked as read.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

adminActivityRouter.get('/export.csv', async (req, res) => {
  try {
    const rows = await query('SELECT * FROM activity_logs ORDER BY id DESC LIMIT 500');
    const headers = ['Time', 'Actor Type', 'Name', 'Contact', 'Role', 'Category', 'Action', 'Summary', 'IP', 'Device'];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.created_at,
          r.actor_type,
          r.actor_name,
          r.actor_contact,
          r.actor_role,
          r.action_category,
          r.action_type,
          r.summary,
          r.ip_address,
          r.device_info,
        ]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="UPS-Market-User-Activity-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('\uFEFF' + lines.join('\n'));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { publicActivityRouter, adminActivityRouter };
