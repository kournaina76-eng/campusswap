const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../db');
const { createApp } = require('../server');
const { createEmailSender } = require('../email');

async function startTestServer() {
  const prevAdmins = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'admin@jainuniversity.ac.in';

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-features-'));
  const dbPath = path.join(tempDir, 'campusswap.db');
  const uploadsDir = path.join(tempDir, 'uploads');
  const db = createDatabase(dbPath);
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
          db.close();
          fs.rmSync(tempDir, { recursive: true, force: true });
          if (prevAdmins === undefined) {
            delete process.env.ADMIN_EMAILS;
          } else {
            process.env.ADMIN_EMAILS = prevAdmins;
          }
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
  return verifyRes.headers.get('set-cookie').split(';')[0];
}

test('Serves Wishlist page and keeps Notes Marketplace and Recently Sold disabled', async () => {
  const srv = await startTestServer();
  try {
    const wishlistRes = await fetch(`${srv.baseUrl}/wishlist`);
    assert.equal(wishlistRes.status, 200);
    const wishlistHtml = await wishlistRes.text();
    assert.match(wishlistHtml, /My Wishlist/);
    assert.match(wishlistHtml, /private to your student account/);

    const browseRes = await fetch(`${srv.baseUrl}/browse`);
    assert.equal(browseRes.status, 200);
    const browseHtml = await browseRes.text();
    assert.match(browseHtml, /href="\/wishlist"/);
    assert.doesNotMatch(browseHtml, /Recently Sold Items/);
    assert.doesNotMatch(browseHtml, /href="\/notes"/);

    const notesRes = await fetch(`${srv.baseUrl}/notes`);
    assert.equal(notesRes.status, 404);

    const notesApiRes = await fetch(`${srv.baseUrl}/api/notes`);
    assert.equal(notesApiRes.status, 404);
  } finally {
    await srv.close();
  }
});

test('Wishlist / Favorites requires login, supports save/remove, and stays private per student account', async () => {
  const srv = await startTestServer();
  try {
    const listingsRes = await fetch(`${srv.baseUrl}/api/listings`);
    const listingsData = await listingsRes.json();
    const firstId = listingsData.listings[0].id;
    const secondId = listingsData.listings[1].id;

    // Unauthenticated wishlist and save requests are rejected
    const anonWish = await fetch(`${srv.baseUrl}/api/listings/wishlist`);
    assert.equal(anonWish.status, 401);

    const anonSave = await fetch(`${srv.baseUrl}/api/listings/${firstId}/save`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(anonSave.status, 401);

    const studentA = await signInUser(srv, 'Asha Student', 'asha.w@jainuniversity.ac.in');
    const studentB = await signInUser(srv, 'Rohan Student', 'rohan.w@jainuniversity.ac.in');

    // Student A saves firstId and secondId
    const saveA1 = await fetch(`${srv.baseUrl}/api/listings/${firstId}/save`, {
      method: 'POST',
      headers: { Cookie: studentA, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(saveA1.status, 200);
    assert.equal((await saveA1.json()).saved, true);

    const saveA2 = await fetch(`${srv.baseUrl}/api/listings/${secondId}/save`, {
      method: 'POST',
      headers: { Cookie: studentA, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(saveA2.status, 200);

    // Student B has an empty private wishlist until saving their own pick
    const wishBEmpty = await fetch(`${srv.baseUrl}/api/listings/wishlist`, {
      headers: { Cookie: studentB }
    });
    assert.equal(wishBEmpty.status, 200);
    assert.equal((await wishBEmpty.json()).listings.length, 0);

    const saveB1 = await fetch(`${srv.baseUrl}/api/listings/${secondId}/save`, {
      method: 'POST',
      headers: { Cookie: studentB, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(saveB1.status, 200);

    // Student A removes firstId from wishlist via DELETE, then logs out and signs back in
    const delA1 = await fetch(`${srv.baseUrl}/api/listings/${firstId}/save`, {
      method: 'DELETE',
      headers: { Cookie: studentA, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(delA1.status, 200);
    assert.equal((await delA1.json()).saved, false);

    // Check Browse API and Profile API return savedIds only for logged-in user
    const browseA = await fetch(`${srv.baseUrl}/api/listings`, {
      headers: { Cookie: studentA }
    });
    const browseAData = await browseA.json();
    assert.deepEqual(browseAData.savedIds, [secondId]);

    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: studentA, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(logoutRes.status, 200);

    // Re-login as Student A verifies Wishlist persists across sessions
    const studentARelogin = await signInUser(srv, 'Asha Student', 'asha.w@jainuniversity.ac.in');
    const wishA = await fetch(`${srv.baseUrl}/api/listings/wishlist`, {
      headers: { Cookie: studentARelogin }
    });
    const wishAData = await wishA.json();
    assert.deepEqual(
      wishAData.listings.map((i) => i.id),
      [secondId]
    );
    assert.equal(wishAData.listings[0].isSaved, true);

    // Removing again via DELETE is idempotent without duplicate errors
    const delMissing = await fetch(`${srv.baseUrl}/api/listings/${firstId}/save`, {
      method: 'DELETE',
      headers: { Cookie: studentARelogin, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(delMissing.status, 200);
  } finally {
    await srv.close();
  }
});

test('Sold Out Status hides messaging on sold listings and lets owners toggle back to Available', async () => {
  const srv = await startTestServer();
  try {
    const sellerCookie = await signInUser(srv, 'Seller Priya', 'priya.s@jainuniversity.ac.in');
    const buyerCookie = await signInUser(srv, 'Buyer Kabir', 'kabir.b@jainuniversity.ac.in');

    // Seller creates a listing
    const createRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Casio Scientific FX-991EX',
        description: 'Clean display, solar working.',
        category: 'Calculators',
        dealType: 'Sell',
        price: 600,
        condition: 'Like New',
        courseCode: 'MAT101',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(createRes.status, 201);
    const { listing } = await createRes.json();
    assert.equal(listing.statusLabel, 'Available');

    // Non-owner cannot mark listing Sold (403)
    const hijackRes = await fetch(`${srv.baseUrl}/api/listings/${listing.id}/status`, {
      method: 'PATCH',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ status: 'Sold' })
    });
    assert.equal(hijackRes.status, 403);

    // Buyer opens a thread while item is Available, then seller marks it Sold Out
    const preThreadRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(preThreadRes.status, 201);
    const preThreadId = (await preThreadRes.json()).thread.id;

    // Owner marks listing Sold
    const soldRes = await fetch(`${srv.baseUrl}/api/listings/${listing.id}/status`, {
      method: 'PATCH',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ status: 'Sold' })
    });
    assert.equal(soldRes.status, 200);
    const soldData = await soldRes.json();
    assert.equal(soldData.listing.status, 'sold');
    assert.equal(soldData.listing.statusLabel, 'Sold Out');

    // Existing chat thread can still be read, but new messages are blocked on Sold Out item
    const readSoldThread = await fetch(`${srv.baseUrl}/api/threads/${preThreadId}/messages`, {
      headers: { Cookie: buyerCookie }
    });
    assert.equal(readSoldThread.status, 200);

    const sendSoldMsg = await fetch(`${srv.baseUrl}/api/threads/${preThreadId}/messages`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Can I still reserve this?' })
    });
    assert.equal(sendSoldMsg.status, 400);

    // Listing stays visible in Browse with Sold Out label
    const browseRes = await fetch(`${srv.baseUrl}/api/listings`);
    const browseData = await browseRes.json();
    const foundSold = browseData.listings.find((l) => l.id === listing.id);
    assert.ok(foundSold);
    assert.equal(foundSold.statusLabel, 'Sold Out');

    // Second buyer cannot start a new thread on Sold Out listing
    const secondBuyerCookie = await signInUser(srv, 'Buyer Two', 'two.b@jainuniversity.ac.in');
    const chatBlockedRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: secondBuyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(chatBlockedRes.status, 400);

    // Owner marks listing Available again -> buyer can now message seller
    const availRes = await fetch(`${srv.baseUrl}/api/listings/${listing.id}/status`, {
      method: 'PATCH',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ status: 'Available' })
    });
    assert.equal(availRes.status, 200);
    const availData = await availRes.json();
    assert.equal(availData.listing.status, 'active');
    assert.equal(availData.listing.statusLabel, 'Available');

    const chatAllowedRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: secondBuyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(chatAllowedRes.status, 201);
  } finally {
    await srv.close();
  }
});
