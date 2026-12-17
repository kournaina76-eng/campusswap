const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { getSessionUserFromReq, requireCsrfProtection, createRateLimiter } = require('./auth');
const { getDefaultDataDir } = require('./db');

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.subarray(0, 8).equals(pngSig)) {
    return { ext: 'png', mime: 'image/png' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }

  return null;
}

function createUploadsRouter(db, options = {}) {
  const uploadsDir =
    options.uploadsDir || process.env.UPLOADS_DIR || path.join(getDefaultDataDir(), 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const nowFn = options.now || (() => Date.now());
  const uploadLimiter = createRateLimiter(options.maxUploadsPerWindow || 30, 15 * 60 * 1000);

  const apiRouter = express.Router();
  apiRouter.use(requireCsrfProtection);

  apiRouter.post(
    '/',
    (req, res, next) => {
      const user = getSessionUserFromReq(db, req, nowFn);
      if (!user) {
        return res.status(401).json({ error: 'Please sign in with your college email to upload a photo.' });
      }
      if (!uploadLimiter(String(user.id))) {
        return res.status(429).json({ error: 'Too many photo uploads. Please wait a few minutes.' });
      }
      req.user = user;
      return next();
    },
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Please choose an image file to upload.' });
      }

      const detected = detectImageType(req.body);
      if (!detected) {
        return res.status(400).json({
          error: 'Only JPEG, PNG, or WebP images are allowed (verified by file contents).'
        });
      }

      const filename = `${crypto.randomBytes(16).toString('hex')}.${detected.ext}`;
      const filePath = path.join(uploadsDir, filename);
      fs.writeFileSync(filePath, req.body);

      db.prepare(
        `INSERT INTO uploads (user_id, filename, mime_type, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(req.user.id, filename, detected.mime, req.body.length, nowFn());

      return res.status(201).json({
        ok: true,
        url: `/uploads/${filename}`
      });
    }
  );

  // Error handler for payload > 3 MB
  apiRouter.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Photo is too large. Maximum size is 3 MB.' });
    }
    return next(err);
  });

  const staticRouter = express.Router();
  staticRouter.get('/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(filename)) {
      return res.status(404).end();
    }

    const filePath = path.join(uploadsDir, filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).end();
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.sendFile(filePath);
  });

  return { apiRouter, staticRouter, uploadsDir };
}

module.exports = {
  createUploadsRouter,
  detectImageType
};
