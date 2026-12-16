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

  const db = createDatabase(':memory:');
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusswap-admin-uploads-'));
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
  const reqRes = await fetch(`${srv.baseUrl}/api/auth/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
    body: JSON.stringify({ name, email })
  });
  if (!reqRes.ok) {
    return { status: reqRes.status, data: await reqRes.json() };
  }
  const code = srv.getLastCode();
  const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
    body: JSON.stringify({ email, code })
  });
  const data = await verifyRes.json();
  const cookie = verifyRes.headers.get('set-cookie')?.split(';')[0] || '';
  return { status: verifyRes.status, cookie, user: data.user, data };
}

test('GET /admin serves page and blocks unauthenticated and non-admin requests to admin APIs', async () => {
  const srv = await startTestServer();
  try {
    const pageRes = await fetch(`${srv.baseUrl}/admin`);
    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get('cache-control'), 'no-store');
    assert.match(await pageRes.text(), /Admin &amp; Safety Dashboard/);

    // Unauthenticated requests -> 401
    const unauthStats = await fetch(`${srv.baseUrl}/api/admin/stats`);
    assert.equal(unauthStats.status, 401);

    const unauthReport = await fetch(`${srv.baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ targetType: 'listing', listingId: 1, reason: 'Scam' })
    });
    assert.equal(unauthReport.status, 401);

    // Regular student -> 403 on all admin routes
    const regular = await signInUser(srv, 'Diya', 'diya@jainuniversity.ac.in');
    assert.equal(regular.user.isAdmin, false);

    const adminEndpoints = [
      { method: 'GET', url: '/api/admin/stats' },
      { method: 'GET', url: '/api/admin/reports' },
      { method: 'GET', url: '/api/admin/users' },
      { method: 'GET', url: '/api/admin/listings' },
      { method: 'PATCH', url: '/api/admin/reports/1', body: { status: 'Reviewed' } },
      { method: 'POST', url: '/api/admin/listings/1/remove' },
      { method: 'POST', url: '/api/admin/users/1/suspend' }
    ];

    for (const ep of adminEndpoints) {
      const res = await fetch(`${srv.baseUrl}${ep.url}`, {
        method: ep.method,
        headers: {
          Cookie: regular.cookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusSwap'
        },
        body: ep.body ? JSON.stringify(ep.body) : undefined
      });
      assert.equal(res.status, 403, `Expected 403 for ${ep.method} ${ep.url}`);
    }
  } finally {
    await srv.close();
  }
});

test('students can report listings and users, 3 reports auto-hide, and admins moderate safely', async () => {
  const srv = await startTestServer();
  try {
    const admin = await signInUser(srv, 'Moderator', 'admin@jainuniversity.ac.in');
    assert.equal(admin.user.isAdmin, true);

    const seller = await signInUser(srv, 'Vikram', 'vikram.seller@jainuniversity.ac.in');
    const r1 = await signInUser(srv, 'Student1', 's1@jainuniversity.ac.in');
    const r2 = await signInUser(srv, 'Student2', 's2@jainuniversity.ac.in');
    const r3 = await signInUser(srv, 'Student3', 's3@jainuniversity.ac.in');

    // Seller creates a suspicious listing
    const createRes = await fetch(`${srv.baseUrl}/api/listings`, {
      method: 'POST',
      headers: {
        Cookie: seller.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        title: 'Leaked Exam PDF Pack',
        description: 'Pay UPI advance before delivery.',
        category: 'Notes',
        dealType: 'Sell',
        price: 299,
        condition: 'New',
        pickupSpot: 'Main library'
      })
    });
    assert.equal(createRes.status, 201);
    const { listing } = await createRes.json();

    // Seller cannot report their own listing or self
    const selfReport = await fetch(`${srv.baseUrl}/api/reports`, {
      method: 'POST',
      headers: {
        Cookie: seller.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        targetType: 'listing',
        listingId: listing.id,
        reason: 'Other'
      })
    });
    assert.equal(selfReport.status, 400);

    // 3 students report the listing -> auto-hides on 3rd report
    for (const [idx, reporter] of [r1, r2, r3].entries()) {
      const repRes = await fetch(`${srv.baseUrl}/api/reports`, {
        method: 'POST',
        headers: {
          Cookie: reporter.cookie,
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusSwap'
        },
        body: JSON.stringify({
          targetType: 'listing',
          listingId: listing.id,
          reason: 'Scam or advance payment request',
          details: `Report #${idx + 1}`
        })
      });
      assert.equal(repRes.status, 201);
      const repData = await repRes.json();
      assert.equal(repData.autoHidden, idx === 2);
    }

    // Duplicate Pending report by same student is rejected
    const dupRep = await fetch(`${srv.baseUrl}/api/reports`, {
      method: 'POST',
      headers: {
        Cookie: r1.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        targetType: 'listing',
        listingId: listing.id,
        reason: 'Other'
      })
    });
    assert.equal(dupRep.status, 400);

    // Hidden listing no longer appears in public Browse API
    const browseCheck = await (
      await fetch(`${srv.baseUrl}/api/listings?q=Leaked`)
    ).json();
    assert.equal(browseCheck.listings.length, 0);

    // Student1 also reports the seller directly as a user
    const userReportRes = await fetch(`${srv.baseUrl}/api/reports`, {
      method: 'POST',
      headers: {
        Cookie: r1.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({
        targetType: 'user',
        reportedUserId: seller.user.id,
        reason: 'Harassment or spam',
        details: 'Asked for advance payment in chat.'
      })
    });
    assert.equal(userReportRes.status, 201);
    const { reportId: userReportId } = await userReportRes.json();

    // Admin views stats and reports
    const statsData = await (
      await fetch(`${srv.baseUrl}/api/admin/stats`, { headers: { Cookie: admin.cookie } })
    ).json();
    assert.equal(statsData.stats.listingsHidden, 1);
    assert.equal(statsData.stats.reportsPending, 4);

    const reportsData = await (
      await fetch(`${srv.baseUrl}/api/admin/reports?status=Pending`, {
        headers: { Cookie: admin.cookie }
      })
    ).json();
    assert.equal(reportsData.reports.length, 4);

    // Admin transitions user report to Reviewed
    const reviewRes = await fetch(`${srv.baseUrl}/api/admin/reports/${userReportId}`, {
      method: 'PATCH',
      headers: {
        Cookie: admin.cookie,
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ status: 'Reviewed', adminNote: 'Checking chat logs' })
    });
    assert.equal(reviewRes.status, 200);
    assert.equal((await reviewRes.json()).report.status, 'Reviewed');

    // Admin removes the listing -> resolves listing reports
    const removeRes = await fetch(`${srv.baseUrl}/api/admin/listings/${listing.id}/remove`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(removeRes.status, 200);

    // Admin suspends seller -> deletes seller's session and blocks login
    const suspendRes = await fetch(`${srv.baseUrl}/api/admin/users/${seller.user.id}/suspend`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'X-Requested-With': 'CampusSwap' }
    });
    assert.equal(suspendRes.status, 200);

    const sellerMe = await (
      await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: seller.cookie } })
    ).json();
    assert.equal(sellerMe.user, null);

    const suspendedLogin = await signInUser(srv, 'Vikram', 'vikram.seller@jainuniversity.ac.in');
    assert.equal(suspendedLogin.status, 403);

    // Stats reflect removal, suspension, and resolution
    const finalStats = await (
      await fetch(`${srv.baseUrl}/api/admin/stats`, { headers: { Cookie: admin.cookie } })
    ).json();
    assert.equal(finalStats.stats.usersSuspended, 1);
    assert.equal(finalStats.stats.listingsRemoved, 1);
    assert.equal(finalStats.stats.reportsResolved, 4);
    assert.equal(finalStats.stats.reportsPending, 0);
  } finally {
    await srv.close();
  }
});
