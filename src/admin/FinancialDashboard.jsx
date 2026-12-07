import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { adminFetch, formatDateTime, formatUgx, getAdminToken } from '../utils/api';

const PERIODS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly (7 Days)' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'annual', label: 'Annual' },
  { id: 'all', label: 'All-Time' },
];

export default function FinancialDashboard({ onToast }) {
  const [period, setPeriod] = useState('daily');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  // Receipt Verification Tool
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyResult, setVerifyResult] = useState(null);
  const [verifyErr, setVerifyErr] = useState('');

  // Submit Report to Sales Manager
  const [reportPeriod, setReportPeriod] = useState('daily');
  const [reportNotes, setReportNotes] = useState('');
  const [submittedTo, setSubmittedTo] = useState('Sales Manager');
  const [submittingRpt, setSubmittingRpt] = useState(false);

  async function handleSubmitSalesReport(e) {
    e.preventDefault();
    setSubmittingRpt(true);
    try {
      const res = await adminFetch('/api/admin/finance/reports/submit', {
        method: 'POST',
        body: JSON.stringify({
          period: reportPeriod,
          date: selectedDate,
          submitted_to: submittedTo,
          notes: reportNotes,
        }),
      });
      onToast(res.message);
      setReportNotes('');
      loadAnalytics();
    } catch (err) {
      onToast(err.message);
    } finally {
      setSubmittingRpt(false);
    }
  }

  async function loadAnalytics(overrides = {}) {
    setLoading(true);
    try {
      const p = overrides.period ?? period;
      const d = overrides.date ?? selectedDate;
      const s = overrides.search ?? search;
      const st = overrides.status ?? statusFilter;
      const m = overrides.method ?? methodFilter;

      const qs = new URLSearchParams({ period: p, date: d, status: st, method: m });
      if (s.trim()) qs.set('search', s.trim());

      const res = await adminFetch(`/api/admin/finance/analytics?${qs.toString()}`);
      setData(res);
    } catch (err) {
      onToast(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAnalytics();
  }, [period, selectedDate, statusFilter, methodFilter]);

  async function downloadProtectedFile(endpoint, fallbackName) {
    try {
      const token = getAdminToken();
      const qs = new URLSearchParams({
        period,
        date: selectedDate,
        status: statusFilter,
        method: methodFilter,
      });
      if (search.trim()) qs.set('search', search.trim());

      const res = await fetch(`${endpoint}?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Could not download financial report.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      a.click();
      URL.revokeObjectURL(url);
      onToast(`Downloaded ${fallbackName}`);
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleVerifyReceipt(e) {
    e.preventDefault();
    setVerifyErr('');
    setVerifyResult(null);
    if (!verifyCode.trim()) return;
    try {
      const res = await fetch(`/api/payments/receipt/${encodeURIComponent(verifyCode.trim())}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Receipt not found');
      setVerifyResult(json.receipt);
    } catch (err) {
      setVerifyErr(err.message);
    }
  }

  async function handleQuickVerifyOrder(orderId, orderRef) {
    if (!window.confirm(`Verify payment for ${orderRef}, generate official PDF Receipt & update Daily Sales?`)) return;
    try {
      const res = await adminFetch(`/api/admin/orders/${orderId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ admin_notes: 'Verified via Financial Dashboard' }),
      });
      onToast(res.message);
      loadAnalytics();
    } catch (err) {
      onToast(err.message);
    }
  }

  async function handleRefund(row) {
    const reason = window.prompt(`Enter refund reason for Order ${row.order_reference} (${formatUgx(row.amount_ugx)}):`, 'Customer requested refund');
    if (!reason) return;
    try {
      const res = await adminFetch(`/api/admin/orders/${row.order_id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ amount_ugx: row.amount_ugx, reason }),
      });
      onToast(res.message);
      loadAnalytics();
    } catch (err) {
      onToast(err.message);
    }
  }

  const byMethod = data?.byMethod || {};
  const methodRows = [
    { key: 'mtn_momo', label: 'MTN MoMo', amount: Number(byMethod.mtn_momo || 0), color: '#d97706' },
    { key: 'airtel_money', label: 'Airtel Money', amount: Number(byMethod.airtel_money || 0), color: '#dc2626' },
    { key: 'card', label: 'Visa / Mastercard', amount: Number(byMethod.card || 0), color: '#7c3aed' },
    { key: 'bank_transfer', label: 'Bank Transfer', amount: Number(byMethod.bank_transfer || 0), color: '#164785' },
    { key: 'cash_on_delivery', label: 'Cash / Pay on Delivery', amount: Number(byMethod.cash_on_delivery || 0), color: '#15803d' },
  ];
  const maxMethodVal = Math.max(1, ...methodRows.map((m) => m.amount));
  const totalMethodVal = methodRows.reduce((s, m) => s + m.amount, 0) || 1;

  return (
    <div style={{ marginBottom: 24 }}>
      {/* TODAY'S DAILY SALES OVERVIEW BANNER */}
      <div className="panel-card" style={{ borderTop: '4px solid #9e1b4d' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h3 style={{ color: 'var(--ups-black)', margin: 0 }}>
              AUTOMATED DAILY SALES &amp; PAYMENT GATEWAY OVERVIEW
            </h3>
            <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginTop: 2 }}>
              Auto-updated on every verified payment • <strong>Collected revenue ONLY</strong> (pending &amp; failed payments are strictly excluded)
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => downloadProtectedFile('/api/admin/finance/report.pdf', `UPS-Financial-Report-${period}-${selectedDate}.pdf`)}
            >
              <Download size={14} /> Download PDF Report
            </button>
            <button
              type="button"
              className="btn btn-gold btn-sm"
              onClick={() => downloadProtectedFile('/api/admin/finance/export.csv', `UPS-Sales-Report-${period}-${selectedDate}.csv`)}
            >
              <FileSpreadsheet size={14} /> Download Excel / CSV
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
              <Printer size={14} /> Print
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => loadAnalytics()}>
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* Period Switcher */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }} className="no-print">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm ${period === p.id ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
          {period === 'daily' && (
            <input
              type="date"
              className="input"
              style={{ width: 'auto', padding: '5px 10px' }}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
          )}
        </div>

        {/* TODAY SNAPSHOT + SELECTED PERIOD KPI GRID */}
        <div className="kpi-grid">
          <div className="kpi-card" style={{ borderLeft: '4px solid #15803d' }}>
            <div className="kpi-label">Today&apos;s Verified Sales</div>
            <div className="kpi-value" style={{ color: '#15803d' }}>
              {formatUgx(data?.today?.salesUgx)}
            </div>
            <div className="kpi-sub">
              {data?.today?.ordersPaid || 0} Paid • {data?.today?.receiptsGenerated || 0} Receipts Today
            </div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #9e1b4d' }}>
            <div className="kpi-label">{data?.periodTitle || 'Selected Period'} Collected</div>
            <div className="kpi-value" style={{ color: '#9e1b4d' }}>
              {formatUgx(data?.summary?.revenueCollected)}
            </div>
            <div className="kpi-sub">
              Net after Refunds: <strong>{formatUgx(data?.summary?.netCollectedRevenue)}</strong>
            </div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #164785' }}>
            <div className="kpi-label">Orders Paid &amp; Receipts</div>
            <div className="kpi-value">{data?.summary?.ordersPaid || 0} Paid</div>
            <div className="kpi-sub">{data?.summary?.receiptsGenerated || 0} Official PDF Receipts Issued</div>
          </div>
          <div className="kpi-card" style={{ borderLeft: '4px solid #d97706' }}>
            <div className="kpi-label">Pending / Failed (Excluded)</div>
            <div className="kpi-value" style={{ color: '#b45309' }}>
              {data?.summary?.pendingPayments || 0} Pending / {data?.summary?.failedPayments || 0} Failed
            </div>
            <div className="kpi-sub">
              Refunds: {formatUgx(data?.summary?.totalRefunds)} ({data?.summary?.cancelledOrders || 0} Cancelled)
            </div>
          </div>
        </div>
      </div>

      {/* PAYMENT FAILURE ALERTS: TECHNICAL (ACTION REQUIRED) vs INSUFFICIENT FUNDS (IGNORED) */}
      {(data?.failedPayments || []).length > 0 && (
        <div className="panel-card" style={{ borderLeft: '4px solid #b91c1c' }}>
          <h4 style={{ color: '#b91c1c', marginBottom: 8 }}>
            <AlertTriangle size={16} style={{ display: 'inline', marginRight: 6 }} />
            Payment Failure Intelligence (Technical Errors vs Insufficient Funds)
          </h4>
          <p style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginBottom: 10 }}>
            <strong>Technical failures</strong> require Admin action to offer another payment option. <strong>Insufficient funds</strong> failures notify the customer via SMS and are automatically marked <em>Ignore</em>.
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order &amp; Phone</th>
                  <th>Amount</th>
                  <th>Category</th>
                  <th>Failure Reason</th>
                  <th>Admin Action</th>
                </tr>
              </thead>
              <tbody>
                {data.failedPayments.slice(0, 12).map((fp) => (
                  <tr key={fp.id}>
                    <td style={{ fontSize: '0.8rem' }}>
                      <strong>{fp.order_reference}</strong>
                      <div>{fp.payer_phone} ({fp.payment_method})</div>
                    </td>
                    <td><strong>{formatUgx(fp.amount_ugx)}</strong></td>
                    <td>
                      <span className={`status-badge ${fp.admin_action_required ? 'badge-red' : 'badge-gray'}`}>
                        {String(fp.failure_category || 'failed').replace('_', ' ').toUpperCase()}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.78rem' }}>{fp.failure_reason}</td>
                    <td>
                      {fp.admin_action_required ? (
                        <span className="status-badge badge-red">ACTION: Contact &amp; Offer Alt Payment</span>
                      ) : (
                        <span className="status-badge badge-gray">IGNORE (Insufficient Funds / Cancelled)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AUTOMATED PROFIT ANALYSIS ENGINE (DAILY / WEEKLY / MONTHLY / QUARTERLY / ANNUAL) */}
      {data?.profitAnalysis && (
        <div className="panel-card" style={{ borderTop: '3px solid #15803d' }}>
          <h4 style={{ color: '#15803d', marginBottom: 10 }}>
            <TrendingUp size={16} style={{ display: 'inline', marginRight: 6 }} />
            Automated Profit &amp; Capital Analysis (Daily, Weekly, Monthly, Quarterly &amp; Annual)
          </h4>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Paid Orders</th>
                  <th>Verified Sales</th>
                  <th>Capital Cost (COGS)</th>
                  <th>Gross Profit</th>
                  <th>Expenditures</th>
                  <th>Net Profit</th>
                  <th>Margin</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Daily (Today)', data.profitAnalysis.daily],
                  ['Weekly (7 Days)', data.profitAnalysis.weekly],
                  ['Monthly (This Month)', data.profitAnalysis.monthly],
                  ['Quarterly (This Quarter)', data.profitAnalysis.quarterly],
                  ['Annual (This Year)', data.profitAnalysis.annual],
                ].map(([label, row]) => (
                  <tr key={label}>
                    <td><strong>{label}</strong></td>
                    <td>{row?.ordersPaid || 0}</td>
                    <td><strong>{formatUgx(row?.revenueUgx)}</strong></td>
                    <td>{formatUgx(row?.capitalCostUgx)}</td>
                    <td style={{ color: '#164785', fontWeight: 700 }}>{formatUgx(row?.grossProfitUgx)}</td>
                    <td style={{ color: '#b91c1c' }}>{formatUgx(row?.expensesUgx)}</td>
                    <td>
                      <strong style={{ color: Number(row?.netProfitUgx || 0) >= 0 ? '#15803d' : '#b91c1c' }}>
                        {formatUgx(row?.netProfitUgx)}
                      </strong>
                    </td>
                    <td><span className="status-badge badge-blue">{row?.marginPct || 0}%</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AVAILABLE STOCK INVENTORY & CAPITAL VALUATION */}
      {data?.stockValuation && (
        <div className="panel-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <h4 style={{ color: 'var(--ups-black)', margin: 0 }}>
              <Package size={16} style={{ display: 'inline', marginRight: 6, color: '#9e1b4d' }} />
              Available Stock Valuation &amp; Published Product Capital List
            </h4>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="status-badge badge-blue">Units in Stock: {data.stockValuation.totalUnitsInStock}</span>
              <span className="status-badge badge-gold">Capital on Stock: {formatUgx(data.stockValuation.totalCapitalValueUgx)}</span>
              <span className="status-badge badge-green">Retail Stock Value: {formatUgx(data.stockValuation.totalRetailValueUgx)}</span>
            </div>
          </div>
          <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product &amp; SKU</th>
                  <th>Stock Qty</th>
                  <th>Unit Capital</th>
                  <th>Unit Price</th>
                  <th>Unit Profit</th>
                  <th>Total Stock Capital</th>
                  <th>Total Stock Value</th>
                </tr>
              </thead>
              <tbody>
                {(data.stockValuation.items || []).map((st) => (
                  <tr key={st.id}>
                    <td>
                      <strong>{st.name}</strong>
                      <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>{st.sku} • {st.category}</div>
                    </td>
                    <td>
                      <span className={`status-badge ${st.stock_qty <= 0 ? 'badge-red' : st.stock_qty <= 10 ? 'badge-gold' : 'badge-green'}`}>
                        {st.stock_qty}
                      </span>
                    </td>
                    <td>{formatUgx(st.capital_cost_ugx)}</td>
                    <td><strong>{formatUgx(st.price_ugx)}</strong></td>
                    <td style={{ color: '#15803d', fontWeight: 700 }}>{formatUgx(st.unit_profit_ugx)}</td>
                    <td>{formatUgx(st.total_capital_value_ugx)}</td>
                    <td><strong>{formatUgx(st.total_retail_value_ugx)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ALL PURCHASED ITEMS LIST + SUBMIT REPORT TO SALES MANAGER */}
      <div className="form-grid" style={{ marginBottom: 18 }}>
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ marginBottom: 10 }}>All Verified Purchased Items ({data?.purchasedItems?.length || 0})</h4>
          <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date &amp; Receipt</th>
                  <th>Item &amp; Qty</th>
                  <th>Sale / Profit</th>
                </tr>
              </thead>
              <tbody>
                {(data?.purchasedItems || []).length === 0 ? (
                  <tr><td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No verified purchased items in this period.</td></tr>
                ) : (
                  data.purchasedItems.slice(0, 25).map((it, idx) => (
                    <tr key={idx}>
                      <td style={{ fontSize: '0.75rem' }}>
                        <strong>{it.receipt_number}</strong>
                        <div>{it.date} • {it.customer_name}</div>
                      </td>
                      <td style={{ fontSize: '0.78rem' }}>
                        <strong>{it.quantity} × {it.product_name}</strong>
                        <div style={{ color: 'var(--ink-muted)' }}>{it.payment_method}</div>
                      </td>
                      <td style={{ fontSize: '0.78rem' }}>
                        <strong>{formatUgx(it.line_total_ugx)}</strong>
                        <div style={{ color: '#15803d' }}>Profit: {formatUgx(it.line_profit_ugx)}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* SUBMIT OFFICIAL REPORT TO SALES MANAGER */}
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: '#9e1b4d', marginBottom: 8 }}>
            <Send size={15} style={{ display: 'inline', marginRight: 6 }} />
            Submit Financial Report to Sales Manager
          </h4>
          <form onSubmit={handleSubmitSalesReport} style={{ marginBottom: 12 }}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Report Period</label>
                <select className="select" value={reportPeriod} onChange={(e) => setReportPeriod(e.target.value)}>
                  <option value="daily">Daily Financial Report</option>
                  <option value="weekly">Weekly Financial Report</option>
                  <option value="monthly">Monthly Financial Report</option>
                  <option value="quarterly">Quarterly Financial Report</option>
                  <option value="annual">Annual Financial Report</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Submit To</label>
                <input className="input" value={submittedTo} onChange={(e) => setSubmittedTo(e.target.value)} />
              </div>
              <div className="form-group full">
                <label className="form-label">Executive Notes / Remarks</label>
                <input className="input" placeholder="Summary notes for Sales Manager..." value={reportNotes} onChange={(e) => setReportNotes(e.target.value)} />
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 10 }} disabled={submittingRpt}>
              <Send size={13} /> {submittingRpt ? 'Submitting...' : 'Submit Signed Report to Sales Manager'}
            </button>
          </form>

          <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 6 }}>Recent Submitted Reports ({data?.submittedReports?.length || 0})</div>
          <div style={{ maxHeight: 140, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(data?.submittedReports || []).slice(0, 6).map((rp) => (
              <div key={rp.id} style={{ padding: '6px 10px', background: '#f8f9fa', borderRadius: 6, fontSize: '0.75rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <div>
                  <strong>{rp.report_code}</strong> ({rp.period_label}) — Sales: <strong>{formatUgx(rp.total_revenue_ugx)}</strong> | Profit: <strong style={{ color: '#15803d' }}>{formatUgx(rp.net_profit_ugx)}</strong>
                </div>
                <span className={`status-badge ${rp.status === 'approved' ? 'badge-green' : 'badge-gold'}`}>{rp.status.toUpperCase()}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* SALES BY PAYMENT METHOD + RECEIPT VERIFICATION */}
      <div className="form-grid" style={{ marginBottom: 18 }}>
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 12 }}>
            Sales by Payment Method ({data?.periodTitle || 'Period'})
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {methodRows.map((m) => {
              const pct = Math.round((m.amount / maxMethodVal) * 100);
              const share = Math.round((m.amount / totalMethodVal) * 100);
              return (
                <div key={m.key}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: 4 }}>
                    <strong>{m.label}</strong>
                    <span>
                      <strong>{formatUgx(m.amount)}</strong>{' '}
                      <span style={{ color: 'var(--ink-muted)', fontSize: '0.75rem' }}>({m.amount > 0 ? share : 0}%)</span>
                    </span>
                  </div>
                  <div className="ups-bar-track">
                    <div
                      className="ups-bar-fill"
                      style={{ width: `${m.amount > 0 ? Math.max(4, pct) : 0}%`, background: m.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Receipt Verification & Reprinting Box */}
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>
            <ShieldCheck size={16} style={{ display: 'inline', marginRight: 6, color: '#15803d' }} />
            Receipt Verification &amp; Reprinting
          </h4>
          <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginBottom: 10 }}>
            Enter any Receipt Number (e.g. <code>RCP-2026-000001</code>) or Order Code to verify authenticity and reprint the official PDF receipt.
          </p>
          <form onSubmit={handleVerifyReceipt} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <input
              className="input"
              placeholder="RCP-2026-000001 or UPS-..."
              value={verifyCode}
              onChange={(e) => setVerifyCode(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              <Search size={14} /> Verify
            </button>
          </form>
          {verifyErr && <div className="alert alert-error" style={{ marginBottom: 0, fontSize: '0.8rem' }}>{verifyErr}</div>}
          {verifyResult && (
            <div className="alert alert-success" style={{ marginBottom: 0, fontSize: '0.8rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <div>
                  <strong>VERIFIED PAID: {verifyResult.receipt_number}</strong>
                  <div>
                    {verifyResult.customer_name} • {verifyResult.payment_method} • <strong>{formatUgx(verifyResult.amount_paid_ugx)}</strong>
                  </div>
                  <div style={{ fontSize: '0.74rem' }}>Provider Ref: <code>{verifyResult.provider_ref}</code></div>
                </div>
                <a
                  href={`/api/payments/receipt/${encodeURIComponent(verifyResult.receipt_number)}/pdf`}
                  download={`${verifyResult.receipt_number}.pdf`}
                  className="btn btn-primary btn-sm"
                >
                  <Download size={13} /> Reprint PDF
                </a>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SEARCHABLE AUTOMATED TRANSACTIONS & RECEIPTS TABLE */}
      <div className="panel-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h4 style={{ color: 'var(--ups-black)', margin: 0 }}>
            Searchable Payment Transactions History ({data?.paymentLedger?.length || 0})
          </h4>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} className="no-print">
            <input
              className="input"
              style={{ width: 210, padding: '6px 10px' }}
              placeholder="Order, Receipt, Name, Ref..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAnalytics()}
            />
            <select className="select" style={{ width: 'auto', padding: '6px 10px' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Statuses</option>
              <option value="paid">Paid (Verified)</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
            </select>
            <select className="select" style={{ width: 'auto', padding: '6px 10px' }} value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}>
              <option value="all">All Payment Channels</option>
              <option value="mtn_momo">MTN MoMo</option>
              <option value="airtel_money">Airtel Money</option>
              <option value="card">Visa / Mastercard</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="cash_on_delivery">Cash / POD</option>
            </select>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => loadAnalytics()}>
              Search
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Order &amp; Receipt</th>
                <th>Customer</th>
                <th>Payment Method</th>
                <th>Provider Ref</th>
                <th>Amount</th>
                <th>Status</th>
                <th className="no-print">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: 24 }}>Loading financial analytics...</td>
                </tr>
              ) : (data?.paymentLedger || []).length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: 24, color: 'var(--ink-muted)' }}>
                    No transactions found for this period and filter.
                  </td>
                </tr>
              ) : (
                (data?.paymentLedger || []).map((row) => (
                  <tr key={row.order_id}>
                    <td>
                      <strong>{row.order_reference}</strong>
                      {row.receipt_number && (
                        <div style={{ fontSize: '0.74rem', color: '#15803d', fontWeight: 700 }}>
                          <FileText size={11} style={{ display: 'inline', marginRight: 3 }} />
                          {row.receipt_number}
                        </div>
                      )}
                      <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                        {formatDateTime(row.paid_at || row.created_at)}
                      </div>
                    </td>
                    <td>
                      <strong>{row.customer_name}</strong>
                      <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)' }}>{row.customer_phone}</div>
                    </td>
                    <td>{row.payment_method}</td>
                    <td><code style={{ fontSize: '0.76rem' }}>{row.provider_ref || '—'}</code></td>
                    <td><strong>{formatUgx(row.amount_ugx)}</strong></td>
                    <td>
                      <span
                        className={`status-badge ${
                          row.status === 'paid'
                            ? 'badge-green'
                            : row.status === 'pending'
                            ? 'badge-gold'
                            : 'badge-red'
                        }`}
                      >
                        {row.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="no-print">
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {row.receipt_number && (
                          <a
                            href={`/api/payments/receipt/${encodeURIComponent(row.receipt_number)}/pdf`}
                            download={`${row.receipt_number}.pdf`}
                            className="btn btn-primary btn-sm"
                          >
                            <Download size={12} /> PDF
                          </a>
                        )}
                        {row.status === 'pending' && (
                          <button
                            type="button"
                            className="btn btn-gold btn-sm"
                            onClick={() => handleQuickVerifyOrder(row.order_id, row.order_reference)}
                          >
                            <CheckCircle2 size={12} /> Verify Paid
                          </button>
                        )}
                        {row.status === 'paid' && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleRefund(row)}
                          >
                            <RotateCcw size={12} /> Refund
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

      {/* PRODUCT SALES PERFORMANCE + WEBHOOK AUDIT TRAIL */}
      <div className="form-grid">
        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>Product Sales Performance (Verified Sales)</h4>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Units Sold</th>
                  <th>Verified Revenue</th>
                </tr>
              </thead>
              <tbody>
                {(data?.productPerformance || []).length === 0 ? (
                  <tr>
                    <td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>
                      Verified product sales will rank here automatically.
                    </td>
                  </tr>
                ) : (
                  data.productPerformance.slice(0, 10).map((p, idx) => (
                    <tr key={idx}>
                      <td>
                        <strong>{p.product_name}</strong>
                        <div style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>{p.category}</div>
                      </td>
                      <td><strong>{p.units_sold}</strong></td>
                      <td><strong style={{ color: '#15803d' }}>{formatUgx(p.revenue_ugx)}</strong></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card" style={{ marginBottom: 0 }}>
          <h4 style={{ color: 'var(--ups-black)', marginBottom: 10 }}>Payment Gateway Webhook Audit Trail</h4>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time &amp; Provider</th>
                  <th>Event / Ref</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentWebhooks || []).length === 0 ? (
                  <tr>
                    <td colSpan="3" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>
                      Incoming Flutterwave / Bank / Sandbox payment callbacks log here automatically.
                    </td>
                  </tr>
                ) : (
                  data.recentWebhooks.slice(0, 10).map((w) => (
                    <tr key={w.id}>
                      <td style={{ fontSize: '0.75rem' }}>
                        <strong>{String(w.provider || '').toUpperCase()}</strong>
                        <div>{formatDateTime(w.created_at)}</div>
                      </td>
                      <td style={{ fontSize: '0.75rem' }}>
                        <strong>{w.event_type}</strong>
                        <div><code>{w.provider_ref || '—'}</code></div>
                      </td>
                      <td style={{ fontSize: '0.75rem' }}>
                        <span className={`status-badge ${w.signature_valid ? 'badge-green' : 'badge-red'}`}>
                          {w.processing_note || (w.processed ? 'Processed' : 'Logged')}
                        </span>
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
