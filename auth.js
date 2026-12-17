const crypto = require('node:crypto');
const express = require('express');
const { createEmailSender } = require('./email');

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_CODE_ATTEMPTS = 5;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function timingSafeEqualHex(a, b) {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getAllowedDomains() {
  const raw = process.env.ALLOWED_DOMAINS || 'jainuniversity.ac.in';
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

function parseCollegeEmail(rawEmail) {
  if (typeof rawEmail !== 'string') return { valid: false, error: 'Please enter your college email.' };
  const email = rawEmail.trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1] || /\s/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }

  const [local, domain] = parts;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }

  const allowed = getAllowedDomains();
  const matches = allowed.some((d) => domain === d || domain.endsWith(`.${d}`));
  if (!matches) {
    return {
      valid: false,
      error: `Only @${allowed[0]} emails are allowed. Personal email addresses won't work.`
    };
  }

  return { valid: true, email };
}

function createRateLimiter(maxHits, windowMs) {
  const buckets = new Map();
  return function checkLimit(key) {
    const now = Date.now();
    const recent = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxHits) {
      buckets.set(key, recent);
      return false;
    }
    recent.push(now);
    buckets.set(key, recent);
    return true;
  };
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getAllowedOrigins(env = process.env) {
  const origins = [];
  for (const raw of [env.APP_ORIGIN, env.CORS_ORIGINS]) {
    if (!raw) continue;
    for (const part of String(raw).split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        origins.push(new URL(trimmed).origin);
      } catch {
        // Ignore malformed origin entries
      }
    }
  }
  return Array.from(new Set(origins));
}

function getRequestHost(req) {
  return String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
}

function isHttpsRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return Boolean(req.secure || proto === 'https');
}

function useCrossSiteCookies(req, env = process.env) {
  if (String(env.CROSS_SITE_COOKIES || '').toLowerCase() === 'true') {
    return true;
  }
  const reqHost = getRequestHost(req);
  if (!reqHost || !isHttpsRequest(req)) return false;
  return getAllowedOrigins(env).some((origin) => {
    try {
      return new URL(origin).host !== reqHost;
    } catch {
      return false;
    }
  });
}

function getSessionCookieName(req) {
  return isHttpsRequest(req) ? '__Host-cs_session' : 'cs_session';
}

function setSessionCookie(req, res, token) {
  const crossSite = useCrossSiteCookies(req);
  const https = isHttpsRequest(req) || crossSite;
  const name = crossSite ? 'cs_session' : getSessionCookieName(req);
  const sameSite = crossSite ? 'SameSite=None' : 'SameSite=Lax';
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    sameSite,
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (https) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const crossSite = useCrossSiteCookies(req);
  const https = isHttpsRequest(req) || crossSite;
  const names = ['__Host-cs_session', 'cs_session'];
  const headers = [];
  for (const name of names) {
    const sameSite = crossSite && name === 'cs_session' ? 'SameSite=None' : 'SameSite=Lax';
    const parts = [`${name}=`, 'Path=/', 'HttpOnly', sameSite, 'Max-Age=0'];
    if (https || name.startsWith('__Host-') || sameSite === 'SameSite=None') parts.push('Secure');
    headers.push(parts.join('; '));
  }
  res.setHeader('Set-Cookie', headers);
}

function requireCsrfProtection(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }

  if (req.headers['x-requested-with'] !== 'CampusSwap') {
    return res.status(403).json({
      error: 'Blocked request: missing required X-Requested-With header.'
    });
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const allowedOrigins = getAllowedOrigins();
      const requestHost = getRequestHost(req);
      const isAllowed =
        allowedOrigins.length > 0
          ? allowedOrigins.includes(parsedOrigin.origin) || parsedOrigin.host === requestHost
          : parsedOrigin.host === requestHost;
      if (!isAllowed) {
        return res.status(403).json({
          error: 'Blocked request: cross-origin writes are not allowed.'
        });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid Origin header.' });
    }
  }

  return next();
}

function getSessionUserFromReq(db, req, nowFn = () => Date.now()) {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies['__Host-cs_session'] || cookies.cs_session;
  if (!rawToken) return null;

  const tokenHash = sha256(rawToken);
  const now = nowFn();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.is_admin, u.is_banned, s.id AS session_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, now);

  if (!row || row.is_banned) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    isAdmin: Boolean(row.is_admin)
  };
}

function createAuthRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());
  const emailSender =
    options.emailSender ||
    createEmailSender({
      onDevOtp: options.onCodeGenerated
    });
  const emailLimiter = createRateLimiter(options.maxPerEmail || 5, 15 * 60 * 1000);
  const ipLimiter = createRateLimiter(options.maxPerIp || 60, 15 * 60 * 1000);

  const adminEmails = new Set(
    (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );

  function getSessionUser(req) {
    return getSessionUserFromReq(db, req, nowFn);
  }

  router.use(requireCsrfProtection);

  router.post('/request', async (req, res) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (!ipLimiter(ip)) {
      return res.status(429).json({
        error: 'Too many sign-in attempts from this network. Please wait a few minutes and try again.'
      });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 60) {
      return res.status(400).json({ error: 'Please enter your name (up to 60 characters).' });
    }

    const parsed = parseCollegeEmail(req.body?.email);
    if (!parsed.valid) {
      return res.status(400).json({ error: parsed.error });
    }

    const { email } = parsed;
    if (!emailLimiter(email)) {
      return res.status(429).json({
        error: 'Too many codes requested for this email. Please wait 15 minutes before trying again.'
      });
    }

    const existingUser = db.prepare('SELECT is_banned FROM users WHERE email = ?').get(email);
    if (existingUser?.is_banned) {
      return res.status(403).json({ error: 'This account has been suspended.' });
    }

    const emailStatus = emailSender.getStatus();
    if (!emailStatus.configured && process.env.NODE_ENV === 'production') {
      return res.status(503).json({
        error: 'Email verification is not configured on the server. Please configure RESEND_API_KEY and RESEND_FROM.'
      });
    }

    const code = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
    const codeHash = sha256(code);
    const now = nowFn();
    const expiresAt = now + CODE_TTL_MS;

    // Mark older unused codes for this email as used so only the latest code works
    db.prepare('UPDATE login_codes SET used = 1 WHERE email = ? AND used = 0').run(email);

    const inserted = db
      .prepare(
        `INSERT INTO login_codes (email, name, code_hash, expires_at, attempts, used, created_at)
         VALUES (?, ?, ?, ?, 0, 0, ?)`
      )
      .run(email, name, codeHash, expiresAt, now);

    if (typeof options.onCodeGenerated === 'function' && emailSender.getStatus().configured) {
      options.onCodeGenerated({ email, name, code, expiresInMinutes: 10 });
    }

    try {
      const deliveryResult = await emailSender.sendLoginOtp({
        email,
        name,
        code,
        expiresInMinutes: 10
      });

      if (deliveryResult.sent) {
        return res.json({
          ok: true,
          delivery: 'email',
          message: '6-digit OTP sent to your college email. It is valid for 10 minutes.',
          expiresInMinutes: 10
        });
      }

      return res.json({
        ok: true,
        delivery: 'terminal',
        missingConfig: deliveryResult.missing,
        message:
          'Email credentials (RESEND_API_KEY / RESEND_FROM) are not configured, so no email was sent. In development mode, the 6-digit OTP is printed in the server terminal.',
        expiresInMinutes: 10
      });
    } catch (err) {
      db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(inserted.lastInsertRowid);
      console.error('Failed to send OTP email:', err);
      return res.status(502).json({
        error: 'Could not send the verification email. Please check RESEND_API_KEY and RESEND_FROM.'
      });
    }
  });

  router.post('/verify', (req, res) => {
    const parsed = parseCollegeEmail(req.body?.email);
    if (!parsed.valid) {
      return res.status(400).json({ error: parsed.error });
    }
    const { email } = parsed;

    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Please enter the 6-digit code (numbers only).' });
    }

    const now = nowFn();
    const record = db
      .prepare(
        `SELECT * FROM login_codes
         WHERE email = ? AND used = 0
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(email);

    if (!record) {
      return res.status(400).json({ error: 'No active code found for this email. Request a new code.' });
    }

    if (record.expires_at <= now) {
      db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(record.id);
      return res.status(400).json({ error: 'This code has expired. Please request a new one.' });
    }

    if (record.attempts >= MAX_CODE_ATTEMPTS) {
      return res.status(429).json({
        error: 'Too many wrong attempts. This code is locked—please request a new code.'
      });
    }

    const incomingHash = sha256(code);
    if (!timingSafeEqualHex(incomingHash, record.code_hash)) {
      const nextAttempts = record.attempts + 1;
      db.prepare('UPDATE login_codes SET attempts = ? WHERE id = ?').run(nextAttempts, record.id);
      const remaining = MAX_CODE_ATTEMPTS - nextAttempts;
      if (remaining <= 0) {
        return res.status(429).json({
          error: 'Too many wrong attempts. This code is now locked—please request a new code.'
        });
      }
      return res.status(400).json({
        error: `Incorrect code. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`
      });
    }

    // Valid code: mark as used
    db.prepare('UPDATE login_codes SET used = 1 WHERE id = ?').run(record.id);

    let user = db.prepare('SELECT id, email, name, is_admin, is_banned FROM users WHERE email = ?').get(email);
    const shouldBeAdmin = adminEmails.has(email) ? 1 : 0;

    if (!user) {
      const insert = db
        .prepare('INSERT INTO users (email, name, is_admin, is_banned, created_at) VALUES (?, ?, ?, 0, ?)')
        .run(email, record.name, shouldBeAdmin, now);
      user = {
        id: Number(insert.lastInsertRowid),
        email,
        name: record.name,
        is_admin: shouldBeAdmin,
        is_banned: 0
      };
    } else {
      if (user.is_banned) {
        return res.status(403).json({ error: 'This account has been suspended.' });
      }
      if (record.name && record.name !== user.name) {
        db.prepare('UPDATE users SET name = ? WHERE id = ?').run(record.name, user.id);
        user.name = record.name;
      }
      if (shouldBeAdmin && !user.is_admin) {
        db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(user.id);
        user.is_admin = 1;
      }
    }

    const sessionToken = crypto.randomBytes(32).toString('hex'); // 256-bit random token
    const tokenHash = sha256(sessionToken);
    db.prepare(
      'INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(user.id, tokenHash, now + SESSION_TTL_MS, now);

    setSessionCookie(req, res, sessionToken);

    return res.json({
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        isAdmin: Boolean(user.is_admin)
      }
    });
  });

  router.get('/me', (req, res) => {
    const user = getSessionUser(req);
    res.json({ user });
  });

  router.post('/logout', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies['__Host-cs_session'] || cookies.cs_session;
    if (rawToken) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(rawToken));
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  return router;
}

module.exports = {
  createAuthRouter,
  createRateLimiter,
  getAllowedOrigins,
  getSessionUserFromReq,
  parseCollegeEmail,
  requireCsrfProtection,
  sha256
};
