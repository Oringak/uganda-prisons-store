const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { get, run } = require('../db');

const JWT_SECRET = process.env.JWT_SECRET || 'ups-store-dev-secret-change-in-production-2026';

const ROLE_DEFINITIONS = {
  super_admin: { label: 'Super Administrator', fullAccess: true },
  system_admin: { label: 'System Administrator', fullAccess: true },
  media_admin: { label: 'Media Administrator', fullAccess: false },
  financial_admin: { label: 'Financial Administrator', fullAccess: false },
  security_admin: { label: 'Security Analyst Administrator', fullAccess: false },
  customer_care_admin: { label: 'Customer Care Administrator', fullAccess: false },
};

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (xf) return String(xf).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

async function createTrackedSession({ userType, user, req }) {
  const sessionId = `${userType.toUpperCase()}-${crypto.randomBytes(12).toString('hex')}`;
  const now = new Date().toISOString();
  const ip = req ? getClientIp(req) : '';
  const ua = req ? String(req.headers['user-agent'] || '').slice(0, 280) : '';

  try {
    await run(
      `INSERT INTO active_sessions (session_id, user_type, user_id, user_name, user_email, user_role, ip_address, user_agent, revoked, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        sessionId,
        userType,
        user.id,
        user.name || user.full_name || 'User',
        user.email || user.phone || '',
        userType === 'admin' ? user.role || 'super_admin' : 'customer',
        ip,
        ua,
        now,
        now,
      ]
    );
  } catch {
    // non-fatal
  }
  return sessionId;
}

function signAdminToken(admin, sessionId = '') {
  return jwt.sign(
    {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role || 'super_admin',
      tv: Number(admin.token_version || 1),
      sid: sessionId,
      type: 'admin',
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

function signCustomerToken(customer, sessionId = '') {
  return jwt.sign(
    {
      id: customer.id,
      phone: customer.phone,
      email: customer.email || '',
      full_name: customer.full_name,
      tv: Number(customer.token_version || 1),
      sid: sessionId,
      type: 'customer',
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

async function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in to the Admin Portal.' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.type === 'customer') {
      return res.status(403).json({ error: 'Admin privileges required.' });
    }

    const dbAdmin = await get('SELECT id, name, email, role, avatar_url, active, token_version FROM admins WHERE id = ?', [
      Number(decoded.id),
    ]);
    if (!dbAdmin) {
      return res.status(401).json({ error: 'Admin account no longer exists.' });
    }
    if (Number(dbAdmin.active ?? 1) === 0) {
      return res.status(403).json({ error: 'This admin account has been suspended by Super Admin / Security.' });
    }
    if (decoded.tv && Number(dbAdmin.token_version || 1) !== Number(decoded.tv)) {
      return res.status(401).json({ error: 'Session invalidated after password reset or logout. Please sign in again.' });
    }
    if (decoded.sid) {
      const sess = await get('SELECT revoked FROM active_sessions WHERE session_id = ?', [decoded.sid]);
      if (sess && Number(sess.revoked) === 1) {
        return res.status(401).json({ error: 'Your session was terminated by an administrator. Please sign in again.' });
      }
      run('UPDATE active_sessions SET last_seen_at = ? WHERE session_id = ?', [
        new Date().toISOString(),
        decoded.sid,
      ]).catch(() => {});
    }

    req.admin = {
      id: dbAdmin.id,
      name: dbAdmin.name,
      email: dbAdmin.email,
      role: dbAdmin.role || 'super_admin',
      avatar_url: dbAdmin.avatar_url || '',
      sid: decoded.sid || '',
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }
}

function requireRoles(...allowedRoles) {
  return async (req, res, next) => {
    const role = req.admin?.role || '';
    if (role === 'super_admin' || role === 'system_admin' || allowedRoles.includes(role)) {
      return next();
    }
    // Log unauthorized role escalation attempt into security_events
    try {
      await run(
        `INSERT INTO security_events (event_type, severity, ip_address, path, user_identifier, details, created_at)
         VALUES ('UNAUTHORIZED_ROLE_ACCESS', 'high', ?, ?, ?, ?, ?)`,
        [
          getClientIp(req),
          req.originalUrl || req.path,
          req.admin?.email || 'unknown',
          `Role "${role}" attempted to access restricted endpoint requiring [${allowedRoles.join(', ')}]`,
          new Date().toISOString(),
        ]
      );
    } catch {
      // best effort
    }
    return res.status(403).json({
      error: `Access denied. Your assigned role (${ROLE_DEFINITIONS[role]?.label || role}) is not permitted to access this module.`,
    });
  };
}

async function requireCustomer(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Please sign in to your UPS Market account.' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.type !== 'customer') {
      return res.status(401).json({ error: 'Invalid customer session.' });
    }
    const dbCust = await get('SELECT id, full_name, phone, email, active, token_version FROM customers WHERE id = ?', [
      Number(decoded.id),
    ]);
    if (!dbCust) return res.status(401).json({ error: 'Account not found.' });
    if (Number(dbCust.active ?? 1) === 0) {
      return res.status(403).json({ error: 'Your account has been temporarily restricted. Contact Customer Care.' });
    }
    if (decoded.tv && Number(dbCust.token_version || 1) !== Number(decoded.tv)) {
      return res.status(401).json({ error: 'Your session was reset. Please sign in again.' });
    }
    if (decoded.sid) {
      const sess = await get('SELECT revoked FROM active_sessions WHERE session_id = ?', [decoded.sid]);
      if (sess && Number(sess.revoked) === 1) {
        return res.status(401).json({ error: 'Session terminated. Please sign in again.' });
      }
      run('UPDATE active_sessions SET last_seen_at = ? WHERE session_id = ?', [
        new Date().toISOString(),
        decoded.sid,
      ]).catch(() => {});
    }
    req.customer = { ...decoded, id: dbCust.id, full_name: dbCust.full_name, phone: dbCust.phone, email: dbCust.email };
    return next();
  } catch {
    return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
  }
}

function optionalCustomer(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded.type === 'customer') {
        req.customer = decoded;
      }
    } catch {
      // ignore invalid optional token
    }
  }
  return next();
}

module.exports = {
  ROLE_DEFINITIONS,
  getClientIp,
  createTrackedSession,
  signAdminToken,
  signCustomerToken,
  requireAdmin,
  requireRoles,
  requireCustomer,
  optionalCustomer,
};
