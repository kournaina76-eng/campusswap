const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../db');
const { createApp } = require('../server');
const { createEmailSender } = require('../email');

async function startTestServer() {
  const db = createDatabase(':memory:');
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-prof-uploads-'));
  let lastGenerated = null;
  const emailSender = createEmailSender({
    env: {},
    onDevOtp: (info) => {
      lastGenerated = info;
    }
  });
  const { app } = createApp({ db, uploadsDir, emailSender });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    getLastCode: () => lastGenerated?.code,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          fs.rmSync(uploadsDir, { recursive: true, force: true });
          resolve();
        })
      )
  };
}

async function signInUser(srv, name, email) {
  await fetch(`${srv.baseUrl}/api/auth/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
    body: JSON.stringify({ name, email })
  });
  const code = srv.getLastCode();
  const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
    body: JSON.stringify({ email, code })
  });
  const data = await verifyRes.json();
  const cookie = verifyRes.headers.get('set-cookie').split(';')[0];
  return { cookie, user: data.user };
}

test('GET /profile and /profile/:id serve the profile page, and unauthenticated private calls return 401', async () => {
  const srv = await startTestServer();
  try {
    const ownPage = await fetch(`${srv.baseUrl}/profile`);
    assert.equal(ownPage.status, 200);
    assert.equal(ownPage.headers.get('cache-control'), 'no-store');
    assert.match(await ownPage.text(), /Student Profile/);

    const pubPage = await fetch(`${srv.baseUrl}/profile/1`);
    assert.equal(pubPage.status, 200);

    const meRes = await fetch(`${srv.baseUrl}/api/profiles/me`);
    assert.equal(meRes.status, 401);

    const patchRes = await fetch(`${srv.baseUrl}/api/profiles/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ name: 'Anon', course: 'CSE', bio: 'Hi' })
    });
    assert.equal(patchRes.status, 401);
  } finally {
    await srv.close();
  }
});

test('students can edit their own profile with avatar, bio, and course, view others safely, and cannot edit others', async () => {
  const srv = await startTestServer();
  try {
    const studentA = await signInUser(srv, 'Aarav', 'aarav@jainuniversity.ac.in');
    const studentB = await signInUser(srv, 'Diya', 'diya@jainuniversity.ac.in');

    // Upload profile picture for Student A
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ]);
    const uploadRes = await fetch(`${srv.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        Cookie: studentA.cookie,
        'Content-Type': 'image/png',
        'X-Requested-With': 'CampusSwap'
      },
      body: pngBytes
    });
    assert.equal(uploadRes.status, 201);
    const { url: avatarUrl } = await uploadRes.json();

    // Student A creates a listing
    const createListing = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: studentA.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Algorithm Design Manual',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 500,
        condition: 'Good',
        courseCode: '24CSE301',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(createListing.status, 201);

    // Student A updates own profile
    const updateRes = await fetch(`${srv.baseUrl}/api/profiles/me`, {
      method: 'PATCH',
      headers: {
        Cookie: studentA.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        name: 'Aarav Sharma',
        course: 'B.Tech CSE · Sem 4',
        bio: 'Selling 3rd & 4th sem CSE textbooks near Main library.',
        avatarUrl
      })
    });
    assert.equal(updateRes.status, 200);
    const updatedData = await updateRes.json();
    assert.equal(updatedData.profile.name, 'Aarav Sharma');
    assert.equal(updatedData.profile.email, 'aarav@jainuniversity.ac.in');
    assert.equal(updatedData.profile.isMaskedEmail, false);
    assert.equal(updatedData.profile.isVerified, true);
    assert.equal(updatedData.profile.course, 'B.Tech CSE · Sem 4');
    assert.equal(updatedData.profile.avatarUrl, avatarUrl);
    assert.equal(updatedData.profile.isOwner, true);
    assert.equal(updatedData.listings.length, 1);
    assert.equal(updatedData.listings[0].seller, 'Aarav Sharma');
    assert.equal(updatedData.profile.password, undefined);
    assert.equal(updatedData.profile.isAdmin, undefined);

    // Student B views Student A's public profile -> email is masked, listings & info visible
    const publicRes = await fetch(`${srv.baseUrl}/api/profiles/${studentA.user.id}`, {
      headers: { Cookie: studentB.cookie }
    });
    assert.equal(publicRes.status, 200);
    const publicData = await publicRes.json();
    assert.equal(publicData.profile.isOwner, false);
    assert.equal(publicData.profile.name, 'Aarav Sharma');
    assert.equal(publicData.profile.isMaskedEmail, true);
    assert.equal(publicData.profile.email, 'a***v@jainuniversity.ac.in');
    assert.equal(publicData.profile.course, 'B.Tech CSE · Sem 4');
    assert.match(publicData.profile.bio, /Main library/);
    assert.equal(publicData.profile.avatarUrl, avatarUrl);
    assert.equal(publicData.listings.length, 1);

    // Student B cannot edit Student A's profile
    const forbiddenEdit = await fetch(`${srv.baseUrl}/api/profiles/${studentA.user.id}`, {
      method: 'PATCH',
      headers: {
        Cookie: studentB.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        name: 'Hijacked Name',
        course: 'Fake',
        bio: 'Hacked'
      })
    });
    assert.equal(forbiddenEdit.status, 403);

    // Student B cannot attach Student A's uploaded avatar to Student B's profile
    const stolenAvatar = await fetch(`${srv.baseUrl}/api/profiles/me`, {
      method: 'PATCH',
      headers: {
        Cookie: studentB.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        name: 'Diya',
        course: 'ECE',
        bio: 'Hello',
        avatarUrl
      })
    });
    assert.equal(stolenAvatar.status, 400);

    // Validation rejects overly long bio (>300 chars)
    const longBio = await fetch(`${srv.baseUrl}/api/profiles/me`, {
      method: 'PATCH',
      headers: {
        Cookie: studentB.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        name: 'Diya',
        course: 'ECE',
        bio: 'a'.repeat(301)
      })
    });
    assert.equal(longBio.status, 400);
  } finally {
    await srv.close();
  }
});
