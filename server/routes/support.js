const express = require('express');
const crypto = require('crypto');
const { query, get, run, insertAndGetId } = require('../db');
const { optionalCustomer, requireAdmin, requireRoles } = require('../middleware/auth');
const { sendYoolaSms } = require('../services/yoolaSms');
const { logActivity } = require('../services/activityLogger');

const publicSupportRouter = express.Router();
const adminSupportRouter = express.Router();

function generateTicketNumber() {
  const y = new Date().getFullYear();
  return `UPS-CASE-${y}-${crypto.randomInt(10000, 99999)}`;
}

// ==================== PUBLIC / CUSTOMER SUPPORT ENDPOINTS ====================
publicSupportRouter.post('/tickets', optionalCustomer, async (req, res) => {
  try {
    const {
      customer_name,
      customer_phone,
      customer_email = '',
      order_reference = '',
      category = 'General Inquiry',
      priority = 'normal',
      subject,
      message,
    } = req.body || {};

    if (!customer_name || !customer_phone || !subject || !message) {
      return res.status(400).json({
        error: 'Please provide your name, phone number, subject, and complaint/feedback details.',
      });
    }

    const now = new Date().toISOString();
    let ticketNumber = generateTicketNumber();
    while (await get('SELECT id FROM support_tickets WHERE ticket_number = ?', [ticketNumber])) {
      ticketNumber = generateTicketNumber();
    }

    const safePriority = ['low', 'normal', 'high', 'urgent'].includes(priority)
      ? priority
      : category.toLowerCase().includes('payment')
      ? 'high'
      : 'normal';

    const ticketId = await insertAndGetId(
      `INSERT INTO support_tickets (
        ticket_number, customer_id, customer_name, customer_phone, customer_email,
        order_reference, category, priority, subject, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      [
        ticketNumber,
        req.customer?.id || null,
        String(customer_name).trim(),
        String(customer_phone).trim(),
        String(customer_email).trim(),
        String(order_reference).trim().toUpperCase(),
        String(category).trim(),
        safePriority,
        String(subject).trim(),
        now,
        now,
      ]
    );

    await run(
      `INSERT INTO support_messages (ticket_id, sender_type, sender_name, message, sms_sent, created_at)
       VALUES (?, 'customer', ?, ?, 0, ?)`,
      [ticketId, String(customer_name).trim(), String(message).trim(), now]
    );

    await sendYoolaSms({
      phone: customer_phone,
      message: `UPS Customer Care: Your case ${ticketNumber} (${subject}) has been logged. Our Customer Care Agent will respond shortly.`,
      eventType: 'support_ticket_created',
      referenceCode: ticketNumber,
    }).catch(() => {});

    const ticket = await get('SELECT * FROM support_tickets WHERE id = ?', [ticketId]);
    await logActivity({
      req,
      actorType: req.customer ? 'customer' : 'guest',
      actorId: req.customer?.id || null,
      actorName: ticket.customer_name,
      actorContact: ticket.customer_phone,
      category: 'support',
      actionType: 'TICKET_SUBMITTED',
      summary: `${ticket.customer_name} opened Customer Care Ticket ${ticket.ticket_number} [${ticket.category}]: "${ticket.subject}"`,
    });
    res.status(201).json({
      ticket,
      message: `Thank you! Your Customer Care Ticket ${ticketNumber} has been opened.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

publicSupportRouter.get('/tickets/lookup/:ticketNumber', async (req, res) => {
  try {
    const code = String(req.params.ticketNumber || '').trim().toUpperCase();
    const ticket = await get('SELECT * FROM support_tickets WHERE UPPER(ticket_number) = ?', [code]);
    if (!ticket) {
      return res.status(404).json({ error: `Support case "${code}" not found.` });
    }
    const messages = await query('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id ASC', [ticket.id]);
    res.json({ ticket, messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

publicSupportRouter.post('/tickets/:ticketNumber/reply', async (req, res) => {
  try {
    const code = String(req.params.ticketNumber || '').trim().toUpperCase();
    const { message, customer_name } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Reply message is required.' });
    }
    const ticket = await get('SELECT * FROM support_tickets WHERE UPPER(ticket_number) = ?', [code]);
    if (!ticket) return res.status(404).json({ error: 'Support ticket not found.' });

    const now = new Date().toISOString();
    await run(
      `INSERT INTO support_messages (ticket_id, sender_type, sender_name, message, sms_sent, created_at)
       VALUES (?, 'customer', ?, ?, 0, ?)`,
      [ticket.id, String(customer_name || ticket.customer_name).trim(), String(message).trim(), now]
    );
    await run(`UPDATE support_tickets SET status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END, updated_at = ? WHERE id = ?`, [
      now,
      ticket.id,
    ]);
    const messages = await query('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id ASC', [ticket.id]);
    res.json({ ticket, messages, message: 'Follow-up message sent to Customer Care.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

publicSupportRouter.post('/channel-log', optionalCustomer, async (req, res) => {
  try {
    const { channel = 'whatsapp', context_note = '' } = req.body || {};
    await run(
      `INSERT INTO care_channel_logs (channel, customer_name, customer_phone, context_note, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        String(channel).slice(0, 36),
        req.customer?.full_name || 'Guest',
        req.customer?.phone || '',
        String(context_note).slice(0, 280),
        new Date().toISOString(),
      ]
    );
    await logActivity({
      req,
      actorType: req.customer ? 'customer' : 'guest',
      actorId: req.customer?.id || null,
      actorName: req.customer?.full_name || 'Guest Visitor',
      actorContact: req.customer?.phone || '',
      category: 'support',
      actionType: String(channel).toUpperCase(),
      summary: `${req.customer?.full_name || 'Guest Visitor'} tapped ${channel === 'whatsapp_care' ? 'WhatsApp Customer Care' : 'Toll-Free Call'} (${context_note || 'Storefront'}).`,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== ADMIN CUSTOMER CARE DESK (MTN CARE STYLE) ====================
adminSupportRouter.use(requireAdmin, requireRoles('customer_care_admin'));

adminSupportRouter.get('/tickets', async (req, res) => {
  try {
    const { status = 'all', category = 'all', priority = 'all', search = '' } = req.query;
    const all = await query('SELECT * FROM support_tickets ORDER BY updated_at DESC, id DESC');

    const stats = {
      total: all.length,
      open: all.filter((t) => t.status === 'open').length,
      inProgress: all.filter((t) => t.status === 'in_progress').length,
      escalated: all.filter((t) => t.status === 'escalated').length,
      resolved: all.filter((t) => t.status === 'resolved' || t.status === 'closed').length,
      urgent: all.filter((t) => (t.priority === 'urgent' || t.priority === 'high') && t.status !== 'resolved' && t.status !== 'closed').length,
    };

    let rows = all;
    if (status !== 'all') rows = rows.filter((t) => t.status === status);
    if (category !== 'all') rows = rows.filter((t) => t.category === category);
    if (priority !== 'all') rows = rows.filter((t) => t.priority === priority);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (t) =>
          t.ticket_number.toLowerCase().includes(q) ||
          t.customer_name.toLowerCase().includes(q) ||
          t.customer_phone.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q) ||
          (t.order_reference || '').toLowerCase().includes(q)
      );
    }

    res.json({ tickets: rows, stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

adminSupportRouter.get('/tickets/:id', async (req, res) => {
  try {
    const ticket = await get('SELECT * FROM support_tickets WHERE id = ?', [Number(req.params.id)]);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

    const messages = await query('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id ASC', [ticket.id]);
    const relatedOrders = await query(
      'SELECT id, reference_code, payment_method, payment_status, order_status, total_ugx, created_at FROM orders WHERE customer_phone = ? OR UPPER(reference_code) = ? ORDER BY created_at DESC LIMIT 8',
      [ticket.customer_phone, String(ticket.order_reference || '').toUpperCase()]
    );
    res.json({ ticket, messages, relatedOrders });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

adminSupportRouter.post('/tickets/:id/reply', async (req, res) => {
  try {
    const ticket = await get('SELECT * FROM support_tickets WHERE id = ?', [Number(req.params.id)]);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

    const { message, status, send_sms = true } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Reply message cannot be empty.' });
    }

    const now = new Date().toISOString();
    let smsSent = 0;
    let smsResult = null;

    if (send_sms) {
      smsResult = await sendYoolaSms({
        phone: ticket.customer_phone,
        message: `UPS Customer Care (${ticket.ticket_number}): ${String(message).trim().slice(0, 260)}`,
        eventType: 'support_agent_reply',
        referenceCode: ticket.ticket_number,
      }).catch((e) => ({ ok: false, error: e.message }));
      if (smsResult?.ok) smsSent = 1;
    }

    await run(
      `INSERT INTO support_messages (ticket_id, sender_type, sender_name, message, sms_sent, created_at)
       VALUES (?, 'agent', ?, ?, ?, ?)`,
      [ticket.id, req.admin.name, String(message).trim(), smsSent, now]
    );

    const nextStatus = status || (ticket.status === 'open' ? 'in_progress' : ticket.status);
    await run(
      `UPDATE support_tickets SET status = ?, assigned_to = ?, updated_at = ? WHERE id = ?`,
      [nextStatus, req.admin.name, now, ticket.id]
    );

    const updatedTicket = await get('SELECT * FROM support_tickets WHERE id = ?', [ticket.id]);
    const messages = await query('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id ASC', [ticket.id]);
    res.json({
      ticket: updatedTicket,
      messages,
      sms: smsResult,
      message: send_sms ? 'Reply sent & customer notified via Yoola SMS!' : 'Reply logged to case.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

adminSupportRouter.patch('/tickets/:id', async (req, res) => {
  try {
    const ticket = await get('SELECT * FROM support_tickets WHERE id = ?', [Number(req.params.id)]);
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

    const { status = ticket.status, priority = ticket.priority, assigned_to = ticket.assigned_to || req.admin.name } = req.body || {};
    const now = new Date().toISOString();
    await run('UPDATE support_tickets SET status = ?, priority = ?, assigned_to = ?, updated_at = ? WHERE id = ?', [
      status,
      priority,
      assigned_to,
      now,
      ticket.id,
    ]);
    const updated = await get('SELECT * FROM support_tickets WHERE id = ?', [ticket.id]);
    res.json({ ticket: updated, message: `Case ${updated.ticket_number} updated to ${status}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { publicSupportRouter, adminSupportRouter };
