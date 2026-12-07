import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Cpu,
  Globe,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Wifi,
} from 'lucide-react';
import { adminFetch, formatDateTime, formatUgx } from '../utils/api';

export default function SecurityCenter({ onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [ipToBlock, setIpToBlock] = useState('');
  const [ipReason, setIpReason] = useState('Suspicious intrusion / DDoS activity');
  const [ddosEnabled, setDdosEnabled] = useState(true);
  const [ddosMaxRpm, setDdosMaxRpm] = useState(120);
  const [scanResult, setScanResult] = useState(null);
  const [scanning, setScanning] = useState(false);

  async function loadSecurity() {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/security/overview');
      setData(res);
      setDdosEnabled(Boolean(res.traffic?.ddosEnabled));
      setDdosMaxRpm(Number(res.traffic?.ddosMaxRpm || 120));
    } catch (err) {
      onToast(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSecurity();
  }, []);

  async function handleBlockIp(e, presetIp) {
    if (e) e.preventDefault();
    const target = (presetIp || ipToBlock).trim();
    if (!target) return;
    try {
      const res = await adminFetch('/api/admin/security/block-ip', {
        method: 'POST',
        body: JSON.stringify({ ip_address: target, reason: ipReason }),
      });
      onToast(res.message);
      setIpToBlock('');
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleUnblockIp(id) {
    try {
      const res = await adminFetch(`/api/admin/security/block-ip/${id}`, { method: 'DELETE' });
      onToast(res.message);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleSaveDdos(e) {
    e.preventDefault();
    try {
      const res = await adminFetch('/api/admin/security/ddos', {
        method: 'POST',
        body: JSON.stringify({ enabled: ddosEnabled, max_rpm: ddosMaxRpm }),
      });
      onToast(res.message);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleRunVirusScan() {
    setScanning(true);
    try {
      const res = await adminFetch('/api/admin/security/virus-scan', { method: 'POST' });
      setScanResult(res);
      onToast(`System Virus & Integrity Scan Complete: ${res.status} (${res.filesScanned} files scanned)`);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    } finally {
      setScanning(false);
    }
  }

  async function handleRevokeSession(sid) {
    try {
      const res = await adminFetch(`/api/admin/security/sessions/${encodeURIComponent(sid)}/revoke`, {
        method: 'POST',
      });
      onToast(res.message);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleToggleUser(type, id) {
    try {
      const res = await adminFetch(`/api/admin/security/users/${type}/${id}/toggle-active`, {
        method: 'POST',
      });
      onToast(res.message);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleResolveEvent(id) {
    try {
      await adminFetch(`/api/admin/security/events/${id}/resolve`, { method: 'POST' });
      onToast('Security alert marked resolved.');
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleRestore(archiveId) {
    try {
      const res = await adminFetch(`/api/admin/security/restore/${archiveId}`, { method: 'POST' });
      onToast(res.message);
      loadSecurity();
    } catch (err) {
      onToast(err.message);
    }
  }

  if (loading && !data) {
    return <div className="panel-card">Loading Cybersecurity &amp; Network Defense Center...</div>;
  }

  const s = data?.summary || {};
  const t = data?.traffic || {};

  return (
    <div>
      {/* TOP CYBERSECURITY OVERVIEW BAR */}
      <div className="panel-card" style={{ borderTop: '4px solid #141619' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ color: 'var(--ups-black)', margin: 0 }}>
              <ShieldAlert size={18} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
              CYBERSECURITY OPERATIONS &amp; INTRUSION DEFENSE CENTER (SOC)
            </h3>
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
              Real-time Intrusion Detection (IDS), DDoS Traffic Control, IP Firewall, Virus/Malware Scanner, Session Control &amp; Recovery Vault
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={scanning} onClick={handleRunVirusScan}>
              <Cpu size={14} /> {scanning ? 'Scanning System...' : 'Run Virus & Integrity Scan'}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadSecurity}>
              <RefreshCw size={14} /> Refresh Live Telemetry
            </button>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card" style={{ borderLeft: '4px solid #164785' }}>
            <div className="kpi-label">Live Network Traffic</div>
            <div className="kpi-value">{t.requestsPerMinute || 0} req/min</div>
            <div className="kpi-sub">{t.activeUniqueIps || 0} Active IPs • Limit: {t.ddosMaxRpm || 120}/min</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #b91c1c' }}>
            <div className="kpi-label">Active Security Alerts</div>
            <div className="kpi-value" style={{ color: '#b91c1c' }}>{s.unresolvedAlerts || 0}</div>
            <div className="kpi-sub">{s.criticalAlerts || 0} Critical/High • {t.totalIntrusionBlocks || 0} Intrusions Blocked</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #9e1b4d' }}>
            <div className="kpi-label">Firewall Blocked IPs</div>
            <div className="kpi-value">{s.blockedIpsCount || 0} IPs</div>
            <div className="kpi-sub">{t.totalBlockedRequests || 0} Hostile Requests Dropped</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #15803d' }}>
            <div className="kpi-label">Active Logged-In Users</div>
            <div className="kpi-value">{s.activeSessionsCount || 0} Sessions</div>
            <div className="kpi-sub">Server RAM: {s.memoryMb || 0} MB • Uptime: {Math.floor((s.uptimeSec || 0) / 60)}m</div>
          </div>
        </div>
      </div>

      {/* VIRUS SCAN & SYSTEM TROUBLESHOOTING RESULT */}
      {scanResult && (
        <div className={`alert ${scanResult.threats?.length === 0 ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <strong>
              <ShieldCheck size={16} style={{ display: 'inline', marginRight: 6 }} />
              System Malware &amp; MySQL Diagnostic: {scanResult.status} — {scanResult.filesScanned} files scanned, {scanResult.threats?.length || 0} threats found
            </strong>
            <span style={{ fontSize: '0.76rem' }}>{formatDateTime(scanResult.timestamp)}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {(scanResult.dbChecks || []).map((c) => (
              <span key={c.table} className="status-badge badge-green">
                {c.table}: {c.rows} rows (OK)
              </span>
            ))}
          </div>
        </div>
      )}

      {/* DDOS TRAFFIC CONTROL + IP ADDRESS FIREWALL */}
      <div className="form-grid" style={{ marginBottom: 18 }}>
        <form onSubmit={handleSaveDdos} className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
            <Wifi size={15} style={{ display: 'inline', marginRight: 6, color: '#164785' }} />
            DDoS Protection &amp; Network Traffic Control
          </h4>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">DDoS Rate-Limit Shield</label>
              <select className="select" value={String(ddosEnabled)} onChange={(e) => setDdosEnabled(e.target.value === 'true')}>
                <option value="true">ENABLED (Active DDoS Mitigation)</option>
                <option value="false">DISABLED (Monitor Only)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Max Requests / Minute per IP</label>
              <input className="input" type="number" min="20" max="2000" value={ddosMaxRpm} onChange={(e) => setDdosMaxRpm(Number(e.target.value))} />
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 10 }}>
            <Activity size={14} /> Apply Traffic Policy
          </button>

          {(t.topClients || []).length > 0 && (
            <div style={{ marginTop: 14 }}>
              <strong style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>LIVE ACTIVE IP TRAFFIC (LAST 60s)</strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                {t.topClients.slice(0, 6).map((c) => (
                  <div key={c.ip} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', padding: '5px 8px', background: '#f8f9fa', borderRadius: 6 }}>
                    <code>{c.ip}</code>
                    <span><strong>{c.requestsLastMin}</strong> req/min</span>
                    {!c.blocked && c.ip !== '127.0.0.1' && c.ip !== '::1' && (
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => handleBlockIp(null, c.ip)}>
                        <Ban size={12} /> Block
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
            <Globe size={15} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
            IP Address Firewall Control
          </h4>
          <form onSubmit={handleBlockIp} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <input className="input" style={{ flex: 1, minWidth: 140 }} placeholder="IP Address (e.g. 41.210.x.x)" value={ipToBlock} onChange={(e) => setIpToBlock(e.target.value)} required />
            <input className="input" style={{ flex: 1, minWidth: 140 }} placeholder="Reason for blocking" value={ipReason} onChange={(e) => setIpReason(e.target.value)} />
            <button type="submit" className="btn btn-danger btn-sm"><Ban size={13} /> Block IP</button>
          </form>
          <div className="table-wrap" style={{ maxHeight: 210, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Blocked IP</th>
                  <th>Reason &amp; By</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.blockedIps || []).length === 0 ? (
                  <tr><td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No IPs currently blocked.</td></tr>
                ) : (
                  data.blockedIps.map((b) => (
                    <tr key={b.id}>
                      <td><code>{b.ip_address}</code></td>
                      <td style={{ fontSize: '0.78rem' }}>
                        {b.reason}
                        <div style={{ color: 'var(--ink-muted)' }}>By {b.blocked_by}</div>
                      </td>
                      <td>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => handleUnblockIp(b.id)}>Unblock</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* INTRUSION DETECTION (IDS) & PAYMENT TECHNICAL FAILURE ALERTS */}
      <div className="panel-card">
        <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
          <AlertTriangle size={15} style={{ display: 'inline', marginRight: 6, color: '#b91c1c' }} />
          Intrusion Detection (IDS), Security Audit &amp; Payment Technical Alerts
        </h4>
        <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time &amp; Severity</th>
                <th>Event Type</th>
                <th>IP / User</th>
                <th>Details</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.events || []).length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>System secure — no security events recorded yet.</td></tr>
              ) : (
                data.events.map((ev) => (
                  <tr key={ev.id}>
                    <td style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
                      <span className={`status-badge ${ev.severity === 'critical' || ev.severity === 'high' ? 'badge-red' : ev.severity === 'medium' ? 'badge-gold' : 'badge-green'}`}>
                        {String(ev.severity).toUpperCase()}
                      </span>
                      <div>{formatDateTime(ev.created_at)}</div>
                    </td>
                    <td><strong>{ev.event_type}</strong></td>
                    <td style={{ fontSize: '0.76rem' }}>
                      <div><code>{ev.ip_address || '—'}</code></div>
                      <div>{ev.user_identifier || ''}</div>
                    </td>
                    <td style={{ fontSize: '0.78rem', maxWidth: 340 }}>{ev.details}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {!ev.resolved ? (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => handleResolveEvent(ev.id)}>
                            <CheckCircle2 size={12} /> Resolve
                          </button>
                        ) : (
                          <span className="status-badge badge-green">Resolved</span>
                        )}
                        {ev.ip_address && ev.ip_address !== '127.0.0.1' && (
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => handleBlockIp(null, ev.ip_address)}>
                            Block IP
                          </button>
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

      {/* ACTIVE LOGGED-IN SESSIONS & ACCESS CONTROL */}
      <div className="panel-card">
        <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
          <Lock size={15} style={{ display: 'inline', marginRight: 6, color: '#164785' }} />
          Live Logged-In Users &amp; Session Control (Admins &amp; Customers)
        </h4>
        <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>User &amp; Role</th>
                <th>IP Address</th>
                <th>Last Active</th>
                <th>Status</th>
                <th>Control</th>
              </tr>
            </thead>
            <tbody>
              {(data?.sessions || []).length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No tracked sessions yet.</td></tr>
              ) : (
                data.sessions.map((sess) => (
                  <tr key={sess.id}>
                    <td>
                      <strong>{sess.user_name}</strong> ({sess.user_email})
                      <div><span className="status-badge badge-blue">{sess.user_type.toUpperCase()} • {sess.user_role}</span></div>
                    </td>
                    <td><code>{sess.ip_address || '—'}</code></td>
                    <td style={{ fontSize: '0.76rem' }}>{formatDateTime(sess.last_seen_at)}</td>
                    <td>
                      <span className={`status-badge ${sess.revoked ? 'badge-red' : 'badge-green'}`}>
                        {sess.revoked ? 'TERMINATED' : 'ONLINE'}
                      </span>
                    </td>
                    <td>
                      {!sess.revoked && (
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => handleRevokeSession(sess.session_id)}>
                          <LogOut size={12} /> Force Logout
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ACCESS CONTROL (SUSPEND / REACTIVATE CUSTOMERS) + RECOVERY VAULT */}
      <div className="form-grid">
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>Customer Account Security Control</h4>
          <div className="table-wrap" style={{ maxHeight: 250, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.customers || []).map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontSize: '0.8rem' }}>
                      <strong>{c.full_name}</strong>
                      <div>{c.phone}</div>
                    </td>
                    <td>
                      <span className={`status-badge ${Number(c.active ?? 1) === 1 ? 'badge-green' : 'badge-red'}`}>
                        {Number(c.active ?? 1) === 1 ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleToggleUser('customer', c.id)}>
                        {Number(c.active ?? 1) === 1 ? <><UserX size={12} /> Suspend</> : <><UserCheck size={12} /> Activate</>}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
            <Trash2 size={15} style={{ display: 'inline', marginRight: 6 }} />
            Deleted Data Recovery Vault (Restore Tool)
          </h4>
          <div className="table-wrap" style={{ maxHeight: 250, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Deleted By</th>
                  <th>Restore</th>
                </tr>
              </thead>
              <tbody>
                {(data?.archive || []).length === 0 ? (
                  <tr><td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No deleted records in recovery vault.</td></tr>
                ) : (
                  data.archive.map((a) => (
                    <tr key={a.id}>
                      <td style={{ fontSize: '0.8rem' }}>
                        <span className="status-badge badge-gold">{a.entity_type}</span>{' '}
                        <strong>{a.label}</strong>
                      </td>
                      <td style={{ fontSize: '0.75rem' }}>
                        {a.deleted_by}
                        <div>{formatDateTime(a.created_at)}</div>
                      </td>
                      <td>
                        {a.restored ? (
                          <span className="status-badge badge-green">Restored</span>
                        ) : (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => handleRestore(a.id)}>
                            <RotateCcw size={12} /> Restore
                          </button>
                        )}
                      </td>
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
