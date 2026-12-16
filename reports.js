const express = require('express');
const { getSessionUserFromReq, requireCsrfProtection, createRateLimiter } = require('./auth');
const { createNotification } = require('./notifications');

const REPORT_STATUSES = ['Pending', 'Reviewed', 'Resolved'];
const REPORT_REASONS = [
  'Scam or advance payment request',
  'Pirated material or textbook PDF',
  'Prohibited or unsafe item',
  'Harassment or spam',
  'Fake or misleading listing',
  'Other'
];

function sanitizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function createReportsRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());
  const reportLimiter = createRateLimiter(options.maxReportsPerWindow || 15, 15 * 60 * 1000);

  router.use(requireCsrfProtection);

  router.post('/', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in with your college email to submit a report.' });
    }

    if (!reportLimiter(String(user.id))) {
      return res.status(429).json({ error: 'Too many reports submitted. Please wait a few minutes.' });
    }

    const rawType = req.body?.targetType;
    const targetType = rawType === 'user' ? 'user' : 'listing';
    const rawReason = sanitizeText(req.body?.reason, 100);
    if (!rawReason || rawReason.length < 3) {
      return res.status(400).json({ error: 'Please select or enter a reason for this report.' });
    }
    const details = sanitizeText(req.body?.details, 400);
    const now = nowFn();

    let listingId = null;
    let reportedUserId = null;
    let targetSummary = '';
    let autoHidden = false;

    if (targetType === 'listing') {
      listingId = Number(req.body?.listingId);
      if (!Number.isInteger(listingId) || listingId <= 0) {
        return res.status(400).json({ error: 'Invalid listing ID.' });
      }

      const listing = db
        .prepare('SELECT id, user_id, title, status FROM listings WHERE id = ?')
        .get(listingId);
      if (!listing || listing.status === 'removed') {
        return res.status(404).json({ error: 'Listing not found.' });
      }
      if (listing.user_id === user.id) {
        return res.status(400).json({ error: 'You cannot report your own listing.' });
      }

      const dup = db
        .prepare(
          "SELECT id FROM reports WHERE reporter_id = ? AND target_type = 'listing' AND listing_id = ? AND status = 'Pending'"
        )
        .get(user.id, listingId);
      if (dup) {
        return res.status(400).json({
          error: 'You have already reported this listing. An admin will review it soon.'
        });
      }

      reportedUserId = listing.user_id || null;
      targetSummary = listing.title;

      const insert = db
        .prepare(
          `INSERT INTO reports (
             reporter_id, target_type, listing_id, reported_user_id, reason, details, status, created_at
           ) VALUES (?, 'listing', ?, ?, ?, ?, 'Pending', ?)`
        )
        .run(user.id, listingId, reportedUserId, rawReason, details, now);

      // Auto-hide listing after 3 distinct reporters
      const { reporters } = db
        .prepare(
          "SELECT COUNT(DISTINCT reporter_id) AS reporters FROM reports WHERE target_type = 'listing' AND listing_id = ?"
        )
        .get(listingId);

      if (reporters >= 3 && listing.status === 'active') {
        db.prepare("UPDATE listings SET status = 'hidden' WHERE id = ?").run(listingId);
        autoHidden = true;
        if (listing.user_id) {
          createNotification(db, {
            userId: listing.user_id,
            type: 'listing_activity',
            title: 'Listing hidden for review',
            body: `"${listing.title}" received multiple reports and is temporarily hidden while moderators review it.`,
            link: '/profile',
            listingId,
            now
          });
        }
      }

      const admins = db.prepare('SELECT id FROM users WHERE is_admin = 1 AND is_banned = 0').all();
      for (const admin of admins) {
        if (admin.id !== user.id) {
          createNotification(db, {
            userId: admin.id,
            type: 'safety_report',
            title: 'New listing report',
            body: `"${targetSummary}" reported for: ${rawReason}`,
            link: '/admin',
            listingId,
            now
          });
        }
      }

      return res.status(201).json({
        ok: true,
        reportId: Number(insert.lastInsertRowid),
        autoHidden,
        message: 'Report submitted. Thank you for helping keep CampusSwap safe.'
      });
    }

    // Target type: user
    reportedUserId = Number(req.body?.reportedUserId);
    if (!Number.isInteger(reportedUserId) || reportedUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }

    const targetUser = db.prepare('SELECT id, name FROM users WHERE id = ?').get(reportedUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    if (targetUser.id === user.id) {
      return res.status(400).json({ error: 'You cannot report your own account.' });
    }

    const dupUser = db
      .prepare(
        "SELECT id FROM reports WHERE reporter_id = ? AND target_type = 'user' AND reported_user_id = ? AND status = 'Pending'"
      )
      .get(user.id, reportedUserId);
    if (dupUser) {
      return res.status(400).json({
        error: 'You have already reported this student. An admin will review it soon.'
      });
    }

    targetSummary = targetUser.name;
    const insertUser = db
      .prepare(
        `INSERT INTO reports (
           reporter_id, target_type, listing_id, reported_user_id, reason, details, status, created_at
         ) VALUES (?, 'user', NULL, ?, ?, ?, 'Pending', ?)`
      )
      .run(user.id, reportedUserId, rawReason, details, now);

    const admins = db.prepare('SELECT id FROM users WHERE is_admin = 1 AND is_banned = 0').all();
    for (const admin of admins) {
      if (admin.id !== user.id) {
        createNotification(db, {
          userId: admin.id,
          type: 'safety_report',
          title: 'New user report',
          body: `${targetSummary} reported for: ${rawReason}`,
          link: '/admin',
          now
        });
      }
    }

    return res.status(201).json({
      ok: true,
      reportId: Number(insertUser.lastInsertRowid),
      autoHidden: false,
      message: 'Report submitted. Thank you for helping keep CampusSwap safe.'
    });
  });

  return router;
}

function createAdminRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());

  router.use(requireCsrfProtection);

  router.use((req, res, next) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!user.isAdmin) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    req.admin = user;
    return next();
  });

  function formatReportRow(r) {
    return {
      id: r.id,
      targetType: r.target_type,
      reason: r.reason,
      details: r.details,
      status: r.status,
      adminNote: r.admin_note,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at,
      reporter: {
        id: r.reporter_id,
        name: r.reporter_name,
        email: r.reporter_email
      },
      listing: r.listing_id
        ? {
            id: r.listing_id,
            title: r.listing_title,
            status: r.listing_status,
            price: r.listing_price,
            deal: r.listing_deal
          }
        : null,
      reportedUser: r.reported_user_id
        ? {
            id: r.reported_user_id,
            name: r.reported_user_name,
            email: r.reported_user_email,
            isBanned: Boolean(r.reported_user_banned),
            isAdmin: Boolean(r.reported_user_admin)
          }
        : null,
      reviewerName: r.reviewer_name || null
    };
  }

  router.get('/stats', (req, res) => {
    const usersTotal = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const usersSuspended = db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_banned = 1').get().c;

    const listingsTotal = db.prepare('SELECT COUNT(*) AS c FROM listings').get().c;
    const listingsActive = db.prepare("SELECT COUNT(*) AS c FROM listings WHERE status = 'active'").get().c;
    const listingsHidden = db.prepare("SELECT COUNT(*) AS c FROM listings WHERE status = 'hidden'").get().c;
    const listingsRemoved = db.prepare("SELECT COUNT(*) AS c FROM listings WHERE status = 'removed'").get().c;
    const listingsSold = db.prepare("SELECT COUNT(*) AS c FROM listings WHERE status = 'sold'").get().c;

    const reportsTotal = db.prepare('SELECT COUNT(*) AS c FROM reports').get().c;
    const reportsPending = db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'Pending'").get().c;
    const reportsReviewed = db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'Reviewed'").get().c;
    const reportsResolved = db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'Resolved'").get().c;

    res.json({
      stats: {
        usersTotal,
        usersSuspended,
        listingsTotal,
        listingsActive,
        listingsHidden,
        listingsRemoved,
        listingsSold,
        reportsTotal,
        reportsPending,
        reportsReviewed,
        reportsResolved
      }
    });
  });

  router.get('/reports', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';

    const where = ['1 = 1'];
    const params = [];
    if (REPORT_STATUSES.includes(status)) {
      where.push('r.status = ?');
      params.push(status);
    }
    if (type === 'listing' || type === 'user') {
      where.push('r.target_type = ?');
      params.push(type);
    }

    const rows = db
      .prepare(
        `SELECT
           r.*,
           rep.name AS reporter_name, rep.email AS reporter_email,
           l.title AS listing_title, l.status AS listing_status, l.price AS listing_price, l.deal_type AS listing_deal,
           ru.name AS reported_user_name, ru.email AS reported_user_email, ru.is_banned AS reported_user_banned, ru.is_admin AS reported_user_admin,
           rev.name AS reviewer_name
         FROM reports r
         JOIN users rep ON rep.id = r.reporter_id
         LEFT JOIN listings l ON l.id = r.listing_id
         LEFT JOIN users ru ON ru.id = r.reported_user_id
         LEFT JOIN users rev ON rev.id = r.reviewed_by
         WHERE ${where.join(' AND ')}
         ORDER BY
           CASE r.status WHEN 'Pending' THEN 0 WHEN 'Reviewed' THEN 1 ELSE 2 END,
           r.created_at DESC,
           r.id DESC`
      )
      .all(...params);

    res.json({ reports: rows.map(formatReportRow) });
  });

  router.patch('/reports/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid report ID.' });
    }

    const existing = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    if (!REPORT_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Status must be Pending, Reviewed, or Resolved.' });
    }

    const adminNote =
      req.body?.adminNote !== undefined ? sanitizeText(req.body.adminNote, 300) : existing.admin_note;

    db.prepare(
      `UPDATE reports
       SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ?
       WHERE id = ?`
    ).run(status, adminNote, req.admin.id, nowFn(), id);

    const updated = db
      .prepare(
        `SELECT
           r.*,
           rep.name AS reporter_name, rep.email AS reporter_email,
           l.title AS listing_title, l.status AS listing_status, l.price AS listing_price, l.deal_type AS listing_deal,
           ru.name AS reported_user_name, ru.email AS reported_user_email, ru.is_banned AS reported_user_banned, ru.is_admin AS reported_user_admin,
           rev.name AS reviewer_name
         FROM reports r
         JOIN users rep ON rep.id = r.reporter_id
         LEFT JOIN listings l ON l.id = r.listing_id
         LEFT JOIN users ru ON ru.id = r.reported_user_id
         LEFT JOIN users rev ON rev.id = r.reviewed_by
         WHERE r.id = ?`
      )
      .get(id);

    return res.json({ ok: true, report: formatReportRow(updated) });
  });

  router.post('/listings/:id/remove', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const listing = db.prepare('SELECT id, user_id, title FROM listings WHERE id = ?').get(id);
    if (!listing) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    const now = nowFn();
    db.prepare("UPDATE listings SET status = 'removed' WHERE id = ?").run(id);
    db.prepare(
      `UPDATE reports
       SET status = 'Resolved', reviewed_by = ?, reviewed_at = ?
       WHERE listing_id = ? AND status != 'Resolved'`
    ).run(req.admin.id, now, id);

    if (listing.user_id) {
      createNotification(db, {
        userId: listing.user_id,
        type: 'listing_activity',
        title: 'Listing removed by admin',
        body: `"${listing.title}" was removed for violating CampusSwap safety rules.`,
        link: '/profile',
        listingId: id,
        now
      });
    }

    return res.json({ ok: true, status: 'removed' });
  });

  router.post('/listings/:id/restore', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const listing = db.prepare('SELECT id, user_id, title FROM listings WHERE id = ?').get(id);
    if (!listing) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    const now = nowFn();
    db.prepare("UPDATE listings SET status = 'active' WHERE id = ?").run(id);
    db.prepare(
      `UPDATE reports
       SET status = 'Resolved', reviewed_by = ?, reviewed_at = ?
       WHERE listing_id = ? AND status != 'Resolved'`
    ).run(req.admin.id, now, id);

    if (listing.user_id) {
      createNotification(db, {
        userId: listing.user_id,
        type: 'listing_activity',
        title: 'Listing restored',
        body: `"${listing.title}" was reviewed and restored to Browse.`,
        link: `/browse?q=${encodeURIComponent(listing.title)}`,
        listingId: id,
        now
      });
    }

    return res.json({ ok: true, status: 'active' });
  });

  router.post('/users/:id/suspend', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (id === req.admin.id) {
      return res.status(400).json({ error: 'You cannot suspend your own admin account.' });
    }

    const user = db.prepare('SELECT id, name, is_admin FROM users WHERE id = ?').get(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (user.is_admin) {
      return res.status(400).json({ error: 'Cannot suspend another admin account.' });
    }

    const now = nowFn();
    db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare("UPDATE listings SET status = 'hidden' WHERE user_id = ? AND status = 'active'").run(id);
    db.prepare(
      `UPDATE reports
       SET status = 'Resolved', reviewed_by = ?, reviewed_at = ?
       WHERE reported_user_id = ? AND status != 'Resolved'`
    ).run(req.admin.id, now, id);

    return res.json({ ok: true, isBanned: true });
  });

  router.post('/users/:id/unsuspend', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }

    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    db.prepare('UPDATE users SET is_banned = 0 WHERE id = ?').run(id);
    return res.json({ ok: true, isBanned: false });
  });

  router.get('/users', (req, res) => {
    const rows = db
      .prepare(
        `SELECT
           u.id, u.name, u.email, u.is_admin, u.is_banned, u.course, u.created_at,
           (SELECT COUNT(*) FROM listings l WHERE l.user_id = u.id AND l.status = 'active') AS active_listings,
           (SELECT COUNT(*) FROM reports r WHERE r.reported_user_id = u.id) AS report_count
         FROM users u
         ORDER BY u.is_banned DESC, u.created_at DESC`
      )
      .all();

    res.json({
      users: rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        isAdmin: Boolean(u.is_admin),
        isBanned: Boolean(u.is_banned),
        course: u.course,
        activeListings: u.active_listings,
        reportCount: u.report_count,
        createdAt: u.created_at
      }))
    });
  });

  router.get('/listings', (req, res) => {
    const rows = db
      .prepare(
        `SELECT l.id, l.title, l.category, l.deal_type, l.price, l.status, l.seller_name, l.user_id, l.created_at,
                (SELECT COUNT(*) FROM reports r WHERE r.listing_id = l.id) AS report_count
         FROM listings l
         ORDER BY
           CASE l.status WHEN 'hidden' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
           l.created_at DESC
         LIMIT 100`
      )
      .all();

    res.json({
      listings: rows.map((l) => ({
        id: l.id,
        title: l.title,
        cat: l.category,
        deal: l.deal_type,
        price: l.price,
        status: l.status,
        seller: l.seller_name,
        sellerId: l.user_id,
        reportCount: l.report_count,
        createdAt: l.created_at
      }))
    });
  });

  return router;
}

module.exports = {
  createReportsRouter,
  createAdminRouter,
  REPORT_STATUSES,
  REPORT_REASONS
};
