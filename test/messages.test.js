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
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-msg-uploads-'));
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

test('GET /messages serves the inbox page and unauthenticated API calls return 401', async () => {
  const srv = await startTestServer();
  try {
    const pageRes = await fetch(`${srv.baseUrl}/messages`);
    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get('cache-control'), 'no-store');
    const html = await pageRes.text();
    assert.match(html, /Messages/);
    assert.match(html, /Conversations/);

    const browseRes = await fetch(`${srv.baseUrl}/browse`);
    assert.equal(browseRes.status, 200);
    assert.equal(browseRes.headers.get('cache-control'), 'no-store');
    const browseHtml = await browseRes.text();
    assert.doesNotMatch(browseHtml, /Coming in the next steps/i);

    const appJsRes = await fetch(`${srv.baseUrl}/app.js`);
    assert.equal(appJsRes.status, 200);
    assert.equal(appJsRes.headers.get('cache-control'), 'no-store');
    const appJs = await appJsRes.text();
    assert.doesNotMatch(appJs, /Private chat comes in a later step/i);
    assert.match(appJs, /startConversation/);
    assert.match(appJs, /\/api\/threads/);

    const listRes = await fetch(`${srv.baseUrl}/api/threads`);
    assert.equal(listRes.status, 401);

    const startRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ listingId: 1 })
    });
    assert.equal(startRes.status, 401);

    const readRes = await fetch(`${srv.baseUrl}/api/threads/1/messages`);
    assert.equal(readRes.status, 401);

    const sendRes = await fetch(`${srv.baseUrl}/api/threads/1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ body: 'Hello' })
    });
    assert.equal(sendRes.status, 401);
  } finally {
    await srv.close();
  }
});

test('two students can chat privately about a listing, with unread tracking, history, and strict privacy', async () => {
  const srv = await startTestServer();
  try {
    const sellerCookie = await signInUser(srv, 'Aarav', 'aarav@jainuniversity.ac.in');
    const buyerCookie = await signInUser(srv, 'Diya', 'diya@jainuniversity.ac.in');
    const intruderCookie = await signInUser(srv, 'Rohan', 'rohan@jainuniversity.ac.in');

    // Seller creates a listing
    const listingRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Computer Networks, Tanenbaum',
        description: '5th edition, crisp pages.',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 400,
        condition: 'Good',
        courseCode: '24CSE305',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(listingRes.status, 201);
    const { listing } = await listingRes.json();

    // Seller cannot message themselves
    const selfChatRes = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(selfChatRes.status, 400);

    // Buyer starts a conversation about Seller's listing
    const threadRes1 = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(threadRes1.status, 201);
    const threadData1 = await threadRes1.json();
    const threadId = threadData1.thread.id;
    assert.equal(threadData1.thread.listing.title, 'Computer Networks, Tanenbaum');
    assert.equal(threadData1.thread.otherUser.name, 'Aarav');

    // Reopening the same listing chat returns the same thread
    const threadRes2 = await fetch(`${srv.baseUrl}/api/threads`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ listingId: listing.id })
    });
    assert.equal(threadRes2.status, 200);
    const threadData2 = await threadRes2.json();
    assert.equal(threadData2.thread.id, threadId);

    // Empty message is rejected
    const emptyMsgRes = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: '   ' })
    });
    assert.equal(emptyMsgRes.status, 400);

    // Buyer sends message 1
    const msg1Res = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      method: 'POST',
      headers: {
        Cookie: buyerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Hi Aarav, is Tanenbaum still available?' })
    });
    assert.equal(msg1Res.status, 201);
    const msg1Data = await msg1Res.json();
    assert.equal(msg1Data.message.isMine, true);

    // Seller sees unreadCount=1 and latest message in inbox
    const sellerInboxRes = await fetch(`${srv.baseUrl}/api/threads`, {
      headers: { Cookie: sellerCookie }
    });
    const sellerInbox = await sellerInboxRes.json();
    assert.equal(sellerInbox.totalUnread, 1);
    assert.equal(sellerInbox.threads[0].unreadCount, 1);
    assert.equal(sellerInbox.threads[0].otherUser.name, 'Diya');
    assert.match(sellerInbox.threads[0].lastMessage.body, /still available/);

    // Seller opens thread -> marks read
    const sellerReadRes = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      headers: { Cookie: sellerCookie }
    });
    assert.equal(sellerReadRes.status, 200);
    const sellerReadData = await sellerReadRes.json();
    assert.equal(sellerReadData.messages.length, 1);
    assert.equal(sellerReadData.messages[0].isMine, false);

    const sellerInboxAfterRead = await (
      await fetch(`${srv.baseUrl}/api/threads`, { headers: { Cookie: sellerCookie } })
    ).json();
    assert.equal(sellerInboxAfterRead.totalUnread, 0);

    // Seller sends reply message 2
    const msg2Res = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      method: 'POST',
      headers: {
        Cookie: sellerCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Yes! Meet at Main library at 4 PM?' })
    });
    assert.equal(msg2Res.status, 201);

    // Buyer polls with ?after=msg1Id -> receives only new message 2
    const pollRes = await fetch(
      `${srv.baseUrl}/api/threads/${threadId}/messages?after=${msg1Data.message.id}`,
      { headers: { Cookie: buyerCookie } }
    );
    const pollData = await pollRes.json();
    assert.equal(pollData.messages.length, 1);
    assert.equal(pollData.messages[0].isMine, false);
    assert.match(pollData.messages[0].body, /Main library at 4 PM/);

    // Full conversation history is chronological
    const fullRes = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      headers: { Cookie: buyerCookie }
    });
    const fullData = await fullRes.json();
    assert.equal(fullData.messages.length, 2);
    assert.equal(fullData.messages[0].isMine, true);
    assert.equal(fullData.messages[1].isMine, false);

    // Intruder (3rd student) sees empty inbox and gets 404 on reading or sending
    const intruderInbox = await (
      await fetch(`${srv.baseUrl}/api/threads`, { headers: { Cookie: intruderCookie } })
    ).json();
    assert.equal(intruderInbox.threads.length, 0);

    const intruderRead = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      headers: { Cookie: intruderCookie }
    });
    assert.equal(intruderRead.status, 404);

    const intruderSend = await fetch(`${srv.baseUrl}/api/threads/${threadId}/messages`, {
      method: 'POST',
      headers: {
        Cookie: intruderCookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ body: 'Snooping!' })
    });
    assert.equal(intruderSend.status, 404);

    // Messages cannot be edited or deleted
    const editMsg = await fetch(
      `${srv.baseUrl}/api/threads/${threadId}/messages/${msg1Data.message.id}`,
      {
        method: 'PATCH',
        headers: {
          Cookie: buyerCookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusSwap'
        },
        body: JSON.stringify({ body: 'Edited' })
      }
    );
    assert.equal(editMsg.status, 403);

    const deleteMsg = await fetch(
      `${srv.baseUrl}/api/threads/${threadId}/messages/${msg1Data.message.id}`,
      {
        method: 'DELETE',
        headers: { Cookie: buyerCookie, 'X-Requested-With': 'CampusSwap' }
      }
    );
    assert.equal(deleteMsg.status, 403);
  } finally {
    await srv.close();
  }
});
