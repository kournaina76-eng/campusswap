const express = require('express');
const { getSessionUserFromReq, requireCsrfProtection } = require('./auth');

function formatTimeAgo(createdAt, now = Date.now()) {
  const diffMs = Math.max(0, now - Number(createdAt || now));
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

function createNotification(db, { userId, type, title, body = '', link = '/', listingId = null, threadId = null, now = Date.now() }) {
  if (!userId || !type || !title) return null;
  const res = db
    .prepare(
      `INSERT INTO notifications (user_id, type, title, body, link, listing_id, thread_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(userId, type, title, body, link, listingId, threadId, now);
  return Number(res.lastInsertRowid);
}

function mapNotificationRow(row, now = Date.now()) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    listingId: row.listing_id,
    threadId: row.thread_id,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
    timeAgo: formatTimeAgo(row.created_at, now)
  };
}

function createNotificationsRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());

  router.use(requireCsrfProtection);

  function requireUser(req, res) {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      res.status(401).json({ error: 'Please sign in with your college email to view notifications.' });
      return null;
    }
    return user;
  }

  function getUnreadCount(userId) {
    const row = db
      .prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(userId);
    return row ? row.count : 0;
  }

  router.get('/', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const filter = req.query.filter === 'unread' ? 'unread' : 'all';
    const sql =
      filter === 'unread'
        ? 'SELECT * FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC, id DESC LIMIT 100'
        : 'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100';

    const rows = db.prepare(sql).all(user.id);
    const now = nowFn();
    res.json({
      notifications: rows.map((row) => mapNotificationRow(row, now)),
      unreadCount: getUnreadCount(user.id)
    });
  });

  router.patch('/:id/read', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid notification ID.' });
    }

    const row = db
      .prepare('SELECT * FROM notifications WHERE id = ? AND user_id = ?')
      .get(id, user.id);
    if (!row) {
      return res.status(404).json({ error: 'Notification not found.' });
    }

    if (!row.is_read) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, user.id);
    }

    const updated = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    return res.json({
      ok: true,
      notification: mapNotificationRow(updated, nowFn()),
      unreadCount: getUnreadCount(user.id)
    });
  });

  router.post('/read-all', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(user.id);
    return res.json({ ok: true, unreadCount: 0 });
  });

  return router;
}

module.exports = {
  createNotification,
  createNotificationsRouter
};
