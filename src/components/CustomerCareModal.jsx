import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Headphones, Search, Send, X } from 'lucide-react';
import { apiFetch, formatDateTime } from '../utils/api';

export default function CustomerCareModal({ customer, onClose, onToast }) {
  const [mode, setMode] = useState('new'); // 'new' | 'track'
  const [form, setForm] = useState({
    customer_name: customer?.full_name || '',
    customer_phone: customer?.phone || '',
    customer_email: customer?.email || '',
    order_reference: '',
    category: 'Payment Issue',
    priority: 'normal',
    subject: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [createdTicket, setCreatedTicket] = useState(null);

  // Track existing case
  const [lookupCode, setLookupCode] = useState('');
  const [tracked, setTracked] = useState(null);
  const [followUp, setFollowUp] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      setCreatedTicket(res.ticket);
      onToast(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLookup(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch(`/api/support/tickets/lookup/${encodeURIComponent(lookupCode.trim())}`);
      setTracked(res);
    } catch (err) {
      setError(err.message);
      setTracked(null);
    }
  }

  async function handleSendFollowUp(e) {
    e.preventDefault();
    if (!tracked?.ticket || !followUp.trim()) return;
    try {
      const res = await apiFetch(`/api/support/tickets/${encodeURIComponent(tracked.ticket.ticket_number)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: followUp, customer_name: tracked.ticket.customer_name }),
      });
      setTracked(res);
      setFollowUp('');
      onToast('Message sent to Customer Care!');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-head-left">
            <button type="button" className="btn-back" onClick={onClose}>
              <ArrowLeft size={16} /> Back
            </button>
            <h3>
              <Headphones size={18} style={{ display: 'inline', marginRight: 6 }} />
              UPS Customer Care &amp; Feedback Center
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button type="button" className={`btn btn-sm ${mode === 'new' ? 'btn-primary' : 'btn-outline'}`} onClick={() => { setMode('new'); setError(''); }}>
              Submit Complaint / Feedback
            </button>
            <button type="button" className={`btn btn-sm ${mode === 'track' ? 'btn-primary' : 'btn-outline'}`} onClick={() => { setMode('track'); setError(''); }}>
              Track My Case &amp; Replies
            </button>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          {mode === 'new' ? (
            createdTicket ? (
              <div className="alert alert-success">
                <CheckCircle2 size={22} style={{ display: 'inline', marginRight: 6 }} />
                <strong>Case Opened: {createdTicket.ticket_number}</strong>
                <p style={{ marginTop: 6, fontSize: '0.86rem' }}>
                  Our UPS Customer Care team has received your complaint/feedback and will reply shortly via SMS ({createdTicket.customer_phone}) and in-app chat.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setLookupCode(createdTicket.ticket_number);
                    setMode('track');
                  }}
                >
                  Track Case {createdTicket.ticket_number}
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <div className="form-grid">
                  <div className="form-group">
                    <label className="form-label">Your Full Name *</label>
                    <input className="input" required value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Phone Number (SMS Updates) *</label>
                    <input className="input" required placeholder="0772XXXXXX" value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Category *</label>
                    <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                      <option value="Payment Issue">Payment Issue</option>
                      <option value="Delivery / Pickup">Delivery / Pickup</option>
                      <option value="Product Quality">Product Quality</option>
                      <option value="Account Help">Account Help</option>
                      <option value="General Feedback">General Feedback</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Order Reference (Optional)</label>
                    <input className="input" placeholder="e.g. UPS-20261207-1234" value={form.order_reference} onChange={(e) => setForm({ ...form, order_reference: e.target.value })} />
                  </div>
                  <div className="form-group full">
                    <label className="form-label">Subject *</label>
                    <input className="input" required placeholder="Short summary of your complaint or question" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
                  </div>
                  <div className="form-group full">
                    <label className="form-label">Complaint / Feedback Details *</label>
                    <textarea className="textarea" rows="4" required placeholder="Describe how our Customer Care team can help you..." value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={submitting}>
                  <Send size={15} /> {submitting ? 'Submitting...' : 'Send to UPS Customer Care'}
                </button>
              </form>
            )
          ) : (
            <div>
              <form onSubmit={handleLookup} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                <input className="input" required placeholder="Enter Case Number (e.g. UPS-CASE-2026-12345)" value={lookupCode} onChange={(e) => setLookupCode(e.target.value)} />
                <button type="submit" className="btn btn-primary btn-sm"><Search size={14} /> Check</button>
              </form>
              {tracked?.ticket && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <strong>{tracked.ticket.ticket_number} — {tracked.ticket.subject}</strong>
                    <span className="status-badge badge-blue">{tracked.ticket.status.toUpperCase()}</span>
                  </div>
                  <div style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, background: '#f4f5f7', padding: 10, borderRadius: 10, marginBottom: 12 }}>
                    {(tracked.messages || []).map((m) => (
                      <div key={m.id} style={{ background: m.sender_type === 'agent' ? '#9e1b4d' : '#fff', color: m.sender_type === 'agent' ? '#fff' : '#141619', padding: 10, borderRadius: 8 }}>
                        <div style={{ fontSize: '0.72rem', opacity: 0.8 }}><strong>{m.sender_name}</strong> • {formatDateTime(m.created_at)}</div>
                        <div style={{ fontSize: '0.84rem' }}>{m.message}</div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleSendFollowUp} style={{ display: 'flex', gap: 8 }}>
                    <input className="input" placeholder="Write a follow-up reply..." value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
                    <button type="submit" className="btn btn-primary btn-sm"><Send size={13} /> Reply</button>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
