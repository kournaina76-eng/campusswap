const express = require('express');
const { getSessionUserFromReq, requireCsrfProtection } = require('./auth');
const { mapListingRow } = require('./listings');

function sanitizePlainText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function maskCollegeEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function formatProfileRow(userRow, isOwner, listingCount) {
  const domain = String(userRow.email || '').split('@')[1] || 'jainuniversity.ac.in';
  return {
    id: userRow.id,
    name: userRow.name,
    email: isOwner ? userRow.email : maskCollegeEmail(userRow.email),
    isMaskedEmail: !isOwner,
    isVerified: true,
    verifiedDomain: `@${domain}`,
    bio: userRow.bio || '',
    course: userRow.course || '',
    avatarUrl: userRow.avatar_url || '',
    avatarColor: userRow.avatar_color || '#2a3fe0',
    joinedAt: userRow.created_at,
    isOwner,
    listingCount
  };
}

function createProfilesRouter(db, options = {}) {
  const router = express.Router();
  const nowFn = options.now || (() => Date.now());

  router.use(requireCsrfProtection);

  function buildProfileResponse(targetUserId, viewer) {
    const userRow = db
      .prepare(
        `SELECT id, email, name, bio, course, avatar_url, avatar_color, created_at
         FROM users
         WHERE id = ? AND is_banned = 0`
      )
      .get(targetUserId);

    if (!userRow) return null;

    const isOwner = Boolean(viewer && viewer.id === userRow.id);
    const statusClause = "status IN ('active', 'sold')";
    const listingRows = db
      .prepare(
        `SELECT * FROM listings
         WHERE user_id = ? AND ${statusClause}
         ORDER BY created_at DESC, id DESC`
      )
      .all(userRow.id);

    const now = nowFn();
    const savedSet = new Set();
    if (viewer) {
      const savedRows = db.prepare('SELECT listing_id FROM saved WHERE user_id = ?').all(viewer.id);
      for (const s of savedRows) savedSet.add(s.listing_id);
    }
    const listings = listingRows.map((row) => mapListingRow(row, now, viewer, savedSet));
    return {
      profile: formatProfileRow(userRow, isOwner, listings.length),
      listings
    };
  }

  function updateOwnProfile(req, res) {
    const viewer = getSessionUserFromReq(db, req, nowFn);
    if (!viewer) {
      return res.status(401).json({ error: 'Please sign in with your college email to edit your profile.' });
    }

    if (req.params.id && req.params.id !== 'me') {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'Invalid profile ID.' });
      }
      if (targetId !== viewer.id) {
        return res.status(403).json({ error: 'You can only edit your own profile.' });
      }
    }

    const current = db
      .prepare('SELECT id, avatar_url FROM users WHERE id = ? AND is_banned = 0')
      .get(viewer.id);
    if (!current) {
      return res.status(404).json({ error: 'Profile not found.' });
    }

    const name = sanitizePlainText(req.body?.name, 61);
    if (name.length < 2 || name.length > 60) {
      return res.status(400).json({ error: 'Please enter your name (2 to 60 characters).' });
    }

    const rawCourse = typeof req.body?.course === 'string' ? req.body.course.trim() : '';
    if (rawCourse.length > 80) {
      return res.status(400).json({ error: 'Course information can be up to 80 characters.' });
    }
    const course = sanitizePlainText(rawCourse, 80);

    const rawBio = typeof req.body?.bio === 'string' ? req.body.bio.trim() : '';
    if (rawBio.length > 300) {
      return res.status(400).json({ error: 'Bio can be up to 300 characters.' });
    }
    const bio = sanitizePlainText(rawBio, 300);

    let avatarUrl = '';
    if (typeof req.body?.avatarUrl === 'string' && req.body.avatarUrl.trim()) {
      const candidate = req.body.avatarUrl.trim();
      if (candidate === current.avatar_url) {
        avatarUrl = candidate;
      } else {
        const match = candidate.match(/^\/uploads\/([a-f0-9]{32}\.(?:jpg|png|webp))$/);
        if (!match) {
          return res.status(400).json({ error: 'Invalid profile picture reference. Please upload again.' });
        }
        const uploadRow = db
          .prepare('SELECT id FROM uploads WHERE filename = ? AND user_id = ?')
          .get(match[1], viewer.id);
        if (!uploadRow) {
          return res.status(400).json({ error: 'You can only use profile pictures you uploaded yourself.' });
        }
        avatarUrl = candidate;
      }
    }

    db.prepare(
      `UPDATE users
       SET name = ?, course = ?, bio = ?, avatar_url = ?
       WHERE id = ?`
    ).run(name, course, bio, avatarUrl, viewer.id);

    // Keep seller display name in sync on the student's listings
    db.prepare('UPDATE listings SET seller_name = ? WHERE user_id = ?').run(name, viewer.id);

    const updatedViewer = { ...viewer, name };
    const result = buildProfileResponse(viewer.id, updatedViewer);
    return res.json({ ok: true, ...result });
  }

  router.get('/me', (req, res) => {
    const viewer = getSessionUserFromReq(db, req, nowFn);
    if (!viewer) {
      return res.status(401).json({ error: 'Please sign in to view your profile.' });
    }
    const result = buildProfileResponse(viewer.id, viewer);
    if (!result) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json(result);
  });

  router.get('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid profile ID.' });
    }

    const viewer = getSessionUserFromReq(db, req, nowFn);
    const result = buildProfileResponse(id, viewer);
    if (!result) {
      return res.status(404).json({ error: 'Student profile not found.' });
    }
    return res.json(result);
  });

  router.patch('/me', updateOwnProfile);
  router.patch('/:id', updateOwnProfile);

  return router;
}

module.exports = {
  createProfilesRouter,
  maskCollegeEmail
};
