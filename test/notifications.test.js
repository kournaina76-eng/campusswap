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
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-notif-uploads-'));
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
  return verifyRes.headers.get('set-cookie').split(';')[0];
}

test('GET /notifications serves page, bell icon is on all pages, and unauthenticated API calls return 401', async () => {
  const srv = await startTestServer();
  try {
    for (const p of ['/', '/browse', '/messages', '/profile', '/notifications']) {
      const res = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const html = await res.text();
      assert.match(html, /id="notif-nav-link"/);
      assert.match(html, /id="notif-badge"/);
    }

    const listUnauth = await fetch(`${srv.baseUrl}/api/notifications`);
    assert.equal(listUnauth.status, 401);

    const readOneUnauth = await fetch(`${srv.baseUrl}/api/notifications/1/read`, {
      method: 'PATCH',
      headers: { 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(readOneUnauth.status, 401);

    const readAllUnauth = await fetch(`${srv.baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(readAllUnauth.status, 401);
  } finally {
    await srv.close();
  }
});

test('students receive message and listing activity notifications, can mark read, and cannot view others', async () => {
  const srv = await startTestServer();
  try {
    const sellerCookie = await signInUser(srv, 'Aarav', 'aarav@jainuniversity.ac.in');
    const buyerCookie = await signInUser(srv, 'Diya', 'diya@jainuniversity.ac.in');

    // 1. Seller publishes a listing -> receives listing_activity notification
    const createRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Digital Logic Design, Morris Mano',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 390,
        condition: 'Good',
        courseCode: '24ECE201',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(createRes.status, 201);
    const { listing } = await createRes.json();

    // 2. Buyer saves Seller's listing -> Seller receives listing_saved notification
    const saveRes = await fetch(`${srv.baseUrl}/api/listings/${listing.id}/save`, {
      method: 'POST',
      headers: { Cookie: buyerCookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(saveRes.status, 200);
    assert.equal((await saveRes.json()).saved, true);

    // 3. Buyer starts chat & sends message -> Seller gets listing_inquiry + message notifications
    const threadRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    const { thread } = await threadRes.json();

    const msgRes = await fetch(`${srv.baseUrl}/api/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Can I pick this up at 3 PM?' })
    });
    assert.equal(msgRes.status, 201);

    // Seller checks notifications
    const sellerNotifsRes = await fetch(`${srv.baseUrl}/api/notifications`, {
      headers: { Cookie: sellerCookie }
    });
    assert.equal(sellerNotifsRes.status, 200);
    const sellerNotifs = await sellerNotifsRes.json();
    assert.equal(sellerNotifs.unreadCount, 4);
    assert.equal(sellerNotifs.notifications.length, 4);

    const types = sellerNotifs.notifications.map((n) => n.type);
    assert.ok(types.includes('message'));
    assert.ok(types.includes('listing_inquiry'));
    assert.ok(types.includes('listing_saved'));
    assert.ok(types.includes('listing_activity'));

    // Buyer cannot see or mark Seller's notifications as read
    const sellerNotifId = sellerNotifs.notifications[0].id;
    const buyerInitialNotifs = await (
      await fetch(`${srv.baseUrl}/api/notifications`, { headers: { Cookie: buyerCookie } })
    ).json();
    assert.equal(buyerInitialNotifs.notifications.length, 0);

    const hijackRead = await fetch(`${srv.baseUrl}/api/notifications/${sellerNotifId}/read`, {
      method: 'PATCH',
      headers: { Cookie: buyerCookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(hijackRead.status, 404);

    // Seller marks one notification as read
    const readOneRes = await fetch(`${srv.baseUrl}/api/notifications/${sellerNotifId}/read`, {
      method: 'PATCH',
      headers: { Cookie: sellerCookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(readOneRes.status, 200);
    const readOneData = await readOneRes.json();
    assert.equal(readOneData.notification.isRead, true);
    assert.equal(readOneData.unreadCount, 3);

    // Unread filter returns only the 3 remaining unread items
    const unreadOnly = await (
      await fetch(`${srv.baseUrl}/api/notifications?filter=unread`, {
        headers: { Cookie: sellerCookie }
      })
    ).json();
    assert.equal(unreadOnly.notifications.length, 3);

    // Seller marks all as read
    const readAllRes = await fetch(`${srv.baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Cookie: sellerCookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(readAllRes.status, 200);
    assert.equal((await readAllRes.json()).unreadCount, 0);

    // Seller replies -> Buyer receives message notification
    const replyRes = await fetch(`${srv.baseUrl}/api/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Yes, 3 PM at Main library works!' })
    });
    assert.equal(replyRes.status, 201);

    const buyerNotifs = await (
      await fetch(`${srv.baseUrl}/api/notifications`, { headers: { Cookie: buyerCookie } })
    ).json();
    assert.equal(buyerNotifs.unreadCount, 1);
    assert.equal(buyerNotifs.notifications[0].type, 'message');
    assert.match(buyerNotifs.notifications[0].title, /New message from Aarav/);
  } finally {
    await srv.close();
  }
});
