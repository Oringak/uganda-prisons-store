const { run } = require('../db');
const { getClientIp } = require('../middleware/auth');

function parseDeviceShort(ua = '') {
  const s = String(ua || '');
  if (!s) return 'Unknown Device';
  if (/android/i.test(s)) return 'Android Phone';
  if (/iphone|ipad|ipod/i.test(s)) return 'iPhone / iOS';
  if (/windows/i.test(s)) return 'Windows Desktop';
  if (/macintosh|mac os/i.test(s)) return 'Mac Desktop';
  if (/linux/i.test(s)) return 'Linux';
  return s.slice(0, 60);
}

async function logActivity({
  req = null,
  actorType = 'guest',
  actorId = null,
  actorName = '',
  actorContact = '',
  actorRole = '',
  category = 'shopping',
  actionType = 'EVENT',
  summary = '',
  metadata = {},
}) {
  try {
    let type = actorType;
    let id = actorId;
    let name = actorName;
    let contact = actorContact;
    let role = actorRole;

    if (req) {
      if (req.admin && !actorName) {
        type = 'admin';
        id = req.admin.id;
        name = req.admin.name;
        contact = req.admin.email;
        role = req.admin.role || 'admin';
      } else if (req.customer && !actorName) {
        type = 'customer';
        id = req.customer.id;
        name = req.customer.full_name;
        contact = req.customer.phone || req.customer.email || '';
        role = 'customer';
      }
    }

    const ip = req ? getClientIp(req) : '';
    const device = req ? parseDeviceShort(req.headers['user-agent']) : 'Server';

    await run(
      `INSERT INTO activity_logs (
        actor_type, actor_id, actor_name, actor_contact, actor_role,
        action_category, action_type, summary, metadata_json, ip_address, device_info, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        type || 'guest',
        id || null,
        String(name || (type === 'guest' ? 'Guest Visitor' : 'User')).slice(0, 190),
        String(contact || '').slice(0, 185),
        String(role || type || 'guest').slice(0, 55),
        String(category || 'shopping').slice(0, 38),
        String(actionType || 'EVENT').slice(0, 75),
        String(summary || actionType).slice(0, 1000),
        JSON.stringify(metadata || {}),
        String(ip).slice(0, 75),
        String(device).slice(0, 230),
        new Date().toISOString(),
      ]
    );
  } catch {
    // Logging must never break customer or admin flows
  }
}

module.exports = { logActivity, parseDeviceShort };
