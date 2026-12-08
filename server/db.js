const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');

const mysqlUrl =
  process.env.MYSQL_URL ||
  (process.env.DATABASE_URL && /^mysql2?:\/\//i.test(process.env.DATABASE_URL)
    ? process.env.DATABASE_URL
    : '');

const dbEngine = 'mysql';
const isMysql = true;
const isPostgres = false;

function getDbLabel() {
  const hostStr = mysqlUrl || process.env.MYSQL_HOST || 'localhost';
  const local = hostStr.includes('localhost') || hostStr.includes('127.0.0.1');
  return local ? 'MySQL (Local)' : 'MySQL (AWS RDS Cloud)';
}

let mysqlPool = null;

function buildMysqlConfig() {
  if (mysqlUrl) {
    const u = new URL(mysqlUrl.replace(/^mysql2:\/\//i, 'mysql://'));
    const host = u.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    const sslDisabled =
      String(process.env.MYSQL_SSL || '').toLowerCase() === 'false' ||
      /ssl-mode=disabled/i.test(mysqlUrl);
    return {
      host,
      port: Number(u.port || 3306),
      user: decodeURIComponent(u.username || ''),
      password: decodeURIComponent(u.password || ''),
      database: u.pathname.replace(/^\//, ''),
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
      ...(isLocal || sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
    };
  }
  const host = process.env.MYSQL_HOST || '127.0.0.1';
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const sslDisabled = String(process.env.MYSQL_SSL || '').toLowerCase() === 'false';
  return {
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'ups_store',
    waitForConnections: true,
    connectionLimit: 10,
    charset: 'utf8mb4',
    ...(isLocal || sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
  };
}

async function initConnection() {
  const cfg = buildMysqlConfig();
  if (cfg.database && !mysqlUrl) {
    try {
      const { database, ...serverOnly } = cfg;
      const tmp = await mysql.createConnection(serverOnly);
      await tmp.query(
        `CREATE DATABASE IF NOT EXISTS \`${database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      await tmp.end();
    } catch {
      // Managed cloud MySQL (AWS RDS) already has the database created
    }
  }
  mysqlPool = mysql.createPool(cfg);
  await mysqlPool.query('SELECT 1');
  console.log(`[DB] Connected to MySQL (${cfg.host}:${cfg.port}/${cfg.database})`);
}

async function query(sql, params = []) {
  const [rows] = await mysqlPool.query(sql, params);
  return Array.isArray(rows) ? rows : [];
}

async function get(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function run(sql, params = []) {
  const [result] = await mysqlPool.query(sql, params);
  return {
    changes: Number(result?.affectedRows || 0),
    lastInsertRowid: Number(result?.insertId || 0),
  };
}

async function insertAndGetId(sql, params = []) {
  const [result] = await mysqlPool.query(sql, params);
  return Number(result.insertId);
}

const keyCol = '`key`';

async function createTables() {
  const tableSuffix = ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

  const statements = [
    `CREATE TABLE IF NOT EXISTS admins (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(180) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(60) NOT NULL DEFAULT 'sales_admin',
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS products (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sku VARCHAR(100) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(120) NOT NULL,
      description TEXT NOT NULL,
      specifications TEXT,
      price_ugx BIGINT NOT NULL,
      unit_label VARCHAR(80) NOT NULL DEFAULT 'Unit',
      stock_qty INT NOT NULL DEFAULT 10,
      bulk_min_qty INT NOT NULL DEFAULT 5,
      image_url VARCHAR(500) NOT NULL,
      featured TINYINT(1) NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS orders (
      id INT AUTO_INCREMENT PRIMARY KEY,
      reference_code VARCHAR(100) NOT NULL UNIQUE,
      customer_id INT DEFAULT NULL,
      customer_name VARCHAR(200) NOT NULL,
      customer_phone VARCHAR(60) NOT NULL,
      customer_email VARCHAR(191) DEFAULT '',
      district VARCHAR(120) NOT NULL,
      delivery_type VARCHAR(60) NOT NULL,
      delivery_address VARCHAR(400) DEFAULT '',
      prison_unit VARCHAR(255) DEFAULT '',
      payment_method VARCHAR(120) NOT NULL,
      payment_status VARCHAR(60) NOT NULL DEFAULT 'pending_proof',
      order_status VARCHAR(60) NOT NULL DEFAULT 'pending_verification',
      subtotal_ugx BIGINT NOT NULL,
      delivery_fee_ugx BIGINT NOT NULL DEFAULT 0,
      total_ugx BIGINT NOT NULL,
      items_json LONGTEXT NOT NULL,
      payment_tx_ref VARCHAR(200) DEFAULT '',
      payment_proof_url VARCHAR(500) DEFAULT '',
      proof_notes TEXT,
      verified_by VARCHAR(180) DEFAULT '',
      verified_at VARCHAR(64) DEFAULT '',
      admin_notes TEXT,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS adverts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      subtitle TEXT,
      badge_text VARCHAR(120) DEFAULT 'OFFICIAL PROMO',
      price_callout VARCHAR(120) DEFAULT '',
      cta_text VARCHAR(100) DEFAULT 'Shop Now',
      media_type VARCHAR(40) NOT NULL DEFAULT 'image',
      media_url VARCHAR(500) NOT NULL,
      animation_style VARCHAR(60) NOT NULL DEFAULT 'ken-burns',
      duration_sec INT NOT NULL DEFAULT 6,
      active TINYINT(1) NOT NULL DEFAULT 1,
      sort_order INT NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS news (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      category VARCHAR(120) NOT NULL DEFAULT 'Institutional News',
      summary TEXT NOT NULL,
      content TEXT NOT NULL,
      image_url VARCHAR(500) DEFAULT '',
      author VARCHAR(200) NOT NULL DEFAULT 'UPS Public Relations & Production Desk',
      published TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS transactions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tx_date VARCHAR(32) NOT NULL,
      tx_type VARCHAR(40) NOT NULL,
      category VARCHAR(120) NOT NULL,
      payment_method VARCHAR(120) NOT NULL,
      amount_ugx BIGINT NOT NULL,
      reference_code VARCHAR(120) DEFAULT '',
      customer_or_party VARCHAR(200) DEFAULT '',
      description TEXT NOT NULL,
      order_id INT DEFAULT NULL,
      recorded_by VARCHAR(180) NOT NULL DEFAULT 'System',
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS settings (
      \`key\` VARCHAR(120) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS sms_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      phone VARCHAR(60) NOT NULL,
      message TEXT NOT NULL,
      event_type VARCHAR(80) NOT NULL,
      reference_code VARCHAR(120) DEFAULT '',
      provider_status VARCHAR(80) NOT NULL,
      provider_response TEXT,
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS customers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      full_name VARCHAR(200) NOT NULL,
      phone VARCHAR(40) NOT NULL UNIQUE,
      email VARCHAR(191) DEFAULT '',
      password_hash VARCHAR(255) NOT NULL,
      default_district VARCHAR(120) DEFAULT 'Kampala',
      default_address VARCHAR(400) DEFAULT '',
      default_prison_unit VARCHAR(255) DEFAULT '',
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS order_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      order_id INT NOT NULL,
      product_id INT DEFAULT NULL,
      sku VARCHAR(100) DEFAULT '',
      product_name VARCHAR(255) NOT NULL,
      category VARCHAR(120) DEFAULT 'General',
      quantity INT NOT NULL DEFAULT 1,
      unit_price_ugx BIGINT NOT NULL DEFAULT 0,
      line_total_ugx BIGINT NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_order_items_order_id (order_id),
      INDEX idx_order_items_product_id (product_id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      order_id INT NOT NULL,
      order_reference VARCHAR(100) NOT NULL,
      idempotency_key VARCHAR(160) NOT NULL UNIQUE,
      payment_method VARCHAR(120) NOT NULL,
      channel_code VARCHAR(40) NOT NULL DEFAULT 'mtn_momo',
      gateway_provider VARCHAR(60) NOT NULL DEFAULT 'sandbox',
      payer_phone VARCHAR(60) DEFAULT '',
      payer_account VARCHAR(120) DEFAULT '',
      amount_ugx BIGINT NOT NULL,
      currency VARCHAR(16) NOT NULL DEFAULT 'UGX',
      status VARCHAR(40) NOT NULL DEFAULT 'initiated',
      provider_ref VARCHAR(191) DEFAULT '',
      bank_payment_ref VARCHAR(120) DEFAULT '',
      failure_reason TEXT,
      paid_at VARCHAR(64) DEFAULT '',
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL,
      INDEX idx_payments_order_id (order_id),
      INDEX idx_payments_status (status),
      INDEX idx_payments_provider_ref (provider_ref)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS payment_transactions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      payment_id INT NOT NULL,
      order_id INT NOT NULL,
      gateway_provider VARCHAR(60) NOT NULL,
      provider_tx_id VARCHAR(191) NOT NULL,
      provider_status VARCHAR(60) NOT NULL,
      verified_amount_ugx BIGINT NOT NULL DEFAULT 0,
      currency VARCHAR(16) NOT NULL DEFAULT 'UGX',
      raw_response LONGTEXT,
      verified TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL,
      UNIQUE KEY uniq_provider_tx (gateway_provider, provider_tx_id),
      INDEX idx_ptx_payment_id (payment_id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS payment_webhooks (
      id INT AUTO_INCREMENT PRIMARY KEY,
      provider VARCHAR(60) NOT NULL,
      event_type VARCHAR(80) NOT NULL DEFAULT 'payment.update',
      provider_ref VARCHAR(191) DEFAULT '',
      signature_valid TINYINT(1) NOT NULL DEFAULT 0,
      processed TINYINT(1) NOT NULL DEFAULT 0,
      processing_note VARCHAR(300) DEFAULT '',
      payload_json LONGTEXT NOT NULL,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_webhooks_provider_ref (provider_ref)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS receipts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      receipt_number VARCHAR(80) NOT NULL UNIQUE,
      order_id INT NOT NULL UNIQUE,
      order_reference VARCHAR(100) NOT NULL,
      payment_id INT DEFAULT NULL,
      customer_name VARCHAR(200) NOT NULL,
      customer_phone VARCHAR(60) NOT NULL,
      customer_email VARCHAR(191) DEFAULT '',
      payment_method VARCHAR(120) NOT NULL,
      channel_code VARCHAR(40) NOT NULL DEFAULT 'mtn_momo',
      provider_ref VARCHAR(191) DEFAULT '',
      subtotal_ugx BIGINT NOT NULL DEFAULT 0,
      delivery_fee_ugx BIGINT NOT NULL DEFAULT 0,
      amount_paid_ugx BIGINT NOT NULL,
      currency VARCHAR(16) NOT NULL DEFAULT 'UGX',
      items_json LONGTEXT NOT NULL,
      delivery_summary VARCHAR(400) DEFAULT '',
      issued_by VARCHAR(120) NOT NULL DEFAULT 'Automated Payment Gateway',
      issued_at VARCHAR(64) NOT NULL,
      INDEX idx_receipts_order_ref (order_reference),
      INDEX idx_receipts_issued_at (issued_at)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS daily_sales (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sale_date VARCHAR(16) NOT NULL UNIQUE,
      total_sales_ugx BIGINT NOT NULL DEFAULT 0,
      orders_paid INT NOT NULL DEFAULT 0,
      receipts_generated INT NOT NULL DEFAULT 0,
      mtn_sales_ugx BIGINT NOT NULL DEFAULT 0,
      airtel_sales_ugx BIGINT NOT NULL DEFAULT 0,
      bank_sales_ugx BIGINT NOT NULL DEFAULT 0,
      cod_sales_ugx BIGINT NOT NULL DEFAULT 0,
      refunds_ugx BIGINT NOT NULL DEFAULT 0,
      updated_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS refunds (
      id INT AUTO_INCREMENT PRIMARY KEY,
      refund_code VARCHAR(80) NOT NULL UNIQUE,
      order_id INT NOT NULL,
      order_reference VARCHAR(100) NOT NULL,
      payment_id INT DEFAULT NULL,
      amount_ugx BIGINT NOT NULL,
      payment_method VARCHAR(120) NOT NULL,
      reason TEXT NOT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'completed',
      processed_by VARCHAR(180) NOT NULL,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_refunds_order_id (order_id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS active_sessions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      session_id VARCHAR(120) NOT NULL UNIQUE,
      user_type VARCHAR(24) NOT NULL,
      user_id INT NOT NULL,
      user_name VARCHAR(200) NOT NULL,
      user_email VARCHAR(191) DEFAULT '',
      user_role VARCHAR(60) DEFAULT 'customer',
      ip_address VARCHAR(80) DEFAULT '',
      user_agent VARCHAR(300) DEFAULT '',
      revoked TINYINT(1) NOT NULL DEFAULT 0,
      last_seen_at VARCHAR(64) NOT NULL,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_sessions_user (user_type, user_id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS blocked_ips (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ip_address VARCHAR(80) NOT NULL UNIQUE,
      reason VARCHAR(300) NOT NULL,
      blocked_by VARCHAR(180) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS security_events (
      id INT AUTO_INCREMENT PRIMARY KEY,
      event_type VARCHAR(80) NOT NULL,
      severity VARCHAR(24) NOT NULL DEFAULT 'medium',
      ip_address VARCHAR(80) DEFAULT '',
      path VARCHAR(255) DEFAULT '',
      user_identifier VARCHAR(191) DEFAULT '',
      details TEXT NOT NULL,
      resolved TINYINT(1) NOT NULL DEFAULT 0,
      resolved_by VARCHAR(180) DEFAULT '',
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_sec_events_type (event_type),
      INDEX idx_sec_events_created (created_at)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS financial_reports (
      id INT AUTO_INCREMENT PRIMARY KEY,
      report_code VARCHAR(80) NOT NULL UNIQUE,
      period_type VARCHAR(32) NOT NULL,
      period_label VARCHAR(120) NOT NULL,
      total_revenue_ugx BIGINT NOT NULL DEFAULT 0,
      total_capital_ugx BIGINT NOT NULL DEFAULT 0,
      total_expenses_ugx BIGINT NOT NULL DEFAULT 0,
      gross_profit_ugx BIGINT NOT NULL DEFAULT 0,
      net_profit_ugx BIGINT NOT NULL DEFAULT 0,
      orders_paid INT NOT NULL DEFAULT 0,
      stock_value_ugx BIGINT NOT NULL DEFAULT 0,
      notes TEXT,
      submitted_by VARCHAR(180) NOT NULL,
      submitted_to VARCHAR(180) NOT NULL DEFAULT 'Sales Manager',
      status VARCHAR(40) NOT NULL DEFAULT 'submitted',
      reviewed_by VARCHAR(180) DEFAULT '',
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS support_tickets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_number VARCHAR(60) NOT NULL UNIQUE,
      customer_id INT DEFAULT NULL,
      customer_name VARCHAR(200) NOT NULL,
      customer_phone VARCHAR(60) NOT NULL,
      customer_email VARCHAR(191) DEFAULT '',
      order_reference VARCHAR(100) DEFAULT '',
      category VARCHAR(80) NOT NULL DEFAULT 'General Inquiry',
      priority VARCHAR(24) NOT NULL DEFAULT 'normal',
      subject VARCHAR(255) NOT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'open',
      assigned_to VARCHAR(180) DEFAULT '',
      satisfaction_rating INT DEFAULT NULL,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL,
      INDEX idx_tickets_status (status),
      INDEX idx_tickets_phone (customer_phone)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS support_messages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_id INT NOT NULL,
      sender_type VARCHAR(24) NOT NULL,
      sender_name VARCHAR(200) NOT NULL,
      message TEXT NOT NULL,
      sms_sent TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_smsg_ticket (ticket_id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS deleted_archive (
      id INT AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(60) NOT NULL,
      entity_id INT DEFAULT NULL,
      label VARCHAR(255) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      deleted_by VARCHAR(180) NOT NULL,
      restored TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS ai_chat_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      session_key VARCHAR(120) DEFAULT '',
      customer_name VARCHAR(200) DEFAULT 'Guest Shopper',
      customer_phone VARCHAR(60) DEFAULT '',
      user_message TEXT NOT NULL,
      ai_reply LONGTEXT NOT NULL,
      matched_products_json LONGTEXT,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_ai_created (created_at)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS care_channel_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      channel VARCHAR(40) NOT NULL,
      customer_name VARCHAR(200) DEFAULT 'Guest',
      customer_phone VARCHAR(60) DEFAULT '',
      context_note VARCHAR(300) DEFAULT '',
      created_at VARCHAR(64) NOT NULL
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS admin_chat_messages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      room_type VARCHAR(24) NOT NULL DEFAULT 'broadcast',
      room_key VARCHAR(80) NOT NULL DEFAULT 'all_admins',
      sender_id INT NOT NULL,
      sender_name VARCHAR(200) NOT NULL,
      sender_role VARCHAR(60) NOT NULL,
      sender_avatar VARCHAR(500) DEFAULT '',
      recipient_id INT DEFAULT NULL,
      message_type VARCHAR(24) NOT NULL DEFAULT 'text',
      body_text TEXT,
      ciphertext LONGTEXT,
      iv VARCHAR(120) DEFAULT '',
      encrypted TINYINT(1) NOT NULL DEFAULT 0,
      audio_url VARCHAR(500) DEFAULT '',
      audio_duration_sec INT NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_achat_room (room_key, id)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS admin_call_signals (
      id INT AUTO_INCREMENT PRIMARY KEY,
      call_id VARCHAR(100) NOT NULL UNIQUE,
      caller_id INT NOT NULL,
      caller_name VARCHAR(200) NOT NULL,
      caller_avatar VARCHAR(500) DEFAULT '',
      callee_id INT NOT NULL,
      callee_name VARCHAR(200) NOT NULL,
      call_type VARCHAR(24) NOT NULL DEFAULT 'voice',
      status VARCHAR(24) NOT NULL DEFAULT 'ringing',
      offer_sdp LONGTEXT,
      answer_sdp LONGTEXT,
      caller_ice_json LONGTEXT,
      callee_ice_json LONGTEXT,
      created_at VARCHAR(64) NOT NULL,
      updated_at VARCHAR(64) NOT NULL,
      INDEX idx_acall_callee (callee_id, status),
      INDEX idx_acall_caller (caller_id, status)
    )${tableSuffix}`,
    `CREATE TABLE IF NOT EXISTS activity_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      actor_type VARCHAR(24) NOT NULL DEFAULT 'guest',
      actor_id INT DEFAULT NULL,
      actor_name VARCHAR(200) NOT NULL DEFAULT 'Guest Shopper',
      actor_contact VARCHAR(191) DEFAULT '',
      actor_role VARCHAR(60) DEFAULT 'guest',
      action_category VARCHAR(40) NOT NULL DEFAULT 'shopping',
      action_type VARCHAR(80) NOT NULL,
      summary TEXT NOT NULL,
      metadata_json LONGTEXT,
      ip_address VARCHAR(80) DEFAULT '',
      device_info VARCHAR(240) DEFAULT '',
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(64) NOT NULL,
      INDEX idx_act_created (created_at),
      INDEX idx_act_cat (action_category),
      INDEX idx_act_read (is_read)
    )${tableSuffix}`,
  ];

  for (const stmt of statements) {
    await run(stmt);
  }

  // Safe idempotent column migrations for existing cloud MySQL tables
  const migrations = [
    "ALTER TABLE admins ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1",
    "ALTER TABLE admins ADD COLUMN phone VARCHAR(60) DEFAULT ''",
    "ALTER TABLE admins ADD COLUMN last_login_at VARCHAR(64) DEFAULT ''",
    "ALTER TABLE admins ADD COLUMN token_version INT NOT NULL DEFAULT 1",
    "ALTER TABLE admins ADD COLUMN avatar_url VARCHAR(500) DEFAULT ''",
    "ALTER TABLE customers ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1",
    "ALTER TABLE customers ADD COLUMN last_login_at VARCHAR(64) DEFAULT ''",
    "ALTER TABLE customers ADD COLUMN token_version INT NOT NULL DEFAULT 1",
    "ALTER TABLE products ADD COLUMN capital_cost_ugx BIGINT NOT NULL DEFAULT 0",
    "ALTER TABLE payments ADD COLUMN failure_category VARCHAR(40) DEFAULT ''",
    "ALTER TABLE payments ADD COLUMN admin_action_required TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE payments ADD COLUMN admin_notified TINYINT(1) NOT NULL DEFAULT 0",
  ];
  for (const m of migrations) {
    try {
      await run(m);
    } catch {
      // Column already exists
    }
  }
  // Ensure existing products have an initial editable capital cost (65% of selling price) if unset
  try {
    await run('UPDATE products SET capital_cost_ugx = ROUND(price_ugx * 0.65) WHERE capital_cost_ugx = 0');
  } catch {
    // ignore
  }
}

async function upsertSetting(key, value) {
  const now = new Date().toISOString();
  const existing = await get(`SELECT ${keyCol} FROM settings WHERE ${keyCol} = ?`, [key]);
  if (existing) {
    await run(`UPDATE settings SET value = ?, updated_at = ? WHERE ${keyCol} = ?`, [String(value), now, key]);
  } else {
    await run(`INSERT INTO settings (${keyCol}, value, updated_at) VALUES (?, ?, ?)`, [key, String(value), now]);
  }
}

async function getSettingsMap() {
  const rows = await query(`SELECT ${keyCol}, value FROM settings`);
  const map = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

async function seedInitialData() {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  // 1. Seed default Admin
  const adminCount = await get('SELECT COUNT(*) as cnt FROM admins');
  if (Number(adminCount.cnt) === 0) {
    const email = process.env.ADMIN_EMAIL || 'admin@prisons.go.ug';
    const pass = process.env.ADMIN_PASSWORD || 'UPSAdmin@2026';
    const name = process.env.ADMIN_NAME || 'UPS Sales Administrator';
    const hash = await bcrypt.hash(pass, 10);
    await run(
      'INSERT INTO admins (name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
      [name, email, hash, 'super_admin', now]
    );
    console.log(`[DB] Seeded default admin account: ${email}`);
  }

  // 2. Seed default Settings
  const defaultSettings = {
    store_name: 'Uganda Prisons Service Products Store',
    store_tagline: 'Quality Handcrafted Furniture, Genuine Leather Footwear & Certified Agricultural Seeds',
    mtn_momo_number: '0772 000 111 / Merchant Code: 441290',
    mtn_momo_name: 'Uganda Prisons Service Industries',
    airtel_money_number: '0701 000 222 / Merchant Code: 662104',
    airtel_money_name: 'Uganda Prisons Service Industries',
    bank_name: 'Stanbic Bank Uganda / Bank of Uganda Collection',
    bank_account_name: 'Uganda Prisons Service Production & Industries Account',
    bank_account_number: '9030011224508',
    bank_branch: 'Kampala Corporate Branch',
    bulk_min_qty: '5',
    bulk_min_ugx: '1000000',
    support_phone: '+256 394 715 409',
    support_email: 'sales@prisons.go.ug',
    yoola_sms_api_key: process.env.YOOLA_SMS_API_KEY || '',
    yoola_sms_sender_id: process.env.YOOLA_SMS_SENDER_ID || 'UPS-STORE',
    yoola_sms_sandbox: process.env.YOOLA_SMS_SANDBOX || 'true',
    yoola_sms_enabled: 'true',
    aws_region: process.env.AWS_REGION || 'eu-west-1',
    aws_s3_bucket: process.env.AWS_S3_BUCKET || '',
    aws_s3_public_url: process.env.AWS_S3_PUBLIC_URL || '',
    payment_gateway_provider: process.env.PAYMENT_GATEWAY_PROVIDER || 'flutterwave',
    payment_gateway_mode: process.env.PAYMENT_GATEWAY_MODE || 'sandbox',
    flutterwave_public_key: process.env.FLUTTERWAVE_PUBLIC_KEY || '',
    flutterwave_secret_key: process.env.FLUTTERWAVE_SECRET_KEY || '',
    flutterwave_secret_hash: process.env.FLUTTERWAVE_SECRET_HASH || '',
    pesapal_consumer_key: process.env.PESAPAL_CONSUMER_KEY || '',
    pesapal_consumer_secret: process.env.PESAPAL_CONSUMER_SECRET || '',
    pesapal_ipn_id: process.env.PESAPAL_IPN_ID || '',
    pesapal_env: process.env.PESAPAL_ENV || 'live',
    relworx_api_key: process.env.RELWORX_API_KEY || '',
    relworx_account_no: process.env.RELWORX_ACCOUNT_NO || '',
    relworx_webhook_secret: process.env.RELWORX_WEBHOOK_SECRET || '',
    admin_alert_phone: process.env.ADMIN_ALERT_PHONE || '+256783099384',
    whatsapp_care_number: process.env.WHATSAPP_CARE_NUMBER || '+256394715409',
    whatsapp_care_message: 'Hello Uganda Prisons Service Customer Care, I need assistance with UPS Market.',
    toll_free_number: process.env.TOLL_FREE_NUMBER || '0800100200',
    ai_assistant_enabled: 'true',
    ai_welcome_message: 'Hello! I am the UPS Market AI Assistant. Ask me anything about Uganda Prisons Service products, prices, how to order, MTN/Airtel payments, delivery, or our 26 Prison Pickup Units!',
    ai_custom_knowledge: '',
    ddos_protection_enabled: 'true',
    ddos_max_rpm: '120',
    intasend_public_key: process.env.INTASEND_PUBLIC_KEY || '',
    intasend_secret_key: process.env.INTASEND_SECRET_KEY || '',
    intasend_webhook_challenge: process.env.INTASEND_WEBHOOK_CHALLENGE || '',
    rukapay_api_key: process.env.RUKAPAY_API_KEY || '',
    rukapay_secret_key: process.env.RUKAPAY_SECRET_KEY || '',
    mtn_momo_subscription_key: process.env.MTN_MOMO_SUBSCRIPTION_KEY || '',
    mtn_momo_api_user: process.env.MTN_MOMO_API_USER || '',
    mtn_momo_api_key: process.env.MTN_MOMO_API_KEY || '',
    mtn_momo_target_env: process.env.MTN_MOMO_TARGET_ENV || 'sandbox',
    bank_webhook_secret: process.env.BANK_WEBHOOK_SECRET || '',
  };

  for (const [k, v] of Object.entries(defaultSettings)) {
    const existing = await get(`SELECT ${keyCol} FROM settings WHERE ${keyCol} = ?`, [k]);
    if (!existing) {
      await run(`INSERT INTO settings (${keyCol}, value, updated_at) VALUES (?, ?, ?)`, [k, v, now]);
    }
  }

  // 3. Seed Products
  const productCount = await get('SELECT COUNT(*) as cnt FROM products');
  if (Number(productCount.cnt) === 0) {
    const seedProducts = [
      {
        sku: 'UPS-FUR-001',
        name: 'Solid Ugandan Mahogany Bed (5x6 ft)',
        category: 'Furniture',
        description: 'Master-crafted solid Ugandan Mahogany 5x6 wooden bed frame built at Luzira Prison Industries Carpentry Workshop. Seasoned kiln-dried timber, hand-carved headboard, reinforced hardwood slats, and high-gloss protective lacquer.',
        specifications: 'Dimensions: 5ft x 6ft | Timber: Grade-A Mahogany | Finish: Natural Satin Varnish | Warranty: 5 Years Structural',
        price_ugx: 1250000,
        unit_label: 'Bed Frame',
        stock_qty: 18,
        bulk_min_qty: 3,
        image_url: '/images/products/wooden-bed.jpg',
        featured: true,
      },
      {
        sku: 'UPS-FUR-002',
        name: 'Mvule Hardwood 6-Seater Dining Table & Chairs Set',
        category: 'Furniture',
        description: 'Executive solid Mvule hardwood dining table paired with matching ergonomically contoured wooden chairs. Built for homes, hotels, and institutional boardrooms with mortise-and-tenon joinery.',
        specifications: 'Table: 180cm x 95cm | Material: Solid Mvule Timber | Includes: 1 Table + 4 to 6 Chairs | Origin: Luzira Woodworks',
        price_ugx: 1850000,
        unit_label: 'Full Set',
        stock_qty: 10,
        bulk_min_qty: 2,
        image_url: '/images/products/wooden-dining-set.jpg',
        featured: true,
      },
      {
        sku: 'UPS-FUR-003',
        name: 'Classic Hardwood Dining & Conference Chairs (Pair)',
        category: 'Furniture',
        description: 'Heavy-duty solid hardwood wooden chairs crafted for dining rooms, offices, schools, and conference halls. Comfortable slatted backrest and scratch-resistant wood polish.',
        specifications: 'Pack: 2 Matching Chairs | Material: Solid Mvule/Mahogany | Weight Rating: 150kg per chair',
        price_ugx: 320000,
        unit_label: 'Pair (2 Chairs)',
        stock_qty: 45,
        bulk_min_qty: 5,
        image_url: '/images/products/wooden-dining-set.jpg',
        featured: false,
      },
      {
        sku: 'UPS-FUR-004',
        name: 'King Size Carved Mahogany Bed (6x6 ft)',
        category: 'Furniture',
        description: 'Flagship luxury 6x6 king-size bed hand-finished by master prison artisans. Engineered for multi-decade durability with deep wood grain richness and optional under-bed storage drawers.',
        specifications: 'Dimensions: 6ft x 6ft | Timber: Solid Mature Mahogany | Free Bulk Delivery Eligible',
        price_ugx: 1550000,
        unit_label: 'Bed Frame',
        stock_qty: 12,
        bulk_min_qty: 2,
        image_url: '/images/products/wooden-bed.jpg',
        featured: false,
      },
      {
        sku: 'UPS-LTH-001',
        name: 'Genuine Full-Grain Leather Formal Oxford Shoes',
        category: 'Leather Footwear',
        description: 'Hand-stitched 100% genuine Ugandan cowhide leather formal dress shoes from the UPS Leathercraft Workshop. Cushioned leather insole, stitched anti-slip rubber outsole, and mirror-shine finish ideal for office and uniform wear.',
        specifications: 'Material: 100% Full-Grain Cowhide Leather | Sizes: EU 39 - 46 | Color: Classic Jet Black | Sole: Stitched Durable Rubber',
        price_ugx: 145000,
        unit_label: 'Pair',
        stock_qty: 85,
        bulk_min_qty: 10,
        image_url: '/images/products/leather-shoes.jpg',
        featured: true,
      },
      {
        sku: 'UPS-LTH-002',
        name: 'Handcrafted Genuine Leather Steppers & Sandals',
        category: 'Leather Footwear',
        description: 'Comfortable everyday leather steppers and sandals made from thick saddle-stitched dark brown full-grain leather with breathable footbed and rugged grip outsole built for Ugandan terrain.',
        specifications: 'Material: Full-Grain Dark Brown Leather | Sizes: EU 37 - 46 | Hand-stitched Straps | Long-Wear Lug Sole',
        price_ugx: 65000,
        unit_label: 'Pair',
        stock_qty: 120,
        bulk_min_qty: 10,
        image_url: '/images/products/leather-sandals.jpg',
        featured: true,
      },
      {
        sku: 'UPS-SED-001',
        name: 'Improved Hybrid Maize Seeds (Longe 10H / Bazooka - 10kg)',
        category: 'Agricultural Seeds',
        description: 'Certified, high-yielding drought-tolerant Improved Hybrid Maize Seeds multiplied and processed on Uganda Prisons Service Farms (Ruhengyere, Ibuga, Kitalya & Namalu Farms). Tested for 95%+ germination rate.',
        specifications: 'Pack Weight: 10kg Certified Bag | Yield Potential: 3.5 - 4.5 MT/Acre | Maturity: 110-120 Days | Drought & Disease Tolerant',
        price_ugx: 85000,
        unit_label: '10kg Bag',
        stock_qty: 340,
        bulk_min_qty: 10,
        image_url: '/images/products/hybrid-maize-seeds.jpg',
        featured: true,
      },
      {
        sku: 'UPS-SED-002',
        name: 'Certified Soya Bean Seeds (Maksoy 3N - 10kg)',
        category: 'Agricultural Seeds',
        description: 'Premium rust-resistant Maksoy 3N certified Soya Bean seeds grown on UPS commercial farms. High protein and oil content, uniform pod maturity, and excellent germination across all Ugandan agro-ecological zones.',
        specifications: 'Pack Weight: 10kg Certified Bag | Variety: Maksoy 3N | Maturity: 95-100 Days | Germination: >92%',
        price_ugx: 72000,
        unit_label: '10kg Bag',
        stock_qty: 260,
        bulk_min_qty: 10,
        image_url: '/images/products/soya-bean-seeds.jpg',
        featured: true,
      },
    ];

    for (const p of seedProducts) {
      await run(
        `INSERT INTO products (sku, name, category, description, specifications, price_ugx, unit_label, stock_qty, bulk_min_qty, image_url, featured, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.sku, p.name, p.category, p.description, p.specifications,
          p.price_ugx, p.unit_label, p.stock_qty, p.bulk_min_qty, p.image_url,
          isPostgres ? p.featured : (p.featured ? 1 : 0),
          isPostgres ? true : 1,
          now, now,
        ]
      );
    }
    console.log('[DB] Seeded 8 Uganda Prisons Service products');
  }

  // 4. Seed Animated Adverts
  const advCount = await get('SELECT COUNT(*) as cnt FROM adverts');
  if (Number(advCount.cnt) === 0) {
    const seedAdverts = [
      {
        title: 'Solid Ugandan Mahogany Furniture',
        subtitle: 'Handcrafted Beds, Dining Tables & Chairs directly from Luzira Prison Industries. FREE nationwide delivery on bulk orders!',
        badge_text: 'PRISON INDUSTRIES FLAGSHIP',
        price_callout: 'From UGX 320,000',
        cta_text: 'Explore Furniture',
        media_type: 'image',
        media_url: '/images/products/wooden-bed.jpg',
        animation_style: 'ken-burns',
        duration_sec: 6,
        sort_order: 1,
      },
      {
        title: 'Planting Season Certified Seeds',
        subtitle: 'Improved Hybrid Maize (Longe 10H) & Maksoy 3N Soya Bean Seeds from UPS Farms. Tested 95% germination!',
        badge_text: 'SEASONAL HARVEST OFFER',
        price_callout: 'From UGX 72,000 / 10kg',
        cta_text: 'Order Farm Seeds',
        media_type: 'image',
        media_url: '/images/products/hybrid-maize-seeds.jpg',
        animation_style: 'kinetic-slide',
        duration_sec: 6,
        sort_order: 2,
      },
      {
        title: '100% Genuine Leather Shoes & Steppers',
        subtitle: 'Durable hand-stitched Oxford formal shoes and everyday leather sandals. Pick up at any nearby Uganda Prisons Unit nationwide.',
        badge_text: 'GENUINE LEATHERCRAFT',
        price_callout: 'Steppers UGX 65,000',
        cta_text: 'Shop Leather Goods',
        media_type: 'image',
        media_url: '/images/products/leather-shoes.jpg',
        animation_style: 'gold-spotlight',
        duration_sec: 6,
        sort_order: 3,
      },
    ];
    for (const a of seedAdverts) {
      await run(
        `INSERT INTO adverts (title, subtitle, badge_text, price_callout, cta_text, media_type, media_url, animation_style, duration_sec, active, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          a.title, a.subtitle, a.badge_text, a.price_callout, a.cta_text,
          a.media_type, a.media_url, a.animation_style, a.duration_sec,
          isPostgres ? true : 1, a.sort_order, now,
        ]
      );
    }
  }

  // 5. Seed News
  const newsCount = await get('SELECT COUNT(*) as cnt FROM news');
  if (Number(newsCount.cnt) === 0) {
    const seedNews = [
      {
        title: 'Uganda Prisons Service Launches Nationwide Digital Storefront for Industries & Farm Produce',
        category: 'Official Announcement',
        summary: 'Citizens and institutions across all regions of Uganda can now browse official price chartlists, order furniture, leather footwear, and certified seeds online, and track verified deliveries.',
        content: 'The Uganda Prisons Service Directorate of Production and Industries has officially launched its nationwide digital ordering platform. Customers placing bulk orders enjoy complimentary nationwide delivery by our dedicated Prison Sales Agents, while retail and small-volume buyers can conveniently pick up verified orders from over 25 Uganda Prisons Service units across Central, Eastern, Northern, and Western Uganda. Payments are seamlessly supported via MTN Mobile Money (MoMo), Airtel Money, Official UPS Bank Account, and Cash/Pay on Delivery with automated SMS confirmation.',
        image_url: '/images/products/wooden-dining-set.jpg',
        author: 'UPS Directorate of Production',
      },
      {
        title: 'Bumper Harvest of Improved Hybrid Maize & Maksoy Soya Bean Seeds Ready for Planting Season',
        category: 'Agriculture & Seeds',
        summary: 'Over 450 metric tonnes of certified Longe 10H Hybrid Maize and Maksoy 3N Soya Bean seeds are now stocked and ready for dispatch to Ugandan farmers and cooperatives.',
        content: 'Following successful multiplication harvests at Ruhengyere, Kitalya, Namalu, and Mubuku Prison Farms, Uganda Prisons Service has released fresh stocks of high-germination Improved Hybrid Maize and Soya Bean seeds. Every 10kg and 50kg bag undergoes rigorous moisture and germination quality checks before sealing. Farmers groups ordering in bulk qualify for free farm-gate delivery.',
        image_url: '/images/products/soya-bean-seeds.jpg',
        author: 'UPS Agricultural Farms Division',
      },
      {
        title: 'New Collection of Hand-Stitched Leather Steppers & Executive Office Furniture Unveiled',
        category: 'Prison Industries',
        summary: 'Rehabilitation vocational workshops at Luzira have rolled out upgraded designs for genuine full-grain leather sandals and seasoned mahogany furniture.',
        content: 'Through structured vocational rehabilitation programs, inmates acquire nationally certified skills in carpentry, joinery, and leathercraft. Every purchase from the Uganda Prisons Service Products Store directly supports inmate skills training, community reintegration, and national self-reliance while guaranteeing citizens durable, fairly priced Ugandan-made products.',
        image_url: '/images/products/leather-sandals.jpg',
        author: 'Luzira Prison Industries Desk',
      },
    ];
    for (const n of seedNews) {
      await run(
        `INSERT INTO news (title, category, summary, content, image_url, author, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [n.title, n.category, n.summary, n.content, n.image_url, n.author, isPostgres ? true : 1, now, now]
      );
    }
  }

  // 6. Seed initial sample financial transactions if empty
  const txCount = await get('SELECT COUNT(*) as cnt FROM transactions');
  if (Number(txCount.cnt) === 0) {
    const sampleTxs = [
      {
        tx_date: today,
        tx_type: 'income',
        category: 'Furniture Sales',
        payment_method: 'Bank Transfer (UPS Account)',
        amount_ugx: 3100000,
        reference_code: 'UPS-INIT-1001',
        customer_or_party: 'St. Marys Vocational School Wakiso',
        description: 'Bulk order: 2x Solid Mahogany Beds & 2x Dining Chair Pairs (Verified Bank Deposit)',
        recorded_by: 'UPS Sales Administrator',
      },
      {
        tx_date: today,
        tx_type: 'income',
        category: 'Seed Sales',
        payment_method: 'MTN Mobile Money (MoMo)',
        amount_ugx: 850000,
        reference_code: 'UPS-INIT-1002',
        customer_or_party: 'Lango Farmers Cooperative',
        description: '10 Bags Improved Hybrid Maize Seeds (10kg) - Free Bulk Dispatch',
        recorded_by: 'UPS Sales Administrator',
      },
      {
        tx_date: today,
        tx_type: 'income',
        category: 'Leather Footwear',
        payment_method: 'Airtel Money',
        amount_ugx: 210000,
        reference_code: 'UPS-INIT-1003',
        customer_or_party: 'Okello Patrick',
        description: '1x Formal Oxford Leather Shoes + 1x Leather Steppers (Luzira Unit Pickup)',
        recorded_by: 'UPS Sales Administrator',
      },
      {
        tx_date: today,
        tx_type: 'expense',
        category: 'Logistics & Dispatch',
        payment_method: 'Cash',
        amount_ugx: 185000,
        reference_code: 'EXP-LOG-204',
        customer_or_party: 'UPS Fleet Fuel Desk',
        description: 'Fuel allowance for bulk furniture delivery van (Wakiso & Mukono route)',
        recorded_by: 'UPS Sales Administrator',
      },
    ];
    for (const t of sampleTxs) {
      await run(
        `INSERT INTO transactions (tx_date, tx_type, category, payment_method, amount_ugx, reference_code, customer_or_party, description, order_id, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [t.tx_date, t.tx_type, t.category, t.payment_method, t.amount_ugx, t.reference_code, t.customer_or_party, t.description, t.recorded_by, now]
      );
    }
  }
}

async function syncUpsRealMedia() {
  const now = new Date().toISOString();

  // Add authentic Uganda Prisons Service real-photo products idempotently
  const extraProducts = [
    {
      sku: 'UPS-FUR-005',
      name: 'Executive Mahogany Office Desk & Maroon Chairs Set',
      category: 'Furniture',
      description: 'Official Uganda Prisons Service executive mahogany office desk paired with carved maroon-upholstered visitor chairs. Hand-built by master joiners at Luzira Prison Industries.',
      specifications: 'Includes: 1 Executive Desk + 3 Carved Chairs | Solid Seasoned Mahogany | Official Maroon Velvet Finish',
      price_ugx: 2450000,
      unit_label: 'Office Set',
      stock_qty: 8,
      bulk_min_qty: 2,
      image_url: '/images/ups/ups-11.jpg',
      featured: true,
    },
    {
      sku: 'UPS-LTH-003',
      name: 'Genuine Leather Executive Briefcase & Dress Shoes',
      category: 'Leather Footwear',
      description: 'Hand-stitched genuine Ugandan cowhide leather briefcase and polished formal shoes showcased at Uganda Prisons Service national exhibitions.',
      specifications: '100% Full-Grain Cowhide | Hand-Stitched Brass Hardware | Matching Formal Shoes Available',
      price_ugx: 260000,
      unit_label: 'Bundle / Set',
      stock_qty: 30,
      bulk_min_qty: 5,
      image_url: '/images/ups/ups-06.jpg',
      featured: true,
    },
    {
      sku: 'UPS-LTH-004',
      name: 'Handcrafted Leather Belts & Steppers Combo',
      category: 'Leather Footwear',
      description: 'Heavy-duty full-grain leather belts paired with comfortable hand-stitched UPS leather steppers/sandals crafted for long-lasting everyday use.',
      specifications: 'Genuine Leather Belt + Leather Steppers | Sizes EU 38-46 | Brown & Black Options',
      price_ugx: 95000,
      unit_label: 'Combo Pack',
      stock_qty: 65,
      bulk_min_qty: 8,
      image_url: '/images/ups/ups-07.jpg',
      featured: false,
    },
    {
      sku: 'UPS-CRF-001',
      name: 'Handwoven Artisanal Baskets & Wooden Crafts Set',
      category: 'Other',
      description: 'Vibrant handwoven market baskets and carved hardwood household crafts produced by Uganda Prisons Service rehabilitation vocational units.',
      specifications: 'Set of 3 Handwoven Baskets | Durable Traditional Weave | Assorted National Colors',
      price_ugx: 55000,
      unit_label: 'Set of 3',
      stock_qty: 90,
      bulk_min_qty: 10,
      image_url: '/images/ups/ups-13.jpg',
      featured: false,
    },
  ];

  for (const p of extraProducts) {
    const exists = await get('SELECT id FROM products WHERE sku = ?', [p.sku]);
    if (!exists) {
      await run(
        `INSERT INTO products (sku, name, category, description, specifications, price_ugx, unit_label, stock_qty, bulk_min_qty, image_url, featured, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.sku, p.name, p.category, p.description, p.specifications,
          p.price_ugx, p.unit_label, p.stock_qty, p.bulk_min_qty, p.image_url,
          isPostgres ? p.featured : (p.featured ? 1 : 0),
          isPostgres ? true : 1,
          now, now,
        ]
      );
    }
  }

  // Add authentic real-photo UPS adverts idempotently
  const extraAdverts = [
    {
      title: 'Luzira Prison Industries Carpentry Workshop',
      subtitle: 'Watch craftsmanship in action — solid Mahogany executive desks, beds & dining sets built to last generations.',
      badge_text: 'LIVE WORKSHOP SHOWCASE',
      price_callout: 'Executive Sets From UGX 1.25M',
      cta_text: 'Shop Furniture',
      media_type: 'image',
      media_url: '/images/ups/ups-17.jpg',
      animation_style: 'ken-burns',
      duration_sec: 6,
      sort_order: 0,
    },
    {
      title: 'Official UPS Certified Seed Warehouses',
      subtitle: 'High-germination Improved Hybrid Maize & Maksoy Soya Bean seeds ready for bulk farm-gate delivery across Uganda.',
      badge_text: 'UPS AGRICULTURAL FARMS',
      price_callout: 'Bulk Free Delivery Nationwide',
      cta_text: 'Order Certified Seeds',
      media_type: 'image',
      media_url: '/images/ups/ups-21.jpg',
      animation_style: 'gold-spotlight',
      duration_sec: 6,
      sort_order: 1,
    },
    {
      title: 'Authentic Handcrafted UPS Leather Shoes',
      subtitle: 'Proudly made in Uganda Prisons Leather Workshops — genuine cowhide shoes, steppers, sandals & executive briefcases.',
      badge_text: 'PROUDLY MADE IN UGANDA',
      price_callout: 'Shoes From UGX 65,000',
      cta_text: 'Shop Leather Goods',
      media_type: 'image',
      media_url: '/images/ups/ups-24.jpg',
      animation_style: 'kinetic-slide',
      duration_sec: 6,
      sort_order: 2,
    },
  ];

  for (const a of extraAdverts) {
    const exists = await get('SELECT id FROM adverts WHERE media_url = ?', [a.media_url]);
    if (!exists) {
      await run(
        `INSERT INTO adverts (title, subtitle, badge_text, price_callout, cta_text, media_type, media_url, animation_style, duration_sec, active, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          a.title, a.subtitle, a.badge_text, a.price_callout, a.cta_text,
          a.media_type, a.media_url, a.animation_style, a.duration_sec,
          isPostgres ? true : 1, a.sort_order, now,
        ]
      );
    }
  }

  // Upgrade initial seeded news thumbnails to authentic UPS exhibition photos if still on placeholder photos
  await run(
    `UPDATE news SET image_url = '/images/ups/ups-01.jpg' WHERE image_url = '/images/products/wooden-dining-set.jpg'`
  );
  await run(
    `UPDATE news SET image_url = '/images/ups/ups-21.jpg' WHERE image_url = '/images/products/soya-bean-seeds.jpg'`
  );
  await run(
    `UPDATE news SET image_url = '/images/ups/ups-06.jpg' WHERE image_url = '/images/products/leather-sandals.jpg'`
  );
}

async function syncRealFurnitureCatalog() {
  const now = new Date().toISOString();

  // Update existing UPS WhatsApp & support phone numbers if still on previous default
  await run(
    `UPDATE settings SET value = '+256394715409' WHERE \`key\` = 'whatsapp_care_number' AND value = '+256394915409'`
  ).catch(() => {});
  await run(
    `UPDATE settings SET value = '+256 394 715 409' WHERE \`key\` = 'support_phone' AND value = '+256 394 915 409'`
  ).catch(() => {});

  // 1. Remove ONLY the old AI-generated wooden-bed & wooden-dining-set products & adverts (leave all Leather, Seeds & other items untouched!)
  await run(
    `DELETE FROM products WHERE image_url IN ('/images/products/wooden-bed.jpg', '/images/products/wooden-dining-set.jpg')`
  );
  await run(
    `DELETE FROM adverts WHERE media_url IN ('/images/products/wooden-bed.jpg', '/images/products/wooden-dining-set.jpg')`
  );

  // 2. Add ALL 23 authentic Uganda Prisons Service furniture, crafts & livestock items from E:\Downloads\furniture
  const realFurniture = [
    {
      sku: 'UPS-RF-001',
      name: 'Solid Carved Mahogany Panel Door',
      category: 'Furniture',
      description: 'Heavy-duty kiln-dried Ugandan Mahogany exterior & interior panel door with raised geometric moldings and rich high-gloss protective lacquer.',
      specifications: 'Standard 900x2100mm | Grade-A Mahogany | Weatherproof Polish | Luzira Carpentry Workshop',
      price_ugx: 680000,
      capital_cost_ugx: 440000,
      unit_label: 'Door Panel',
      stock_qty: 24,
      bulk_min_qty: 4,
      image_url: '/images/furniture/ups-fur-01.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-002',
      name: 'Executive Mahogany Office & Reception Desk (With Hutch)',
      category: 'Furniture',
      description: 'Official executive hardwood office desk featuring lockable steel-key storage drawers, overhead document hutch, and scratch-resistant gloss finish.',
      specifications: 'Length: 160cm | Solid Mahogany | 2 Lockable Drawers + Upper Shelf | Free Bulk Delivery Eligible',
      price_ugx: 1450000,
      capital_cost_ugx: 940000,
      unit_label: 'Office Desk',
      stock_qty: 14,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-02.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-003',
      name: 'Polished Square Mvule Hardwood Coffee Table',
      category: 'Furniture',
      description: 'Sleek handcrafted square living room center table with curved solid hardwood base and mirror-gloss Mvule tabletop.',
      specifications: 'Dimensions: 85cm x 85cm | Solid Mvule Timber | Gloss Varnish Finish',
      price_ugx: 420000,
      capital_cost_ugx: 270000,
      unit_label: 'Table',
      stock_qty: 20,
      bulk_min_qty: 4,
      image_url: '/images/furniture/ups-fur-03.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-004',
      name: 'UPS Solid Hardwood 5x6 Double Bed with Bedside Drawers',
      category: 'Furniture',
      description: 'Authentic Luzira Prison Industries handcrafted solid hardwood 5x6 double bed frame paired with matching lockable bedside drawer cabinets.',
      specifications: 'Size: 5ft x 6ft | Solid Seasoned Hardwood | Includes Matching Bedside Drawers | 5-Year Structural Warranty',
      price_ugx: 1350000,
      capital_cost_ugx: 880000,
      unit_label: 'Bed + Side Drawers',
      stock_qty: 16,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-04.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-005',
      name: 'Cross-Back Hardwood Dining Chair (Velvet Cushion)',
      category: 'Furniture',
      description: 'Stylish X-back solid timber dining chair upholstered with plush burgundy velvet seating for homes, restaurants, and conference halls.',
      specifications: 'Solid Hardwood Frame | Velvet Cushioned Seat | Weight Rating: 150kg',
      price_ugx: 185000,
      capital_cost_ugx: 120000,
      unit_label: 'Chair',
      stock_qty: 50,
      bulk_min_qty: 6,
      image_url: '/images/furniture/ups-fur-05.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-006',
      name: 'Carved Diamond-Back Solid Hardwood Chair',
      category: 'Furniture',
      description: 'Classic all-wood dining and verandah chair with ornamental diamond-carved backrest and mortise-and-tenon joinery.',
      specifications: '100% Solid Seasoned Timber | Hand-Carved Backrest | Gloss Lacquer',
      price_ugx: 165000,
      capital_cost_ugx: 105000,
      unit_label: 'Chair',
      stock_qty: 60,
      bulk_min_qty: 6,
      image_url: '/images/furniture/ups-fur-06.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-007',
      name: '3-Piece Nesting Hardwood Center & Side Tables Set',
      category: 'Furniture',
      description: 'Space-saving 3-piece living room table ensemble consisting of one large central coffee table and two matching nesting side tables.',
      specifications: 'Set of 3 Tables (1 Center + 2 Side) | Solid Mahogany | High-Gloss Finish',
      price_ugx: 780000,
      capital_cost_ugx: 500000,
      unit_label: '3-Piece Set',
      stock_qty: 15,
      bulk_min_qty: 3,
      image_url: '/images/furniture/ups-fur-07.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-008',
      name: 'Solid Timber Bar & Counter Stools Set (Tall & Low)',
      category: 'Furniture',
      description: 'Reinforced solid hardwood bar stools and kitchen counter stools crafted for hotels, lounges, cafeterias, and modern kitchens.',
      specifications: 'Set of 6 Mixed Height Stools (or Custom) | Cross-Braced Footrests | Solid Timber',
      price_ugx: 540000,
      capital_cost_ugx: 350000,
      unit_label: 'Set of 6 Stools',
      stock_qty: 22,
      bulk_min_qty: 3,
      image_url: '/images/furniture/ups-fur-08.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-009',
      name: 'Round Carved Hardwood Café Table & 4 Stools Set',
      category: 'Furniture',
      description: 'Compact round polished hardwood table paired with 4 sculpted round stools — perfect for patios, offices, gardens, and apartments.',
      specifications: '1 Round Table + 4 Curved-Leg Stools | Solid Mvule/Mahogany | Weather-Resistant Gloss',
      price_ugx: 890000,
      capital_cost_ugx: 580000,
      unit_label: '5-Piece Set',
      stock_qty: 18,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-09.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-010',
      name: 'Classic 3-Legged Polished Hardwood Round Stool',
      category: 'Furniture',
      description: 'Sturdy traditional three-legged round stool with tapered solid timber legs and smooth rounded hardwood top.',
      specifications: 'Diameter: 38cm | Height: 48cm | Solid Polished Hardwood',
      price_ugx: 120000,
      capital_cost_ugx: 75000,
      unit_label: 'Stool',
      stock_qty: 45,
      bulk_min_qty: 8,
      image_url: '/images/furniture/ups-fur-10.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-011',
      name: 'Complete 7-Seater Executive Wooden Sofa Set with Tables',
      category: 'Furniture',
      description: 'Flagship Uganda Prisons Industries 7-seater living room wooden sofa set with plush cream & maroon cushions plus matching center and side tables.',
      specifications: 'Includes: 3-Seater + 4 Single Armchairs + Center & Side Tables | Solid Mahogany Frame | Free Bulk Delivery',
      price_ugx: 3800000,
      capital_cost_ugx: 2450000,
      unit_label: 'Complete Living Set',
      stock_qty: 7,
      bulk_min_qty: 1,
      image_url: '/images/furniture/ups-fur-11.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-012',
      name: 'Executive High-Back Hardwood Office Armchair (Burgundy)',
      category: 'Furniture',
      description: 'Distinguished high-back solid mahogany office armchair with plush burgundy velvet cushioning and wide ergonomic armrests.',
      specifications: 'High-Back Solid Mahogany | Burgundy Velvet Upholstery | Ideal for Executive Offices & Boardrooms',
      price_ugx: 480000,
      capital_cost_ugx: 310000,
      unit_label: 'Armchair',
      stock_qty: 25,
      bulk_min_qty: 4,
      image_url: '/images/furniture/ups-fur-12.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-013',
      name: 'Upholstered Hardwood Conference & Visitor Chair',
      category: 'Furniture',
      description: 'Elegant curved-crest solid wood visitor chair finished with deep maroon velvet backrest and padded seat.',
      specifications: 'Solid Hardwood | Deep Maroon Velvet | Ideal for Boardrooms & Reception',
      price_ugx: 290000,
      capital_cost_ugx: 185000,
      unit_label: 'Chair',
      stock_qty: 40,
      bulk_min_qty: 5,
      image_url: '/images/furniture/ups-fur-13.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-014',
      name: 'Royal Crimson Tufted Hardwood Executive Chair',
      category: 'Furniture',
      description: 'Commanding royal red button-tufted executive armchair set in a heavy carved Ugandan mahogany frame with double-braced legs.',
      specifications: 'Button-Tufted Royal Velvet | Reinforced Mahogany Frame | VIP & Institutional Series',
      price_ugx: 550000,
      capital_cost_ugx: 355000,
      unit_label: 'Executive Chair',
      stock_qty: 19,
      bulk_min_qty: 3,
      image_url: '/images/furniture/ups-fur-14.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-015',
      name: 'Carved Queen-Anne Hardwood VIP Armchair (Coral Velvet)',
      category: 'Furniture',
      description: 'Hand-carved cabriole-leg VIP armchair featuring ornamental crown headrest and plush coral velvet upholstery.',
      specifications: 'Hand-Carved Crown & Cabriole Legs | Premium Plush Velvet | Collector Grade',
      price_ugx: 620000,
      capital_cost_ugx: 400000,
      unit_label: 'VIP Armchair',
      stock_qty: 12,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-15.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-016',
      name: 'Tufted Round Barrel Velvet Accent Armchair',
      category: 'Furniture',
      description: 'Luxury circular barrel-back accent chair with studded trim, tufted burgundy velvet interior, and turned mahogany legs.',
      specifications: '360° Curved Barrel Frame | Studded Velvet Trim | Turned Solid Wood Legs',
      price_ugx: 590000,
      capital_cost_ugx: 380000,
      unit_label: 'Accent Chair',
      stock_qty: 14,
      bulk_min_qty: 3,
      image_url: '/images/furniture/ups-fur-16.jpg',
      featured: true,
    },
    {
      sku: 'UPS-RF-017',
      name: 'Ebony-Finish Velvet Upholstered Dining & Office Chair',
      category: 'Furniture',
      description: 'Modern dark ebony-stained hardwood armchair paired with rich crimson velvet cushions for executive dining rooms and offices.',
      specifications: 'Ebony-Stained Hardwood | Crimson Velvet Seat & Back | Curved Arms',
      price_ugx: 360000,
      capital_cost_ugx: 230000,
      unit_label: 'Chair',
      stock_qty: 32,
      bulk_min_qty: 5,
      image_url: '/images/furniture/ups-fur-17.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-018',
      name: 'Stackable Slatted Solid Hardwood Dining Chairs (Set of 3)',
      category: 'Furniture',
      description: 'Durable slatted-back solid hardwood chairs crafted for schools, dining halls, restaurants, and family homes.',
      specifications: 'Pack of 3 Matching Chairs | Horizontal Slatted Back | Scratch-Resistant Finish',
      price_ugx: 450000,
      capital_cost_ugx: 290000,
      unit_label: 'Set of 3 Chairs',
      stock_qty: 35,
      bulk_min_qty: 4,
      image_url: '/images/furniture/ups-fur-18.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-019',
      name: 'UPS Improved Friesian Dairy Cow (Prison Farms Livestock)',
      category: 'Other',
      description: 'Healthy, veterinary-certified high-yield Friesian dairy cow raised at Uganda Prisons Service Agricultural & Livestock Farms.',
      specifications: 'Vaccinated & Vet-Certified | High Milk Yield Breed | Inspection & Farm Pickup Available',
      price_ugx: 3500000,
      capital_cost_ugx: 2300000,
      unit_label: 'Dairy Cow',
      stock_qty: 10,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-19.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-020',
      name: 'Handwoven Prison Artisans Woven Tote Bags & Handicrafts',
      category: 'Other',
      description: 'Vibrant traditional handwoven sisal and fabric tote bags crafted by Uganda Prisons Service vocational rehabilitation artisans.',
      specifications: 'Handwoven Eco-Friendly Fibers | Assorted Ugandan Patterns | Durable Reinforced Handles',
      price_ugx: 65000,
      capital_cost_ugx: 40000,
      unit_label: 'Bag',
      stock_qty: 80,
      bulk_min_qty: 10,
      image_url: '/images/furniture/ups-fur-20.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-021',
      name: 'Handwoven Decorative Sisal Storage Vases & Pots (Pair)',
      category: 'Other',
      description: 'Exquisite hand-coiled natural sisal decorative vases with woven geometric banding for modern living rooms, hotels, and offices.',
      specifications: 'Set of 2 Handwoven Vases | Natural Ugandan Sisal | Artisan Finish',
      price_ugx: 110000,
      capital_cost_ugx: 70000,
      unit_label: 'Pair (2 Vases)',
      stock_qty: 40,
      bulk_min_qty: 6,
      image_url: '/images/furniture/ups-fur-21.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-022',
      name: 'Colorful Handwoven Ugandan Wall Baskets & Mats Collection',
      category: 'Other',
      description: 'Authentic handwoven multicolored wall decor baskets, fruit trays, and table mats crafted at Uganda Prisons women & vocational units.',
      specifications: 'Set of 4 Assorted Baskets & Mats | Traditional Ugandan Weave | Washable & Durable',
      price_ugx: 85000,
      capital_cost_ugx: 52000,
      unit_label: 'Collection Set',
      stock_qty: 65,
      bulk_min_qty: 8,
      image_url: '/images/furniture/ups-fur-22.jpg',
      featured: false,
    },
    {
      sku: 'UPS-RF-023',
      name: 'UPS Certified Breeding Bull (Uganda Prisons Livestock Farms)',
      category: 'Other',
      description: 'Strong, disease-free breeding bull raised under professional veterinary care on Uganda Prisons Service national livestock farms.',
      specifications: 'Full Veterinary Health Certificate | Superior Genetics | Farm Collection or Coordinated Transport',
      price_ugx: 3200000,
      capital_cost_ugx: 2100000,
      unit_label: 'Breeding Bull',
      stock_qty: 8,
      bulk_min_qty: 2,
      image_url: '/images/furniture/ups-fur-23.jpg',
      featured: false,
    },
  ];

  for (const p of realFurniture) {
    const exists = await get('SELECT id FROM products WHERE sku = ?', [p.sku]);
    if (!exists) {
      await run(
        `INSERT INTO products (sku, name, category, description, specifications, price_ugx, capital_cost_ugx, unit_label, stock_qty, bulk_min_qty, image_url, featured, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          p.sku, p.name, p.category, p.description, p.specifications,
          p.price_ugx, p.capital_cost_ugx, p.unit_label, p.stock_qty, p.bulk_min_qty,
          p.image_url, p.featured ? 1 : 0, now, now,
        ]
      );
    }
  }

  // 3. Add animated HD adverts showcasing the real Uganda Prisons furniture collection
  const realFurnitureAdverts = [
    {
      title: 'Complete 7-Seater Executive Wooden Sofa Set',
      subtitle: 'Handcrafted solid Mahogany living room sofa set with center & side tables — Free Nationwide Bulk Delivery!',
      badge_text: 'NEW REAL UPS FURNITURE',
      price_callout: 'UGX 3,800,000 • FREE DELIVERY',
      cta_text: 'Order Sofa Set',
      media_type: 'image',
      media_url: '/images/furniture/ups-fur-11.jpg',
      animation_style: 'ken-burns',
      duration_sec: 6,
      sort_order: 0,
    },
    {
      title: 'UPS Solid Hardwood 5x6 Double Bed + Side Drawers',
      subtitle: 'Built by master joiners at Luzira Prison Industries — seasoned hardwood with lockable bedside cabinets.',
      badge_text: 'LUZIRA WOODWORKS',
      price_callout: 'UGX 1,350,000',
      cta_text: 'Shop Real Beds',
      media_type: 'image',
      media_url: '/images/furniture/ups-fur-04.jpg',
      animation_style: 'gold-spotlight',
      duration_sec: 6,
      sort_order: 1,
    },
    {
      title: 'Executive Mahogany Office & Reception Desks',
      subtitle: 'Upgrade your office with solid Uganda Prisons mahogany desks, lockable drawers, and VIP velvet executive chairs.',
      badge_text: 'EXECUTIVE OFFICE LINE',
      price_callout: 'Desks From UGX 1,450,000',
      cta_text: 'Explore Office Furniture',
      media_type: 'image',
      media_url: '/images/furniture/ups-fur-02.jpg',
      animation_style: 'kinetic-slide',
      duration_sec: 6,
      sort_order: 2,
    },
    {
      title: 'Royal Crimson & VIP Hardwood Executive Chairs',
      subtitle: 'Luxury tufted velvet and hand-carved Ugandan mahogany armchairs built for offices, homes & VIP lounges.',
      badge_text: 'VIP CHAIR COLLECTION',
      price_callout: 'Chairs From UGX 165,000',
      cta_text: 'Browse All Chairs',
      media_type: 'image',
      media_url: '/images/furniture/ups-fur-14.jpg',
      animation_style: 'pulse-zoom',
      duration_sec: 6,
      sort_order: 3,
    },
    {
      title: 'Round Hardwood Café Sets & 3-Piece Nesting Tables',
      subtitle: 'Space-saving solid timber coffee tables, stools, and 5-piece patio sets — collect at 26 Prison Units nationwide.',
      badge_text: 'TABLES & STOOLS',
      price_callout: 'Sets From UGX 420,000',
      cta_text: 'Shop Tables',
      media_type: 'image',
      media_url: '/images/furniture/ups-fur-09.jpg',
      animation_style: 'ken-burns',
      duration_sec: 6,
      sort_order: 4,
    },
  ];

  for (const a of realFurnitureAdverts) {
    const exists = await get('SELECT id FROM adverts WHERE media_url = ?', [a.media_url]);
    if (!exists) {
      await run(
        `INSERT INTO adverts (title, subtitle, badge_text, price_callout, cta_text, media_type, media_url, animation_style, duration_sec, active, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          a.title, a.subtitle, a.badge_text, a.price_callout, a.cta_text,
          a.media_type, a.media_url, a.animation_style, a.duration_sec, a.sort_order, now,
        ]
      );
    }
  }
}

async function initDb() {
  await initConnection();
  await createTables();
  await seedInitialData();
  await syncUpsRealMedia();
  await syncRealFurnitureCatalog();
}

module.exports = {
  isMysql,
  isPostgres,
  dbEngine,
  getDbLabel,
  initDb,
  query,
  get,
  run,
  insertAndGetId,
  upsertSetting,
  getSettingsMap,
};
