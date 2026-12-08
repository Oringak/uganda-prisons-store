import React, { useEffect, useState } from 'react';
import { Activity, Bell, CheckCheck, Download, Pause, Play, RefreshCw } from 'lucide-react';
import { adminFetch, formatDateTime, getAdminToken } from '../utils/api';

const CATEGORIES = [
  { id: 'all', label: 'All Actions' },
  { id: 'shopping', label: 'Browsing & Cart' },
  { id: 'order', label: 'Orders' },
  { id: 'payment', label: 'Payments & Receipts' },
  { id: 'account', label: 'Logins & Accounts' },
  { id: 'ai', label: 'AI Assistant' },
  { id: 'support', label: 'WhatsApp / Calls / Care' },
  { id: 'admin', label: 'Admin Actions' },
];

export default function LiveActivityMonitor({ onUnreadChange, onToast }) {
  const [activities, setActivities] = useState([]);
  const [stats, setStats] = useState({});
  const [actorFilter, setActorFilter] = useState('all');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [liveOn, setLiveOn] = useState(true);
  const [loading, setLoading] = useState(true);

  async function loadFeed(silent = false) {
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ actor_type: actorFilter, category });
      if (search.trim()) qs.set('search', search.trim());
      const res = await adminFetch(`/api/admin/activity/feed?${qs.toString()}`);
      setActivities(res.activities || []);
      setStats(res.stats || {});
      if (onUnreadChange) onUnreadChange(Number(res.stats?.unreadCount || 0));
    } catch (err) {
      if (!silent) onToast(err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    loadFeed(false);
  }, [actorFilter, category]);

  useEffect(() => {
    if (!liveOn) return;
    const t = setInterval(() => loadFeed(true), 5000);
    return () => clearInterval(t);
  }, [liveOn, actorFilter, category, search]);

  async function handleMarkAllRead() {
    try {
      await adminFetch('/api/admin/activity/mark-read', { method: 'POST', body: JSON.stringify({}) });
      onToast('All live activity notifications marked as read.');
      loadFeed(true);
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleExportCsv() {
    try {
      const res = await fetch('/api/admin/activity/export.csv', {
        headers: { Authorization: `Bearer ${getAdminToken()}` },
      });
      if (!res.ok) throw new Error('Could not export activity log.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `UPS-Market-User-Activity-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast(err.message);
    }
  }

  function badgeClass(cat) {
    if (cat === 'payment') return 'badge-green';
    if (cat === 'order') return 'badge-blue';
    if (cat === 'admin') return 'badge-red';
    if (cat === 'support' || cat === 'ai') return 'badge-gold';
    return 'badge-gray';
  }

  return (
    <div>
      <div className="panel-card" style={{ borderTop: '4px solid #9e1b4d' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ color: 'var(--ups-black)', margin: 0 }}>
              <Activity size={18} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
              REAL-TIME USER &amp; CUSTOMER ACTIVITY MONITOR
            </h3>
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
              Every single action by customers, guests &amp; administrators streams here live (auto-refreshes every 5 seconds)
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className={`btn btn-sm ${liveOn ? 'btn-primary' : 'btn-outline'}`} onClick={() => setLiveOn((v) => !v)}>
              {liveOn ? <><Pause size={13} /> Live Feed ON</> : <><Play size={13} /> Paused</>}
            </button>
            <button type="button" className="btn btn-gold btn-sm" onClick={handleMarkAllRead}>
              <CheckCheck size={14} /> Mark All Read ({stats.unreadCount || 0})
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportCsv}>
              <Download size={14} /> Export CSV
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => loadFeed(false)}>
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card" style={{ borderLeft: '4px solid #b91c1c' }}>
            <div className="kpi-label">New Unread Events</div>
            <div className="kpi-value" style={{ color: '#b91c1c' }}>
              <Bell size={18} style={{ display: 'inline', marginRight: 5 }} /> {stats.unreadCount || 0}
            </div>
            <div className="kpi-sub">Click Mark All Read once reviewed</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #164785' }}>
            <div className="kpi-label">Customer &amp; Guest Actions Today</div>
            <div className="kpi-value">{stats.todayCustomerActions || 0}</div>
            <div className="kpi-sub">Views, searches, cart, orders, AI &amp; calls</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #15803d' }}>
            <div className="kpi-label">Orders &amp; Payments Today</div>
            <div className="kpi-value" style={{ color: '#15803d' }}>{stats.todayOrdersAndPayments || 0}</div>
            <div className="kpi-sub">Includes receipts &amp; proof uploads</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #9e1b4d' }}>
            <div className="kpi-label">Admin Actions Today</div>
            <div className="kpi-value">{stats.todayAdminActions || 0}</div>
            <div className="kpi-sub">Full administrator accountability audit</div>
          </div>
        </div>
      </div>

      {/* FILTERS */}
      <div className="panel-card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="input"
          style={{ maxWidth: 250 }}
          placeholder="Search customer, product, IP, action..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && loadFeed(false)}
        />
        <select className="select" style={{ width: 'auto' }} value={actorFilter} onChange={(e) => setActorFilter(e.target.value)}>
          <option value="all">All Users (Customers + Admins)</option>
          <option value="customers_all">Customers &amp; Guests Only</option>
          <option value="customer">Registered Customers Only</option>
          <option value="guest">Guest Visitors Only</option>
          <option value="admin">Administrators Only</option>
        </select>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-sm ${category === c.id ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setCategory(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* LIVE FEED TABLE */}
      <div className="panel-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>User / Customer</th>
                <th>Action</th>
                <th>What They Did</th>
                <th>Device &amp; IP</th>
              </tr>
            </thead>
            <tbody>
              {loading && activities.length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: 'center', padding: 28 }}>Loading live user activity...</td></tr>
              ) : activities.length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: 'center', padding: 28, color: 'var(--ink-muted)' }}>No activity recorded for this filter yet.</td></tr>
              ) : (
                activities.map((a) => (
                  <tr key={a.id} style={{ background: Number(a.is_read) === 0 ? '#fffbeb' : undefined }}>
                    <td style={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>
                      {Number(a.is_read) === 0 && <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#dc2626', marginRight: 5 }} />}
                      {formatDateTime(a.created_at)}
                    </td>
                    <td style={{ fontSize: '0.8rem' }}>
                      <strong>{a.actor_name}</strong>
                      <div>
                        <span className={`status-badge ${a.actor_type === 'admin' ? 'badge-red' : a.actor_type === 'customer' ? 'badge-green' : 'badge-gray'}`}>
                          {a.actor_role || a.actor_type}
                        </span>{' '}
                        <span style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>{a.actor_contact}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`status-badge ${badgeClass(a.action_category)}`}>{a.action_type}</span>
                    </td>
                    <td style={{ fontSize: '0.82rem', maxWidth: 420 }}>{a.summary}</td>
                    <td style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>
                      <div>{a.device_info}</div>
                      <code>{a.ip_address || '—'}</code>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
