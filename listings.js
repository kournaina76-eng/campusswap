const express = require('express');
const { CATEGORIES, DEAL_TYPES, CONDITIONS, PICKUP_SPOTS } = require('./db');
const { getSessionUserFromReq, requireCsrfProtection, createRateLimiter } = require('./auth');
const { createNotification } = require('./notifications');

const SELLER_COLORS = ['#2a3fe0', '#128a56', '#7c3aed', '#c2410c', '#0284c7', '#be185d'];
const MAX_ACTIVE_LISTINGS_PER_USER = 50;

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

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

const STATUS_TO_DB = {
  available: 'active',
  active: 'active',
  sold: 'sold',
  'sold out': 'sold'
};

function normalizeListingStatus(raw) {
  if (typeof raw !== 'string') return null;
  return STATUS_TO_DB[raw.trim().toLowerCase()] || null;
}

function getStatusLabel(dbStatus) {
  if (dbStatus === 'sold') return 'Sold Out';
  if (dbStatus === 'hidden') return 'Hidden';
  if (dbStatus === 'removed') return 'Removed';
  return 'Available';
}

function mapListingRow(row, now = Date.now(), currentUser = null, savedSet = null) {
  const ageHours = (now - row.created_at) / (60 * 60 * 1000);
  return {
    id: row.id,
    title: row.title,
    note: row.description,
    cat: row.category,
    deal: row.deal_type,
    price: row.price,
    originalPrice: row.original_price,
    condition: row.condition,
    code: row.course_code,
    spot: row.pickup_spot,
    img: row.photo_url,
    status: row.status,
    statusLabel: getStatusLabel(row.status),
    soldAt: row.sold_at || null,
    isSaved: savedSet ? savedSet.has(row.id) : false,
    sellerId: row.user_id,
    seller: row.seller_name,
    avatarColor: row.seller_color,
    timeAgo: formatTimeAgo(row.created_at, now),
    isNew: ageHours <= 12,
    isOwner: Boolean(currentUser && row.user_id === currentUser.id),
    createdAt: row.created_at
  };
}

function validateListingPayload(db, user, body, existing = null) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (title.length < 2 || title.length > 80) {
    return { error: 'Please enter an item title (2 to 80 characters).' };
  }

  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  if (description.length > 600) {
    return { error: 'Description can be up to 600 characters.' };
  }

  const category = typeof body?.category === 'string' ? body.category.trim() : '';
  if (!CATEGORIES.includes(category)) {
    return { error: 'Please choose a valid category.' };
  }

  const dealType = typeof body?.dealType === 'string' ? body.dealType.trim() : '';
  if (!DEAL_TYPES.includes(dealType)) {
    return { error: 'Please choose Sell, Swap, or Free.' };
  }

  let price = 0;
  let originalPrice = 0;
  if (dealType === 'Sell') {
    const parsedPrice = Number(body?.price);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 200000) {
      return { error: 'Please enter a valid price above ₹0 for items being sold.' };
    }
    price = Math.round(parsedPrice);

    if (body?.originalPrice !== undefined && body?.originalPrice !== '' && body?.originalPrice !== null) {
      const parsedOrig = Number(body.originalPrice);
      if (!Number.isFinite(parsedOrig) || parsedOrig < 0 || parsedOrig > 500000) {
        return { error: 'Price when new must be a valid positive number.' };
      }
      originalPrice = Math.round(parsedOrig);
    }
  }

  const condition = typeof body?.condition === 'string' ? body.condition.trim() : '';
  if (!CONDITIONS.includes(condition)) {
    return { error: 'Please choose a valid item condition.' };
  }

  const courseCode = typeof body?.courseCode === 'string' ? body.courseCode.trim() : '';
  if (courseCode.length > 20) {
    return { error: 'Course code can be up to 20 characters.' };
  }

  const pickupSpot = typeof body?.pickupSpot === 'string' ? body.pickupSpot.trim() : '';
  if (!PICKUP_SPOTS.includes(pickupSpot)) {
    return { error: 'Please choose a campus pickup location.' };
  }

  let photoUrl = '';
  if (typeof body?.photoUrl === 'string' && body.photoUrl.trim()) {
    const candidate = body.photoUrl.trim();
    if (existing && candidate === existing.photo_url) {
      photoUrl = candidate;
    } else {
      const match = candidate.match(/^\/uploads\/([a-f0-9]{32}\.(?:jpg|png|webp))$/);
      if (!match) {
        return { error: 'Invalid photo reference. Please upload the photo again.' };
      }
      const uploadRow = db
        .prepare('SELECT id FROM uploads WHERE filename = ? AND user_id = ?')
        .get(match[1], user.id);
      if (!uploadRow) {
        return { error: 'You can only attach photos that you uploaded yourself.' };
      }
      photoUrl = candidate;
    }
  }

  let status = existing ? existing.status : 'active';
  const normalized = normalizeListingStatus(body?.status);
  if (normalized) {
    status = normalized;
  }

  return {
    data: {
      title,
      description,
      category,
      dealType,
      price,
      originalPrice,
      condition,
      courseCode,
      pickupSpot,
      photoUrl,
      status
    }
  };
}

function createListingsRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());
  const postLimiter = createRateLimiter(options.maxListingsPerWindow || 20, 15 * 60 * 1000);

  router.use(requireCsrfProtection);

  router.get('/', (req, res) => {
    const currentUser = getSessionUserFromReq(db, req, nowFn);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const deal = typeof req.query.deal === 'string' ? req.query.deal.trim() : '';
    const condition = typeof req.query.condition === 'string' ? req.query.condition.trim() : '';
    const spot = typeof req.query.spot === 'string' ? req.query.spot.trim() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'newest';
    const rawMaxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : NaN;
    const statusFilter = normalizeListingStatus(req.query.status);

    const baseWhere = [
      statusFilter ? 'status = ?' : "status IN ('active', 'sold')"
    ];
    const baseParams = statusFilter ? [statusFilter] : [];

    if (q) {
      const pattern = `%${escapeLike(q)}%`;
      baseWhere.push(
        "(title LIKE ? ESCAPE '\\' OR course_code LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')"
      );
      baseParams.push(pattern, pattern, pattern);
    }

    if (deal && DEAL_TYPES.includes(deal)) {
      baseWhere.push('deal_type = ?');
      baseParams.push(deal);
    }

    if (condition && CONDITIONS.includes(condition)) {
      baseWhere.push('condition = ?');
      baseParams.push(condition);
    }

    if (spot && PICKUP_SPOTS.includes(spot)) {
      baseWhere.push('pickup_spot = ?');
      baseParams.push(spot);
    }

    if (Number.isFinite(rawMaxPrice) && rawMaxPrice >= 0 && rawMaxPrice < 1500) {
      baseWhere.push("(deal_type != 'Sell' OR price <= ?)");
      baseParams.push(rawMaxPrice);
    }

    const where = [...baseWhere];
    const params = [...baseParams];

    if (category && CATEGORIES.includes(category)) {
      where.push('category = ?');
      params.push(category);
    }

    let orderBy = 'created_at DESC, id DESC';
    if (sort === 'oldest') {
      orderBy = 'created_at ASC, id ASC';
    } else if (sort === 'price-asc') {
      orderBy =
        "CASE WHEN deal_type = 'Sell' THEN price WHEN deal_type = 'Free' THEN 0 ELSE 9999999 END ASC, created_at DESC";
    } else if (sort === 'price-desc') {
      orderBy =
        "CASE WHEN deal_type = 'Sell' THEN price WHEN deal_type = 'Free' THEN 0 ELSE -1 END DESC, created_at DESC";
    }

    const sql = `SELECT * FROM listings WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`;
    const rows = db.prepare(sql).all(...params);

    const countRows = db
      .prepare(
        `SELECT category, COUNT(*) AS count FROM listings WHERE ${baseWhere.join(' AND ')} GROUP BY category`
      )
      .all(...baseParams);
    const categoryCounts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
    for (const entry of countRows) {
      categoryCounts[entry.category] = entry.count;
    }

    const now = nowFn();
    const savedRows = currentUser
      ? db.prepare('SELECT listing_id FROM saved WHERE user_id = ?').all(currentUser.id)
      : [];
    const savedSet = new Set(savedRows.map((s) => s.listing_id));

    res.json({
      listings: rows.map((row) => mapListingRow(row, now, currentUser, savedSet)),
      totalMatches: rows.length,
      savedIds: [...savedSet],
      categoryCounts,
      meta: {
        categories: CATEGORIES,
        dealTypes: DEAL_TYPES,
        conditions: CONDITIONS,
        pickupSpots: PICKUP_SPOTS
      }
    });
  });

  router.get('/wishlist', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in with your college email to view your Wishlist.' });
    }

    const rows = db
      .prepare(
        `SELECT l.*
         FROM listings l
         JOIN saved s ON s.listing_id = l.id
         WHERE s.user_id = ? AND l.status IN ('active', 'sold')
         ORDER BY s.created_at DESC, l.id DESC`
      )
      .all(user.id);

    const now = nowFn();
    const savedSet = new Set(rows.map((r) => r.id));
    return res.json({
      listings: rows.map((row) => mapListingRow(row, now, user, savedSet)),
      savedIds: [...savedSet]
    });
  });

  router.get('/:id', (req, res) => {
    const currentUser = getSessionUserFromReq(db, req, nowFn);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const row = db
      .prepare("SELECT * FROM listings WHERE id = ? AND status IN ('active', 'sold')")
      .get(id);
    if (!row) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    const similarRows = db
      .prepare(
        "SELECT * FROM listings WHERE status = 'active' AND category = ? AND id != ? ORDER BY created_at DESC LIMIT 3"
      )
      .all(row.category, id);

    const now = nowFn();
    const savedSet = new Set();
    if (currentUser) {
      const savedRows = db.prepare('SELECT listing_id FROM saved WHERE user_id = ?').all(currentUser.id);
      for (const s of savedRows) savedSet.add(s.listing_id);
    }

    res.json({
      listing: mapListingRow(row, now, currentUser, savedSet),
      similar: similarRows.map((s) => mapListingRow(s, now, currentUser, savedSet))
    });
  });

  router.post('/', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in with your college email to list an item.' });
    }

    if (!postLimiter(String(user.id))) {
      return res.status(429).json({ error: 'You are posting too quickly. Please wait a few minutes.' });
    }

    const { count } = db
      .prepare("SELECT COUNT(*) AS count FROM listings WHERE user_id = ? AND status = 'active'")
      .get(user.id);
    if (count >= MAX_ACTIVE_LISTINGS_PER_USER) {
      return res.status(400).json({ error: 'You can have at most 50 active listings at once.' });
    }

    const validated = validateListingPayload(db, user, req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const d = validated.data;
    const now = nowFn();
    const sellerColor = SELLER_COLORS[user.id % SELLER_COLORS.length];

    const result = db
      .prepare(
        `INSERT INTO listings (
          user_id, seller_name, seller_color, title, description, category, deal_type,
          price, original_price, condition, course_code, pickup_spot, photo_url, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(
        user.id,
        user.name,
        sellerColor,
        d.title,
        d.description,
        d.category,
        d.dealType,
        d.price,
        d.originalPrice,
        d.condition,
        d.courseCode,
        d.pickupSpot,
        d.photoUrl,
        now
      );

    const created = db.prepare('SELECT * FROM listings WHERE id = ?').get(result.lastInsertRowid);

    createNotification(db, {
      userId: user.id,
      type: 'listing_activity',
      title: 'Listing published',
      body: `"${d.title}" is now live on CampusSwap Browse.`,
      link: `/browse?q=${encodeURIComponent(d.title)}`,
      listingId: created.id,
      now
    });

    return res.status(201).json({
      ok: true,
      listing: mapListingRow(created, now, user)
    });
  });

  router.patch('/:id', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in first.' });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const existing = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);
    if (!existing || existing.user_id !== user.id) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    const validated = validateListingPayload(db, user, req.body, existing);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const d = validated.data;
    const now = nowFn();
    const soldAt = d.status === 'sold' ? existing.sold_at || now : null;
    db.prepare(
      `UPDATE listings
       SET title = ?, description = ?, category = ?, deal_type = ?,
           price = ?, original_price = ?, condition = ?, course_code = ?,
           pickup_spot = ?, photo_url = ?, status = ?, sold_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      d.title,
      d.description,
      d.category,
      d.dealType,
      d.price,
      d.originalPrice,
      d.condition,
      d.courseCode,
      d.pickupSpot,
      d.photoUrl,
      d.status,
      soldAt,
      id,
      user.id
    );

    const updated = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);

    if (d.status === 'sold' && existing.status !== 'sold') {
      createNotification(db, {
        userId: user.id,
        type: 'listing_activity',
        title: 'Listing marked as Sold Out',
        body: `"${d.title}" was marked as Sold Out on CampusSwap.`,
        link: `/browse?q=${encodeURIComponent(d.title)}`,
        listingId: id,
        now
      });
    }

    return res.json({
      ok: true,
      listing: mapListingRow(updated, now, user)
    });
  });

  router.patch('/:id/status', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in first.' });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const existing = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    if (existing.user_id !== user.id && !user.isAdmin) {
      return res.status(403).json({ error: 'Only the listing owner or an admin can change the status.' });
    }

    if ((existing.status === 'removed' || existing.status === 'hidden') && !user.isAdmin) {
      return res.status(403).json({ error: 'This listing is under moderator review and cannot be relisted.' });
    }

    const nextStatus = normalizeListingStatus(req.body?.status);
    if (!nextStatus) {
      return res.status(400).json({ error: 'Status must be Available or Sold.' });
    }

    const now = nowFn();
    const soldAt = nextStatus === 'sold' ? existing.sold_at || now : null;
    db.prepare('UPDATE listings SET status = ?, sold_at = ? WHERE id = ?').run(nextStatus, soldAt, id);

    const updated = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);

    if (existing.user_id && nextStatus !== existing.status) {
      const label = getStatusLabel(nextStatus);
      createNotification(db, {
        userId: existing.user_id,
        type: 'listing_activity',
        title: `Listing marked ${label}`,
        body: `"${existing.title}" is now marked ${label}.`,
        link: `/browse?q=${encodeURIComponent(existing.title)}`,
        listingId: id,
        now
      });
    }

    return res.json({
      ok: true,
      listing: mapListingRow(updated, now, user)
    });
  });

  router.delete('/:id', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in first.' });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const existing = db.prepare('SELECT id, user_id FROM listings WHERE id = ?').get(id);
    if (!existing || existing.user_id !== user.id) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    db.prepare('DELETE FROM listings WHERE id = ? AND user_id = ?').run(id, user.id);
    return res.json({ ok: true });
  });

  router.post('/:id/save', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in to save listings.' });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    const listing = db
      .prepare("SELECT id, user_id, title, status FROM listings WHERE id = ? AND status IN ('active', 'sold')")
      .get(id);
    if (!listing) {
      return res.status(404).json({ error: 'Listing not found.' });
    }

    const existing = db
      .prepare('SELECT 1 FROM saved WHERE user_id = ? AND listing_id = ?')
      .get(user.id, id);

    if (existing) {
      db.prepare('DELETE FROM saved WHERE user_id = ? AND listing_id = ?').run(user.id, id);
      return res.json({ ok: true, saved: false });
    }

    const now = nowFn();
    db.prepare('INSERT OR IGNORE INTO saved (user_id, listing_id, created_at) VALUES (?, ?, ?)').run(user.id, id, now);

    if (listing.user_id && listing.user_id !== user.id) {
      const alreadyNotified = db
        .prepare(
          "SELECT id FROM notifications WHERE user_id = ? AND listing_id = ? AND type = 'listing_saved' AND title = ?"
        )
        .get(listing.user_id, id, `${user.name} saved your listing`);
      if (!alreadyNotified) {
        createNotification(db, {
          userId: listing.user_id,
          type: 'listing_saved',
          title: `${user.name} saved your listing`,
          body: listing.title,
          link: `/browse?q=${encodeURIComponent(listing.title)}`,
          listingId: listing.id,
          now
        });
      }
    }

    return res.json({ ok: true, saved: true });
  });

  router.delete('/:id/save', (req, res) => {
    const user = getSessionUserFromReq(db, req, nowFn);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in to update your Wishlist.' });
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid listing ID.' });
    }

    db.prepare('DELETE FROM saved WHERE user_id = ? AND listing_id = ?').run(user.id, id);
    return res.json({ ok: true, saved: false });
  });

  return router;
}

module.exports = { createListingsRouter, mapListingRow };
