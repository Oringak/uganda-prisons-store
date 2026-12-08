const crypto = require('crypto');
const { query, get, run, insertAndGetId, getSettingsMap } = require('../db');
const { sendPaymentVerifiedSms, sendYoolaSms } = require('./yoolaSms');
const { logActivity } = require('./activityLogger');

function normalizeUgPhone(raw) {
  let s = String(raw || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (s.startsWith('0') && s.length === 10) s = '256' + s.slice(1);
  if (s.length === 9 && s.startsWith('7')) s = '256' + s;
  return s;
}

function channelFromMethod(method) {
  const m = String(method || '').toLowerCase();
  if (m.includes('mtn') || m.includes('momo')) return 'mtn_momo';
  if (m.includes('airtel')) return 'airtel_money';
  if (m.includes('visa') || m.includes('mastercard') || m.includes('card')) return 'card';
  if (m.includes('bank')) return 'bank_transfer';
  return 'cash_on_delivery';
}

function channelLabel(channel) {
  const map = {
    mtn_momo: 'MTN MoMo',
    airtel_money: 'Airtel Money',
    card: 'Visa / Mastercard',
    bank_transfer: 'Bank Transfer',
    cash_on_delivery: 'Cash / Pay on Delivery',
  };
  return map[channel] || channel;
}

function parseOrderItems(order) {
  if (Array.isArray(order.items)) return order.items;
  try {
    return JSON.parse(order.items_json || '[]');
  } catch {
    return [];
  }
}

async function getGatewayConfig() {
  const s = await getSettingsMap();
  const provider = (s.payment_gateway_provider || process.env.PAYMENT_GATEWAY_PROVIDER || 'flutterwave').toLowerCase();
  const mode = (s.payment_gateway_mode || process.env.PAYMENT_GATEWAY_MODE || 'sandbox').toLowerCase();
  const flwPublic = s.flutterwave_public_key || process.env.FLUTTERWAVE_PUBLIC_KEY || '';
  const flwSecret = s.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY || '';
  const flwHash = s.flutterwave_secret_hash || process.env.FLUTTERWAVE_SECRET_HASH || '';
  const intasendSecret = s.intasend_secret_key || process.env.INTASEND_SECRET_KEY || '';
  const intasendPublic = s.intasend_public_key || process.env.INTASEND_PUBLIC_KEY || '';
  const intasendChallenge = s.intasend_webhook_challenge || process.env.INTASEND_WEBHOOK_CHALLENGE || '';
  const rukapayKey = s.rukapay_api_key || process.env.RUKAPAY_API_KEY || '';
  const rukapaySecret = s.rukapay_secret_key || process.env.RUKAPAY_SECRET_KEY || '';
  const mtnSubKey = s.mtn_momo_subscription_key || process.env.MTN_MOMO_SUBSCRIPTION_KEY || '';
  const mtnApiUser = s.mtn_momo_api_user || process.env.MTN_MOMO_API_USER || '';
  const mtnApiKey = s.mtn_momo_api_key || process.env.MTN_MOMO_API_KEY || '';
  const mtnTargetEnv = s.mtn_momo_target_env || process.env.MTN_MOMO_TARGET_ENV || 'sandbox';
  const bankWebhookSecret = s.bank_webhook_secret || process.env.BANK_WEBHOOK_SECRET || '';
  const pesapalKey = s.pesapal_consumer_key || process.env.PESAPAL_CONSUMER_KEY || '';
  const pesapalSecret = s.pesapal_consumer_secret || process.env.PESAPAL_CONSUMER_SECRET || '';
  const pesapalIpnId = s.pesapal_ipn_id || process.env.PESAPAL_IPN_ID || '';
  const pesapalEnv = (s.pesapal_env || process.env.PESAPAL_ENV || 'live').toLowerCase();
  const relworxKey = s.relworx_api_key || process.env.RELWORX_API_KEY || '';
  const relworxAccount = s.relworx_account_no || process.env.RELWORX_ACCOUNT_NO || '';
  const relworxSecret = s.relworx_webhook_secret || process.env.RELWORX_WEBHOOK_SECRET || '';
  const adminAlertPhone = s.admin_alert_phone || process.env.ADMIN_ALERT_PHONE || '+256783099384';

  let liveReady = false;
  if (provider === 'pesapal' && pesapalKey && pesapalSecret) liveReady = true;
  if (provider === 'relworx' && relworxKey && relworxAccount) liveReady = true;
  if (provider === 'flutterwave' && flwSecret) liveReady = true;
  if (provider === 'intasend' && intasendSecret) liveReady = true;
  if (provider === 'rukapay' && rukapayKey && rukapaySecret) liveReady = true;
  if (provider === 'mtn_direct' && mtnSubKey && mtnApiUser && mtnApiKey) liveReady = true;

  const effectiveMode = liveReady && mode === 'live' ? 'live' : 'sandbox';

  return {
    provider,
    mode: effectiveMode,
    requestedMode: mode,
    liveReady,
    adminAlertPhone,
    pesapal: {
      consumerKey: pesapalKey,
      consumerSecret: pesapalSecret,
      ipnId: pesapalIpnId,
      baseUrl: pesapalEnv === 'sandbox' ? 'https://cybqa.pesapal.com/pesapalv3/api' : 'https://pay.pesapal.com/v3/api',
    },
    relworx: {
      apiKey: relworxKey,
      accountNo: relworxAccount,
      webhookSecret: relworxSecret,
      baseUrl: 'https://payments.relworx.com/api',
    },
    flutterwave: {
      publicKey: flwPublic,
      secretKey: flwSecret,
      secretHash: flwHash,
      baseUrl: 'https://api.flutterwave.com/v3',
    },
    intasend: {
      publicKey: intasendPublic,
      secretKey: intasendSecret,
      webhookChallenge: intasendChallenge,
      baseUrl: effectiveMode === 'live' ? 'https://api.intasend.com' : 'https://sandbox.intasend.com',
      settlementPhone: s.intasend_settlement_phone || s.mtn_momo_number || '',
    },
    rukapay: {
      apiKey: rukapayKey,
      secretKey: rukapaySecret,
      baseUrl: 'https://api.rukapay.co.ug',
    },
    mtnDirect: {
      subscriptionKey: mtnSubKey,
      apiUser: mtnApiUser,
      apiKey: mtnApiKey,
      targetEnv: mtnTargetEnv,
      baseUrl:
        mtnTargetEnv === 'sandbox'
          ? 'https://sandbox.momodeveloper.mtn.com'
          : 'https://proxy.momoapi.mtn.com',
    },
    bank: {
      bankName: s.bank_name || 'Stanbic Bank Uganda / Bank of Uganda Collection',
      accountName: s.bank_account_name || 'Uganda Prisons Service Production & Industries Account',
      accountNumber: s.bank_account_number || '9030011224508',
      branch: s.bank_branch || 'Kampala Corporate Branch',
      webhookSecret: bankWebhookSecret,
    },
  };
}

async function syncOrderItems(order) {
  const existing = await get('SELECT COUNT(*) as cnt FROM order_items WHERE order_id = ?', [order.id]);
  if (Number(existing?.cnt || 0) > 0) return;
  const items = parseOrderItems(order);
  const now = order.created_at || new Date().toISOString();
  for (const it of items) {
    await run(
      `INSERT INTO order_items (order_id, product_id, sku, product_name, category, quantity, unit_price_ugx, line_total_ugx, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        order.id,
        it.product_id || it.id || null,
        it.sku || '',
        it.name || 'UPS Product',
        it.category || 'General',
        Number(it.quantity || 1),
        Number(it.price_ugx || 0),
        Number(it.line_total_ugx || Number(it.price_ugx || 0) * Number(it.quantity || 1)),
        now,
      ]
    );
  }
}

async function generateReceiptNumber() {
  const year = new Date().getFullYear();
  const row = await get('SELECT COUNT(*) as cnt FROM receipts');
  let seq = Number(row?.cnt || 0) + 1;
  let candidate = `RCP-${year}-${String(seq).padStart(6, '0')}`;
  while (await get('SELECT id FROM receipts WHERE receipt_number = ?', [candidate])) {
    seq += 1;
    candidate = `RCP-${year}-${String(seq).padStart(6, '0')}`;
  }
  return candidate;
}

async function upsertDailySalesForPayment({ saleDate, amountUgx, channelCode, isRefund = false }) {
  const now = new Date().toISOString();
  const existing = await get('SELECT * FROM daily_sales WHERE sale_date = ?', [saleDate]);
  const amt = Math.max(0, Number(amountUgx || 0));

  if (isRefund) {
    if (existing) {
      await run('UPDATE daily_sales SET refunds_ugx = refunds_ugx + ?, updated_at = ? WHERE sale_date = ?', [
        amt,
        now,
        saleDate,
      ]);
    } else {
      await run(
        `INSERT INTO daily_sales (sale_date, total_sales_ugx, orders_paid, receipts_generated, mtn_sales_ugx, airtel_sales_ugx, bank_sales_ugx, cod_sales_ugx, refunds_ugx, updated_at)
         VALUES (?, 0, 0, 0, 0, 0, 0, 0, ?, ?)`,
        [saleDate, amt, now]
      );
    }
    return;
  }

  const mtn = channelCode === 'mtn_momo' ? amt : 0;
  const airtel = channelCode === 'airtel_money' ? amt : 0;
  const bank = channelCode === 'bank_transfer' || channelCode === 'card' ? amt : 0;
  const cod = channelCode === 'cash_on_delivery' ? amt : 0;

  if (existing) {
    await run(
      `UPDATE daily_sales
       SET total_sales_ugx = total_sales_ugx + ?,
           orders_paid = orders_paid + 1,
           receipts_generated = receipts_generated + 1,
           mtn_sales_ugx = mtn_sales_ugx + ?,
           airtel_sales_ugx = airtel_sales_ugx + ?,
           bank_sales_ugx = bank_sales_ugx + ?,
           cod_sales_ugx = cod_sales_ugx + ?,
           updated_at = ?
       WHERE sale_date = ?`,
      [amt, mtn, airtel, bank, cod, now, saleDate]
    );
  } else {
    await run(
      `INSERT INTO daily_sales (sale_date, total_sales_ugx, orders_paid, receipts_generated, mtn_sales_ugx, airtel_sales_ugx, bank_sales_ugx, cod_sales_ugx, refunds_ugx, updated_at)
       VALUES (?, ?, 1, 1, ?, ?, ?, ?, 0, ?)`,
      [saleDate, amt, mtn, airtel, bank, cod, now]
    );
  }
}

async function initiatePayment({ order, paymentMethod, payerPhone = '', idempotencyKey = '' }) {
  const cfg = await getGatewayConfig();
  const method = paymentMethod || order.payment_method;
  const channel = channelFromMethod(method);
  const phone = normalizeUgPhone(payerPhone || order.customer_phone);
  const amountUgx = Number(order.total_ugx);
  const now = new Date().toISOString();

  await syncOrderItems(order);

  // Prevent paying an already verified/paid order
  const existingReceipt = await get('SELECT * FROM receipts WHERE order_id = ?', [order.id]);
  if (existingReceipt || order.payment_status === 'verified') {
    const paidPay = await get("SELECT * FROM payments WHERE order_id = ? AND status = 'paid' ORDER BY id DESC LIMIT 1", [
      order.id,
    ]);
    return {
      alreadyPaid: true,
      payment: paidPay,
      receipt: existingReceipt,
      gatewayMode: cfg.mode,
      message: 'This order is already paid and verified.',
    };
  }

  const idemKey =
    String(idempotencyKey || '').trim() || `PAY-${order.reference_code}-${channel}-${Date.now()}-${crypto.randomInt(100, 999)}`;

  const existingByIdem = await get('SELECT * FROM payments WHERE idempotency_key = ?', [idemKey]);
  if (existingByIdem) {
    return {
      payment: existingByIdem,
      gatewayMode: cfg.mode,
      bankDetails: channel === 'bank_transfer' ? cfg.bank : null,
      message: 'Payment already initiated.',
    };
  }

  let gatewayProvider = cfg.mode === 'live' ? cfg.provider : 'sandbox';
  let providerRef = '';
  let bankPaymentRef = '';
  let checkoutUrl = '';
  let status = 'pending_approval';
  let instructions = '';
  let rawResp = {};

  if (channel === 'bank_transfer') {
    gatewayProvider = cfg.bank.webhookSecret ? 'bank_api' : 'bank_transfer';
    bankPaymentRef = `UPS-BNK-${order.reference_code.replace(/^UPS-/, '')}`;
    providerRef = bankPaymentRef;
    status = 'pending_verification';
    instructions = `Transfer exactly UGX ${amountUgx.toLocaleString('en-UG')} to ${cfg.bank.bankName}, Account ${cfg.bank.accountNumber} (${cfg.bank.accountName}) using payment reference ${bankPaymentRef}.`;
  } else if (channel === 'cash_on_delivery') {
    gatewayProvider = 'cash_on_delivery';
    providerRef = `COD-${order.reference_code}`;
    status = 'pending_verification';
    instructions = 'Pay in cash or mobile money upon verified delivery or collection at your selected Uganda Prisons Service unit.';
  } else if (channel === 'card') {
    // Visa / Mastercard via Flutterwave Hosted Checkout (PCI-DSS compliant — we never handle card numbers)
    if (cfg.mode === 'live' && cfg.provider === 'relworx' && cfg.relworx.apiKey) {
      // Real Relworx Uganda Instant Mobile Money Prompt (MTN MoMo & Airtel Money UGX)
      const resp = await fetch(`${cfg.relworx.baseUrl}/mobile-money/request-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/vnd.relworx.v2',
          Authorization: `Bearer ${cfg.relworx.apiKey}`,
        },
        body: JSON.stringify({
          account_no: cfg.relworx.accountNo,
          reference: idemKey,
          msisdn: `+${phone}`,
          currency: 'UGX',
          amount: amountUgx,
          description: `UPS Market Order ${order.reference_code}`,
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok || rawResp.success === false) {
        throw new Error(rawResp?.message || `Relworx Uganda Mobile Money prompt failed (${resp.status})`);
      }
      providerRef = rawResp?.internal_reference || rawResp?.reference || idemKey;
      gatewayProvider = 'relworx';
      instructions = `Instant Mobile Money prompt sent to +${phone} via Relworx Uganda. Enter your Mobile Money PIN on your phone to complete payment and generate your official PDF receipt.`;
    } else if (cfg.mode === 'live' && cfg.provider === 'pesapal' && cfg.pesapal.consumerKey) {
      // Real Pesapal Uganda API 3.0 (MTN MoMo, Airtel Money, Visa & Mastercard)
      const tokRes = await fetch(`${cfg.pesapal.baseUrl}/Auth/RequestToken`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          consumer_key: cfg.pesapal.consumerKey,
          consumer_secret: cfg.pesapal.consumerSecret,
        }),
      });
      const tokData = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || !tokData.token) {
        throw new Error('Could not authenticate with Pesapal Uganda API 3.0. Verify Consumer Key & Secret.');
      }
      let ipnId = cfg.pesapal.ipnId;
      if (!ipnId) {
        const ipnRes = await fetch(`${cfg.pesapal.baseUrl}/URLSetup/RegisterIPN`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${tokData.token}`,
          },
          body: JSON.stringify({
            url: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/pesapal',
            ipn_notification_type: 'POST',
          }),
        });
        const ipnData = await ipnRes.json().catch(() => ({}));
        ipnId = ipnData.ipn_id || '';
      }
      const ordRes = await fetch(`${cfg.pesapal.baseUrl}/Transactions/SubmitOrderRequest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${tokData.token}`,
        },
        body: JSON.stringify({
          id: idemKey,
          currency: 'UGX',
          amount: amountUgx,
          description: `UPS Market Order ${order.reference_code}`,
          callback_url: 'https://uganda-prisons-store.netlify.app/',
          notification_id: ipnId,
          billing_address: {
            email_address: order.customer_email || 'sales@prisons.go.ug',
            phone_number: `+${phone}`,
            country_code: 'UG',
            first_name: String(order.customer_name || 'Customer').split(' ')[0],
            last_name: String(order.customer_name || 'UPS').split(' ').slice(1).join(' ') || 'Customer',
          },
        }),
      });
      rawResp = await ordRes.json().catch(() => ({}));
      if (!ordRes.ok || !rawResp.redirect_url) {
        throw new Error(rawResp?.error?.message || `Pesapal Uganda checkout request failed (${ordRes.status})`);
      }
      providerRef = rawResp.order_tracking_id || idemKey;
      checkoutUrl = rawResp.redirect_url;
      gatewayProvider = 'pesapal';
      instructions = 'Open the secure Pesapal Uganda checkout below to approve with MTN MoMo, Airtel Money, or Card. Your official PDF receipt will verify automatically once confirmed.';
    } else if (cfg.mode === 'live' && cfg.provider === 'flutterwave' && cfg.flutterwave.secretKey) {
      const resp = await fetch(`${cfg.flutterwave.baseUrl}/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.flutterwave.secretKey}`,
        },
        body: JSON.stringify({
          tx_ref: idemKey,
          amount: amountUgx,
          currency: 'UGX',
          redirect_url: 'https://uganda-prisons-store.netlify.app/',
          payment_options: 'card,mobilemoneyuganda',
          customer: {
            email: order.customer_email || 'sales@prisons.go.ug',
            phonenumber: phone || order.customer_phone,
            name: order.customer_name,
          },
          customizations: {
            title: 'UPS Market — Uganda Prisons Service',
            description: `Official Order ${order.reference_code}`,
            logo: 'https://uganda-prisons-store.netlify.app/images/prisonslogo-1.png',
          },
          meta: { order_reference: order.reference_code },
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok || rawResp.status !== 'success') {
        throw new Error(rawResp?.message || `Flutterwave card checkout initiation failed (${resp.status})`);
      }
      checkoutUrl = rawResp?.data?.link || '';
      providerRef = idemKey;
      gatewayProvider = 'flutterwave';
      instructions = 'Open the secure Flutterwave Card Checkout window to pay with Visa or Mastercard. Your official PDF receipt will be issued automatically once verified.';
    } else {
      providerRef = `SBX-CARD-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 999)}`;
      gatewayProvider = 'sandbox';
      rawResp = { mode: 'sandbox', channel: 'card', amountUgx };
      instructions = 'Flutterwave Sandbox Mode active. Use the test controls below to simulate Visa/Mastercard approval, failure, or duplicate protection (switch to LIVE in Admin Settings once your Flutterwave keys are saved).';
    }
  } else {
    // Mobile Money (MTN MoMo / Airtel Money) — never ask for or store customer PIN
    if (!phone || phone.length < 10) {
      throw new Error('Please enter a valid Uganda mobile money phone number (e.g. 0772123456 or 0701123456).');
    }

    if (cfg.mode === 'live' && cfg.provider === 'relworx' && cfg.relworx.apiKey) {
      // Real Relworx Uganda Instant Mobile Money Prompt (MTN MoMo & Airtel Money UGX)
      const resp = await fetch(`${cfg.relworx.baseUrl}/mobile-money/request-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/vnd.relworx.v2',
          Authorization: `Bearer ${cfg.relworx.apiKey}`,
        },
        body: JSON.stringify({
          account_no: cfg.relworx.accountNo,
          reference: idemKey,
          msisdn: `+${phone}`,
          currency: 'UGX',
          amount: amountUgx,
          description: `UPS Market Order ${order.reference_code}`,
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok || rawResp.success === false) {
        throw new Error(rawResp?.message || `Relworx Uganda Mobile Money prompt failed (${resp.status})`);
      }
      providerRef = rawResp?.internal_reference || rawResp?.reference || idemKey;
      gatewayProvider = 'relworx';
      instructions = `Instant Mobile Money prompt sent to +${phone} via Relworx Uganda. Enter your Mobile Money PIN on your phone to complete payment and generate your official PDF receipt.`;
    } else if (cfg.mode === 'live' && cfg.provider === 'pesapal' && cfg.pesapal.consumerKey) {
      // Real Pesapal Uganda API 3.0 (MTN MoMo, Airtel Money, Visa & Mastercard)
      const tokRes = await fetch(`${cfg.pesapal.baseUrl}/Auth/RequestToken`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          consumer_key: cfg.pesapal.consumerKey,
          consumer_secret: cfg.pesapal.consumerSecret,
        }),
      });
      const tokData = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || !tokData.token) {
        throw new Error('Could not authenticate with Pesapal Uganda API 3.0. Verify Consumer Key & Secret.');
      }
      let ipnId = cfg.pesapal.ipnId;
      if (!ipnId) {
        const ipnRes = await fetch(`${cfg.pesapal.baseUrl}/URLSetup/RegisterIPN`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${tokData.token}`,
          },
          body: JSON.stringify({
            url: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/pesapal',
            ipn_notification_type: 'POST',
          }),
        });
        const ipnData = await ipnRes.json().catch(() => ({}));
        ipnId = ipnData.ipn_id || '';
      }
      const ordRes = await fetch(`${cfg.pesapal.baseUrl}/Transactions/SubmitOrderRequest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${tokData.token}`,
        },
        body: JSON.stringify({
          id: idemKey,
          currency: 'UGX',
          amount: amountUgx,
          description: `UPS Market Order ${order.reference_code}`,
          callback_url: 'https://uganda-prisons-store.netlify.app/',
          notification_id: ipnId,
          billing_address: {
            email_address: order.customer_email || 'sales@prisons.go.ug',
            phone_number: `+${phone}`,
            country_code: 'UG',
            first_name: String(order.customer_name || 'Customer').split(' ')[0],
            last_name: String(order.customer_name || 'UPS').split(' ').slice(1).join(' ') || 'Customer',
          },
        }),
      });
      rawResp = await ordRes.json().catch(() => ({}));
      if (!ordRes.ok || !rawResp.redirect_url) {
        throw new Error(rawResp?.error?.message || `Pesapal Uganda checkout request failed (${ordRes.status})`);
      }
      providerRef = rawResp.order_tracking_id || idemKey;
      checkoutUrl = rawResp.redirect_url;
      gatewayProvider = 'pesapal';
      instructions = 'Open the secure Pesapal Uganda checkout below to approve with MTN MoMo, Airtel Money, or Card. Your official PDF receipt will verify automatically once confirmed.';
    } else if (cfg.mode === 'live' && cfg.provider === 'flutterwave' && cfg.flutterwave.secretKey) {
      // Real Flutterwave Uganda Mobile Money Collection Push (MTN & Airtel)
      const localPhone = phone.startsWith('256') ? '0' + phone.slice(3) : phone;
      const resp = await fetch(`${cfg.flutterwave.baseUrl}/charges?type=mobile_money_uganda`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.flutterwave.secretKey}`,
        },
        body: JSON.stringify({
          tx_ref: idemKey,
          amount: amountUgx,
          currency: 'UGX',
          network: channel === 'mtn_momo' ? 'MTN' : 'AIRTEL',
          email: order.customer_email || 'sales@prisons.go.ug',
          phone_number: localPhone,
          fullname: order.customer_name,
          redirect_url: 'https://uganda-prisons-store.netlify.app/',
          meta: { order_reference: order.reference_code },
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok || rawResp.status !== 'success') {
        throw new Error(rawResp?.message || `Flutterwave Uganda Mobile Money charge failed (${resp.status})`);
      }
      providerRef = String(rawResp?.data?.id || rawResp?.data?.flw_ref || idemKey);
      checkoutUrl = rawResp?.meta?.authorization?.redirect || '';
      gatewayProvider = 'flutterwave';
      instructions = checkoutUrl
        ? `Flutterwave authorization link generated for +${phone}. Complete authorization in the secure Flutterwave prompt to finalize payment.`
        : `Payment prompt sent via Flutterwave to +${phone} (${channel === 'mtn_momo' ? 'MTN MoMo' : 'Airtel Money'}). Check your phone and enter your Mobile Money PIN to approve.`;
    } else if (cfg.mode === 'live' && cfg.provider === 'intasend' && cfg.intasend.secretKey) {
      // Real IntaSend Uganda MTN & Airtel Mobile Money Collection Push API
      const firstName = String(order.customer_name || 'Customer').trim().split(/\s+/)[0] || 'Customer';
      const resp = await fetch(`${cfg.intasend.baseUrl}/api/v1/payment/intasend-xb-push/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.intasend.secretKey}`,
        },
        body: JSON.stringify({
          amount: amountUgx,
          currency: 'UGX',
          country: 'UG',
          phone_number: phone,
          api_ref: order.reference_code,
          first_name: firstName,
          email: order.customer_email || 'sales@prisons.go.ug',
          narrative: `UPS Market Order ${order.reference_code}`,
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(rawResp?.detail || rawResp?.errors?.[0]?.detail || `IntaSend Uganda collection request failed (${resp.status})`);
      }
      providerRef = rawResp?.invoice?.invoice_id || rawResp?.invoice_id || rawResp?.id || `INTS-${Date.now()}`;
      gatewayProvider = 'intasend';
      instructions = `Payment prompt sent via IntaSend to +${phone}. Check your phone and enter your Mobile Money PIN to approve.`;
    } else if (cfg.mode === 'live' && cfg.provider === 'mtn_direct' && channel === 'mtn_momo' && cfg.mtnDirect.subscriptionKey) {
      // Real MTN MoMo Open API Direct Collection (RequestToPay)
      const basicAuth = Buffer.from(`${cfg.mtnDirect.apiUser}:${cfg.mtnDirect.apiKey}`).toString('base64');
      const tokenRes = await fetch(`${cfg.mtnDirect.baseUrl}/collection/token/`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Ocp-Apim-Subscription-Key': cfg.mtnDirect.subscriptionKey,
        },
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        throw new Error('Could not authenticate with MTN MoMo Open API. Check API User, API Key, and Subscription Key.');
      }
      const xRefId = crypto.randomUUID();
      const payRes = await fetch(`${cfg.mtnDirect.baseUrl}/collection/v1_0/requesttopay`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'X-Reference-Id': xRefId,
          'X-Target-Environment': cfg.mtnDirect.targetEnv,
          'Ocp-Apim-Subscription-Key': cfg.mtnDirect.subscriptionKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: String(amountUgx),
          currency: cfg.mtnDirect.targetEnv === 'sandbox' ? 'EUR' : 'UGX',
          externalId: order.reference_code,
          payer: { partyIdType: 'MSISDN', partyId: phone },
          payerMessage: `UPS Market ${order.reference_code}`,
          payeeNote: 'Uganda Prisons Service Products Store',
        }),
      });
      if (!payRes.ok && payRes.status !== 202) {
        const errBody = await payRes.text().catch(() => '');
        throw new Error(`MTN MoMo RequestToPay failed (${payRes.status}): ${errBody}`);
      }
      providerRef = xRefId;
      gatewayProvider = 'mtn_direct';
      rawResp = { referenceId: xRefId, status: payRes.status };
      instructions = `MTN MoMo prompt sent to +${phone}. Check your phone and enter your MTN MoMo PIN to authorize.`;
    } else if (cfg.mode === 'live' && cfg.provider === 'rukapay' && cfg.rukapay.apiKey) {
      // Real RukaPay Uganda Collection API
      const resp = await fetch(`${cfg.rukapay.baseUrl}/v1/collections`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.rukapay.apiKey}`,
          'X-Secret-Key': cfg.rukapay.secretKey,
        },
        body: JSON.stringify({
          amount: amountUgx,
          currency: 'UGX',
          phone,
          network: channel === 'mtn_momo' ? 'MTN' : 'AIRTEL',
          reference: order.reference_code,
          description: `UPS Market Order ${order.reference_code}`,
        }),
      });
      rawResp = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(rawResp?.message || `RukaPay request failed (${resp.status})`);
      }
      providerRef = rawResp?.transaction_id || rawResp?.reference || `RUKA-${Date.now()}`;
      gatewayProvider = 'rukapay';
      instructions = `Payment prompt sent via RukaPay to +${phone}. Approve on your phone to complete payment.`;
    } else {
      // Built-in Gateway Sandbox Mode (full real webhook/verification lifecycle)
      const prefix = channel === 'mtn_momo' ? 'SBX-MTN' : 'SBX-AIR';
      providerRef = `${prefix}-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 999)}`;
      gatewayProvider = 'sandbox';
      rawResp = { mode: 'sandbox', phone, channel, amountUgx, promptSent: true };
      instructions = `Sandbox prompt sent to +${phone} (${channelLabel(channel)}). Use the verification controls below to simulate customer PIN approval, rejection, or duplicate callback.`;
    }
  }

  const paymentId = await insertAndGetId(
    `INSERT INTO payments (
      order_id, order_reference, idempotency_key, payment_method, channel_code,
      gateway_provider, payer_phone, payer_account, amount_ugx, currency,
      status, provider_ref, bank_payment_ref, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UGX', ?, ?, ?, ?, ?)`,
    [
      order.id,
      order.reference_code,
      idemKey,
      method,
      channel,
      gatewayProvider,
      phone,
      channel === 'bank_transfer' ? cfg.bank.accountNumber : '',
      amountUgx,
      status,
      providerRef,
      bankPaymentRef,
      now,
      now,
    ]
  );

  // Record initiation audit row (verified = 0 — NEVER generate a paid receipt on initiation!)
  try {
    await run(
      `INSERT INTO payment_transactions (payment_id, order_id, gateway_provider, provider_tx_id, provider_status, verified_amount_ugx, currency, raw_response, verified, created_at)
       VALUES (?, ?, ?, ?, 'INITIATED', 0, 'UGX', ?, 0, ?)`,
      [paymentId, order.id, gatewayProvider, `${providerRef}:INIT`, JSON.stringify(rawResp), now]
    );
  } catch {
    // Ignore if duplicate init key
  }

  // Update order payment_method & status to pending_approval / pending_proof
  await run(
    `UPDATE orders SET payment_method = ?, payment_tx_ref = ?, payment_status = ?, updated_at = ? WHERE id = ?`,
    [
      method,
      providerRef,
      channel === 'cash_on_delivery' ? 'pay_on_delivery_pending' : 'pending_proof',
      now,
      order.id,
    ]
  );

  const payment = await get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  await logActivity({
    actorType: 'customer',
    actorName: order.customer_name,
    actorContact: phone || order.customer_phone,
    category: 'payment',
    actionType: 'PAYMENT_INITIATED',
    summary: `${order.customer_name} initiated ${method} payment of UGX ${amountUgx.toLocaleString('en-UG')} for Order ${order.reference_code} (Ref: ${providerRef}).`,
  });

  return {
    payment,
    gatewayMode: cfg.mode,
    gatewayProvider,
    instructions,
    checkoutUrl: checkoutUrl || null,
    bankDetails: channel === 'bank_transfer' ? { ...cfg.bank, paymentRef: bankPaymentRef } : null,
  };
}

async function verifyAndCompletePayment({
  payment,
  order,
  providerRef,
  providerStatus = 'COMPLETE',
  verifiedAmountUgx,
  rawResponse = {},
  verifiedBy = 'Automated Payment Gateway',
  gatewayProvider,
}) {
  const targetOrder = order || (await get('SELECT * FROM orders WHERE id = ?', [payment.order_id]));
  if (!targetOrder) throw new Error('Associated order not found.');

  await syncOrderItems(targetOrder);

  // 1. DUPLICATE PROTECTION: if already paid or receipt already issued, do NOT double-record revenue!
  const existingReceipt = await get('SELECT * FROM receipts WHERE order_id = ?', [targetOrder.id]);
  if ((payment && payment.status === 'paid') || existingReceipt) {
    return {
      ok: true,
      duplicate: true,
      message: 'Duplicate payment notification ignored — transaction already verified and recorded.',
      order: targetOrder,
      payment,
      receipt: existingReceipt,
    };
  }

  // 2. AMOUNT INTEGRITY CHECK: verified amount must match original order total
  const expectedAmount = Number(targetOrder.total_ugx);
  const actualAmount = Number(verifiedAmountUgx ?? expectedAmount);
  if (actualAmount < expectedAmount) {
    throw new Error(
      `Payment amount mismatch: expected UGX ${expectedAmount.toLocaleString('en-UG')}, received UGX ${actualAmount.toLocaleString('en-UG')}.`
    );
  }

  const now = new Date().toISOString();
  const saleDate = now.slice(0, 10);
  const finalProviderRef = String(providerRef || payment?.provider_ref || targetOrder.payment_tx_ref || `VER-${Date.now()}`).trim();
  const providerName = gatewayProvider || payment?.gateway_provider || 'manual_admin';
  const channel = payment?.channel_code || channelFromMethod(targetOrder.payment_method);

  // Ensure a payment row exists (e.g. if Admin verified an older manual order directly)
  let paymentRow = payment;
  if (!paymentRow) {
    const pid = await insertAndGetId(
      `INSERT INTO payments (
        order_id, order_reference, idempotency_key, payment_method, channel_code,
        gateway_provider, payer_phone, amount_ugx, currency, status, provider_ref,
        paid_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UGX', 'paid', ?, ?, ?, ?)`,
      [
        targetOrder.id,
        targetOrder.reference_code,
        `ADM-${targetOrder.reference_code}-${Date.now()}`,
        targetOrder.payment_method,
        channel,
        providerName,
        normalizeUgPhone(targetOrder.customer_phone),
        expectedAmount,
        finalProviderRef,
        now,
        now,
        now,
      ]
    );
    paymentRow = await get('SELECT * FROM payments WHERE id = ?', [pid]);
  } else {
    await run(
      `UPDATE payments SET status = 'paid', provider_ref = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
      [finalProviderRef, now, now, paymentRow.id]
    );
    paymentRow = await get('SELECT * FROM payments WHERE id = ?', [paymentRow.id]);
  }

  // 3. Log verified transaction in payment_transactions (with unique provider_tx_id guard)
  const txKey = `${finalProviderRef}:VERIFIED`;
  const existingPtx = await get(
    'SELECT id FROM payment_transactions WHERE gateway_provider = ? AND provider_tx_id = ?',
    [providerName, txKey]
  );
  if (!existingPtx) {
    await run(
      `INSERT INTO payment_transactions (payment_id, order_id, gateway_provider, provider_tx_id, provider_status, verified_amount_ugx, currency, raw_response, verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'UGX', ?, 1, ?)`,
      [paymentRow.id, targetOrder.id, providerName, txKey, providerStatus, actualAmount, JSON.stringify(rawResponse), now]
    );
  }

  // 4. Update Order to PAID / VERIFIED and deduct product stock safely
  const wasAlreadyVerified = targetOrder.payment_status === 'verified';
  await run(
    `UPDATE orders
     SET payment_status = 'verified',
         order_status = CASE WHEN order_status = 'pending_verification' THEN 'verified' ELSE order_status END,
         payment_tx_ref = ?,
         verified_by = ?,
         verified_at = ?,
         updated_at = ?
     WHERE id = ?`,
    [finalProviderRef, verifiedBy, now, now, targetOrder.id]
  );

  if (!wasAlreadyVerified) {
    const items = parseOrderItems(targetOrder);
    for (const item of items) {
      if (item.product_id) {
        await run(
          'UPDATE products SET stock_qty = CASE WHEN stock_qty >= ? THEN stock_qty - ? ELSE 0 END WHERE id = ?',
          [Number(item.quantity || 1), Number(item.quantity || 1), Number(item.product_id)]
        );
      }
    }
  }

  // 5. Generate Official Verified Receipt (ONLY after payment verified!)
  const receiptNumber = await generateReceiptNumber();
  const receiptPdfUrl = `/api/payments/receipt/${encodeURIComponent(receiptNumber)}/pdf`;
  // Automatically attach verified official PDF receipt copy to Admin Order record!
  await run(
    `UPDATE orders SET payment_proof_url = CASE WHEN payment_proof_url = '' OR payment_proof_url IS NULL THEN ? ELSE payment_proof_url END WHERE id = ?`,
    [receiptPdfUrl, targetOrder.id]
  );
  const deliverySummary =
    targetOrder.delivery_type === 'bulk_free_delivery'
      ? `Free Bulk Door Delivery — ${targetOrder.delivery_address} (${targetOrder.district})`
      : `Prison Unit Pickup — ${targetOrder.prison_unit}`;

  const receiptId = await insertAndGetId(
    `INSERT INTO receipts (
      receipt_number, order_id, order_reference, payment_id, customer_name, customer_phone,
      customer_email, payment_method, channel_code, provider_ref, subtotal_ugx,
      delivery_fee_ugx, amount_paid_ugx, currency, items_json, delivery_summary, issued_by, issued_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UGX', ?, ?, ?, ?)`,
    [
      receiptNumber,
      targetOrder.id,
      targetOrder.reference_code,
      paymentRow.id,
      targetOrder.customer_name,
      targetOrder.customer_phone,
      targetOrder.customer_email || '',
      targetOrder.payment_method,
      channel,
      finalProviderRef,
      Number(targetOrder.subtotal_ugx || expectedAmount),
      Number(targetOrder.delivery_fee_ugx || 0),
      expectedAmount,
      targetOrder.items_json || '[]',
      deliverySummary,
      verifiedBy,
      now,
    ]
  );

  // 6. Atomically update daily_sales financial summary
  await upsertDailySalesForPayment({ saleDate, amountUgx: expectedAmount, channelCode: channel, isRefund: false });

  // 7. Auto-record in Financial Transactions Ledger (deduplicated per order_id)
  const existingLedger = await get("SELECT id FROM transactions WHERE order_id = ? AND tx_type = 'income'", [
    targetOrder.id,
  ]);
  if (!existingLedger) {
    const items = parseOrderItems(targetOrder);
    const primaryCat = items[0]?.category ? `${items[0].category} Sales` : 'Store Sales';
    const desc = `Verified sale (${receiptNumber}) — Order ${targetOrder.reference_code}: ${items
      .map((i) => `${i.quantity}x ${i.name}`)
      .join(', ')}`;
    await run(
      `INSERT INTO transactions (tx_date, tx_type, category, payment_method, amount_ugx, reference_code, customer_or_party, description, order_id, recorded_by, created_at)
       VALUES (?, 'income', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        saleDate,
        primaryCat,
        targetOrder.payment_method,
        expectedAmount,
        receiptNumber,
        targetOrder.customer_name,
        desc.slice(0, 300),
        targetOrder.id,
        verifiedBy,
        now,
      ]
    );
  }

  const updatedOrder = await get('SELECT * FROM orders WHERE id = ?', [targetOrder.id]);
  const receipt = await get('SELECT * FROM receipts WHERE id = ?', [receiptId]);
  await logActivity({
    actorType: 'customer',
    actorName: updatedOrder.customer_name,
    actorContact: updatedOrder.customer_phone,
    category: 'payment',
    actionType: 'PAYMENT_PAID',
    summary: `PAID: ${updatedOrder.customer_name} completed ${updatedOrder.payment_method} payment of UGX ${expectedAmount.toLocaleString('en-UG')} for ${updatedOrder.reference_code}. Official Receipt ${receiptNumber} issued!`,
  });

  // 8. Send Yoola SMS confirmation asynchronously
  const sms = await sendPaymentVerifiedSms({
    ...updatedOrder,
    reference_code: `${updatedOrder.reference_code} | Receipt: ${receiptNumber}`,
  }).catch((e) => ({ ok: false, error: e.message }));

  return {
    ok: true,
    duplicate: false,
    order: { ...updatedOrder, items: parseOrderItems(updatedOrder) },
    payment: paymentRow,
    receipt: { ...receipt, items: parseOrderItems(receipt) },
    sms,
  };
}

function classifyPaymentFailure(reason, explicitCategory = '') {
  if (['insufficient_funds', 'technical_error', 'user_cancelled'].includes(explicitCategory)) {
    return explicitCategory;
  }
  const r = String(reason || '').toLowerCase();
  if (/insufficient|low balance|not enough|balance|funds/.test(r)) return 'insufficient_funds';
  if (/cancel|declined|aborted|rejected by user/.test(r)) return 'user_cancelled';
  return 'technical_error';
}

async function markPaymentFailed({
  payment,
  status = 'failed',
  reason = 'Payment was not approved or failed.',
  failureCategory = '',
  rawResponse = {},
}) {
  const now = new Date().toISOString();
  const normalized = status === 'cancelled' ? 'cancelled' : 'failed';
  const category = classifyPaymentFailure(reason, normalized === 'cancelled' ? 'user_cancelled' : failureCategory);
  const adminActionRequired = category === 'technical_error' ? 1 : 0;

  if (payment.status === 'paid') {
    return { ok: false, message: 'Cannot fail a payment that is already paid.' };
  }

  await run(
    `UPDATE payments SET status = ?, failure_reason = ?, failure_category = ?, admin_action_required = ?, admin_notified = ?, updated_at = ? WHERE id = ?`,
    [normalized, reason, category, adminActionRequired, adminActionRequired, now, payment.id]
  );

  await run(`UPDATE orders SET payment_status = 'rejected', admin_notes = ?, updated_at = ? WHERE id = ?`, [
    `[${category.toUpperCase()}] ${reason}`,
    now,
    payment.order_id,
  ]);

  try {
    await run(
      `INSERT INTO payment_transactions (payment_id, order_id, gateway_provider, provider_tx_id, provider_status, verified_amount_ugx, currency, raw_response, verified, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 'UGX', ?, 0, ?)`,
      [
        payment.id,
        payment.order_id,
        payment.gateway_provider,
        `${payment.provider_ref || payment.id}:${normalized.toUpperCase()}:${Date.now()}`,
        `${normalized.toUpperCase()}:${category.toUpperCase()}`,
        JSON.stringify({ ...rawResponse, failure_category: category, admin_action_required: Boolean(adminActionRequired) }),
        now,
      ]
    );
  } catch {
    // audit log best-effort
  }

  const order = await get('SELECT * FROM orders WHERE id = ?', [payment.order_id]);
  let customerSms = null;
  let adminSms = null;

  if (order) {
    // 1. ALWAYS notify the customer via Yoola SMS about the unsuccessful payment
    const friendlyMsg =
      category === 'insufficient_funds'
        ? `UPS Market (${order.reference_code}): Your ${order.payment_method} payment of UGX ${Number(order.total_ugx).toLocaleString('en-UG')} was unsuccessful due to insufficient balance. Top up and retry anytime in the app.`
        : category === 'user_cancelled'
        ? `UPS Market (${order.reference_code}): Payment was cancelled before PIN confirmation. Your order is saved—you can retry payment anytime.`
        : `UPS Market (${order.reference_code}): Your payment failed due to a technical/network issue (${reason}). Our Admin team has been alerted to assist you with an alternative payment option.`;

    customerSms = await sendYoolaSms({
      phone: order.customer_phone,
      message: friendlyMsg,
      eventType: `payment_failed_${category}`,
      referenceCode: order.reference_code,
    }).catch((e) => ({ ok: false, error: e.message }));

    // 2. If TECHNICAL FAILURE: notify Admin immediately (in-app alert + Admin SMS) so Admin can offer another payment option!
    // If INSUFFICIENT FUNDS: Admin ignores (admin_action_required = 0).
    if (adminActionRequired === 1) {
      const cfg = await getGatewayConfig();
      await run(
        `INSERT INTO security_events (event_type, severity, ip_address, path, user_identifier, details, created_at)
         VALUES ('PAYMENT_TECHNICAL_FAILURE', 'high', '', '/api/payments', ?, ?, ?)`,
        [
          order.customer_phone,
          `ACTION REQUIRED — Order ${order.reference_code} (${order.customer_name}, ${order.customer_phone}, UGX ${Number(order.total_ugx).toLocaleString('en-UG')}) failed due to TECHNICAL ISSUE: ${reason}. Contact customer with alternative payment option.`,
          now,
        ]
      ).catch(() => {});

      if (cfg.adminAlertPhone) {
        adminSms = await sendYoolaSms({
          phone: cfg.adminAlertPhone,
          message: `UPS ADMIN ALERT: Technical payment failure on ${order.reference_code} (${order.customer_name}, ${order.customer_phone}, UGX ${Number(order.total_ugx).toLocaleString('en-UG')}). Reason: ${reason}. Please offer alternative payment.`,
          eventType: 'admin_payment_tech_alert',
          referenceCode: order.reference_code,
        }).catch((e) => ({ ok: false, error: e.message }));
      }
    }
  }

  const updatedPayment = await get('SELECT * FROM payments WHERE id = ?', [payment.id]);
  await logActivity({
    actorType: 'customer',
    actorName: order?.customer_name || 'Customer',
    actorContact: order?.customer_phone || payment.payer_phone,
    category: 'payment',
    actionType: 'PAYMENT_FAILED',
    summary: `PAYMENT ${normalized.toUpperCase()} [${category.toUpperCase()}]: ${order?.customer_name || 'Customer'} (${order?.reference_code || payment.order_reference}) — UGX ${Number(payment.amount_ugx).toLocaleString('en-UG')}. Reason: ${reason}`,
  });
  return {
    ok: true,
    payment: updatedPayment,
    order,
    failureCategory: category,
    adminActionRequired: Boolean(adminActionRequired),
    customerSms,
    adminSms,
  };
}

async function processRefund({ orderId, amountUgx, reason, adminName }) {
  const order = await get('SELECT * FROM orders WHERE id = ?', [Number(orderId)]);
  if (!order) throw new Error('Order not found.');
  if (order.payment_status !== 'verified') {
    throw new Error('Only verified paid orders can be refunded.');
  }

  const existingRefund = await get("SELECT id FROM refunds WHERE order_id = ? AND status = 'completed'", [order.id]);
  if (existingRefund) throw new Error('This order has already been refunded.');

  const refundAmt = Math.min(Number(amountUgx || order.total_ugx), Number(order.total_ugx));
  if (refundAmt <= 0) throw new Error('Refund amount must be greater than 0.');

  const now = new Date().toISOString();
  const saleDate = now.slice(0, 10);
  const year = new Date().getFullYear();
  const refundCode = `RFD-${year}-${String(Date.now()).slice(-6)}`;
  const payment = await get("SELECT * FROM payments WHERE order_id = ? AND status = 'paid' ORDER BY id DESC LIMIT 1", [
    order.id,
  ]);

  const refundId = await insertAndGetId(
    `INSERT INTO refunds (refund_code, order_id, order_reference, payment_id, amount_ugx, payment_method, reason, status, processed_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`,
    [
      refundCode,
      order.id,
      order.reference_code,
      payment?.id || null,
      refundAmt,
      order.payment_method,
      reason || 'Admin issued customer refund',
      adminName || 'UPS Admin',
      now,
    ]
  );

  if (payment) {
    await run(`UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?`, [now, payment.id]);
  }
  await run(`UPDATE orders SET payment_status = 'refunded', order_status = 'cancelled', admin_notes = ?, updated_at = ? WHERE id = ?`, [
    `Refunded (${refundCode}): ${reason || 'Customer refund'}`,
    now,
    order.id,
  ]);

  await upsertDailySalesForPayment({ saleDate, amountUgx: refundAmt, channelCode: channelFromMethod(order.payment_method), isRefund: true });

  await run(
    `INSERT INTO transactions (tx_date, tx_type, category, payment_method, amount_ugx, reference_code, customer_or_party, description, order_id, recorded_by, created_at)
     VALUES (?, 'expense', 'Customer Refunds', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      saleDate,
      order.payment_method,
      refundAmt,
      refundCode,
      order.customer_name,
      `Refund for Order ${order.reference_code}: ${reason || 'Admin refund'}`,
      order.id,
      adminName || 'UPS Admin',
      now,
    ]
  );

  return get('SELECT * FROM refunds WHERE id = ?', [refundId]);
}

async function verifyFlutterwaveOnServer({ flwTxId, txRef }) {
  const cfg = await getGatewayConfig();
  if (!cfg.flutterwave.secretKey) return null;
  const endpoint = flwTxId && /^\d+$/.test(String(flwTxId))
    ? `${cfg.flutterwave.baseUrl}/transactions/${encodeURIComponent(flwTxId)}/verify`
    : `${cfg.flutterwave.baseUrl}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`;
  const resp = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${cfg.flutterwave.secretKey}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.status !== 'success') return null;
  return data.data || null;
}

async function pollLiveProviderStatus(payment) {
  if (!payment || payment.status === 'paid' || payment.status === 'failed' || payment.status === 'cancelled') {
    return payment;
  }
  const cfg = await getGatewayConfig();

  if (payment.gateway_provider === 'flutterwave' && cfg.flutterwave.secretKey) {
    try {
      const tx = await verifyFlutterwaveOnServer({
        flwTxId: payment.provider_ref,
        txRef: payment.idempotency_key,
      });
      if (tx) {
        const st = String(tx.status || '').toLowerCase();
        if (st === 'successful' && String(tx.currency || 'UGX').toUpperCase() === 'UGX') {
          await verifyAndCompletePayment({
            payment,
            providerRef: tx.flw_ref || String(tx.id || payment.provider_ref),
            providerStatus: 'SUCCESSFUL',
            verifiedAmountUgx: Number(tx.amount || payment.amount_ugx),
            rawResponse: tx,
            verifiedBy: 'Flutterwave Uganda Gateway',
            gatewayProvider: 'flutterwave',
          });
        } else if (st === 'failed' || st === 'cancelled') {
          await markPaymentFailed({
            payment,
            status: st,
            reason: tx.processor_response || 'Flutterwave transaction failed or was cancelled.',
            rawResponse: tx,
          });
        }
      }
    } catch {
      // keep polling
    }
  } else if (payment.gateway_provider === 'intasend' && cfg.intasend.secretKey && payment.provider_ref) {
    try {
      const resp = await fetch(`${cfg.intasend.baseUrl}/api/v1/payment/status/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.intasend.secretKey}`,
        },
        body: JSON.stringify({ invoice_id: payment.provider_ref }),
      });
      const data = await resp.json().catch(() => ({}));
      const state = String(data?.invoice?.state || '').toUpperCase();
      if (state === 'COMPLETE' || state === 'COMPLETED' || state === 'PAID') {
        await verifyAndCompletePayment({
          payment,
          providerRef: data?.invoice?.provider_ref || data?.invoice?.mpesa_reference || data?.invoice?.invoice_id || payment.provider_ref,
          providerStatus: state,
          verifiedAmountUgx: Number(data?.invoice?.value || payment.amount_ugx),
          rawResponse: data,
          verifiedBy: 'IntaSend Uganda Gateway',
          gatewayProvider: 'intasend',
        });
      } else if (state === 'FAILED' || state === 'CANCELLED') {
        await markPaymentFailed({
          payment,
          status: state.toLowerCase(),
          reason: data?.invoice?.failed_reason || 'Transaction failed on mobile money.',
          rawResponse: data,
        });
      }
    } catch {
      // keep waiting
    }
  } else if (payment.gateway_provider === 'mtn_direct' && cfg.mtnDirect.subscriptionKey && payment.provider_ref) {
    try {
      const basicAuth = Buffer.from(`${cfg.mtnDirect.apiUser}:${cfg.mtnDirect.apiKey}`).toString('base64');
      const tokenRes = await fetch(`${cfg.mtnDirect.baseUrl}/collection/token/`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Ocp-Apim-Subscription-Key': cfg.mtnDirect.subscriptionKey,
        },
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (tokenData.access_token) {
        const stRes = await fetch(
          `${cfg.mtnDirect.baseUrl}/collection/v1_0/requesttopay/${encodeURIComponent(payment.provider_ref)}`,
          {
            headers: {
              Authorization: `Bearer ${tokenData.access_token}`,
              'X-Target-Environment': cfg.mtnDirect.targetEnv,
              'Ocp-Apim-Subscription-Key': cfg.mtnDirect.subscriptionKey,
            },
          }
        );
        const data = await stRes.json().catch(() => ({}));
        const state = String(data?.status || '').toUpperCase();
        if (state === 'SUCCESSFUL') {
          await verifyAndCompletePayment({
            payment,
            providerRef: data.financialTransactionId || payment.provider_ref,
            providerStatus: state,
            verifiedAmountUgx: Number(data.amount || payment.amount_ugx),
            rawResponse: data,
            verifiedBy: 'MTN MoMo Open API',
            gatewayProvider: 'mtn_direct',
          });
        } else if (state === 'FAILED' || state === 'REJECTED') {
          await markPaymentFailed({
            payment,
            status: 'failed',
            reason: data.reason || 'MTN MoMo payment rejected or timed out.',
            rawResponse: data,
          });
        }
      }
    } catch {
      // keep waiting
    }
  }

  return get('SELECT * FROM payments WHERE id = ?', [payment.id]);
}

module.exports = {
  normalizeUgPhone,
  channelFromMethod,
  channelLabel,
  getGatewayConfig,
  syncOrderItems,
  initiatePayment,
  verifyAndCompletePayment,
  markPaymentFailed,
  processRefund,
  verifyFlutterwaveOnServer,
  pollLiveProviderStatus,
  parseOrderItems,
};
