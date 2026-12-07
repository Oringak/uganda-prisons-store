const { query, run, getSettingsMap } = require('../db');
const { getClientIp } = require('./auth');

// In-memory live security telemetry & firewall cache
let blockedIpSet = new Set();
let blockedLastSync = 0;
let ddosConfig = { enabled: true, maxRpm: 120, lastSync: 0 };

// Sliding 60-second window per IP
const ipHits = new Map();
let totalRequestsMinute = 0;
let totalBlockedCount = 0;
let totalIntrusionBlocks = 0;

async function refreshBlockedIps(force = false) {
  const now = Date.now();
  if (!force && now - blockedLastSync < 15000) return;
  try {
    const rows = await query('SELECT ip_address FROM blocked_ips WHERE active = 1');
    blockedIpSet = new Set(rows.map((r) => String(r.ip_address).trim()));
    blockedLastSync = now;
  } catch {
    // ignore before DB init
  }
}

async function refreshDdosConfig(force = false) {
  const now = Date.now();
  if (!force && now - ddosConfig.lastSync < 20000) return;
  try {
    const s = await getSettingsMap();
    ddosConfig = {
      enabled: String(s.ddos_protection_enabled ?? 'true') !== 'false',
      maxRpm: Math.max(20, Number(s.ddos_max_rpm || 120)),
      lastSync: now,
    };
  } catch {
    // defaults
  }
}

async function logSecurityEvent({ eventType, severity = 'medium', ip = '', path = '', userIdentifier = '', details = '' }) {
  try {
    await run(
      `INSERT INTO security_events (event_type, severity, ip_address, path, user_identifier, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [eventType, severity, ip, String(path).slice(0, 250), String(userIdentifier).slice(0, 190), String(details).slice(0, 1000), new Date().toISOString()]
    );
  } catch {
    // non-fatal
  }
}

const INTRUSION_PATTERNS = [
  { name: 'SQL Injection Probe', re: /(\bunion\s+select\b|\bor\s+1\s*=\s*1\b|;\s*drop\s+table\b|--\s*$|\bsleep\s*\(\s*\d+\s*\))/i },
  { name: 'XSS Script Injection', re: /(<\s*script\b|javascript:\s*alert|onerror\s*=\s*["']?alert)/i },
  { name: 'Path Traversal Attack', re: /(\.\.\/\.\.\/|\/etc\/passwd|c:\\windows\\system32)/i },
];

function securityShieldMiddleware(req, res, next) {
  // Skip static asset files for fast CDN/asset speed
  if (/\.(png|jpg|jpeg|webp|svg|css|js|ico|woff2?|apk|pdf|pptx)$/i.test(req.path)) {
    return next();
  }

  const ip = getClientIp(req);
  const now = Date.now();

  // Track sliding window traffic per IP
  const list = (ipHits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  ipHits.set(ip, list);

  // Periodic cleanup
  if (ipHits.size > 500) {
    for (const [k, v] of ipHits.entries()) {
      if (v.every((t) => now - t >= 60000)) ipHits.delete(k);
    }
  }
  totalRequestsMinute = Array.from(ipHits.values()).reduce((sum, arr) => sum + arr.length, 0);

  Promise.all([refreshBlockedIps(), refreshDdosConfig()])
    .then(async () => {
      // 1. IP Blocklist Firewall (never lock out loopback healthchecks)
      if (ip && ip !== '127.0.0.1' && ip !== '::1' && blockedIpSet.has(ip)) {
        totalBlockedCount += 1;
        await logSecurityEvent({
          eventType: 'BLOCKED_IP_ATTEMPT',
          severity: 'high',
          ip,
          path: req.originalUrl,
          details: `Blocked IP ${ip} attempted to access ${req.method} ${req.originalUrl}`,
        });
        return res.status(403).json({ error: 'Access denied by UPS Market Security Firewall.' });
      }

      // 2. DDoS / Traffic Rate Limiting
      if (ddosConfig.enabled && list.length > ddosConfig.maxRpm) {
        totalBlockedCount += 1;
        if (list.length === ddosConfig.maxRpm + 1) {
          await logSecurityEvent({
            eventType: 'DDOS_RATE_LIMIT',
            severity: 'critical',
            ip,
            path: req.originalUrl,
            details: `DDoS / high-frequency traffic burst detected from ${ip} (${list.length} requests/min > limit ${ddosConfig.maxRpm}/min).`,
          });
        }
        return res.status(429).json({
          error: 'Too many requests detected. Network Traffic Control temporarily throttled this connection.',
        });
      }

      // 3. Intrusion Detection System (IDS) on query & JSON payload
      const inspectStr = `${req.originalUrl || ''} ${req.body && typeof req.body === 'object' ? JSON.stringify(req.body).slice(0, 3000) : ''}`;
      for (const pat of INTRUSION_PATTERNS) {
        if (pat.re.test(inspectStr)) {
          totalIntrusionBlocks += 1;
          await logSecurityEvent({
            eventType: 'INTRUSION_ATTEMPT',
            severity: 'critical',
            ip,
            path: req.originalUrl,
            details: `${pat.name} blocked on ${req.method} ${req.path}`,
          });
          return res.status(403).json({
            error: `Security Alert: Malicious payload (${pat.name}) detected and blocked by UPS IDS.`,
          });
        }
      }

      return next();
    })
    .catch(() => next());
}

function scanUploadedFile(file) {
  if (!file) return { safe: true, note: 'No file attached' };
  const name = String(file.originalname || '').toLowerCase();
  const forbiddenExt = /\.(exe|bat|cmd|sh|ps1|vbs|php|phtml|jsp|asp|aspx|dll|scr|msi|jar)$/i;
  if (forbiddenExt.test(name)) {
    return { safe: false, threat: `Blocked executable/script file extension: ${file.originalname}` };
  }
  const headText = file.buffer ? file.buffer.slice(0, 4096).toString('utf8') : '';
  if (/<\?php|<script\b|eval\s*\(|powershell\s+-enc/i.test(headText)) {
    return { safe: false, threat: `Embedded script/malware signature detected inside ${file.originalname}` };
  }
  return { safe: true, note: `Clean (${file.mimetype || 'binary'}, ${file.size || 0} bytes)` };
}

function getLiveTrafficStats() {
  const now = Date.now();
  const activeClients = [];
  let rpm = 0;
  for (const [ip, times] of ipHits.entries()) {
    const recent = times.filter((t) => now - t < 60000);
    if (recent.length > 0) {
      rpm += recent.length;
      activeClients.push({
        ip,
        requestsLastMin: recent.length,
        blocked: blockedIpSet.has(ip),
        risk: recent.length > ddosConfig.maxRpm * 0.7 ? 'high' : recent.length > 35 ? 'medium' : 'normal',
      });
    }
  }
  activeClients.sort((a, b) => b.requestsLastMin - a.requestsLastMin);
  return {
    requestsPerMinute: rpm,
    activeUniqueIps: activeClients.length,
    blockedIpCount: blockedIpSet.size,
    totalBlockedRequests: totalBlockedCount,
    totalIntrusionBlocks,
    ddosEnabled: ddosConfig.enabled,
    ddosMaxRpm: ddosConfig.maxRpm,
    topClients: activeClients.slice(0, 15),
  };
}

module.exports = {
  securityShieldMiddleware,
  refreshBlockedIps,
  refreshDdosConfig,
  logSecurityEvent,
  scanUploadedFile,
  getLiveTrafficStats,
};
