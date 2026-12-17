const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../db');
const { createApp } = require('../server');
const { createEmailSender } = require('../email');

test('DATA_DIR stores SQLite database and uploaded photos persistently across restarts', async () => {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-datadir-'));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = tempDataDir;

  let lastCode = null;
  const makeEmailSender = () =>
    createEmailSender({
      env: {},
      onDevOtp: (info) => {
        lastCode = info.code;
      }
    });

  try {
    // First server boot: sign in, upload photo, create listing
    const db1 = createDatabase();
    const { app: app1 } = createApp({ db: db1, emailSender: makeEmailSender() });
    const srv1 = await new Promise((resolve) => {
      const s = app1.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url1 = `http://127.0.0.1:${srv1.address().port}`;

    await fetch(`${url1}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    const verifyRes = await fetch(`${url1}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ email: 'naina@jainuniversity.ac.in', code: lastCode })
    });
    const cookie = verifyRes.headers.get('set-cookie').split(';')[0];

    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ]);
    const upRes = await fetch(`${url1}/api/uploads`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'image/png', 'X-Requested-With': 'CampusSwap' },
      body: pngBytes
    });
    const { url: photoUrl } = await upRes.json();

    await fetch(`${url1}/api/listings`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({
        title: 'Persistent Physics Book',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 250,
        condition: 'Good',
        pickupSpot: 'Main library',
        photoUrl
      })
    });

    await new Promise((resolve) => srv1.close(resolve));
    db1.close();

    // Second server boot against same DATA_DIR: listing, session, and photo persist
    const db2 = createDatabase();
    const { app: app2 } = createApp({ db: db2, emailSender: makeEmailSender() });
    const srv2 = await new Promise((resolve) => {
      const s = app2.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url2 = `http://127.0.0.1:${srv2.address().port}`;

    const meRes = await fetch(`${url2}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal((await meRes.json()).user.email, 'naina@jainuniversity.ac.in');

    const listRes = await fetch(`${url2}/api/listings?q=Persistent%20Physics`);
    const listData = await listRes.json();
    assert.equal(listData.listings.length, 1);
    assert.equal(listData.listings[0].img, photoUrl);

    const imgRes = await fetch(`${url2}${photoUrl}`);
    assert.equal(imgRes.status, 200);

    await new Promise((resolve) => srv2.close(resolve));
    db2.close();
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});

test('API health check, malformed JSON handling, unknown API 404, and proxy HTTPS cookie flags work', async () => {
  const db = createDatabase(':memory:');
  let lastCode = null;
  const emailSender = createEmailSender({
    env: {},
    onDevOtp: (info) => {
      lastCode = info.code;
    }
  });
  const { app } = createApp({ db, emailSender });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const badJson = await fetch(`${baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: '{not-valid-json'
    });
    assert.equal(badJson.status, 400);

    const missingApi = await fetch(`${baseUrl}/api/nonexistent`);
    assert.equal(missingApi.status, 404);
    assert.match((await missingApi.json()).error, /not found/i);

    // Behind HTTPS proxy -> sets __Host-cs_session with Secure flag
    await fetch(`${baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    const httpsVerify = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap',
        'X-Forwarded-Proto': 'https'
      },
      body: JSON.stringify({ email: 'naina@jainuniversity.ac.in', code: lastCode })
    });
    const setCookie = httpsVerify.headers.get('set-cookie') || '';
    assert.ok(setCookie.startsWith('__Host-cs_session='));
    assert.ok(setCookie.includes('Secure'));
    assert.ok(setCookie.includes('HttpOnly'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('supports cross-origin CORS, SameSite=None cookies, and cross-origin uploads for Cloudflare Pages', async () => {
  const prevOrigin = process.env.APP_ORIGIN;
  const prevCrossSite = process.env.CROSS_SITE_COOKIES;
  process.env.APP_ORIGIN = 'https://campusswap.pages.dev';
  process.env.CROSS_SITE_COOKIES = 'true';

  const db = createDatabase(':memory:');
  let lastCode = null;
  const emailSender = createEmailSender({
    env: {},
    onDevOtp: (info) => {
      lastCode = info.code;
    }
  });
  const { app } = createApp({ db, emailSender });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. CORS preflight for allowed Cloudflare Pages origin
    const preflight = await fetch(`${baseUrl}/api/auth/request`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://campusswap.pages.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, X-Requested-With'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://campusswap.pages.dev');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

    // 2. Reject writes from disallowed origin
    const badOrigin = await fetch(`${baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(badOrigin.status, 403);

    // 3. Allowed cross-origin sign-in issues SameSite=None; Secure; HttpOnly cookie
    const reqRes = await fetch(`${baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        Origin: 'https://campusswap.pages.dev',
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(reqRes.status, 200);
    assert.equal(reqRes.headers.get('access-control-allow-origin'), 'https://campusswap.pages.dev');

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        Origin: 'https://campusswap.pages.dev',
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap',
        'X-Forwarded-Proto': 'https'
      },
      body: JSON.stringify({ email: 'naina@jainuniversity.ac.in', code: lastCode })
    });
    assert.equal(verifyRes.status, 200);
    const setCookie = verifyRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('SameSite=None'));
    assert.ok(setCookie.includes('Secure'));
    assert.ok(setCookie.includes('HttpOnly'));

    // 4. Uploaded photos allow cross-origin <img> loading
    const cookie = setCookie.split(';')[0];
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ]);
    const upRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        Origin: 'https://campusswap.pages.dev',
        Cookie: cookie,
        'Content-Type': 'image/png',
        'X-Requested-With': 'CampusSwap'
      },
      body: pngBytes
    });
    assert.equal(upRes.status, 201);
    const { url: photoUrl } = await upRes.json();

    const imgRes = await fetch(`${baseUrl}${photoUrl}`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    if (prevOrigin === undefined) {
      delete process.env.APP_ORIGIN;
    } else {
      process.env.APP_ORIGIN = prevOrigin;
    }
    if (prevCrossSite === undefined) {
      delete process.env.CROSS_SITE_COOKIES;
    } else {
      process.env.CROSS_SITE_COOKIES = prevCrossSite;
    }
  }
});
