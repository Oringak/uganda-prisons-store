import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Headphones,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShoppingBag,
} from 'lucide-react';
import { adminFetch, formatDateTime, formatUgx } from '../utils/api';

const CANNED_REPLIES = [
  'Thank you for contacting Uganda Prisons Service Customer Care. We are checking your order right now and will update you shortly.',
  'We noticed a payment issue on your order. You can retry with MTN MoMo, Airtel Money, or Bank Transfer and we will verify your official PDF receipt immediately.',
  'Your order is ready for pickup at your selected Uganda Prisons Service unit. Please carry your Order Reference and phone number.',
  'Thank you for your feedback! Your case has been resolved. Feel free to reach out anytime on +256 394 915 409.',
];

export default function CustomerCareDesk({ onToast }) {
  const [tickets, setTickets] = useState([]);
  const [stats, setStats] = useState({});
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [activeCase, setActiveCase] = useState(null);
  const [caseMessages, setCaseMessages] = useState([]);
  const [relatedOrders, setRelatedOrders] = useState([]);
  const [replyText, setReplyText] = useState('');
  const [sendSms, setSendSms] = useState(true);
  const [replyStatus, setReplyStatus] = useState('');
  const [sending, setSending] = useState(false);
  const [aiLogs, setAiLogs] = useState([]);
  const [channelLogs, setChannelLogs] = useState([]);

  async function loadTickets() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ status: statusFilter, category: categoryFilter });
      if (search.trim()) qs.set('search', search.trim());
      const [res, aiRes] = await Promise.all([
        adminFetch(`/api/admin/support/tickets?${qs.toString()}`),
        adminFetch('/api/admin/ai/logs').catch(() => ({ logs: [], channelLogs: [] })),
      ]);
      setTickets(res.tickets || []);
      setStats(res.stats || {});
      setAiLogs(aiRes.logs || []);
      setChannelLogs(aiRes.channelLogs || []);
    } catch (err) {
      onToast(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTickets();
  }, [statusFilter, categoryFilter]);

  async function openCase(id) {
    try {
      const res = await adminFetch(`/api/admin/support/tickets/${id}`);
      setActiveCase(res.ticket);
      setCaseMessages(res.messages || []);
      setRelatedOrders(res.relatedOrders || []);
      setReplyStatus(res.ticket?.status || 'in_progress');
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleSendReply(e) {
    e.preventDefault();
    if (!activeCase || !replyText.trim()) return;
    setSending(true);
    try {
      const res = await adminFetch(`/api/admin/support/tickets/${activeCase.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({
          message: replyText,
          status: replyStatus || 'in_progress',
          send_sms: sendSms,
        }),
      });
      setActiveCase(res.ticket);
      setCaseMessages(res.messages || []);
      setReplyText('');
      onToast(res.message);
      loadTickets();
    } catch (err) {
      onToast(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleUpdateCase(patch) {
    if (!activeCase) return;
    try {
      const res = await adminFetch(`/api/admin/support/tickets/${activeCase.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setActiveCase(res.ticket);
      onToast(res.message);
      loadTickets();
    } catch (err) {
      onToast(err.message);
    }
  }

  return (
    <div>
      {/* MTN CUSTOMER CARE STYLE HEADER & KPI STRIP */}
      <div className="panel-card" style={{ borderTop: '4px solid #e5b82a' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ color: 'var(--ups-black)', margin: 0 }}>
              <Headphones size={18} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
              UPS CUSTOMER CARE &amp; COMPLAINTS RESOLUTION DESK
            </h3>
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
              Receive customer complaints &amp; feedback, inspect linked orders, reply with instant Yoola SMS alerts &amp; track SLA resolution
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadTickets}>
            <RefreshCw size={14} /> Refresh Queue
          </button>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card" style={{ borderLeft: '4px solid #b91c1c' }}>
            <div className="kpi-label">Open Complaints</div>
            <div className="kpi-value" style={{ color: '#b91c1c' }}>{stats.open || 0}</div>
            <div className="kpi-sub">{stats.urgent || 0} High / Urgent Priority</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #164785' }}>
            <div className="kpi-label">In Progress</div>
            <div className="kpi-value">{stats.inProgress || 0}</div>
            <div className="kpi-sub">Active agent follow-up</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #d97706' }}>
            <div className="kpi-label">Escalated</div>
            <div className="kpi-value" style={{ color: '#b45309' }}>{stats.escalated || 0}</div>
            <div className="kpi-sub">Escalated to Supervisor / Finance</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #15803d' }}>
            <div className="kpi-label">Resolved Cases</div>
            <div className="kpi-value" style={{ color: '#15803d' }}>{stats.resolved || 0}</div>
            <div className="kpi-sub">Total Cases: {stats.total || 0}</div>
          </div>
        </div>
      </div>

      {/* FILTER BAR */}
      <div className="panel-card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search Case #, Name, Phone, Order..." value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && loadTickets()} />
        <select className="select" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="escalated">Escalated</option>
          <option value="resolved">Resolved</option>
        </select>
        <select className="select" style={{ width: 'auto' }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="all">All Categories</option>
          <option value="Payment Issue">Payment Issue</option>
          <option value="Delivery / Pickup">Delivery / Pickup</option>
          <option value="Product Quality">Product Quality</option>
          <option value="Account Help">Account Help</option>
          <option value="General Feedback">General Feedback</option>
        </select>
        <button type="button" className="btn btn-primary btn-sm" onClick={loadTickets}>Filter</button>
      </div>

      {/* SPLIT WORKSPACE: CASE QUEUE + ACTIVE THREAD */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(360px, 1.5fr)', gap: 16 }}>
        {/* Left: Ticket Queue */}
        <div className="panel-card" style={{ marginBottom: 0, maxHeight: 620, overflowY: 'auto' }}>
          <h4 style={{ marginBottom: 10 }}>Customer Cases ({tickets.length})</h4>
          {loading ? (
            <p style={{ color: 'var(--ink-muted)' }}>Loading cases...</p>
          ) : tickets.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)', fontSize: '0.85rem' }}>No customer cases yet. Complaints submitted from the store &amp; mobile app appear here live.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {tickets.map((tk) => (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => openCase(tk.id)}
                  style={{
                    textAlign: 'left',
                    padding: 12,
                    borderRadius: 10,
                    border: activeCase?.id === tk.id ? '2px solid #9e1b4d' : '1px solid var(--border)',
                    background: activeCase?.id === tk.id ? '#fdf2f6' : '#fff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                    <strong style={{ fontSize: '0.82rem', color: '#9e1b4d' }}>{tk.ticket_number}</strong>
                    <span className={`status-badge ${tk.status === 'resolved' ? 'badge-green' : tk.status === 'escalated' ? 'badge-red' : 'badge-gold'}`}>
                      {tk.status.replace('_', ' ').toUpperCase()}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--ups-black)' }}>{tk.subject}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', marginTop: 3 }}>
                    {tk.customer_name} • {tk.customer_phone} • {tk.category}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Active Case Workspace */}
        <div className="panel-card" style={{ marginBottom: 0 }}>
          {!activeCase ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--ink-muted)' }}>
              <MessageSquare size={36} style={{ margin: '0 auto 10px', opacity: 0.45 }} />
              <p>Select a customer complaint or feedback ticket on the left to inspect &amp; reply.</p>
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, borderBottom: '1px solid var(--border)', paddingBottom: 10, marginBottom: 12 }}>
                <div>
                  <strong style={{ color: '#9e1b4d', fontSize: '1rem' }}>{activeCase.ticket_number} — {activeCase.subject}</strong>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                    <Phone size={12} style={{ display: 'inline', marginRight: 4 }} />
                    {activeCase.customer_name} ({activeCase.customer_phone}) • {activeCase.category}
                    {activeCase.order_reference && <> • Order: <code>{activeCase.order_reference}</code></>}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select className="select" style={{ width: 'auto', padding: '4px 8px' }} value={activeCase.priority} onChange={(e) => handleUpdateCase({ priority: e.target.value })}>
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => handleUpdateCase({ status: 'resolved' })}>
                    <CheckCircle2 size={13} /> Mark Resolved
                  </button>
                </div>
              </div>

              {/* Linked Orders */}
              {relatedOrders.length > 0 && (
                <div style={{ background: '#f8f9fa', borderRadius: 8, padding: 10, marginBottom: 12, fontSize: '0.78rem' }}>
                  <strong><ShoppingBag size={13} style={{ display: 'inline', marginRight: 4 }} /> Customer Recent Orders:</strong>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    {relatedOrders.map((o) => (
                      <span key={o.id} className="status-badge badge-blue">
                        {o.reference_code} • {formatUgx(o.total_ugx)} ({o.payment_status})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Threaded Conversation */}
              <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12, padding: 8, background: '#f4f5f7', borderRadius: 10 }}>
                {caseMessages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: m.sender_type === 'agent' ? 'flex-end' : 'flex-start',
                      maxWidth: '85%',
                      background: m.sender_type === 'agent' ? '#9e1b4d' : '#ffffff',
                      color: m.sender_type === 'agent' ? '#ffffff' : '#141619',
                      padding: '10px 12px',
                      borderRadius: 10,
                      boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                    }}
                  >
                    <div style={{ fontSize: '0.72rem', opacity: 0.8, marginBottom: 3 }}>
                      <strong>{m.sender_name}</strong> • {formatDateTime(m.created_at)}
                      {m.sms_sent ? ' • SMS Sent' : ''}
                    </div>
                    <div style={{ fontSize: '0.84rem', whiteSpace: 'pre-wrap' }}>{m.message}</div>
                  </div>
                ))}
              </div>

              {/* Canned Replies */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {CANNED_REPLIES.map((txt, idx) => (
                  <button key={idx} type="button" className="btn btn-outline btn-sm" style={{ fontSize: '0.72rem' }} onClick={() => setReplyText(txt)}>
                    Quick Reply #{idx + 1}
                  </button>
                ))}
              </div>

              {/* Reply Form */}
              <form onSubmit={handleSendReply}>
                <textarea
                  className="textarea"
                  rows="3"
                  required
                  placeholder="Write your Customer Care response..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input type="checkbox" checked={sendSms} onChange={(e) => setSendSms(e.target.checked)} />
                      Notify customer via Yoola SMS
                    </label>
                    <select className="select" style={{ width: 'auto', padding: '5px 8px' }} value={replyStatus} onChange={(e) => setReplyStatus(e.target.value)}>
                      <option value="in_progress">Keep In Progress</option>
                      <option value="escalated">Escalate Case</option>
                      <option value="resolved">Mark Resolved</option>
                    </select>
                  </div>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={sending}>
                    <Send size={14} /> {sending ? 'Sending...' : 'Send Customer Care Reply'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* LIVE AI ASSISTANT LOGS & WHATSAPP / TOLL-FREE CALL ACTIVITY */}
      <div className="form-grid" style={{ marginTop: 18 }}>
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ marginBottom: 10 }}>Recent Customer AI Assistant Inquiries ({aiLogs.length})</h4>
          <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Question Asked</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {aiLogs.length === 0 ? (
                  <tr><td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>Customer AI questions appear here live.</td></tr>
                ) : (
                  aiLogs.slice(0, 15).map((l) => (
                    <tr key={l.id}>
                      <td style={{ fontSize: '0.76rem' }}><strong>{l.customer_name}</strong><div>{l.customer_phone}</div></td>
                      <td style={{ fontSize: '0.78rem' }}>{l.user_message}</td>
                      <td style={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>{formatDateTime(l.created_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ marginBottom: 10 }}>WhatsApp Chat &amp; Toll-Free Call Activity ({channelLogs.length})</h4>
          <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Customer / Note</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {channelLogs.length === 0 ? (
                  <tr><td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>WhatsApp &amp; Toll-Free customer interactions log here live.</td></tr>
                ) : (
                  channelLogs.slice(0, 15).map((c) => (
                    <tr key={c.id}>
                      <td><span className={`status-badge ${c.channel === 'whatsapp_care' ? 'badge-green' : 'badge-blue'}`}>{c.channel}</span></td>
                      <td style={{ fontSize: '0.78rem' }}><strong>{c.customer_name}</strong> • {c.context_note}</td>
                      <td style={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>{formatDateTime(c.created_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
