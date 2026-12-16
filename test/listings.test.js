const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase, CATEGORIES } = require('../db');
const { createApp } = require('../server');
const { createEmailSender } = require('../email');

async function startTestServer() {
  const db = createDatabase(':memory:');
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-uploads-'));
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
  const cookie = verifyRes.headers.get('set-cookie').split(';')[0];
  return cookie;
}

test('GET /browse serves the Browse page HTML and homepage still serves', async () => {
  const srv = await startTestServer();
  try {
    const homeRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /Swap the stuff your course/);

    const browseRes = await fetch(`${srv.baseUrl}/browse`);
    assert.equal(browseRes.status, 200);
    const browseHtml = await browseRes.text();
    assert.match(browseHtml, /Browse campus materials/);
    assert.match(browseHtml, /Fresh on campus/);
    assert.match(browseHtml, /data-cond="New"/);
    assert.match(browseHtml, /data-cond="Like New"/);
    assert.match(browseHtml, /data-cond="Good"/);
    assert.match(browseHtml, /data-cond="Fair"/);
    assert.match(browseHtml, /Oldest first/);
    assert.match(browseHtml, /Price: Lowest to Highest/);
    assert.match(browseHtml, /Price: Highest to Lowest/);
    assert.match(browseHtml, /Clear all filters/);
  } finally {
    await srv.close();
  }
});

test('GET /api/listings returns seeded listings across all 6 categories and supports search/filters', async () => {
  const srv = await startTestServer();
  try {
    const allRes = await fetch(`${srv.baseUrl}/api/listings`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.equal(allData.listings.length, 10);
    assert.deepEqual(allData.meta.categories, CATEGORIES);

    // Search by title
    const titleRes = await fetch(`${srv.baseUrl}/api/listings?q=Grewal`);
    const titleData = await titleRes.json();
    assert.equal(titleData.listings.length, 1);
    assert.match(titleData.listings[0].title, /Grewal/);

    // Search by course code
    const codeRes = await fetch(`${srv.baseUrl}/api/listings?q=24CSE201`);
    const codeData = await codeRes.json();
    assert.equal(codeData.listings.length, 1);
    assert.equal(codeData.listings[0].code, '24CSE201');

    // Search by description
    const descRes = await fetch(`${srv.baseUrl}/api/listings?q=spiral`);
    const descData = await descRes.json();
    assert.equal(descData.listings.length, 1);
    assert.equal(descData.listings[0].cat, 'Notes');

    // Escapes SQL LIKE wildcards safely
    const wildRes = await fetch(`${srv.baseUrl}/api/listings?q=%25`);
    const wildData = await wildRes.json();
    assert.equal(wildData.listings.length, 0);

    // Filter by category, deal type, condition, maxPrice, and pickup spot
    const catRes = await fetch(`${srv.baseUrl}/api/listings?category=Calculators`);
    const catData = await catRes.json();
    assert.equal(catData.listings.length, 1);
    assert.equal(catData.listings[0].cat, 'Calculators');

    const dealRes = await fetch(`${srv.baseUrl}/api/listings?deal=Swap`);
    const dealData = await dealRes.json();
    assert.equal(dealData.listings.length, 2);
    assert.ok(dealData.listings.every((item) => item.deal === 'Swap'));

    const freeRes = await fetch(`${srv.baseUrl}/api/listings?deal=Free`);
    const freeData = await freeRes.json();
    assert.equal(freeData.listings.length, 2);
    assert.ok(freeData.listings.every((item) => item.deal === 'Free'));

    for (const cond of ['New', 'Like New', 'Good', 'Fair']) {
      const condRes = await fetch(`${srv.baseUrl}/api/listings?condition=${encodeURIComponent(cond)}`);
      const condData = await condRes.json();
      assert.ok(condData.listings.length >= 1, `Expected listings for condition ${cond}`);
      assert.ok(condData.listings.every((item) => item.condition === cond));
    }

    const priceRes = await fetch(`${srv.baseUrl}/api/listings?deal=Sell&maxPrice=350`);
    const priceData = await priceRes.json();
    assert.ok(priceData.listings.length >= 2);
    assert.ok(priceData.listings.every((item) => item.price <= 350));

    const spotRes = await fetch(`${srv.baseUrl}/api/listings?spot=Workshop%20shed`);
    const spotData = await spotRes.json();
    assert.equal(spotData.listings.length, 1);
    assert.equal(spotData.listings[0].spot, 'Workshop shed');

    // Price sorting: Lowest to Highest & Highest to Lowest (for Sell items)
    const ascRes = await fetch(`${srv.baseUrl}/api/listings?deal=Sell&sort=price-asc`);
    const ascData = await ascRes.json();
    for (let i = 1; i < ascData.listings.length; i++) {
      assert.ok(ascData.listings[i - 1].price <= ascData.listings[i].price);
    }

    const priceDescRes = await fetch(`${srv.baseUrl}/api/listings?deal=Sell&sort=price-desc`);
    const priceDescData = await priceDescRes.json();
    for (let i = 1; i < priceDescData.listings.length; i++) {
      assert.ok(priceDescData.listings[i - 1].price >= priceDescData.listings[i].price);
    }

    // Date sorting: Newest vs Oldest
    const newestRes = await fetch(`${srv.baseUrl}/api/listings?sort=newest`);
    const newestData = await newestRes.json();
    const oldestRes = await fetch(`${srv.baseUrl}/api/listings?sort=oldest`);
    const oldestData = await oldestRes.json();
    assert.equal(newestData.listings[0].id, oldestData.listings[oldestData.listings.length - 1].id);
    assert.ok(oldestData.listings[0].createdAt <= oldestData.listings[oldestData.listings.length - 1].createdAt);

    // Combined search + category + deal + condition + sort + categoryCounts
    const combinedRes = await fetch(
      `${srv.baseUrl}/api/listings?q=24&category=Textbooks&deal=Sell&condition=Good&sort=price-asc`
    );
    const combinedData = await combinedRes.json();
    assert.equal(combinedData.totalMatches, combinedData.listings.length);
    assert.equal(combinedData.listings.length, 2);
    assert.equal(combinedData.listings[0].price, 350);
    assert.equal(combinedData.listings[1].price, 380);
    assert.ok(combinedData.categoryCounts.Textbooks >= 2);
  } finally {
    await srv.close();
  }
});

test('GET /api/listings/:id returns item details, similar items, and photo asset loads', async () => {
  const srv = await startTestServer();
  try {
    const detailRes = await fetch(`${srv.baseUrl}/api/listings/1`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.listing.id, 1);
    assert.ok(detail.similar.length >= 1);
    assert.ok(detail.listing.img.startsWith('/images/'));

    const imgRes = await fetch(`${srv.baseUrl}${detail.listing.img}`);
    assert.equal(imgRes.status, 200);
    assert.match(imgRes.headers.get('content-type') || '', /svg/);
  } finally {
    await srv.close();
  }
});

test('requires sign-in to upload photos and create listings, checks magic bytes, and enforces ownership', async () => {
  const srv = await startTestServer();
  try {
    // Unauthenticated create & upload must fail with 401
    const unauthPost = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({
        title: 'Unauthorized book',
        category: 'Textbooks',
        dealType: 'Free',
        condition: 'Good',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(unauthPost.status, 401);

    const cookieA = await signInUser(srv, 'Aarav', 'aarav@jainuniversity.ac.in');
    const cookieB = await signInUser(srv, 'Diya', 'diya@jainuniversity.ac.in');

    // Fake image (HTML pretending to be JPEG) must be rejected by magic bytes check
    const fakeImgRes = await fetch(`${srv.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'Content-Type': 'image/jpeg',
        'X-Requested-With': 'CampusSwap'
      },
      body: Buffer.from('<html><script>alert(1)</script></html>')
    });
    assert.equal(fakeImgRes.status, 400);

    // Valid PNG upload
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
    ]);
    const uploadRes = await fetch(`${srv.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'Content-Type': 'image/png',
        'X-Requested-With': 'CampusSwap'
      },
      body: pngBytes
    });
    assert.equal(uploadRes.status, 201);
    const uploadData = await uploadRes.json();
    assert.match(uploadData.url, /^\/uploads\/[a-f0-9]{32}\.png$/);

    // Uploaded image is served with locked-down security headers
    const servedImg = await fetch(`${srv.baseUrl}${uploadData.url}`);
    assert.equal(servedImg.status, 200);
    assert.equal(servedImg.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(servedImg.headers.get('content-security-policy'), "default-src 'none'");

    // User B cannot attach User A's photo URL
    const stealPhotoRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: cookieB,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Stolen photo attempt',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 200,
        condition: 'Good',
        pickupSpot: 'Main library',
        photoUrl: uploadData.url
      })
    });
    assert.equal(stealPhotoRes.status, 400);

    // User A creates a listing with their uploaded photo
    const createRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Operating Systems Concepts, Silberschatz',
        description: 'Clean 10th edition with sticky notes.',
        category: 'Textbooks',
        dealType: 'Sell',
        price: 450,
        originalPrice: 990,
        condition: 'Good',
        courseCode: '24CSE302',
        pickupSpot: 'Main library',
        photoUrl: uploadData.url
      })
    });
    assert.equal(createRes.status, 201);
    const createdData = await createRes.json();
    assert.equal(createdData.listing.isOwner, true);
    assert.equal(createdData.listing.img, uploadData.url);
    const listingId = createdData.listing.id;

    // Listing appears on Browse (/api/listings)
    const browseRes = await fetch(`${srv.baseUrl}/api/listings?q=Silberschatz`, {
      headers: { Cookie: cookieB }
    });
    const browseData = await browseRes.json();
    assert.equal(browseData.listings.length, 1);
    assert.equal(browseData.listings[0].isOwner, false);

    // User B cannot edit or delete User A's listing
    const otherEdit = await fetch(`${srv.baseUrl}/api/listings/${listingId}`, {
      method: 'PATCH',
      headers: {
        Cookie: cookieB,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Hacked title',
        category: 'Textbooks',
        dealType: 'Free',
        condition: 'Good',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(otherEdit.status, 404);

    const otherDelete = await fetch(`${srv.baseUrl}/api/listings/${listingId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(otherDelete.status, 404);

    // User A can edit their own listing (e.g. switch to Swap)
    const ownEdit = await fetch(`${srv.baseUrl}/api/listings/${listingId}`, {
      method: 'PATCH',
      headers: {
        Cookie: cookieA,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Operating Systems Concepts, Silberschatz',
        description: 'Open to swapping for Computer Networks textbook.',
        category: 'Textbooks',
        dealType: 'Swap',
        condition: 'Good',
        courseCode: '24CSE302',
        pickupSpot: 'Block A lobby',
        photoUrl: uploadData.url
      })
    });
    assert.equal(ownEdit.status, 200);
    const ownEditData = await ownEdit.json();
    assert.equal(ownEditData.listing.deal, 'Swap');
    assert.equal(ownEditData.listing.spot, 'Block A lobby');

    // User A can delete their own listing
    const ownDelete = await fetch(`${srv.baseUrl}/api/listings/${listingId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieA, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(ownDelete.status, 200);

    const afterDelete = await fetch(`${srv.baseUrl}/api/listings?q=Silberschatz`);
    const afterDeleteData = await afterDelete.json();
    assert.equal(afterDeleteData.listings.length, 0);
  } finally {
    await srv.close();
  }
});
