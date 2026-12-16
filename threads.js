const express = require('express');
const { getSessionUserFromReq, requireCsrfProtection, createRateLimiter } = require('./auth');
const { createNotification } = require('./notifications');

const MAX_MESSAGE_LENGTH = 1000;

function sanitizeMessageBody(raw) {
  if (typeof raw !== 'string') return '';
  // Strip control characters except newline and tab, then trim
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function createThreadsRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());
  const msgLimiter = createRateLimiter(options.maxMessagesPerWindow || 40, 5 * 60 * 1000);

  router.use(requireCsrfProtection);

  function requireUser(req, res) {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      res.status(401).json({ error: 'Please sign in with your college email to view messages.' });
      return null;
    }
    return user;
  }

  function getThreadForParticipant(threadId, userId) {
    const row = db
      .prepare(
        `SELECT
           t.id, t.listing_id, t.buyer_id, t.seller_id, t.created_at, t.updated_at,
           l.title AS listing_title, l.price AS listing_price, l.original_price AS listing_original_price,
           l.deal_type AS listing_deal, l.category AS listing_category, l.photo_url AS listing_photo,
           l.pickup_spot AS listing_spot, l.status AS listing_status, l.seller_color AS seller_color,
           buyer.name AS buyer_name, buyer.is_banned AS buyer_banned,
           seller.name AS seller_name, seller.is_banned AS seller_banned
         FROM threads t
         JOIN listings l ON l.id = t.listing_id
         JOIN users buyer ON buyer.id = t.buyer_id
         JOIN users seller ON seller.id = t.seller_id
         WHERE t.id = ? AND (t.buyer_id = ? OR t.seller_id = ?)`
      )
      .get(threadId, userId, userId);
    return row || null;
  }

  function formatThreadRow(row, userId) {
    const isBuyer = row.buyer_id === userId;
    const otherName = isBuyer ? row.seller_name : row.buyer_name;
    const otherId = isBuyer ? row.seller_id : row.buyer_id;

    const lastMsg = db
      .prepare(
        `SELECT id, sender_id, body, created_at
         FROM messages
         WHERE thread_id = ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(row.id);

    const readRow = db
      .prepare('SELECT last_read_message_id FROM thread_reads WHERE thread_id = ? AND user_id = ?')
      .get(row.id, userId);
    const lastReadId = readRow ? readRow.last_read_message_id : 0;

    const { unread } = db
      .prepare(
        `SELECT COUNT(*) AS unread
         FROM messages
         WHERE thread_id = ? AND sender_id != ? AND id > ?`
      )
      .get(row.id, userId, lastReadId);

    return {
      id: row.id,
      listingId: row.listing_id,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
      role: isBuyer ? 'buyer' : 'seller',
      otherUser: {
        id: otherId,
        name: otherName,
        avatarColor: isBuyer ? row.seller_color || '#2a3fe0' : '#128a56'
      },
      listing: {
        id: row.listing_id,
        title: row.listing_title,
        price: row.listing_price,
        originalPrice: row.listing_original_price,
        deal: row.listing_deal,
        cat: row.listing_category,
        img: row.listing_photo,
        spot: row.listing_spot,
        status: row.listing_status
      },
      lastMessage: lastMsg
        ? {
            id: lastMsg.id,
            body: lastMsg.body,
            senderId: lastMsg.sender_id,
            isMine: lastMsg.sender_id === userId,
            createdAt: lastMsg.created_at
          }
        : null,
      unreadCount: unread
    };
  }

  router.get('/', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const rows = db
      .prepare(
        `SELECT
           t.id, t.listing_id, t.buyer_id, t.seller_id, t.created_at, t.updated_at,
           l.title AS listing_title, l.price AS listing_price, l.original_price AS listing_original_price,
           l.deal_type AS listing_deal, l.category AS listing_category, l.photo_url AS listing_photo,
           l.pickup_spot AS listing_spot, l.status AS listing_status, l.seller_color AS seller_color,
           buyer.name AS buyer_name, buyer.is_banned AS buyer_banned,
           seller.name AS seller_name, seller.is_banned AS seller_banned
         FROM threads t
         JOIN listings l ON l.id = t.listing_id
         JOIN users buyer ON buyer.id = t.buyer_id
         JOIN users seller ON seller.id = t.seller_id
         WHERE t.buyer_id = ? OR t.seller_id = ?
         ORDER BY t.updated_at DESC, t.id DESC`
      )
      .all(user.id, user.id);

    const threads = rows.map((row) => formatThreadRow(row, user.id));
    const totalUnread = threads.reduce((sum, t) => sum + t.unreadCount, 0);
    res.json({ threads, totalUnread });
  });

  router.post('/', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const listingId = Number(req.body?.listingId);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const listing = db
      .prepare('SELECT id, user_id, title, status FROM listings WHERE id = ?')
      .get(listingId);
    if (!listing || listing.status === 'removed' || listing.status === 'hidden' || !listing.user_id) {
      return res.status(404).json({ error: 'Listing not found.' });
    }
    if (listing.status === 'sold') {
      return res.status(400).json({ error: 'This item is Sold Out and cannot be reserved or purchased.' });
    }

    if (listing.user_id === user.id) {
      return res.status(400).json({ error: 'You cannot start a chat with yourself on your own listing.' });
    }

    const existing = db
      .prepare('SELECT id FROM threads WHERE listing_id = ? AND buyer_id = ?')
      .get(listingId, user.id);

    if (existing) {
      const threadRow = getThreadForParticipant(existing.id, user.id);
      return res.status(200).json({ ok: true, thread: formatThreadRow(threadRow, user.id) });
    }

    const now = nowFn();
    const insert = db
      .prepare(
        `INSERT INTO threads (listing_id, buyer_id, seller_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(listingId, user.id, listing.user_id, now, now);

    const threadId = Number(insert.lastInsertRowid);
    const createdRow = getThreadForParticipant(threadId, user.id);

    createNotification(db, {
      userId: listing.user_id,
      type: 'listing_inquiry',
      title: `${user.name} started a chat about your listing`,
      body: listing.title,
      link: `/messages?thread=${threadId}`,
      listingId: listing.id,
      threadId,
      now
    });

    return res.status(201).json({ ok: true, thread: formatThreadRow(createdRow, user.id) });
  });

  router.get('/:id/messages', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const threadId = Number(req.params.id);
    if (!Number.isInteger(threadId) || threadId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const threadRow = getThreadForParticipant(threadId, user.id);
    if (!threadRow) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    if (threadRow.buyer_banned || threadRow.seller_banned) {
      return res.status(403).json({
        error: 'This conversation is unavailable because an account has been suspended.'
      });
    }

    const afterId = req.query.after !== undefined ? Number(req.query.after) : 0;
    const safeAfter = Number.isInteger(afterId) && afterId > 0 ? afterId : 0;

    const rows = db
      .prepare(
        `SELECT id, thread_id, sender_id, body, created_at
         FROM messages
         WHERE thread_id = ? AND id > ?
         ORDER BY id ASC`
      )
      .all(threadId, safeAfter);

    const latest = db
      .prepare('SELECT MAX(id) AS max_id FROM messages WHERE thread_id = ?')
      .get(threadId);
    const maxId = latest?.max_id || 0;
    if (maxId > 0) {
      db.prepare(
        `INSERT INTO thread_reads (thread_id, user_id, last_read_message_id)
         VALUES (?, ?, ?)
         ON CONFLICT(thread_id, user_id) DO UPDATE SET
           last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id)`
      ).run(threadId, user.id, maxId);
    }

    const messages = rows.map((m) => ({
      id: m.id,
      threadId: m.thread_id,
      senderId: m.sender_id,
      isMine: m.sender_id === user.id,
      body: m.body,
      createdAt: m.created_at
    }));

    return res.json({
      thread: formatThreadRow(threadRow, user.id),
      messages
    });
  });

  router.post('/:id/messages', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    if (!msgLimiter(String(user.id))) {
      return res.status(429).json({ error: 'You are sending messages too quickly. Please wait a moment.' });
    }

    const threadId = Number(req.params.id);
    if (!Number.isInteger(threadId) || threadId <= 0) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }

    const threadRow = getThreadForParticipant(threadId, user.id);
    if (!threadRow) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    if (threadRow.buyer_banned || threadRow.seller_banned) {
      return res.status(403).json({
        error: 'This conversation is unavailable because an account has been suspended.'
      });
    }
    if (threadRow.listing_status === 'sold') {
      return res.status(400).json({
        error: 'This listing is Sold Out, so no new buyer or reservation messages can be sent.'
      });
    }

    const body = sanitizeMessageBody(req.body?.body);
    if (!body) {
      return res.status(400).json({ error: 'Please write a message before sending.' });
    }
    if (body.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).` });
    }

    const now = nowFn();
    const insert = db
      .prepare(
        `INSERT INTO messages (thread_id, sender_id, body, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(threadId, user.id, body, now);

    const msgId = Number(insert.lastInsertRowid);
    db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(now, threadId);
    db.prepare(
      `INSERT INTO thread_reads (thread_id, user_id, last_read_message_id)
       VALUES (?, ?, ?)
       ON CONFLICT(thread_id, user_id) DO UPDATE SET
         last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id)`
    ).run(threadId, user.id, msgId);

    const recipientId = threadRow.buyer_id === user.id ? threadRow.seller_id : threadRow.buyer_id;
    const preview = body.length > 90 ? `${body.slice(0, 87)}...` : body;
    createNotification(db, {
      userId: recipientId,
      type: 'message',
      title: `New message from ${user.name}`,
      body: `${threadRow.listing_title}: "${preview}"`,
      link: `/messages?thread=${threadId}`,
      listingId: threadRow.listing_id,
      threadId,
      now
    });

    return res.status(201).json({
      ok: true,
      message: {
        id: msgId,
        threadId,
        senderId: user.id,
        isMine: true,
        body,
        createdAt: now
      }
    });
  });

  // Prevent editing or deleting chat messages
  router.all('/:id/messages/:msgId', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    return res.status(403).json({ error: 'Chat messages cannot be edited or deleted.' });
  });

  return router;
}

module.exports = { createThreadsRouter };
