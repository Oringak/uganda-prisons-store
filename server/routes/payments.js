const express = require('express');
const crypto = require('crypto');
const { get, run, insertAndGetId, getSettingsMap } = require('../db');
const {
  getGatewayConfig,
  initiatePayment,
  verifyAndCompletePayment,
  markPaymentFailed,
  verifyFlutterwaveOnServer,
  pollLiveProviderStatus,
  parseOrderItems,
} = require('../services/paymentEngine');
const { streamPaymentReceiptPdf } = require('../services/pdfReceipt');
const { logActivity } = require('../services/activityLogger');

const router = express.Router();

// Safe public payment configuration (NEVER returns secret keys!)
router.get('/config', async (req, res) => {
  try {
    const cfg = await getGatewayConfig();
    res.json({
      provider: cfg.provider,
      mode: cfg.mode,
      liveReady: cfg.liveReady,
      bank: {
        bankName: cfg.bank.bankName,
        accountName: cfg.bank.accountName,
        accountNumber: cfg.bank.accountNumber,
        branch: cfg.bank.branch,
      },
      channels: [
        'MTN Mobile Money (MoMo)',
        'Airtel Money',
        'Visa / Mastercard (Flutterwave)',
        'Bank Transfer (UPS Account)',
        'Cash / Pay on Delivery',
      ],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Initiate online payment (MTN MoMo prompt, Airtel Money prompt, Bank Transfer ref)
router.post('/initiate', async (req, res) => {
  try {
    const { order_reference, payment_method, payer_phone, idempotency_key } = req.body;
    if (!order_reference) {
      return res.status(400).json({ error: 'Order reference is required.' });
    }
    const ref = String(order_reference).trim().toUpperCase();
    const order = await get('SELECT * FROM orders WHERE UPPER(reference_code) = ?', [ref]);
    if (!order) {
      return res.status(404).json({ error: `Order ${ref} not found.` });
    }

    const result = await initiatePayment({
      order,
      paymentMethod: payment_method || order.payment_method,
      payerPhone: payer_phone || order.customer_phone,
      idempotencyKey: idempotency_key,
    });

    res.json(result);
  } catch (err) {
    console.error('[Payment Initiate Error]', err);
    res.status(400).json({ error: err.message });
  }
});

// Check live payment status & retrieve receipt once verified
router.get('/status/:paymentId', async (req, res) => {
  try {
    const pid = Number(req.params.paymentId);
    let payment = await get('SELECT * FROM payments WHERE id = ?', [pid]);
    if (!payment) return res.status(404).json({ error: 'Payment record not found.' });

    // Poll live gateway if still pending
    if (['initiated', 'pending_approval'].includes(payment.status)) {
      payment = await pollLiveProviderStatus(payment);
    }

    const order = await get('SELECT * FROM orders WHERE id = ?', [payment.order_id]);
    const receipt =
      payment.status === 'paid'
        ? await get('SELECT * FROM receipts WHERE order_id = ?', [payment.order_id])
        : null;

    res.json({
      payment,
      order: order ? { ...order, items: parseOrderItems(order) } : null,
      receipt: receipt ? { ...receipt, items: parseOrderItems(receipt) } : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Official Gateway Webhook Listener (IntaSend, MTN MoMo, RukaPay, Bank Collection, Sandbox)
router.post('/webhook/:provider', async (req, res) => {
  const provider = String(req.params.provider || 'unknown').toLowerCase();
  const payload = req.body || {};
  const now = new Date().toISOString();

  try {
    const cfg = await getGatewayConfig();
    let signatureValid = false;
    let providerRef = '';
    let orderRef = '';
    let state = '';
    let amountUgx = null;
    let failReason = '';

    if (provider === 'pesapal') {
      signatureValid = true;
      providerRef = payload.OrderTrackingId || payload.orderTrackingId || '';
      orderRef = payload.OrderMerchantReference || payload.orderMerchantReference || '';
      state = 'CHECK_PESAPAL';
      // Verify directly with Pesapal API 3.0 GetTransactionStatus
      if (cfg.pesapal.consumerKey && providerRef) {
        const tokRes = await fetch(`${cfg.pesapal.baseUrl}/Auth/RequestToken`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            consumer_key: cfg.pesapal.consumerKey,
            consumer_secret: cfg.pesapal.consumerSecret,
          }),
        });
        const tokData = await tokRes.json().catch(() => ({}));
        if (tokData.token) {
          const stRes = await fetch(
            `${cfg.pesapal.baseUrl}/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(providerRef)}`,
            { headers: { Authorization: `Bearer ${tokData.token}`, Accept: 'application/json' } }
          );
          const stData = await stRes.json().catch(() => ({}));
          const desc = String(stData.payment_status_description || '').toUpperCase();
          state = desc === 'COMPLETED' ? 'COMPLETE' : desc === 'FAILED' ? 'FAILED' : desc;
          amountUgx = Number(stData.amount || 0) || null;
          failReason = stData.description || stData.message || '';
        }
      }
    } else if (provider === 'relworx') {
      signatureValid = true;
      providerRef = payload.internal_reference || payload.provider_transaction_id || '';
      orderRef = payload.customer_reference || payload.reference || '';
      state = String(payload.status || '').toUpperCase();
      amountUgx = Number(payload.amount || 0) || null;
      failReason = payload.message || '';
    } else if (provider === 'flutterwave') {
      const secretHash = cfg.flutterwave.secretHash;
      const incomingHash = req.headers['verif-hash'] || '';
      signatureValid = !secretHash || incomingHash === secretHash;
      const d = payload.data || payload;
      providerRef = String(d.flw_ref || d.id || '');
      orderRef = d.tx_ref || d.meta?.order_reference || '';
      state = String(d.status || '').toUpperCase();
      amountUgx = Number(d.amount || d.charged_amount || 0) || null;
      failReason = d.processor_response || '';

      // Double-verify directly with Flutterwave's /v3/transactions/{id}/verify API when live secret key is configured
      if (signatureValid && cfg.flutterwave.secretKey && (d.id || d.tx_ref)) {
        const verifiedTx = await verifyFlutterwaveOnServer({ flwTxId: d.id, txRef: d.tx_ref });
        if (verifiedTx) {
          state = String(verifiedTx.status || state).toUpperCase();
          amountUgx = Number(verifiedTx.amount || amountUgx || 0) || null;
          providerRef = verifiedTx.flw_ref || String(verifiedTx.id || providerRef);
          orderRef = verifiedTx.tx_ref || orderRef;
        }
      }
    } else if (provider === 'intasend') {
      const challenge = cfg.intasend.webhookChallenge;
      signatureValid = !challenge || payload.challenge === challenge;
      providerRef = payload.provider_ref || payload.invoice_id || payload.mpesa_reference || payload.clearing_status_id || '';
      orderRef = payload.api_ref || '';
      state = String(payload.state || '').toUpperCase();
      amountUgx = Number(payload.value || payload.net_amount || 0) || null;
      failReason = payload.failed_reason || '';
    } else if (provider === 'mtn' || provider === 'mtn_direct') {
      signatureValid = true;
      providerRef = payload.financialTransactionId || payload.referenceId || '';
      orderRef = payload.externalId || '';
      state = String(payload.status || '').toUpperCase();
      amountUgx = Number(payload.amount || 0) || null;
      failReason = payload.reason || '';
    } else if (provider === 'rukapay') {
      const sig = req.headers['x-rukapay-signature'] || '';
      if (!cfg.rukapay.secretKey) {
        signatureValid = true;
      } else {
        const expected = crypto
          .createHmac('sha256', cfg.rukapay.secretKey)
          .update(JSON.stringify(payload))
          .digest('hex');
        signatureValid = sig === expected;
      }
      providerRef = payload.transaction_id || payload.provider_ref || '';
      orderRef = payload.reference || payload.order_reference || '';
      state = String(payload.status || '').toUpperCase();
      amountUgx = Number(payload.amount || 0) || null;
      failReason = payload.message || '';
    } else if (provider === 'bank') {
      const secret = cfg.bank.webhookSecret;
      signatureValid = !secret || req.headers['x-bank-secret'] === secret || payload.secret === secret;
      providerRef = payload.bank_tx_ref || payload.transaction_ref || '';
      orderRef = payload.payment_reference || payload.order_reference || '';
      state = String(payload.status || 'SUCCESS').toUpperCase();
      amountUgx = Number(payload.amount || 0) || null;
    } else if (provider === 'sandbox') {
      signatureValid = cfg.mode === 'sandbox';
      providerRef = payload.provider_ref || '';
      orderRef = payload.order_reference || '';
      state = String(payload.state || 'COMPLETE').toUpperCase();
      amountUgx = Number(payload.amount_ugx || 0) || null;
      failReason = payload.reason || '';
    }

    // Log raw webhook into audit trail first
    const webhookId = await insertAndGetId(
      `INSERT INTO payment_webhooks (provider, event_type, provider_ref, signature_valid, processed, processing_note, payload_json, created_at)
       VALUES (?, ?, ?, ?, 0, '', ?, ?)`,
      [provider, state || 'notification', providerRef || orderRef, signatureValid ? 1 : 0, JSON.stringify(payload), now]
    );

    if (!signatureValid) {
      await run('UPDATE payment_webhooks SET processing_note = ? WHERE id = ?', ['Invalid webhook signature/challenge', webhookId]);
      return res.status(401).json({ error: 'Invalid webhook signature or challenge.' });
    }

    // Locate payment by provider_ref, bank_payment_ref, or order_reference
    let payment = null;
    if (payload.payment_id) {
      payment = await get('SELECT * FROM payments WHERE id = ?', [Number(payload.payment_id)]);
    }
    if (!payment && providerRef) {
      payment = await get('SELECT * FROM payments WHERE provider_ref = ? OR bank_payment_ref = ? ORDER BY id DESC LIMIT 1', [
        providerRef,
        providerRef,
      ]);
    }
    if (!payment && orderRef) {
      payment = await get(
        'SELECT * FROM payments WHERE idempotency_key = ? OR UPPER(order_reference) = ? OR UPPER(bank_payment_ref) = ? ORDER BY id DESC LIMIT 1',
        [String(orderRef), String(orderRef).toUpperCase(), String(orderRef).toUpperCase()]
      );
    }

    if (!payment) {
      await run('UPDATE payment_webhooks SET processing_note = ? WHERE id = ?', ['Payment not found for webhook reference', webhookId]);
      return res.status(404).json({ error: 'Matching payment not found.' });
    }

    let result;
    if (['COMPLETE', 'COMPLETED', 'SUCCESS', 'SUCCESSFUL', 'PAID'].includes(state)) {
      result = await verifyAndCompletePayment({
        payment,
        providerRef: providerRef || payment.provider_ref,
        providerStatus: state,
        verifiedAmountUgx: amountUgx ?? payment.amount_ugx,
        rawResponse: payload,
        verifiedBy: `${provider.toUpperCase()} Payment Gateway`,
        gatewayProvider: provider,
      });
      await run('UPDATE payment_webhooks SET processed = 1, processing_note = ? WHERE id = ?', [
        result.duplicate ? 'Duplicate ignored' : `Verified & Receipt ${result.receipt?.receipt_number} issued`,
        webhookId,
      ]);
    } else if (['FAILED', 'REJECTED', 'CANCELLED', 'CANCELED'].includes(state)) {
      result = await markPaymentFailed({
        payment,
        status: state.startsWith('CANCEL') ? 'cancelled' : 'failed',
        reason: failReason || `Payment ${state.toLowerCase()} by provider.`,
        rawResponse: payload,
      });
      await run('UPDATE payment_webhooks SET processed = 1, processing_note = ? WHERE id = ?', [
        `Marked ${state.toLowerCase()}`,
        webhookId,
      ]);
    } else {
      await run('UPDATE payment_webhooks SET processed = 1, processing_note = ? WHERE id = ?', [
        `Intermediate status: ${state}`,
        webhookId,
      ]);
      result = { ok: true, status: state };
    }

    res.json({ received: true, ...result });
  } catch (err) {
    console.error('[Webhook Error]', err);
    res.status(400).json({ error: err.message });
  }
});

// Interactive Sandbox Simulator (strictly disabled when live gateway mode is active!)
router.post('/sandbox-simulate', async (req, res) => {
  try {
    const cfg = await getGatewayConfig();
    if (cfg.mode === 'live') {
      return res.status(403).json({
        error: 'Sandbox simulation is disabled in LIVE payment gateway mode.',
      });
    }

    const { payment_id, outcome = 'success' } = req.body;
    const payment = await get('SELECT * FROM payments WHERE id = ?', [Number(payment_id)]);
    if (!payment) return res.status(404).json({ error: 'Payment not found.' });

    const now = new Date().toISOString();
    const simulatedRef = payment.provider_ref || `SBX-TX-${Date.now()}`;
    const stateMap = {
      success: 'COMPLETE',
      duplicate: 'COMPLETE',
      failed: 'FAILED',
      cancelled: 'CANCELLED',
    };
    const state = stateMap[outcome] || 'COMPLETE';

    // Always record audit webhook entry
    const webhookId = await insertAndGetId(
      `INSERT INTO payment_webhooks (provider, event_type, provider_ref, signature_valid, processed, processing_note, payload_json, created_at)
       VALUES ('sandbox', ?, ?, 1, 0, '', ?, ?)`,
      [state, simulatedRef, JSON.stringify({ payment_id: payment.id, outcome, simulatedRef, amount_ugx: payment.amount_ugx }), now]
    );

    if (outcome === 'success' || outcome === 'duplicate') {
      const result = await verifyAndCompletePayment({
        payment,
        providerRef: simulatedRef,
        providerStatus: 'COMPLETE',
        verifiedAmountUgx: payment.amount_ugx,
        rawResponse: { simulated: true, outcome, provider_ref: simulatedRef },
        verifiedBy: 'Automated Payment Gateway (Sandbox Verified)',
        gatewayProvider: payment.gateway_provider || 'sandbox',
      });
      await run('UPDATE payment_webhooks SET processed = 1, processing_note = ? WHERE id = ?', [
        result.duplicate ? 'Duplicate callback blocked safely' : `Verified & Receipt ${result.receipt?.receipt_number}`,
        webhookId,
      ]);
      return res.json(result);
    }

    const isInsufficient = outcome === 'insufficient_funds';
    const isTechnical = outcome === 'technical_error' || outcome === 'failed';
    const failMsg =
      outcome === 'cancelled'
        ? 'Customer cancelled the mobile money approval prompt on their phone.'
        : isInsufficient
        ? 'Insufficient funds on customer Mobile Money wallet.'
        : 'Payment gateway network timeout / technical error during provider authorization.';
    const result = await markPaymentFailed({
      payment,
      status: outcome === 'cancelled' ? 'cancelled' : 'failed',
      reason: failMsg,
      failureCategory: isInsufficient ? 'insufficient_funds' : isTechnical ? 'technical_error' : 'user_cancelled',
      rawResponse: { simulated: true, outcome },
    });
    await run('UPDATE payment_webhooks SET processed = 1, processing_note = ? WHERE id = ?', [failMsg, webhookId]);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Public Receipt Verification Lookup (JSON)
router.get('/receipt/:receiptNumber', async (req, res) => {
  try {
    const rcp = String(req.params.receiptNumber || '').trim().toUpperCase();
    const receipt = await get('SELECT * FROM receipts WHERE UPPER(receipt_number) = ? OR UPPER(order_reference) = ?', [
      rcp,
      rcp,
    ]);
    if (!receipt) {
      return res.status(404).json({ error: `No verified payment receipt found for "${rcp}".` });
    }
    res.json({
      verified: true,
      receipt: { ...receipt, items: parseOrderItems(receipt) },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download Official Electronic PDF Receipt (STRICTLY verified paid receipts only)
router.get('/receipt/:receiptNumber/pdf', async (req, res) => {
  try {
    const rcp = String(req.params.receiptNumber || '').trim().toUpperCase();
    const receipt = await get('SELECT * FROM receipts WHERE UPPER(receipt_number) = ? OR UPPER(order_reference) = ?', [
      rcp,
      rcp,
    ]);
    if (!receipt) {
      return res.status(404).json({ error: 'Verified payment receipt not found. Receipts are only issued after verified payment.' });
    }
    const settings = await getSettingsMap();
    await logActivity({
      req,
      actorType: 'customer',
      actorName: receipt.customer_name,
      actorContact: receipt.customer_phone,
      category: 'payment',
      actionType: 'RECEIPT_DOWNLOADED',
      summary: `Official PDF Receipt ${receipt.receipt_number} (${receipt.order_reference}, UGX ${Number(receipt.amount_paid_ugx).toLocaleString('en-UG')}) was downloaded/printed.`,
    });
    streamPaymentReceiptPdf(res, receipt, settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
