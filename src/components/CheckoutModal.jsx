import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  FileText,
  Landmark,
  Loader2,
  LogIn,
  MapPin,
  MessageSquare,
  Printer,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Truck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatUgx, getCustomerToken, setCustomerToken } from '../utils/api';

const PAYMENT_OPTIONS = [
  {
    id: 'MTN Mobile Money (MoMo)',
    label: 'MTN Mobile Money (MoMo)',
    desc: 'Enter your MTN number and approve the instant payment prompt on your phone.',
    icon: Smartphone,
    isMobileMoney: true,
  },
  {
    id: 'Airtel Money',
    label: 'Airtel Money',
    desc: 'Enter your Airtel number and approve the instant payment prompt on your phone.',
    icon: Smartphone,
    isMobileMoney: true,
  },
  {
    id: 'Visa / Mastercard (Flutterwave)',
    label: 'Visa / Mastercard (Debit & Credit Card)',
    desc: 'Pay securely via Flutterwave PCI-DSS card checkout with instant PDF receipt.',
    icon: CreditCard,
    isMobileMoney: false,
  },
  {
    id: 'Bank Transfer (UPS Account)',
    label: 'Bank Transfer (UPS Account)',
    desc: 'Receive official UPS bank details & unique payment reference.',
    icon: Landmark,
    isMobileMoney: false,
  },
  {
    id: 'Cash / Pay on Delivery',
    label: 'Cash / Pay on Delivery (or at Prison Unit)',
    desc: 'Sales Admin verifies your purchase order before dispatch/pickup.',
    icon: CreditCard,
    isMobileMoney: false,
  },
];

const UGANDA_DISTRICTS = [
  'Kampala', 'Wakiso', 'Mukono', 'Jinja', 'Mbale', 'Gulu', 'Lira', 'Mbarara',
  'Masaka', 'Arua', 'Fort Portal / Kabarole', 'Soroti', 'Tororo', 'Hoima',
  'Masindi', 'Kabale', 'Kasese', 'Iganga', 'Luwero', 'Mubende', 'Moroto',
  'Kitgum', 'Apac', 'Kapchorwa', 'Entebbe', 'Bushenyi', 'Ntungamo', 'Other District',
];

export default function CheckoutModal({
  items,
  storeInfo,
  customer,
  onOpenAuth,
  onCustomerCreated,
  onClose,
  onOrderSuccess,
  onToast,
}) {
  const [customerName, setCustomerName] = useState(customer?.full_name || '');
  const [customerPhone, setCustomerPhone] = useState(customer?.phone || '');
  const [momoPhone, setMomoPhone] = useState(customer?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(customer?.email || '');
  const [district, setDistrict] = useState(customer?.default_district || 'Kampala');
  const [deliveryAddress, setDeliveryAddress] = useState(customer?.default_address || '');
  const [prisonUnit, setPrisonUnit] = useState(
    customer?.default_prison_unit ||
      (storeInfo?.prisonUnits?.[0]
        ? `${storeInfo.prisonUnits[0].name} (${storeInfo.prisonUnits[0].district})`
        : 'Luzira Upper / UPS Industries Showroom (Kampala)')
  );
  const [regionFilter, setRegionFilter] = useState('All');
  const [paymentMethod, setPaymentMethod] = useState('MTN Mobile Money (MoMo)');

  // Optional 1-click account creation during checkout
  const [createAccount, setCreateAccount] = useState(false);
  const [accountPassword, setAccountPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdOrder, setCreatedOrder] = useState(null);
  const [smsInfo, setSmsInfo] = useState(null);

  // Automated Payment Gateway state
  const [paymentData, setPaymentData] = useState(null);
  const [gatewayMode, setGatewayMode] = useState('sandbox');
  const [gatewayInstructions, setGatewayInstructions] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [bankDetails, setBankDetails] = useState(null);
  const [verifiedReceipt, setVerifiedReceipt] = useState(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [duplicateNotice, setDuplicateNotice] = useState('');

  // Proof of payment fallback (for manual Bank Transfer verification)
  const [txRef, setTxRef] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [proofFile, setProofFile] = useState(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [proofSubmitted, setProofSubmitted] = useState(false);

  const bulkMinQty = storeInfo?.bulkRules?.minQty || 5;
  const bulkMinUgx = storeInfo?.bulkRules?.minUgx || 1000000;

  const isMobileMoney =
    paymentMethod === 'MTN Mobile Money (MoMo)' || paymentMethod === 'Airtel Money';

  const { subtotal, totalQty, isBulk } = useMemo(() => {
    let sub = 0;
    let qty = 0;
    let prodBulk = false;
    for (const item of items) {
      sub += Number(item.price_ugx) * Number(item.quantity);
      qty += Number(item.quantity);
      if (Number(item.quantity) >= Number(item.bulk_min_qty || bulkMinQty)) {
        prodBulk = true;
      }
    }
    return {
      subtotal: sub,
      totalQty: qty,
      isBulk: prodBulk || qty >= bulkMinQty || sub >= bulkMinUgx,
    };
  }, [items, bulkMinQty, bulkMinUgx]);

  const filteredUnits = useMemo(() => {
    const units = storeInfo?.prisonUnits || [];
    if (regionFilter === 'All') return units;
    return units.filter((u) => u.region === regionFilter);
  }, [storeInfo, regionFilter]);

  // Auto-poll live gateway payment status every 4 seconds while waiting for phone approval
  useEffect(() => {
    if (!paymentData?.id) return;
    if (!['initiated', 'pending_approval'].includes(paymentData.status)) return;

    const timer = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/payments/status/${paymentData.id}`);
        if (res.payment) setPaymentData(res.payment);
        if (res.order) setCreatedOrder(res.order);
        if (res.receipt) {
          setVerifiedReceipt(res.receipt);
          onToast(`Payment verified! Receipt ${res.receipt.receipt_number} generated.`);
        }
      } catch {
        // silent poll retry
      }
    }, 4000);

    return () => clearInterval(timer);
  }, [paymentData?.id, paymentData?.status]);

  async function initiateGatewayForOrder(orderObj, methodOverride, phoneOverride) {
    setError('');
    const init = await apiFetch('/api/payments/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_reference: orderObj.reference_code,
        payment_method: methodOverride || orderObj.payment_method,
        payer_phone: phoneOverride || momoPhone || orderObj.customer_phone,
      }),
    });
    if (init.payment) setPaymentData(init.payment);
    if (init.gatewayMode) setGatewayMode(init.gatewayMode);
    if (init.instructions) setGatewayInstructions(init.instructions);
    if (init.checkoutUrl) setCheckoutUrl(init.checkoutUrl);
    if (init.bankDetails) setBankDetails(init.bankDetails);
    if (init.receipt) setVerifiedReceipt(init.receipt);
    return init;
  }

  async function handlePlaceOrder(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      let activeToken = getCustomerToken();

      if (!customer && createAccount && accountPassword.length >= 6) {
        try {
          const reg = await apiFetch('/api/customer/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              full_name: customerName,
              phone: customerPhone,
              email: customerEmail,
              password: accountPassword,
              default_district: district,
              default_address: deliveryAddress,
              default_prison_unit: prisonUnit,
            }),
          });
          setCustomerToken(reg.token);
          activeToken = reg.token;
          if (onCustomerCreated) onCustomerCreated(reg.customer);
        } catch {
          // continue checkout cleanly
        }
      }

      const headers = { 'Content-Type': 'application/json' };
      if (activeToken) headers.Authorization = `Bearer ${activeToken}`;

      const payload = {
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        district,
        delivery_address: isBulk ? deliveryAddress : '',
        prison_unit: isBulk ? '' : prisonUnit,
        payment_method: paymentMethod,
        items: items.map((i) => ({ product_id: i.id, quantity: i.quantity })),
      };
      const data = await apiFetch('/api/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      setCreatedOrder(data.order);
      setSmsInfo(data.sms);
      onOrderSuccess(data.order);

      // Automatically initiate payment gateway (MTN MoMo prompt / Airtel prompt / Bank ref)
      try {
        await initiateGatewayForOrder(data.order, paymentMethod, momoPhone || customerPhone);
      } catch (payErr) {
        setError(payErr.message);
      }

      onToast(`Order ${data.order.reference_code} placed! Follow the secure payment step.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheckPaymentStatus() {
    if (!paymentData?.id) return;
    setCheckingStatus(true);
    setError('');
    try {
      const res = await apiFetch(`/api/payments/status/${paymentData.id}`);
      if (res.payment) setPaymentData(res.payment);
      if (res.order) setCreatedOrder(res.order);
      if (res.receipt) {
        setVerifiedReceipt(res.receipt);
        onToast(`Payment verified! Official Receipt ${res.receipt.receipt_number} is ready.`);
      } else {
        onToast(`Current payment status: ${res.payment?.status || 'pending'}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setCheckingStatus(false);
    }
  }

  async function handleSandboxOutcome(outcome) {
    if (!paymentData?.id) return;
    setSimulating(true);
    setError('');
    setDuplicateNotice('');
    try {
      const res = await apiFetch('/api/payments/sandbox-simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payment_id: paymentData.id, outcome }),
      });
      if (res.payment) setPaymentData(res.payment);
      if (res.order) setCreatedOrder(res.order);
      if (res.receipt) setVerifiedReceipt(res.receipt);
      if (res.duplicate) {
        setDuplicateNotice('Duplicate payment callback safely blocked — no double charge and no double sales entry!');
        onToast('Duplicate notification blocked safely!');
      } else if (outcome === 'success') {
        onToast(`Payment verified! Receipt ${res.receipt?.receipt_number} issued & Admin Daily Sales updated.`);
      } else {
        onToast(`Payment marked ${outcome}. Order remains unpaid and no receipt was issued.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSimulating(false);
    }
  }

  async function handleUploadProof(e) {
    e.preventDefault();
    setError('');
    setUploadingProof(true);
    try {
      const fd = new FormData();
      fd.append('payment_tx_ref', txRef);
      fd.append('customer_name', createdOrder.customer_name);
      fd.append('proof_notes', proofNotes);
      if (proofFile) fd.append('proof', proofFile);

      const res = await fetch(`/api/orders/${encodeURIComponent(createdOrder.reference_code)}/proof`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not upload proof');
      setCreatedOrder(data.order);
      setProofSubmitted(true);
      onToast('Bank transfer proof sent to Sales Admin for verification & receipt issuance!');
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingProof(false);
    }
  }

  function copyText(text, label) {
    navigator.clipboard?.writeText(String(text || ''));
    onToast(`Copied ${label}: ${text}`);
  }

  async function handleShareReceipt(rcp) {
    const pdfUrl = `${window.location.origin}/api/payments/receipt/${encodeURIComponent(rcp.receipt_number)}/pdf`;
    const text = `Uganda Prisons Service Store — PAID Receipt ${rcp.receipt_number}\nOrder: ${rcp.order_reference}\nAmount Paid: ${formatUgx(rcp.amount_paid_ugx)}\nMethod: ${rcp.payment_method}\nDownload PDF: ${pdfUrl}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `UPS Market Receipt ${rcp.receipt_number}`, text, url: pdfUrl });
        return;
      } catch {
        // user cancelled share
      }
    }
    copyText(pdfUrl, 'Receipt PDF Link');
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-head-left">
            <button type="button" className="btn-back" onClick={onClose} aria-label="Back to store">
              <ArrowLeft size={16} /> Back
            </button>
            <h3>
              {verifiedReceipt
                ? `PAID — Receipt ${verifiedReceipt.receipt_number}`
                : createdOrder
                ? `Secure Payment — ${createdOrder.reference_code}`
                : 'UPS Market Secure Checkout'}
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close checkout">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ background: '#f1f1f2' }}>
          {error && <div className="alert alert-error">{error}</div>}

          {!createdOrder ? (
            <form onSubmit={handlePlaceOrder} className="jm-checkout-grid">
              <div className="jm-checkout-steps">
                {/* STEP 1: CUSTOMER ADDRESS */}
                <div className="jm-step-card">
                  <div className="jm-step-head">
                    <span><span className="jm-step-num">1</span> CUSTOMER DETAILS</span>
                    {!customer && onOpenAuth && (
                      <button type="button" className="jm-step-link" onClick={onOpenAuth}>
                        <LogIn size={13} /> Sign In for 1-Click Auto-Fill
                      </button>
                    )}
                    {customer && (
                      <span className="status-badge badge-green">Signed in: {customer.full_name}</span>
                    )}
                  </div>
                  <div className="jm-step-body">
                    <div className="form-grid">
                      <div className="form-group">
                        <label className="form-label">Customer Full Name *</label>
                        <input
                          className="input"
                          required
                          placeholder="e.g. Okello John Bosco"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Phone Number (SMS &amp; Receipt Alerts) *</label>
                        <input
                          className="input"
                          required
                          placeholder="e.g. 0772123456"
                          value={customerPhone}
                          onChange={(e) => {
                            setCustomerPhone(e.target.value);
                            if (!momoPhone || momoPhone === customerPhone) setMomoPhone(e.target.value);
                          }}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">District *</label>
                        <select className="select" value={district} onChange={(e) => setDistrict(e.target.value)}>
                          {UGANDA_DISTRICTS.map((d) => <option key={d} value={d}>{d}</option>)}
                        </select>
                      </div>
                      <div className="form-group">
                        <label className="form-label">Email Address (Optional)</label>
                        <input
                          className="input"
                          type="email"
                          placeholder="customer@example.com"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                        />
                      </div>
                    </div>

                    {!customer && (
                      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--border)' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={createAccount}
                            onChange={(e) => setCreateAccount(e.target.checked)}
                          />
                          Save my details &amp; create a UPS Market account (View PDF receipts anytime!)
                        </label>
                        {createAccount && (
                          <div className="form-group" style={{ marginTop: 8, maxWidth: 320 }}>
                            <label className="form-label">Choose Account Password (min 6 chars) *</label>
                            <input
                              className="input"
                              type="password"
                              required
                              minLength={6}
                              placeholder="Create a password"
                              value={accountPassword}
                              onChange={(e) => setAccountPassword(e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* STEP 2: DELIVERY DETAILS */}
                <div className="jm-step-card">
                  <div className="jm-step-head">
                    <span><span className="jm-step-num">2</span> DELIVERY DETAILS</span>
                    <span className={`status-badge ${isBulk ? 'badge-verified' : 'badge-gold'}`}>
                      {isBulk ? 'FREE DOOR DELIVERY (BULK)' : 'PRISON PICK-UP STATION'}
                    </span>
                  </div>
                  <div className="jm-step-body">
                    {isBulk ? (
                      <>
                        <div className="alert alert-success" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 12 }}>
                          <Truck size={20} style={{ flexShrink: 0, marginTop: 2 }} />
                          <div>
                            <strong>FREE NATIONWIDE BULK DOOR DELIVERY QUALIFIED!</strong>
                            <div style={{ fontSize: '0.8rem', fontWeight: 500 }}>
                              Uganda Prisons Service Sales Agents will deliver directly to your address anywhere in Uganda at <strong>UGX 0</strong>.
                            </div>
                          </div>
                        </div>
                        <div className="form-group">
                          <label className="form-label">
                            <MapPin size={14} style={{ display: 'inline', marginRight: 4 }} />
                            Exact Delivery Address / Street / Town / School / Farm *
                          </label>
                          <input
                            className="input"
                            required
                            placeholder="e.g. Plot 14 Ntinda Road, Kampala"
                            value={deliveryAddress}
                            onChange={(e) => setDeliveryAddress(e.target.value)}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="alert alert-gold" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 12 }}>
                          <Building2 size={20} style={{ flexShrink: 0, marginTop: 2 }} />
                          <div>
                            <strong>PICK-UP STATION — NEARBY UGANDA PRISONS UNIT</strong>
                            <div style={{ fontSize: '0.8rem', fontWeight: 500 }}>
                              Choose your nearest Uganda Prisons unit below to collect your order. (Orders of {bulkMinQty}+ units or {formatUgx(bulkMinUgx)}+ unlock FREE door delivery.)
                            </div>
                          </div>
                        </div>
                        <div className="form-grid">
                          <div className="form-group">
                            <label className="form-label">Filter by Region</label>
                            <select
                              className="select"
                              value={regionFilter}
                              onChange={(e) => {
                                setRegionFilter(e.target.value);
                                const nextList =
                                  e.target.value === 'All'
                                    ? storeInfo?.prisonUnits || []
                                    : (storeInfo?.prisonUnits || []).filter((u) => u.region === e.target.value);
                                if (nextList[0]) setPrisonUnit(`${nextList[0].name} (${nextList[0].district})`);
                              }}
                            >
                              <option value="All">All Regions of Uganda</option>
                              <option value="Central">Central Region</option>
                              <option value="Eastern">Eastern Region</option>
                              <option value="Northern">Northern Region</option>
                              <option value="Western">Western Region</option>
                            </select>
                          </div>
                          <div className="form-group">
                            <label className="form-label">Select Nearby Uganda Prisons Unit *</label>
                            <select className="select" required value={prisonUnit} onChange={(e) => setPrisonUnit(e.target.value)}>
                              {filteredUnits.map((u) => (
                                <option key={u.id} value={`${u.name} (${u.district})`}>
                                  {u.name} — {u.district} ({u.region})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* STEP 3: SECURE ONLINE PAYMENT METHOD */}
                <div className="jm-step-card">
                  <div className="jm-step-head">
                    <span><span className="jm-step-num">3</span> SECURE PAYMENT METHOD</span>
                    <span className="status-badge badge-green">Flutterwave Uganda Ready</span>
                  </div>
                  <div className="jm-step-body">
                    <div className="form-grid" style={{ marginBottom: 12 }}>
                      {PAYMENT_OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        const active = paymentMethod === opt.id;
                        return (
                          <div
                            key={opt.id}
                            className={`payment-method-card ${active ? 'selected' : ''}`}
                            onClick={() => setPaymentMethod(opt.id)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: 'var(--ups-black)', fontSize: '0.86rem' }}>
                              <Icon size={16} color={active ? '#9e1b4d' : '#164785'} /> {opt.label}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', marginTop: 3 }}>
                              {opt.desc}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {isMobileMoney && (
                      <div style={{ background: '#fdf2f6', border: '1px solid #f0b6cb', borderRadius: 10, padding: 14 }}>
                        <div className="form-group">
                          <label className="form-label" style={{ color: '#9e1b4d' }}>
                            Enter {paymentMethod === 'MTN Mobile Money (MoMo)' ? 'MTN Mobile Money' : 'Airtel Money'} Phone Number *
                          </label>
                          <input
                            className="input"
                            required
                            placeholder={paymentMethod === 'MTN Mobile Money (MoMo)' ? 'e.g. 0772123456 or 0782123456' : 'e.g. 0701123456 or 0752123456'}
                            value={momoPhone}
                            onChange={(e) => setMomoPhone(e.target.value)}
                          />
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#4b5563', marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <ShieldCheck size={15} color="#15803d" />
                          <span>
                            You will receive a secure payment approval prompt directly on your phone. <strong>We never ask for or store your Mobile Money PIN.</strong>
                          </span>
                        </div>
                      </div>
                    )}

                    {paymentMethod === 'Visa / Mastercard (Flutterwave)' && (
                      <div className="alert alert-info" style={{ fontSize: '0.82rem', marginBottom: 0 }}>
                        <strong>Visa / Mastercard via Flutterwave Uganda:</strong> You will be directed to Flutterwave&apos;s secure PCI-DSS encrypted payment page. Your card details are never stored on our servers, and your official PDF receipt is generated automatically once verified.
                      </div>
                    )}

                    {paymentMethod === 'Bank Transfer (UPS Account)' && (
                      <div className="alert alert-info" style={{ fontSize: '0.82rem', marginBottom: 0 }}>
                        <strong>Official UPS Bank Account:</strong> {storeInfo?.payments?.bank?.bankName} ({storeInfo?.payments?.bank?.branch}) — Account: <strong>{storeInfo?.payments?.bank?.accountName}</strong> • No: <strong>{storeInfo?.payments?.bank?.accountNumber}</strong>. A unique Bank Payment Reference will be generated on the next screen.
                      </div>
                    )}

                    {paymentMethod === 'Cash / Pay on Delivery' && (
                      <div className="alert alert-info" style={{ fontSize: '0.82rem', marginBottom: 0 }}>
                        <strong>Cash / Pay on Delivery:</strong> Your order enters the Sales Admin verification queue and an official PDF receipt is generated once payment is collected and verified.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT STICKY ORDER SUMMARY SIDEBAR */}
              <aside className="jm-checkout-summary">
                <div className="jm-step-card">
                  <div className="jm-step-head">
                    <span>ORDER SUMMARY ({totalQty})</span>
                  </div>
                  <div className="jm-step-body">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12, maxHeight: 220, overflowY: 'auto' }}>
                      {items.map((item) => (
                        <div key={item.id} style={{ display: 'flex', gap: 9, alignItems: 'center', fontSize: '0.8rem' }}>
                          <img src={item.image_url} alt={item.name} style={{ width: 44, height: 36, objectFit: 'cover', borderRadius: 5 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, color: 'var(--ups-black)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {item.name}
                            </div>
                            <div style={{ color: 'var(--ups-gray)' }}>Qty: {item.quantity}</div>
                          </div>
                          <strong>{formatUgx(item.price_ugx * item.quantity)}</strong>
                        </div>
                      ))}
                    </div>

                    <div className="jm-summary-line">
                      <span>Product Subtotal ({totalQty})</span>
                      <strong>{formatUgx(subtotal)}</strong>
                    </div>
                    <div className="jm-summary-line">
                      <span>Delivery</span>
                      <strong style={{ color: '#15803d' }}>UGX 0 (FREE)</strong>
                    </div>
                    <div className="jm-summary-total">
                      <span>Total Payable</span>
                      <strong>{formatUgx(subtotal)}</strong>
                    </div>

                    <button
                      type="submit"
                      className="btn btn-primary"
                      style={{ width: '100%', marginTop: 12 }}
                      disabled={submitting}
                    >
                      <ShieldCheck size={16} />
                      {submitting
                        ? 'Initiating Secure Payment...'
                        : isMobileMoney
                        ? `PAY ${formatUgx(subtotal)} NOW`
                        : 'CONFIRM ORDER'}
                    </button>
                    <p style={{ fontSize: '0.72rem', color: 'var(--ups-gray)', textAlign: 'center', marginTop: 8 }}>
                      Automated PDF Receipt &amp; Admin Daily Sales sync upon verified payment.
                    </p>
                  </div>
                </div>
              </aside>
            </form>
          ) : verifiedReceipt ? (
            /* VERIFIED OFFICIAL ELECTRONIC RECEIPT SCREEN (ONLY AFTER PAYMENT VERIFIED!) */
            <div className="panel-card" style={{ marginBottom: 0 }}>
              <div
                style={{
                  background: 'linear-gradient(135deg, #15803d, #166534)',
                  color: '#fff',
                  borderRadius: 12,
                  padding: '18px 20px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                  marginBottom: 16,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <CheckCircle2 size={32} />
                  <div>
                    <div style={{ fontSize: '0.75rem', fontWeight: 800, letterSpacing: '0.08em', opacity: 0.9 }}>
                      PAID • PAYMENT SUCCESSFUL
                    </div>
                    <h3 style={{ color: '#fff', margin: '2px 0' }}>Official Electronic Payment Receipt</h3>
                    <div style={{ fontSize: '0.82rem', opacity: 0.92 }}>
                      Verified automatically &amp; recorded in Uganda Prisons Service Daily Sales Ledger
                    </div>
                  </div>
                </div>
                <span
                  style={{
                    background: '#fff',
                    color: '#15803d',
                    padding: '6px 14px',
                    borderRadius: 999,
                    fontWeight: 900,
                    fontSize: '0.92rem',
                  }}
                >
                  {verifiedReceipt.receipt_number}
                </span>
              </div>

              {duplicateNotice && (
                <div className="alert alert-gold" style={{ marginBottom: 14 }}>
                  <ShieldCheck size={15} style={{ display: 'inline', marginRight: 6 }} />
                  {duplicateNotice}
                </div>
              )}

              <div className="ups-receipt-card">
                <div className="ups-receipt-grid">
                  <div>
                    <span className="ups-rcp-lbl">Receipt Number</span>
                    <strong>{verifiedReceipt.receipt_number}</strong>
                  </div>
                  <div>
                    <span className="ups-rcp-lbl">Order Number</span>
                    <strong>{verifiedReceipt.order_reference}</strong>
                  </div>
                  <div>
                    <span className="ups-rcp-lbl">Transaction Date</span>
                    <strong>{formatDateTime(verifiedReceipt.issued_at)}</strong>
                  </div>
                  <div>
                    <span className="ups-rcp-lbl">Customer</span>
                    <strong>{verifiedReceipt.customer_name} ({verifiedReceipt.customer_phone})</strong>
                  </div>
                  <div>
                    <span className="ups-rcp-lbl">Payment Method</span>
                    <strong>{verifiedReceipt.payment_method}</strong>
                  </div>
                  <div>
                    <span className="ups-rcp-lbl">Provider Transaction Ref</span>
                    <code>{verifiedReceipt.provider_ref}</code>
                  </div>
                </div>

                <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  {(verifiedReceipt.items || createdOrder.items || []).map((it, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.86rem', padding: '4px 0' }}>
                      <span>{it.quantity} × {it.name}</span>
                      <strong>{formatUgx(it.line_total_ugx)}</strong>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, paddingTop: 10, borderTop: '2px solid #9e1b4d', fontSize: '1.05rem', color: '#9e1b4d' }}>
                    <strong>TOTAL AMOUNT PAID</strong>
                    <strong>{formatUgx(verifiedReceipt.amount_paid_ugx)}</strong>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16, justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a
                    href={`/api/payments/receipt/${encodeURIComponent(verifiedReceipt.receipt_number)}/pdf`}
                    download={`${verifiedReceipt.receipt_number}.pdf`}
                    className="btn btn-primary"
                  >
                    <Download size={15} /> Download Official PDF Receipt
                  </a>
                  <button type="button" className="btn btn-gold" onClick={() => handleShareReceipt(verifiedReceipt)}>
                    <Share2 size={15} /> Share Receipt
                  </button>
                  <button type="button" className="btn btn-outline" onClick={() => window.print()}>
                    <Printer size={15} /> Print
                  </button>
                  {gatewayMode === 'sandbox' && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={simulating}
                      onClick={() => handleSandboxOutcome('duplicate')}
                    >
                      <ShieldCheck size={14} /> Test Duplicate Callback Guard
                    </button>
                  )}
                </div>
                <button type="button" className="btn btn-outline" onClick={onClose}>
                  Done — Continue Shopping
                </button>
              </div>
            </div>
          ) : (
            /* PAYMENT INITIATED / WAITING FOR APPROVAL / BANK TRANSFER SCREEN */
            <div className="panel-card" style={{ marginBottom: 0 }}>
              <div className="alert alert-success" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <CheckCircle2 size={24} style={{ flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <strong>Order Created for {createdOrder.customer_name}!</strong>
                  <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.86rem' }}>Order Reference:</span>
                    <span
                      style={{
                        background: 'var(--ups-black)',
                        color: 'var(--ups-gold-bright)',
                        border: '1px solid var(--ups-gold)',
                        padding: '4px 12px',
                        borderRadius: 8,
                        fontWeight: 800,
                      }}
                    >
                      {createdOrder.reference_code}
                    </span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => copyText(createdOrder.reference_code, 'Order Reference')}>
                      <Copy size={13} /> Copy
                    </button>
                  </div>
                  <div style={{ fontSize: '0.8rem', marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <MessageSquare size={14} />
                    Yoola SMS Alert: <strong>{smsInfo?.ok ? `Sent to ${createdOrder.customer_phone}` : 'Logged & Queued'}</strong>
                  </div>
                </div>
              </div>

              {/* MOBILE MONEY & CARD GATEWAY APPROVAL FLOW */}
              {(createdOrder.payment_method === 'MTN Mobile Money (MoMo)' ||
                createdOrder.payment_method === 'Airtel Money' ||
                createdOrder.payment_method === 'Visa / Mastercard (Flutterwave)') &&
                paymentData && (
                <div className="panel-card" style={{ background: '#fdf2f6', border: '1px solid #f0b6cb' }}>
                  {paymentData.status === 'failed' || paymentData.status === 'cancelled' ? (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#b91c1c', marginBottom: 8 }}>
                        <XCircle size={24} />
                        <strong>Payment {paymentData.status === 'cancelled' ? 'Cancelled' : 'Failed'}</strong>
                      </div>
                      <p style={{ fontSize: '0.86rem', color: '#4b5563', marginBottom: 12 }}>
                        {paymentData.failure_reason || 'The payment was not completed. Your order remains unpaid and no paid receipt was generated.'}
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => initiateGatewayForOrder(createdOrder, createdOrder.payment_method, momoPhone || createdOrder.customer_phone)}
                      >
                        <RefreshCw size={15} /> Retry Payment
                      </button>
                    </div>
                  ) : (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#9e1b4d' }}>
                          <Loader2 size={22} className="spin" />
                          <strong>
                            {createdOrder.payment_method === 'Visa / Mastercard (Flutterwave)'
                              ? 'Complete Secure Card Payment via Flutterwave'
                              : `Waiting for Payment Approval on +${paymentData.payer_phone}`}
                          </strong>
                        </div>
                        <span className="status-badge badge-gold">
                          {gatewayMode === 'live' ? 'LIVE FLUTTERWAVE GATEWAY' : 'SANDBOX TEST MODE'}
                        </span>
                      </div>
                      <p style={{ fontSize: '0.85rem', color: '#374151', marginBottom: 12 }}>
                        {gatewayInstructions || 'Approve the payment prompt on your phone or secure checkout page. Your official PDF receipt will appear automatically once verified.'}
                      </p>
                      <div style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: 12 }}>
                        Amount: <strong>{formatUgx(paymentData.amount_ugx)}</strong> • Gateway Ref: <code>{paymentData.provider_ref}</code>
                      </div>

                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {checkoutUrl && (
                          <a
                            href={checkoutUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-primary btn-sm"
                          >
                            <CreditCard size={14} /> Open Secure Flutterwave Payment
                          </a>
                        )}
                        <button type="button" className="btn btn-primary btn-sm" disabled={checkingStatus} onClick={handleCheckPaymentStatus}>
                          <RefreshCw size={14} /> {checkingStatus ? 'Checking...' : 'Check Verification Status'}
                        </button>

                        {gatewayMode === 'sandbox' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-gold btn-sm"
                              disabled={simulating}
                              onClick={() => handleSandboxOutcome('success')}
                            >
                              <CheckCircle2 size={14} /> Confirm PIN (PAID + PDF Receipt)
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={simulating}
                              onClick={() => handleSandboxOutcome('technical_error')}
                            >
                              <AlertTriangle size={14} /> Sim Technical Fail (SMS + Admin Alert)
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={simulating}
                              onClick={() => handleSandboxOutcome('insufficient_funds')}
                            >
                              Sim Insufficient Funds (SMS Only)
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              disabled={simulating}
                              onClick={() => handleSandboxOutcome('cancelled')}
                            >
                              Sim Cancelled
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* BANK TRANSFER FLOW */}
              {createdOrder.payment_method === 'Bank Transfer (UPS Account)' && (
                <div className="panel-card" style={{ background: '#f8f9fa' }}>
                  <h4 style={{ color: 'var(--ups-blue)', marginBottom: 8 }}>
                    <Landmark size={16} style={{ display: 'inline', marginRight: 6 }} />
                    Official Bank Transfer Details &amp; Unique Reference
                  </h4>
                  <div className="ups-receipt-grid" style={{ marginBottom: 12 }}>
                    <div>
                      <span className="ups-rcp-lbl">Bank Name</span>
                      <strong>{bankDetails?.bankName || storeInfo?.payments?.bank?.bankName}</strong>
                    </div>
                    <div>
                      <span className="ups-rcp-lbl">Account Name</span>
                      <strong>{bankDetails?.accountName || storeInfo?.payments?.bank?.accountName}</strong>
                    </div>
                    <div>
                      <span className="ups-rcp-lbl">Account Number</span>
                      <strong>{bankDetails?.accountNumber || storeInfo?.payments?.bank?.accountNumber}</strong>
                    </div>
                    <div>
                      <span className="ups-rcp-lbl">Unique Payment Reference</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <code style={{ fontWeight: 800, color: '#9e1b4d' }}>{paymentData?.bank_payment_ref || createdOrder.reference_code}</code>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => copyText(paymentData?.bank_payment_ref || createdOrder.reference_code, 'Bank Ref')}
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {!proofSubmitted ? (
                    <form onSubmit={handleUploadProof}>
                      <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)', marginBottom: 10 }}>
                        After making your bank transfer using the reference above, submit your Bank Slip / Reference below. Once verified (via Bank Webhook or Sales Admin), your official PDF Receipt will be generated automatically.
                      </p>
                      <div className="form-grid">
                        <div className="form-group">
                          <label className="form-label">Bank Transaction / Slip Reference *</label>
                          <input
                            className="input"
                            required
                            placeholder="e.g. EFT-20261207-9910"
                            value={txRef}
                            onChange={(e) => setTxRef(e.target.value)}
                          />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Upload Bank Slip (Photo / PDF)</label>
                          <input
                            className="input"
                            type="file"
                            accept="image/*,.pdf"
                            onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                          />
                        </div>
                        <div className="form-group full">
                          <label className="form-label">Notes (Optional)</label>
                          <input
                            className="input"
                            placeholder="e.g. Transferred from Stanbic Mobile"
                            value={proofNotes}
                            onChange={(e) => setProofNotes(e.target.value)}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
                        <button type="button" className="btn btn-outline" onClick={onClose}>
                          Submit Later
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={uploadingProof}>
                          <Upload size={15} /> {uploadingProof ? 'Uploading...' : 'Submit Bank Transfer Proof'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="alert alert-info" style={{ marginBottom: 0 }}>
                      <strong>Bank Transfer Proof Submitted!</strong> Once verified, your official PDF Receipt will appear automatically under <strong>My Account → Orders &amp; Receipts</strong> and you will receive an SMS confirmation.
                    </div>
                  )}
                </div>
              )}

              {/* CASH ON DELIVERY */}
              {createdOrder.payment_method === 'Cash / Pay on Delivery' && (
                <div className="alert alert-info" style={{ marginBottom: 0 }}>
                  <strong>Cash / Pay on Delivery Order Queued!</strong> Keep reference <strong>{createdOrder.reference_code}</strong>. Your verified PDF receipt will be issued once payment is collected and confirmed.
                  <div style={{ marginTop: 10 }}>
                    <button className="btn btn-primary btn-sm" onClick={onClose}>
                      Done — Continue Shopping
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
