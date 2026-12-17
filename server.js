const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { createDatabase } = require('./db');
const { createAuthRouter, getAllowedOrigins } = require('./auth');
const { createListingsRouter } = require('./listings');
const { createProfilesRouter } = require('./profiles');
const { createThreadsRouter } = require('./threads');
const { createNotificationsRouter } = require('./notifications');
const { createReportsRouter, createAdminRouter } = require('./reports');
const { createUploadsRouter } = require('./uploads');
const { createEmailSender, getSmtpConfig } = require('./email');

function createApp(options = {}) {
  const db = options.db || createDatabase();
  const emailSender =
    options.emailSender ||
    createEmailSender({
      onDevOtp: options.onCodeGenerated
    });
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (aligned with the CampusSwap project guide)
  app.use((req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'"
      ].join('; ')
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // CORS support for split-origin deployments (e.g., Cloudflare Pages -> Railway)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && getAllowedOrigins().includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }
    return next();
  });

  const uploads = createUploadsRouter(db, options);

  // Photo upload API & locked-down uploaded image serving
  app.use('/api/uploads', uploads.apiRouter);
  app.use('/uploads', uploads.staticRouter);

  app.use(express.json({ limit: '64kb' }));

  // Auth routes (6-digit college email code + session cookie)
  app.use('/api/auth', createAuthRouter(db, { ...options, emailSender }));

  // Listings browse, search, filter, wishlist, create, edit and delete routes
  app.use('/api/listings', createListingsRouter(db, options));

  // Student profile routes
  app.use('/api/profiles', createProfilesRouter(db, options));

  // Private buyer-seller chat threads and messages
  app.use('/api/threads', createThreadsRouter(db, options));

  // Student notifications
  app.use('/api/notifications', createNotificationsRouter(db, options));

  // Safety reports and admin moderation routes
  app.use('/api/reports', createReportsRouter(db, options));
  app.use('/api/admin', createAdminRouter(db, options));

  // Health check route (verifies SQLite connection for Railway / Render / Docker)
  app.get('/api/health', (req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, app: 'CampusSwap', emailConfigured: emailSender.getStatus().configured });
    } catch {
      res.status(500).json({ ok: false, error: 'Database unavailable' });
    }
  });

  // Catch invalid JSON payloads cleanly
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    return next(err);
  });

  // API 404 handler
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve static frontend files (HTML, CSS, JS) without stale browser caching
  app.use(
    express.static(path.join(__dirname, 'public'), {
      setHeaders(res, filePath) {
        if (/\.(html|js|css)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-store');
        }
      }
    })
  );

  app.get('/', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  app.get('/browse', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'browse.html'));
  });

  app.get('/wishlist', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'wishlist.html'));
  });

  app.get('/messages', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'messages.html'));
  });

  app.get(['/profile', '/profile/:id'], (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'profile.html'));
  });

  app.get('/notifications', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'notifications.html'));
  });

  app.get('/admin', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
  });

  return { app, db };
}

if (require.main === module) {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }

  const PORT = Number(process.env.PORT) || 3000;
  const { app, db } = createApp();
  const smtp = getSmtpConfig();
  const server = app.listen(PORT, () => {
    console.log(`CampusSwap is running at http://localhost:${PORT}`);
    if (smtp.configured) {
      console.log(`Email delivery: ${smtp.provider} enabled (${smtp.host})`);
    } else if (process.env.NODE_ENV === 'production') {
      console.warn(
        `Email delivery: NOT CONFIGURED (missing ${smtp.missing.join(', ')}) - OTP sign-in will return 503 until configured.`
      );
    } else {
      console.log(
        `Email delivery: DEV MODE (missing ${smtp.missing.join(', ')}) - OTP codes will print here in the terminal.`
      );
    }
  });

  function shutdown() {
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore close errors during shutdown
      }
      process.exit(0);
    });
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
