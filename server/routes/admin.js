const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const {
  query,
  get,
  run,
  insertAndGetId,
  upsertSetting,
  getSettingsMap,
  isPostgres,
  getDbLabel,
} = require('../db');
const {
  signAdminToken,
  requireAdmin,
  requireRoles,
  createTrackedSession,
  getClientIp,
} = require('../middleware/auth');
const { logSecurityEvent, scanUploadedFile } = require('../middleware/securityShield');
const { logActivity } = require('../services/activityLogger');
const { uploadMediaFile, getStorageStatus } = require('../services/storage');
const {
  getYoolaConfig,
  sendYoolaSms,
  sendPaymentVerifiedSms,
  sendOrderStatusSms,
} = require('../services/yoolaSms');
const {
  getGatewayConfig,
  verifyAndCompletePayment,
  processRefund,
  channelFromMethod,
} = require('../services/paymentEngine');
const { streamFinancialReportPdf } = require('../services/pdfReceipt');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 55 * 1024 * 1024 }, // supports video adverts up to 55MB
});

function formatOrder(row) {
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  return { ...row, items };
}

function toDbBool(val) {
  const truthy = val === true || val === 'true' || val === 1 || val === '1';
  return isPostgres ? truthy : truthy ? 1 : 0;
}

// ==================== AUTH ====================
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const admin = await get('SELECT * FROM admins WHERE LOWER(email) = LOWER(?)', [email.trim()]);
    if (!admin) {
      await logSecurityEvent({
        eventType: 'FAILED_ADMIN_LOGIN',
        severity: 'medium',
        ip: getClientIp(req),
        path: '/api/admin/login',
        userIdentifier: email.trim(),
        details: `Failed login attempt with unknown admin email "${email.trim()}"`,
      });
      return res.status(401).json({ error: 'Invalid admin email or password.' });
    }
    if (Number(admin.active ?? 1) === 0) {
      return res.status(403).json({ error: 'This admin account has been suspended. Contact Super Administrator.' });
    }
    const ok = await bcrypt.compare(password, admin.password_hash);
    if (!ok) {
      await logSecurityEvent({
        eventType: 'FAILED_ADMIN_LOGIN',
        severity: 'high',
        ip: getClientIp(req),
        path: '/api/admin/login',
        userIdentifier: admin.email,
        details: `Incorrect password entered for admin "${admin.email}"`,
      });
      return res.status(401).json({ error: 'Invalid admin email or password.' });
    }
    await run('UPDATE admins SET last_login_at = ? WHERE id = ?', [new Date().toISOString(), admin.id]).catch(() => {});
    const sid = await createTrackedSession({ userType: 'admin', user: admin, req });
    const token = signAdminToken(admin, sid);
    await logActivity({
      req,
      actorType: 'admin',
      actorId: admin.id,
      actorName: admin.name,
      actorContact: admin.email,
      actorRole: admin.role || 'super_admin',
      category: 'admin',
      actionType: 'ADMIN_LOGIN',
      summary: `${admin.name} (${admin.role || 'super_admin'}) logged into the Admin Center.`,
    });
    res.json({
      token,
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role || 'super_admin',
        avatar_url: admin.avatar_url || '',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Protect all routes below & automatically audit every admin write action
router.use(requireAdmin);
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.path.startsWith('/activity') && !req.path.startsWith('/chat/calls/')) {
    logActivity({
      req,
      actorType: 'admin',
      actorId: req.admin.id,
      actorName: req.admin.name,
      actorContact: req.admin.email,
      actorRole: req.admin.role,
      category: 'admin',
      actionType: `ADMIN_${req.method}`,
      summary: `${req.admin.name} (${req.admin.role}) performed ${req.method} /api/admin${req.path}`,
    }).catch(() => {});
  }
  next();
});

router.get('/me', async (req, res) => {
  res.json({ admin: req.admin });
});

router.post('/change-password', async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const admin = await get('SELECT * FROM admins WHERE id = ?', [req.admin.id]);
    const valid = await bcrypt.compare(currentPassword, admin.password_hash);
    if (!valid) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(newPassword, 10);
    await run('UPDATE admins SET password_hash = ? WHERE id = ?', [hash, admin.id]);
    res.json({ message: 'Admin password updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== DASHBOARD ====================
router.get('/dashboard', async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const [orders, products, adverts, news, transactions, smsLogs, customers, storageStatus, yoolaConfig] =
      await Promise.all([
        query('SELECT * FROM orders ORDER BY created_at DESC'),
        query('SELECT * FROM products'),
        query('SELECT * FROM adverts'),
        query('SELECT * FROM news'),
        query('SELECT * FROM transactions ORDER BY tx_date DESC, id DESC'),
        query('SELECT * FROM sms_logs ORDER BY id DESC LIMIT 20'),
        query('SELECT id FROM customers'),
        getStorageStatus(),
        getYoolaConfig(),
      ]);

    const pendingVerification = orders.filter(
      (o) =>
        o.payment_status === 'pending_verification' ||
        o.payment_status === 'pay_on_delivery_pending' ||
        o.payment_status === 'pending_proof'
    ).length;

    const verifiedOrders = orders.filter((o) => o.payment_status === 'verified');
    const verifiedOrderRevenue = verifiedOrders.reduce((sum, o) => sum + Number(o.total_ugx || 0), 0);

    const todayIncome = transactions
      .filter((t) => t.tx_date === today && t.tx_type === 'income')
      .reduce((s, t) => s + Number(t.amount_ugx || 0), 0);

    const todayExpense = transactions
      .filter((t) => t.tx_date === today && t.tx_type === 'expense')
      .reduce((s, t) => s + Number(t.amount_ugx || 0), 0);

    const totalIncome = transactions
      .filter((t) => t.tx_type === 'income')
      .reduce((s, t) => s + Number(t.amount_ugx || 0), 0);

    const totalExpense = transactions
      .filter((t) => t.tx_type === 'expense')
      .reduce((s, t) => s + Number(t.amount_ugx || 0), 0);

    const bulkOrders = orders.filter((o) => o.delivery_type === 'bulk_free_delivery').length;
    const pickupOrders = orders.filter((o) => o.delivery_type === 'prison_unit_pickup').length;

    res.json({
      stats: {
        totalOrders: orders.length,
        pendingVerification,
        verifiedOrdersCount: verifiedOrders.length,
        verifiedOrderRevenue,
        todayIncome,
        todayExpense,
        todayNet: todayIncome - todayExpense,
        totalIncome,
        totalExpense,
        netBalance: totalIncome - totalExpense,
        totalProducts: products.length,
        activeProducts: products.filter((p) => p.active === true || p.active === 1).length,
        totalAdverts: adverts.length,
        totalNews: news.length,
        bulkOrders,
        pickupOrders,
        smsCount: smsLogs.length,
        totalCustomers: customers.length,
        lowStockProducts: products.filter((p) => Number(p.stock_qty) <= 10).length,
      },
      recentOrders: orders.slice(0, 8).map(formatOrder),
      integrations: {
        database: getDbLabel(),
        storage: storageStatus,
        yoolaSms: {
          configured: yoolaConfig.configured,
          sandbox: yoolaConfig.sandbox,
          sender: yoolaConfig.sender,
          enabled: yoolaConfig.enabled,
        },
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== REGISTERED CUSTOMERS ====================
router.get('/customers', async (req, res) => {
  try {
    const [customers, orders] = await Promise.all([
      query('SELECT id, full_name, phone, email, default_district, default_address, default_prison_unit, created_at FROM customers ORDER BY created_at DESC'),
      query('SELECT id, customer_id, customer_phone, total_ugx, payment_status FROM orders'),
    ]);

    const enriched = customers.map((c) => {
      const myOrders = orders.filter(
        (o) => Number(o.customer_id) === Number(c.id) || String(o.customer_phone || '').replace(/[^\d]/g, '').endsWith(String(c.phone).slice(-9))
      );
      const totalSpent = myOrders
        .filter((o) => o.payment_status === 'verified')
        .reduce((s, o) => s + Number(o.total_ugx || 0), 0);
      return {
        ...c,
        order_count: myOrders.length,
        verified_spend_ugx: totalSpent,
      };
    });

    res.json({ customers: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== PRODUCTS ====================
router.get('/products', async (req, res) => {
  try {
    const products = await query('SELECT * FROM products ORDER BY id DESC');
    res.json({ products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/products', requireRoles('media_admin'), upload.single('image'), async (req, res) => {
  try {
    const {
      sku,
      name,
      category,
      description,
      specifications = '',
      price_ugx,
      capital_cost_ugx,
      unit_label = 'Unit',
      stock_qty = 10,
      bulk_min_qty = 5,
      featured = false,
      active = true,
      image_url = '',
    } = req.body;

    if (!name || !category || !price_ugx) {
      return res.status(400).json({ error: 'Product name, category, and price tag (UGX) are required.' });
    }

    let finalImageUrl = image_url.trim() || '/images/products/wooden-bed.jpg';
    if (req.file) {
      const scan = scanUploadedFile(req.file);
      if (!scan.safe) {
        await logSecurityEvent({
          eventType: 'MALWARE_UPLOAD_BLOCKED',
          severity: 'critical',
          ip: getClientIp(req),
          path: '/api/admin/products',
          userIdentifier: req.admin.email,
          details: scan.threat,
        });
        return res.status(400).json({ error: `Security Blocked Upload: ${scan.threat}` });
      }
      const up = await uploadMediaFile(req.file, 'products');
      finalImageUrl = up.url;
    }

    const generatedSku =
      (sku && sku.trim()) ||
      `UPS-${category.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
    const now = new Date().toISOString();
    const sellPrice = parseInt(price_ugx, 10);
    const capCost = capital_cost_ugx !== undefined && capital_cost_ugx !== '' ? parseInt(capital_cost_ugx, 10) : Math.round(sellPrice * 0.65);

    const id = await insertAndGetId(
      `INSERT INTO products (sku, name, category, description, specifications, price_ugx, capital_cost_ugx, unit_label, stock_qty, bulk_min_qty, image_url, featured, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generatedSku,
        name.trim(),
        category.trim(),
        (description || '').trim(),
        specifications.trim(),
        sellPrice,
        capCost,
        unit_label.trim(),
        parseInt(stock_qty, 10) || 0,
        parseInt(bulk_min_qty, 10) || 5,
        finalImageUrl,
        toDbBool(featured),
        toDbBool(active),
        now,
        now,
      ]
    );

    const product = await get('SELECT * FROM products WHERE id = ?', [id]);
    res.status(201).json({ product });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/products/:id', requireRoles('media_admin'), upload.single('image'), async (req, res) => {
  try {
    const existing = await get('SELECT * FROM products WHERE id = ?', [Number(req.params.id)]);
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const {
      sku = existing.sku,
      name = existing.name,
      category = existing.category,
      description = existing.description,
      specifications = existing.specifications,
      price_ugx = existing.price_ugx,
      capital_cost_ugx = existing.capital_cost_ugx,
      unit_label = existing.unit_label,
      stock_qty = existing.stock_qty,
      bulk_min_qty = existing.bulk_min_qty,
      featured = existing.featured,
      active = existing.active,
      image_url = existing.image_url,
    } = req.body;

    let finalImageUrl = image_url || existing.image_url;
    if (req.file) {
      const scan = scanUploadedFile(req.file);
      if (!scan.safe) return res.status(400).json({ error: `Security Blocked Upload: ${scan.threat}` });
      const up = await uploadMediaFile(req.file, 'products');
      finalImageUrl = up.url;
    }

    const now = new Date().toISOString();
    await run(
      `UPDATE products
       SET sku=?, name=?, category=?, description=?, specifications=?, price_ugx=?, capital_cost_ugx=?, unit_label=?, stock_qty=?, bulk_min_qty=?, image_url=?, featured=?, active=?, updated_at=?
       WHERE id=?`,
      [
        sku.trim(),
        name.trim(),
        category.trim(),
        description.trim(),
        specifications.trim(),
        parseInt(price_ugx, 10),
        parseInt(capital_cost_ugx, 10) || 0,
        unit_label.trim(),
        parseInt(stock_qty, 10),
        parseInt(bulk_min_qty, 10),
        finalImageUrl,
        toDbBool(featured),
        toDbBool(active),
        now,
        existing.id,
      ]
    );

    const product = await get('SELECT * FROM products WHERE id = ?', [existing.id]);
    res.json({ product });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/products/out-of-stock', requireRoles('media_admin'), async (req, res) => {
  try {
    const oos = await query('SELECT * FROM products WHERE stock_qty <= 0');
    const now = new Date().toISOString();
    for (const p of oos) {
      await run(
        'INSERT INTO deleted_archive (entity_type, entity_id, label, payload_json, deleted_by, restored, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        ['product', p.id, `${p.name} (Out of stock)`, JSON.stringify(p), req.admin.name, now]
      ).catch(() => {});
    }
    const result = await run('DELETE FROM products WHERE stock_qty <= 0');
    res.json({ deletedCount: result.changes, message: `Deleted ${result.changes} out-of-stock product(s) (archived for recovery).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/products/:id', requireRoles('media_admin'), async (req, res) => {
  try {
    const prod = await get('SELECT * FROM products WHERE id = ?', [Number(req.params.id)]);
    if (prod) {
      await run(
        'INSERT INTO deleted_archive (entity_type, entity_id, label, payload_json, deleted_by, restored, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        ['product', prod.id, prod.name, JSON.stringify(prod), req.admin.name, new Date().toISOString()]
      ).catch(() => {});
    }
    await run('DELETE FROM products WHERE id = ?', [Number(req.params.id)]);
    res.json({ message: 'Product deleted and archived for recovery.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== ORDERS & VERIFICATION ====================
router.get('/orders', async (req, res) => {
  try {
    const { status, payment_method, search } = req.query;
    let rows = await query('SELECT * FROM orders ORDER BY created_at DESC');

    if (status && status !== 'all') {
      if (status === 'needs_verification') {
        rows = rows.filter(
          (o) =>
            o.payment_status === 'pending_verification' ||
            o.payment_status === 'pay_on_delivery_pending' ||
            o.payment_status === 'pending_proof'
        );
      } else {
        rows = rows.filter((o) => o.order_status === status || o.payment_status === status);
      }
    }
    if (payment_method && payment_method !== 'all') {
      rows = rows.filter((o) => o.payment_method === payment_method);
    }
    if (search) {
      const q = String(search).toLowerCase();
      rows = rows.filter(
        (o) =>
          o.reference_code.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q) ||
          o.customer_phone.toLowerCase().includes(q) ||
          o.district.toLowerCase().includes(q)
      );
    }

    res.json({ orders: rows.map(formatOrder) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/orders/:id/verify', async (req, res) => {
  try {
    const order = await get('SELECT * FROM orders WHERE id = ?', [Number(req.params.id)]);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const { admin_notes = '', payment_tx_ref } = req.body || {};
    const txRef = payment_tx_ref ? payment_tx_ref.trim() : order.payment_tx_ref || `ADM-${order.reference_code}`;

    if (admin_notes.trim()) {
      await run('UPDATE orders SET admin_notes = ? WHERE id = ?', [admin_notes.trim(), order.id]);
    }

    const existingPayment = await get('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', [order.id]);
    const result = await verifyAndCompletePayment({
      payment: existingPayment,
      order,
      providerRef: txRef,
      providerStatus: 'ADMIN_VERIFIED',
      verifiedAmountUgx: order.total_ugx,
      rawResponse: { verified_by_admin: req.admin.name, admin_notes: admin_notes.trim() },
      verifiedBy: req.admin.name,
      gatewayProvider: existingPayment?.gateway_provider || 'manual_admin',
    });

    res.json({
      order: result.order,
      receipt: result.receipt,
      sms: result.sms,
      duplicate: result.duplicate,
      message: result.duplicate
        ? 'Order was already verified and receipt issued.'
        : `Payment verified! Receipt ${result.receipt?.receipt_number} issued, daily sales updated & SMS sent!`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/orders/:id/refund', async (req, res) => {
  try {
    const { amount_ugx, reason = 'Admin processed customer refund' } = req.body || {};
    const refund = await processRefund({
      orderId: Number(req.params.id),
      amountUgx: amount_ugx,
      reason: String(reason).trim(),
      adminName: req.admin.name,
    });
    res.json({ refund, message: `Refund ${refund.refund_code} recorded and financial totals updated.` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/orders/:id/reject', async (req, res) => {
  try {
    const order = await get('SELECT * FROM orders WHERE id = ?', [Number(req.params.id)]);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const { reason = 'Proof of payment could not be verified. Please re-submit a clear receipt.' } = req.body;
    const now = new Date().toISOString();

    await run(
      `UPDATE orders SET payment_status = 'rejected', admin_notes = ?, updated_at = ? WHERE id = ?`,
      [reason.trim(), now, order.id]
    );

    const updatedOrder = formatOrder(await get('SELECT * FROM orders WHERE id = ?', [order.id]));
    const sms = await sendYoolaSms({
      phone: updatedOrder.customer_phone,
      message: `UPS Store Notice (${updatedOrder.reference_code}): Payment verification needs attention — ${reason.trim()}. Please upload valid proof on our website.`,
      eventType: 'payment_rejected',
      referenceCode: updatedOrder.reference_code,
    }).catch((e) => ({ ok: false, error: e.message }));

    res.json({ order: updatedOrder, sms, message: 'Order payment marked as rejected and customer notified.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/orders/:id/status', async (req, res) => {
  try {
    const order = await get('SELECT * FROM orders WHERE id = ?', [Number(req.params.id)]);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const { order_status, admin_notes } = req.body;
    const allowed = ['pending_verification', 'verified', 'dispatched', 'ready_for_pickup', 'delivered', 'cancelled'];
    if (!allowed.includes(order_status)) {
      return res.status(400).json({ error: 'Invalid order status.' });
    }

    const now = new Date().toISOString();
    await run(
      'UPDATE orders SET order_status = ?, admin_notes = COALESCE(?, admin_notes), updated_at = ? WHERE id = ?',
      [order_status, admin_notes !== undefined ? admin_notes : null, now, order.id]
    );

    const updatedOrder = formatOrder(await get('SELECT * FROM orders WHERE id = ?', [order.id]));
    const friendlyStatus = order_status.replace(/_/g, ' ');
    const sms = await sendOrderStatusSms(updatedOrder, friendlyStatus).catch((e) => ({
      ok: false,
      error: e.message,
    }));

    res.json({ order: updatedOrder, sms, message: `Order updated to ${friendlyStatus} and SMS sent.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== ADVERTS & AUTO-ANIMATION ====================
router.get('/adverts', async (req, res) => {
  try {
    const adverts = await query('SELECT * FROM adverts ORDER BY sort_order ASC, id DESC');
    res.json({ adverts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/adverts', requireRoles('media_admin'), upload.single('media'), async (req, res) => {
  try {
    const {
      title,
      subtitle = '',
      badge_text = 'OFFICIAL UPS PROMO',
      price_callout = '',
      cta_text = 'Shop Now',
      media_type,
      media_url = '',
      animation_style = 'ken-burns',
      duration_sec = 6,
      active = true,
      sort_order = 0,
    } = req.body;

    if (!title) return res.status(400).json({ error: 'Advert title is required.' });

    let finalUrl = media_url.trim();
    let detectedType = media_type || 'image';

    if (req.file) {
      const isVid = (req.file.mimetype || '').startsWith('video/');
      detectedType = isVid ? 'video' : 'image';
      const up = await uploadMediaFile(req.file, isVid ? 'adverts-video' : 'adverts-image');
      finalUrl = up.url;
    }

    if (!finalUrl) {
      return res.status(400).json({ error: 'Please upload an advert photo/video or choose a product image.' });
    }

    const now = new Date().toISOString();
    const id = await insertAndGetId(
      `INSERT INTO adverts (title, subtitle, badge_text, price_callout, cta_text, media_type, media_url, animation_style, duration_sec, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(),
        subtitle.trim(),
        badge_text.trim(),
        price_callout.trim(),
        cta_text.trim(),
        detectedType,
        finalUrl,
        animation_style,
        parseInt(duration_sec, 10) || 6,
        toDbBool(active),
        parseInt(sort_order, 10) || 0,
        now,
      ]
    );

    const advert = await get('SELECT * FROM adverts WHERE id = ?', [id]);
    res.status(201).json({ advert });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/adverts/:id', requireRoles('media_admin'), upload.single('media'), async (req, res) => {
  try {
    const existing = await get('SELECT * FROM adverts WHERE id = ?', [Number(req.params.id)]);
    if (!existing) return res.status(404).json({ error: 'Advert not found' });

    let finalUrl = req.body.media_url || existing.media_url;
    let detectedType = req.body.media_type || existing.media_type;
    if (req.file) {
      const isVid = (req.file.mimetype || '').startsWith('video/');
      detectedType = isVid ? 'video' : 'image';
      const up = await uploadMediaFile(req.file, isVid ? 'adverts-video' : 'adverts-image');
      finalUrl = up.url;
    }

    await run(
      `UPDATE adverts SET title=?, subtitle=?, badge_text=?, price_callout=?, cta_text=?, media_type=?, media_url=?, animation_style=?, duration_sec=?, active=?, sort_order=? WHERE id=?`,
      [
        (req.body.title ?? existing.title).trim(),
        (req.body.subtitle ?? existing.subtitle).trim(),
        (req.body.badge_text ?? existing.badge_text).trim(),
        (req.body.price_callout ?? existing.price_callout).trim(),
        (req.body.cta_text ?? existing.cta_text).trim(),
        detectedType,
        finalUrl,
        req.body.animation_style ?? existing.animation_style,
        parseInt(req.body.duration_sec ?? existing.duration_sec, 10) || 6,
        req.body.active !== undefined ? toDbBool(req.body.active) : existing.active,
        parseInt(req.body.sort_order ?? existing.sort_order, 10) || 0,
        existing.id,
      ]
    );

    const advert = await get('SELECT * FROM adverts WHERE id = ?', [existing.id]);
    res.json({ advert });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/adverts/:id', requireRoles('media_admin'), async (req, res) => {
  try {
    await run('DELETE FROM adverts WHERE id = ?', [Number(req.params.id)]);
    res.json({ message: 'Advert deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== NEWS ====================
router.get('/news', async (req, res) => {
  try {
    const news = await query('SELECT * FROM news ORDER BY created_at DESC');
    res.json({ news });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/news', requireRoles('media_admin'), upload.single('image'), async (req, res) => {
  try {
    const {
      title,
      category = 'Institutional News',
      summary,
      content,
      author = req.admin.name,
      published = true,
      image_url = '',
    } = req.body;

    if (!title || !summary || !content) {
      return res.status(400).json({ error: 'News title, summary, and full content are required.' });
    }

    let finalImg = image_url.trim();
    if (req.file) {
      const up = await uploadMediaFile(req.file, 'news');
      finalImg = up.url;
    }

    const now = new Date().toISOString();
    const id = await insertAndGetId(
      `INSERT INTO news (title, category, summary, content, image_url, author, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(),
        category.trim(),
        summary.trim(),
        content.trim(),
        finalImg,
        author.trim(),
        toDbBool(published),
        now,
        now,
      ]
    );

    const article = await get('SELECT * FROM news WHERE id = ?', [id]);
    res.status(201).json({ article });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/news/:id', requireRoles('media_admin'), upload.single('image'), async (req, res) => {
  try {
    const existing = await get('SELECT * FROM news WHERE id = ?', [Number(req.params.id)]);
    if (!existing) return res.status(404).json({ error: 'News article not found' });

    let finalImg = req.body.image_url ?? existing.image_url;
    if (req.file) {
      const up = await uploadMediaFile(req.file, 'news');
      finalImg = up.url;
    }

    const now = new Date().toISOString();
    await run(
      `UPDATE news SET title=?, category=?, summary=?, content=?, image_url=?, author=?, published=?, updated_at=? WHERE id=?`,
      [
        (req.body.title ?? existing.title).trim(),
        (req.body.category ?? existing.category).trim(),
        (req.body.summary ?? existing.summary).trim(),
        (req.body.content ?? existing.content).trim(),
        finalImg,
        (req.body.author ?? existing.author).trim(),
        req.body.published !== undefined ? toDbBool(req.body.published) : existing.published,
        now,
        existing.id,
      ]
    );

    const article = await get('SELECT * FROM news WHERE id = ?', [existing.id]);
    res.json({ article });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/news/:id', requireRoles('media_admin'), async (req, res) => {
  try {
    await run('DELETE FROM news WHERE id = ?', [Number(req.params.id)]);
    res.json({ message: 'News article deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== AUTOMATED SALES & FINANCIAL ANALYTICS ====================
async function buildFinancialAnalytics({ period = 'daily', date = '', search = '', status = 'all', method = 'all' }) {
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const targetDate = date || todayStr;

  let startDate = '';
  let endDate = todayStr;
  let periodTitle = `Daily (${targetDate})`;

  if (period === 'daily') {
    startDate = targetDate;
    endDate = targetDate;
    periodTitle = `Daily (${targetDate})`;
  } else if (period === 'weekly') {
    const d = new Date(todayStr);
    d.setDate(d.getDate() - 6);
    startDate = d.toISOString().slice(0, 10);
    periodTitle = `Weekly (${startDate} to ${endDate})`;
  } else if (period === 'monthly') {
    startDate = `${todayStr.slice(0, 7)}-01`;
    periodTitle = `Monthly (${todayStr.slice(0, 7)})`;
  } else if (period === 'quarterly') {
    const yr = now.getFullYear();
    const q = Math.floor(now.getMonth() / 3);
    const qStartMonth = String(q * 3 + 1).padStart(2, '0');
    startDate = `${yr}-${qStartMonth}-01`;
    periodTitle = `Quarterly (Q${q + 1} ${yr})`;
  } else if (period === 'annual') {
    startDate = `${todayStr.slice(0, 4)}-01-01`;
    periodTitle = `Annual (${todayStr.slice(0, 4)})`;
  } else {
    startDate = '2000-01-01';
    periodTitle = 'All-Time Financial Overview';
  }

  const [allOrders, allReceipts, allPayments, allRefunds, allWebhooks, dailyRows, allProducts, allLedgerTx, submittedReports] = await Promise.all([
    query('SELECT * FROM orders ORDER BY created_at DESC'),
    query('SELECT * FROM receipts ORDER BY issued_at DESC'),
    query('SELECT * FROM payments ORDER BY created_at DESC'),
    query('SELECT * FROM refunds ORDER BY created_at DESC'),
    query('SELECT * FROM payment_webhooks ORDER BY id DESC LIMIT 30'),
    query('SELECT * FROM daily_sales ORDER BY sale_date DESC LIMIT 30'),
    query('SELECT * FROM products ORDER BY id ASC'),
    query('SELECT * FROM transactions ORDER BY tx_date DESC, id DESC'),
    query('SELECT * FROM financial_reports ORDER BY id DESC LIMIT 30'),
  ]);

  const productCapitalById = new Map(allProducts.map((p) => [Number(p.id), Number(p.capital_cost_ugx || Math.round(Number(p.price_ugx || 0) * 0.65))]));
  const productCapitalByName = new Map(allProducts.map((p) => [String(p.name || '').toLowerCase(), Number(p.capital_cost_ugx || Math.round(Number(p.price_ugx || 0) * 0.65))]));

  function computeHorizonProfit(hStart, hEnd) {
    const hIn = (iso) => {
      const d = String(iso || '').slice(0, 10);
      return d >= hStart && d <= hEnd;
    };
    const hReceipts = allReceipts.filter((r) => hIn(r.issued_at));
    const revenue = hReceipts.reduce((s, r) => s + Number(r.amount_paid_ugx || 0), 0);
    let capitalCost = 0;
    for (const r of hReceipts) {
      let items = [];
      try { items = JSON.parse(r.items_json || '[]'); } catch { items = []; }
      for (const it of items) {
        const unitCap =
          productCapitalById.get(Number(it.product_id)) ??
          productCapitalByName.get(String(it.name || '').toLowerCase()) ??
          Math.round(Number(it.price_ugx || 0) * 0.65);
        capitalCost += unitCap * Number(it.quantity || 1);
      }
    }
    const expenses = allLedgerTx
      .filter((t) => t.tx_type === 'expense' && hIn(t.tx_date))
      .reduce((s, t) => s + Number(t.amount_ugx || 0), 0);
    const grossProfit = revenue - capitalCost;
    const netProfit = grossProfit - expenses;
    const marginPct = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0;
    return {
      ordersPaid: hReceipts.length,
      revenueUgx: revenue,
      capitalCostUgx: capitalCost,
      grossProfitUgx: grossProfit,
      expensesUgx: expenses,
      netProfitUgx: netProfit,
      marginPct,
    };
  }

  const weekAgo = new Date(todayStr);
  weekAgo.setDate(weekAgo.getDate() - 6);
  const qIdx = Math.floor(now.getMonth() / 3);
  const qStart = `${now.getFullYear()}-${String(qIdx * 3 + 1).padStart(2, '0')}-01`;

  const profitAnalysis = {
    daily: computeHorizonProfit(todayStr, todayStr),
    weekly: computeHorizonProfit(weekAgo.toISOString().slice(0, 10), todayStr),
    monthly: computeHorizonProfit(`${todayStr.slice(0, 7)}-01`, todayStr),
    quarterly: computeHorizonProfit(qStart, todayStr),
    annual: computeHorizonProfit(`${todayStr.slice(0, 4)}-01-01`, todayStr),
    selected: computeHorizonProfit(startDate, endDate),
  };

  // Stock Inventory & Capital Valuation
  const stockList = allProducts.map((p) => {
    const qty = Number(p.stock_qty || 0);
    const price = Number(p.price_ugx || 0);
    const cap = Number(p.capital_cost_ugx || Math.round(price * 0.65));
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      stock_qty: qty,
      price_ugx: price,
      capital_cost_ugx: cap,
      unit_profit_ugx: price - cap,
      total_capital_value_ugx: cap * qty,
      total_retail_value_ugx: price * qty,
      expected_profit_ugx: (price - cap) * qty,
    };
  });
  const stockValuation = {
    totalProducts: stockList.length,
    totalUnitsInStock: stockList.reduce((s, p) => s + p.stock_qty, 0),
    outOfStockCount: stockList.filter((p) => p.stock_qty <= 0).length,
    totalCapitalValueUgx: stockList.reduce((s, p) => s + p.total_capital_value_ugx, 0),
    totalRetailValueUgx: stockList.reduce((s, p) => s + p.total_retail_value_ugx, 0),
    totalExpectedProfitUgx: stockList.reduce((s, p) => s + p.expected_profit_ugx, 0),
    items: stockList,
  };

  // Payment failures separated by Technical Action Required vs Insufficient Funds (Ignored)
  const failedPaymentsList = allPayments
    .filter((p) => p.status === 'failed' || p.status === 'cancelled')
    .map((p) => ({
      id: p.id,
      order_id: p.order_id,
      order_reference: p.order_reference,
      payment_method: p.payment_method,
      payer_phone: p.payer_phone,
      amount_ugx: Number(p.amount_ugx || 0),
      status: p.status,
      failure_category: p.failure_category || 'technical_error',
      failure_reason: p.failure_reason || 'Payment unsuccessful',
      admin_action_required: Number(p.admin_action_required || 0) === 1,
      created_at: p.created_at,
    }));

  const inRange = (iso) => {
    const d = String(iso || '').slice(0, 10);
    return d >= startDate && d <= endDate;
  };

  const receiptByOrderId = new Map(allReceipts.map((r) => [Number(r.order_id), r]));
  const paymentByOrderId = new Map();
  for (const p of allPayments) {
    if (!paymentByOrderId.has(Number(p.order_id))) {
      paymentByOrderId.set(Number(p.order_id), p);
    }
  }

  // TODAY SNAPSHOT (strictly verified/paid only for revenue!)
  const todayReceipts = allReceipts.filter((r) => String(r.issued_at || '').slice(0, 10) === todayStr);
  const todayOrders = allOrders.filter((o) => String(o.created_at || '').slice(0, 10) === todayStr);
  const todaySales = todayReceipts.reduce((s, r) => s + Number(r.amount_paid_ugx || 0), 0);
  const todayPending = todayOrders.filter((o) =>
    ['pending_proof', 'pending_verification', 'pay_on_delivery_pending'].includes(o.payment_status)
  ).length;

  // PERIOD SNAPSHOT (strictly verified/paid only for revenue!)
  const periodReceipts = allReceipts.filter((r) => inRange(r.issued_at));
  const periodOrders = allOrders.filter((o) => inRange(o.created_at));
  const periodRefunds = allRefunds.filter((rf) => inRange(rf.created_at));

  const revenueCollected = periodReceipts.reduce((s, r) => s + Number(r.amount_paid_ugx || 0), 0);
  const totalRefunds = periodRefunds.reduce((s, rf) => s + Number(rf.amount_ugx || 0), 0);
  const pendingPayments = periodOrders.filter((o) =>
    ['pending_proof', 'pending_verification', 'pay_on_delivery_pending'].includes(o.payment_status)
  ).length;
  const failedPayments = periodOrders.filter((o) => o.payment_status === 'rejected').length;
  const cancelledOrders = periodOrders.filter((o) => o.order_status === 'cancelled').length;

  // Sales by payment method (verified collections ONLY!)
  const byMethod = { mtn_momo: 0, airtel_money: 0, card: 0, bank_transfer: 0, cash_on_delivery: 0 };
  for (const r of periodReceipts) {
    const ch = r.channel_code || channelFromMethod(r.payment_method);
    byMethod[ch] = (byMethod[ch] || 0) + Number(r.amount_paid_ugx || 0);
  }

  // Product sales performance (verified receipts ONLY!)
  const productPerfMap = new Map();
  for (const r of periodReceipts) {
    let items = [];
    try {
      items = JSON.parse(r.items_json || '[]');
    } catch {
      items = [];
    }
    for (const it of items) {
      const key = it.name || `Product #${it.product_id}`;
      const cur = productPerfMap.get(key) || {
        product_name: key,
        category: it.category || 'UPS Product',
        units_sold: 0,
        revenue_ugx: 0,
      };
      cur.units_sold += Number(it.quantity || 1);
      cur.revenue_ugx += Number(it.line_total_ugx || Number(it.price_ugx || 0) * Number(it.quantity || 1));
      productPerfMap.set(key, cur);
    }
  }
  const productPerformance = Array.from(productPerfMap.values()).sort((a, b) => b.revenue_ugx - a.revenue_ugx);

  // Unified searchable payments & orders feed
  let ledgerRows = allOrders.map((o) => {
    const rcp = receiptByOrderId.get(Number(o.id)) || null;
    const pay = paymentByOrderId.get(Number(o.id)) || null;
    const ch = pay?.channel_code || channelFromMethod(o.payment_method);
    let unifiedStatus = 'pending';
    if (o.payment_status === 'verified') unifiedStatus = 'paid';
    else if (o.payment_status === 'refunded') unifiedStatus = 'refunded';
    else if (o.payment_status === 'rejected') unifiedStatus = 'failed';
    return {
      order_id: o.id,
      order_reference: o.reference_code,
      receipt_number: rcp?.receipt_number || '',
      customer_name: o.customer_name,
      customer_phone: o.customer_phone,
      payment_method: o.payment_method,
      channel_code: ch,
      provider: pay?.gateway_provider || 'direct',
      provider_ref: rcp?.provider_ref || pay?.provider_ref || o.payment_tx_ref || '',
      amount_ugx: Number(o.total_ugx || 0),
      status: unifiedStatus,
      order_status: o.order_status,
      created_at: o.created_at,
      paid_at: rcp?.issued_at || o.verified_at || '',
    };
  });

  if (period !== 'all') {
    ledgerRows = ledgerRows.filter((row) => inRange(row.paid_at || row.created_at));
  }
  if (status && status !== 'all') {
    ledgerRows = ledgerRows.filter((row) => row.status === status);
  }
  if (method && method !== 'all') {
    ledgerRows = ledgerRows.filter((row) => row.channel_code === method);
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    ledgerRows = ledgerRows.filter(
      (row) =>
        row.order_reference.toLowerCase().includes(q) ||
        row.receipt_number.toLowerCase().includes(q) ||
        row.customer_name.toLowerCase().includes(q) ||
        row.customer_phone.toLowerCase().includes(q) ||
        row.provider_ref.toLowerCase().includes(q)
    );
  }

  // Purchased items list (all verified line items in selected period)
  const purchasedItems = [];
  for (const r of periodReceipts) {
    let items = [];
    try { items = JSON.parse(r.items_json || '[]'); } catch { items = []; }
    for (const it of items) {
      const unitCap =
        productCapitalById.get(Number(it.product_id)) ??
        productCapitalByName.get(String(it.name || '').toLowerCase()) ??
        Math.round(Number(it.price_ugx || 0) * 0.65);
      const qty = Number(it.quantity || 1);
      const lineTotal = Number(it.line_total_ugx || Number(it.price_ugx || 0) * qty);
      purchasedItems.push({
        date: String(r.issued_at || '').slice(0, 10),
        receipt_number: r.receipt_number,
        order_reference: r.order_reference,
        customer_name: r.customer_name,
        product_name: it.name || 'UPS Product',
        category: it.category || 'UPS',
        quantity: qty,
        unit_price_ugx: Number(it.price_ugx || 0),
        unit_capital_ugx: unitCap,
        line_total_ugx: lineTotal,
        line_profit_ugx: lineTotal - unitCap * qty,
        payment_method: r.payment_method,
      });
    }
  }

  return {
    periodLabel: period,
    periodTitle,
    dateRange: { startDate, endDate, todayStr },
    today: {
      salesUgx: todaySales,
      ordersPaid: todayReceipts.length,
      pendingPayments: todayPending,
      receiptsGenerated: todayReceipts.length,
    },
    summary: {
      revenueCollected,
      netCollectedRevenue: revenueCollected - totalRefunds,
      ordersPaid: periodReceipts.length,
      receiptsGenerated: periodReceipts.length,
      pendingPayments,
      failedPayments,
      cancelledOrders,
      totalRefunds,
      refundCount: periodRefunds.length,
      totalCapitalCost: profitAnalysis.selected.capitalCostUgx,
      grossProfit: profitAnalysis.selected.grossProfitUgx,
      totalExpenses: profitAnalysis.selected.expensesUgx,
      netProfit: profitAnalysis.selected.netProfitUgx,
      profitMarginPct: profitAnalysis.selected.marginPct,
    },
    profitAnalysis,
    stockValuation,
    purchasedItems,
    failedPayments: failedPaymentsList,
    submittedReports,
    byMethod,
    productPerformance,
    paymentLedger: ledgerRows,
    recentReceipts: periodReceipts,
    refunds: periodRefunds,
    dailySalesHistory: dailyRows,
    recentWebhooks: allWebhooks,
  };
}

router.get('/finance/analytics', requireRoles('financial_admin'), async (req, res) => {
  try {
    const data = await buildFinancialAnalytics(req.query || {});
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/finance/report.pdf', requireRoles('financial_admin'), async (req, res) => {
  try {
    const report = await buildFinancialAnalytics(req.query || {});
    const settings = await getSettingsMap();
    streamFinancialReportPdf(res, report, settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/finance/export.csv', requireRoles('financial_admin'), async (req, res) => {
  try {
    const report = await buildFinancialAnalytics(req.query || {});
    const headers = [
      'Date',
      'Order Reference',
      'Receipt Number',
      'Customer Name',
      'Phone',
      'Payment Method',
      'Provider Ref',
      'Amount (UGX)',
      'Status',
    ];
    const csvRows = [headers.join(',')];
    for (const r of report.paymentLedger) {
      csvRows.push(
        [
          String(r.paid_at || r.created_at).slice(0, 19).replace('T', ' '),
          r.order_reference,
          r.receipt_number || 'UNPAID',
          r.customer_name,
          r.customer_phone,
          r.payment_method,
          r.provider_ref || '',
          r.amount_ugx,
          r.status.toUpperCase(),
        ]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="UPS-Market-Sales-Report-${report.periodLabel}-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send('\uFEFF' + csvRows.join('\n'));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Submit Daily / Weekly / Monthly / Quarterly / Annual Financial Report to Sales Manager
router.get('/finance/reports', requireRoles('financial_admin'), async (req, res) => {
  try {
    const reports = await query('SELECT * FROM financial_reports ORDER BY id DESC LIMIT 50');
    res.json({ reports });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/finance/reports/submit', requireRoles('financial_admin'), async (req, res) => {
  try {
    const { period = 'daily', date = '', submitted_to = 'Sales Manager', notes = '' } = req.body || {};
    const analytics = await buildFinancialAnalytics({ period, date });
    const now = new Date().toISOString();
    const reportCode = `FRPT-${period.slice(0, 3).toUpperCase()}-${now.slice(0, 10).replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;

    const id = await insertAndGetId(
      `INSERT INTO financial_reports (
        report_code, period_type, period_label, total_revenue_ugx, total_capital_ugx,
        total_expenses_ugx, gross_profit_ugx, net_profit_ugx, orders_paid, stock_value_ugx,
        notes, submitted_by, submitted_to, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?)`,
      [
        reportCode,
        period,
        analytics.periodTitle,
        analytics.summary.revenueCollected,
        analytics.summary.totalCapitalCost,
        analytics.summary.totalExpenses,
        analytics.summary.grossProfit,
        analytics.summary.netProfit,
        analytics.summary.ordersPaid,
        analytics.stockValuation.totalRetailValueUgx,
        String(notes).trim(),
        req.admin.name,
        String(submitted_to).trim() || 'Sales Manager',
        now,
      ]
    );

    const report = await get('SELECT * FROM financial_reports WHERE id = ?', [id]);
    res.status(201).json({
      report,
      message: `Financial Report ${reportCode} (${analytics.periodTitle}) submitted to ${report.submitted_to}!`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/finance/reports/:id', requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const { status = 'approved' } = req.body || {};
    await run('UPDATE financial_reports SET status = ?, reviewed_by = ? WHERE id = ?', [
      status,
      req.admin.name,
      Number(req.params.id),
    ]);
    const report = await get('SELECT * FROM financial_reports WHERE id = ?', [Number(req.params.id)]);
    res.json({ report, message: `Report ${report?.report_code} marked as ${status}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== FINANCIAL MANAGEMENT ====================
router.get('/transactions', requireRoles('financial_admin'), async (req, res) => {
  try {
    const { from, to, type, payment_method } = req.query;
    let rows = await query('SELECT * FROM transactions ORDER BY tx_date DESC, id DESC');

    if (from) rows = rows.filter((t) => t.tx_date >= from);
    if (to) rows = rows.filter((t) => t.tx_date <= to);
    if (type && type !== 'all') rows = rows.filter((t) => t.tx_type === type);
    if (payment_method && payment_method !== 'all') {
      rows = rows.filter((t) => t.payment_method === payment_method);
    }

    const today = new Date().toISOString().slice(0, 10);
    const totalIncome = rows.filter((t) => t.tx_type === 'income').reduce((s, t) => s + Number(t.amount_ugx), 0);
    const totalExpense = rows.filter((t) => t.tx_type === 'expense').reduce((s, t) => s + Number(t.amount_ugx), 0);
    const todayIncome = rows
      .filter((t) => t.tx_date === today && t.tx_type === 'income')
      .reduce((s, t) => s + Number(t.amount_ugx), 0);
    const todayExpense = rows
      .filter((t) => t.tx_date === today && t.tx_type === 'expense')
      .reduce((s, t) => s + Number(t.amount_ugx), 0);

    const byPaymentMethod = {};
    for (const t of rows.filter((x) => x.tx_type === 'income')) {
      byPaymentMethod[t.payment_method] = (byPaymentMethod[t.payment_method] || 0) + Number(t.amount_ugx);
    }

    res.json({
      transactions: rows,
      summary: {
        todayDate: today,
        todayIncome,
        todayExpense,
        todayNet: todayIncome - todayExpense,
        totalIncome,
        totalExpense,
        netBalance: totalIncome - totalExpense,
        byPaymentMethod,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/transactions', requireRoles('financial_admin'), async (req, res) => {
  try {
    const {
      tx_date = new Date().toISOString().slice(0, 10),
      tx_type,
      category,
      payment_method,
      amount_ugx,
      reference_code = '',
      customer_or_party = '',
      description,
    } = req.body;

    if (!['income', 'expense'].includes(tx_type) || !category || !payment_method || !amount_ugx || !description) {
      return res.status(400).json({ error: 'All required financial transaction fields must be filled.' });
    }

    const now = new Date().toISOString();
    const id = await insertAndGetId(
      `INSERT INTO transactions (tx_date, tx_type, category, payment_method, amount_ugx, reference_code, customer_or_party, description, order_id, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        tx_date,
        tx_type,
        category.trim(),
        payment_method.trim(),
        parseInt(amount_ugx, 10),
        reference_code.trim() || `FIN-${Date.now().toString().slice(-6)}`,
        customer_or_party.trim(),
        description.trim(),
        req.admin.name,
        now,
      ]
    );

    const tx = await get('SELECT * FROM transactions WHERE id = ?', [id]);
    res.status(201).json({ transaction: tx });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/transactions/:id', requireRoles('financial_admin'), async (req, res) => {
  try {
    const existing = await get('SELECT * FROM transactions WHERE id = ?', [Number(req.params.id)]);
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' });
    const {
      tx_date = existing.tx_date,
      tx_type = existing.tx_type,
      category = existing.category,
      payment_method = existing.payment_method,
      amount_ugx = existing.amount_ugx,
      reference_code = existing.reference_code,
      customer_or_party = existing.customer_or_party,
      description = existing.description,
    } = req.body || {};

    await run(
      `UPDATE transactions SET tx_date=?, tx_type=?, category=?, payment_method=?, amount_ugx=?, reference_code=?, customer_or_party=?, description=? WHERE id=?`,
      [
        tx_date,
        tx_type,
        String(category).trim(),
        String(payment_method).trim(),
        parseInt(amount_ugx, 10) || existing.amount_ugx,
        String(reference_code).trim(),
        String(customer_or_party).trim(),
        String(description).trim(),
        existing.id,
      ]
    );
    const updated = await get('SELECT * FROM transactions WHERE id = ?', [existing.id]);
    res.json({ transaction: updated, message: 'Financial record updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/transactions/:id', requireRoles('financial_admin'), async (req, res) => {
  try {
    const tx = await get('SELECT * FROM transactions WHERE id = ?', [Number(req.params.id)]);
    if (tx) {
      await run(
        'INSERT INTO deleted_archive (entity_type, entity_id, label, payload_json, deleted_by, restored, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
        ['transaction', tx.id, `${tx.category} (${tx.amount_ugx} UGX)`, JSON.stringify(tx), req.admin.name, new Date().toISOString()]
      ).catch(() => {});
    }
    await run('DELETE FROM transactions WHERE id = ?', [Number(req.params.id)]);
    res.json({ message: 'Transaction deleted and archived.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SETTINGS, AWS S3 & YOOLA SMS ====================
router.get('/settings', requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const settings = await getSettingsMap();
    const storageStatus = await getStorageStatus();
    const yoolaConfig = await getYoolaConfig();
    const gatewayConfig = await getGatewayConfig();
    const smsLogs = await query('SELECT * FROM sms_logs ORDER BY id DESC LIMIT 40');

    // Mask API & Gateway secrets partially for UI display while still letting admin replace them
    const safeSettings = { ...settings };
    const secretFields = [
      'yoola_sms_api_key',
      'pesapal_consumer_secret',
      'relworx_api_key',
      'relworx_webhook_secret',
      'flutterwave_secret_key',
      'flutterwave_secret_hash',
      'intasend_secret_key',
      'intasend_webhook_challenge',
      'rukapay_secret_key',
      'mtn_momo_api_key',
      'mtn_momo_subscription_key',
      'bank_webhook_secret',
    ];
    for (const field of secretFields) {
      if (safeSettings[field]) {
        safeSettings[`${field}_masked`] =
          safeSettings[field].slice(0, 4) + '••••••••' + safeSettings[field].slice(-4);
        safeSettings[field] = '__UNCHANGED__';
      }
    }

    const webhookByProvider = {
      pesapal: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/pesapal',
      relworx: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/relworx',
      flutterwave: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/flutterwave',
      intasend: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/intasend',
      mtn_direct: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/mtn',
      rukapay: 'https://uganda-prisons-store.netlify.app/api/payments/webhook/rukapay',
    };

    res.json({
      settings: safeSettings,
      storageStatus,
      gatewayStatus: {
        provider: gatewayConfig.provider,
        mode: gatewayConfig.mode,
        requestedMode: gatewayConfig.requestedMode,
        liveReady: gatewayConfig.liveReady,
        pesapalConfigured: Boolean(gatewayConfig.pesapal.consumerKey && gatewayConfig.pesapal.consumerSecret),
        relworxConfigured: Boolean(gatewayConfig.relworx.apiKey && gatewayConfig.relworx.accountNo),
        flutterwaveConfigured: Boolean(gatewayConfig.flutterwave.secretKey),
        intasendConfigured: Boolean(gatewayConfig.intasend.secretKey),
        settlementPhone: gatewayConfig.intasend.settlementPhone,
        webhookUrl: webhookByProvider[gatewayConfig.provider] || webhookByProvider.pesapal,
      },
      yoolaStatus: {
        configured: yoolaConfig.configured,
        sender: yoolaConfig.sender,
        sandbox: yoolaConfig.sandbox,
        enabled: yoolaConfig.enabled,
        apiUrl: yoolaConfig.apiUrl,
      },
      smsLogs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings', requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const allowedKeys = [
      'store_name',
      'store_tagline',
      'mtn_momo_number',
      'mtn_momo_name',
      'airtel_money_number',
      'airtel_money_name',
      'bank_name',
      'bank_account_name',
      'bank_account_number',
      'bank_branch',
      'bulk_min_qty',
      'bulk_min_ugx',
      'support_phone',
      'support_email',
      'whatsapp_care_number',
      'whatsapp_care_message',
      'toll_free_number',
      'ai_assistant_enabled',
      'ai_welcome_message',
      'ai_custom_knowledge',
      'yoola_sms_api_key',
      'yoola_sms_sender_id',
      'yoola_sms_sandbox',
      'yoola_sms_enabled',
      'aws_region',
      'aws_s3_bucket',
      'aws_s3_public_url',
      'payment_gateway_provider',
      'payment_gateway_mode',
      'admin_alert_phone',
      'pesapal_consumer_key',
      'pesapal_consumer_secret',
      'pesapal_ipn_id',
      'pesapal_env',
      'relworx_api_key',
      'relworx_account_no',
      'relworx_webhook_secret',
      'flutterwave_public_key',
      'flutterwave_secret_key',
      'flutterwave_secret_hash',
      'intasend_public_key',
      'intasend_secret_key',
      'intasend_webhook_challenge',
      'intasend_settlement_phone',
      'rukapay_api_key',
      'rukapay_secret_key',
      'mtn_momo_subscription_key',
      'mtn_momo_api_user',
      'mtn_momo_api_key',
      'mtn_momo_target_env',
      'bank_webhook_secret',
    ];

    const protectedSecrets = new Set([
      'yoola_sms_api_key',
      'pesapal_consumer_secret',
      'relworx_api_key',
      'relworx_webhook_secret',
      'flutterwave_secret_key',
      'flutterwave_secret_hash',
      'intasend_secret_key',
      'intasend_webhook_challenge',
      'rukapay_secret_key',
      'mtn_momo_api_key',
      'mtn_momo_subscription_key',
      'bank_webhook_secret',
    ]);

    for (const key of allowedKeys) {
      if (req.body[key] !== undefined) {
        if (protectedSecrets.has(key) && (req.body[key] === '__UNCHANGED__' || req.body[key] === '')) continue;
        await upsertSetting(key, req.body[key]);
      }
    }

    const updated = await getSettingsMap();
    res.json({ settings: updated, message: 'Settings saved successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/sms/test', requireRoles('super_admin', 'system_admin'), async (req, res) => {
  try {
    const { phone, message } = req.body;
    if (!phone) return res.status(400).json({ error: 'Recipient phone number is required.' });
    const text =
      (message && message.trim()) ||
      'Test notification from Uganda Prisons Service Products Store via Yoola SMS. System operational!';
    const result = await sendYoolaSms({
      phone,
      message: text,
      eventType: 'admin_test',
      referenceCode: 'TEST-SMS',
    });
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
