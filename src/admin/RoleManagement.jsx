import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, ShieldCheck, Trash2, UserCheck, UserX } from 'lucide-react';
import { adminFetch, formatDateTime } from '../utils/api';

const ROLE_OPTIONS = [
  { id: 'super_admin', label: 'Super Administrator', scope: 'Full access to ALL modules, Admin Roles, Password Reset & System Settings' },
  { id: 'system_admin', label: 'System Administrator', scope: 'Same full access to ALL system interfaces as Super Administrator' },
  { id: 'media_admin', label: 'Media Administrator', scope: 'ONLY Adverts & Auto-Animation (HD), News & Announcements, Products & Price Tags, Delete Out-of-Stock' },
  { id: 'financial_admin', label: 'Financial Administrator', scope: 'ONLY Automated Financial Management, Daily/Quarterly/Annual Profit, Stock Value, Receipts & Reports to Sales Manager' },
  { id: 'security_admin', label: 'Security Analyst Administrator', scope: 'ONLY Cybersecurity Center (IDS, DDoS, Virus Scan, IP Firewall, Active Sessions & Restore Vault)' },
  { id: 'customer_care_admin', label: 'Customer Care Administrator', scope: 'ONLY MTN-Style Customer Care & Complaints Resolution Desk' },
];

export default function RoleManagement({ currentAdmin, onToast }) {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'media_admin',
    password: '',
  });
  const [creating, setCreating] = useState(false);

  async function loadAdmins() {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/users/admins');
      setAdmins(res.admins || []);
    } catch (err) {
      onToast(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAdmins();
  }, []);

  async function handleCreateAdmin(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await adminFetch('/api/admin/users/admins', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      onToast(res.message);
      setForm({ name: '', email: '', phone: '', role: 'media_admin', password: '' });
      loadAdmins();
    } catch (err) {
      onToast(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleChangeRole(adm, nextRole) {
    try {
      const res = await adminFetch(`/api/admin/users/admins/${adm.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      onToast(res.message);
      loadAdmins();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleToggleActive(adm) {
    try {
      const res = await adminFetch(`/api/admin/users/admins/${adm.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: Number(adm.active ?? 1) === 0 }),
      });
      onToast(res.message);
      loadAdmins();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleResetPassword(adm) {
    const newPassword = window.prompt(`Enter a new password (min 6 chars) for ${adm.name} (${adm.email}):`);
    if (!newPassword) return;
    if (newPassword.length < 6) {
      onToast('Password must be at least 6 characters.');
      return;
    }
    try {
      const res = await adminFetch(`/api/admin/users/admins/${adm.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      onToast(res.message);
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleDeleteAdmin(adm) {
    if (!window.confirm(`Permanently delete admin account ${adm.email}?`)) return;
    try {
      const res = await adminFetch(`/api/admin/users/admins/${adm.id}`, { method: 'DELETE' });
      onToast(res.message);
      loadAdmins();
    } catch (err) {
      onToast(err.message);
    }
  }

  return (
    <div>
      {/* Create New Role-Based Admin */}
      <form onSubmit={handleCreateAdmin} className="panel-card" style={{ borderTop: '4px solid #9e1b4d' }}>
        <h3 style={{ color: 'var(--ups-black)', marginBottom: 6 }}>
          <ShieldCheck size={18} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
          Create Administrator Account &amp; Assign Role
        </h3>
        <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginBottom: 14 }}>
          Each administrator can ONLY access the exact interface assigned to their role. Super Admin &amp; System Admin have full rights across all modules.
        </p>
        <div className="form-grid">
          <div className="form-group">
            <label className="form-label">Full Name *</label>
            <input className="input" required placeholder="e.g. Sgt. Grace Akello" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Official Login Email *</label>
            <input className="input" type="email" required placeholder="finance@prisons.go.ug" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Phone Number</label>
            <input className="input" placeholder="0772XXXXXX" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Assigned Admin Role *</label>
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </select>
          </div>
          <div className="form-group full">
            <label className="form-label">Initial Password (min 6 chars) *</label>
            <input className="input" type="password" required minLength={6} placeholder="Set secure initial password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
        </div>
        <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={creating}>
          <Plus size={15} /> {creating ? 'Creating...' : 'Create Role Administrator'}
        </button>
      </form>

      {/* Role Access Matrix */}
      <div className="panel-card">
        <h4 style={{ marginBottom: 10 }}>Role Access Permissions Matrix</h4>
        <div className="form-grid">
          {ROLE_OPTIONS.map((r) => (
            <div key={r.id} style={{ padding: 10, borderRadius: 8, background: '#f8f9fa', border: '1px solid var(--border)' }}>
              <strong style={{ color: '#9e1b4d', fontSize: '0.85rem' }}>{r.label}</strong>
              <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: 3 }}>{r.scope}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Existing Admins Table */}
      <div className="panel-card">
        <h4 style={{ marginBottom: 10 }}>Registered Administrators ({admins.length})</h4>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Admin</th>
                <th>Assigned Role</th>
                <th>Status &amp; Last Login</th>
                <th>Super Admin Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="4" style={{ textAlign: 'center' }}>Loading administrators...</td></tr>
              ) : (
                admins.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.name}</strong> {Number(a.id) === Number(currentAdmin?.id) && <span className="status-badge badge-blue">YOU</span>}
                      <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>{a.email} {a.phone ? `• ${a.phone}` : ''}</div>
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ width: 'auto', padding: '5px 8px' }}
                        value={a.role || 'super_admin'}
                        disabled={Number(a.id) === Number(currentAdmin?.id)}
                        onChange={(e) => handleChangeRole(a, e.target.value)}
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r.id} value={r.id}>{r.label}</option>
                        ))}
                      </select>
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>
                      <span className={`status-badge ${Number(a.active ?? 1) === 1 ? 'badge-green' : 'badge-red'}`}>
                        {Number(a.active ?? 1) === 1 ? 'Active' : 'Suspended'}
                      </span>
                      <div style={{ color: 'var(--ink-muted)', marginTop: 2 }}>
                        Last login: {a.last_login_at ? formatDateTime(a.last_login_at) : 'Never'}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-gold btn-sm" onClick={() => handleResetPassword(a)}>
                          <KeyRound size={12} /> Reset Password
                        </button>
                        {Number(a.id) !== Number(currentAdmin?.id) && (
                          <>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleToggleActive(a)}>
                              {Number(a.active ?? 1) === 1 ? <><UserX size={12} /> Suspend</> : <><UserCheck size={12} /> Activate</>}
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteAdmin(a)}>
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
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
