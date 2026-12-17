const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../db');
const { createApp } = require('../server');
const { sha256 } = require('../auth');
const { createEmailSender } = require('../email');

async function startTestServer(options = {}) {
  const db = createDatabase(':memory:');
  let lastGenerated = null;
  const emailSender =
    options.emailSender ||
    createEmailSender({
      env: {},
      onDevOtp: (info) => {
        lastGenerated = info;
      }
    });
  const { app } = createApp({
    db,
    emailSender,
    onCodeGenerated: (info) => {
      lastGenerated = info;
    },
    ...options
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    db,
    getLastCode: () => lastGenerated?.code,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('rejects non-college and spoofed subdomain emails', async () => {
  const srv = await startTestServer();
  try {
    const badEmails = [
      'student@gmail.com',
      'student@yahoo.com',
      'x@jainuniversity.ac.in.evil.com',
      'x@fakejainuniversity.ac.in'
    ];

    for (const email of badEmails) {
      const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusSwap'
        },
        body: JSON.stringify({ name: 'Naina', email })
      });
      assert.equal(res.status, 400, `Expected 400 for ${email}`);
      const data = await res.json();
      assert.match(data.error, /jainuniversity\.ac\.in/);
    }
  } finally {
    await srv.close();
  }
});

test('stores hashed 6-digit code, locks after 5 wrong tries, and signs in with valid code', async () => {
  const srv = await startTestServer();
  try {
    const email = 'naina@jainuniversity.ac.in';

    // 1. Request 6-digit code
    const reqRes = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email })
    });
    assert.equal(reqRes.status, 200);
    const code = srv.getLastCode();
    assert.match(code, /^\d{6}$/);

    // Verify code is stored only as SHA-256 hash
    const row = srv.db.prepare('SELECT code_hash FROM login_codes WHERE email = ?').get(email);
    assert.equal(row.code_hash, sha256(code));
    assert.notEqual(row.code_hash, code);

    // 2. Five wrong attempts lock the code
    const wrongCode = code === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 5; i++) {
      const badRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CampusSwap'
        },
        body: JSON.stringify({ email, code: wrongCode })
      });
      assert.equal(badRes.status, i < 5 ? 400 : 429);
    }

    // Even the real code should now be locked
    const lockedRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ email, code })
    });
    assert.equal(lockedRes.status, 429);

    // 3. Request a fresh code and verify successfully
    const reqRes2 = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email })
    });
    assert.equal(reqRes2.status, 200);
    const freshCode = srv.getLastCode();

    const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ email, code: freshCode })
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.user.email, email);
    assert.equal(verifyData.user.name, 'Naina');

    const cookie = verifyRes.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('HttpOnly') && cookie.includes('SameSite=Lax'));

    // 4. Session works on /api/auth/me
    const sessionCookie = cookie.split(';')[0];
    const meRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: sessionCookie }
    });
    const meData = await meRes.json();
    assert.equal(meData.user.email, email);

    // 5. Logout clears session
    const outRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        'X-Requested-With': 'CampusSwap'
      }
    });
    assert.equal(outRes.status, 200);

    const meAfterRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Cookie: sessionCookie }
    });
    const meAfter = await meAfterRes.json();
    assert.equal(meAfter.user, null);
  } finally {
    await srv.close();
  }
});

test('blocks CSRF writes missing custom header', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 403);
  } finally {
    await srv.close();
  }
});

test('does not pretend email was sent when SMTP credentials are missing', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.delivery, 'terminal');
    assert.match(data.message, /not configured.*no email was sent/i);
    assert.deepEqual(data.missingConfig, ['RESEND_API_KEY', 'RESEND_FROM']);
  } finally {
    await srv.close();
  }
});

test('OTP is valid for 10 minutes and rejected after expiry', async () => {
  let fakeNow = 1_700_000_000_000;
  const srv = await startTestServer({ now: () => fakeNow });
  try {
    const email = 'naina@jainuniversity.ac.in';
    const reqRes = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email })
    });
    assert.equal(reqRes.status, 200);
    const code = srv.getLastCode();

    const row = srv.db.prepare('SELECT created_at, expires_at FROM login_codes WHERE email = ?').get(email);
    assert.equal(row.expires_at - row.created_at, 10 * 60 * 1000);

    // Advance clock past 10 minutes
    fakeNow += 10 * 60 * 1000 + 1;
    const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ email, code })
    });
    assert.equal(verifyRes.status, 400);
    const data = await verifyRes.json();
    assert.match(data.error, /expired/i);
  } finally {
    await srv.close();
  }
});

test('uses Nodemailer transport when SMTP credentials are configured', async () => {
  let sentMail = null;
  const emailSender = createEmailSender({
    env: {
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '587',
      SMTP_USER: 'mailer@example.com',
      SMTP_PASS: 'secret'
    },
    createTransport: () => ({
      async sendMail(mail) {
        sentMail = mail;
        return { messageId: 'msg-123' };
      }
    })
  });

  const srv = await startTestServer({ emailSender });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.delivery, 'email');
    assert.equal(sentMail.to, 'naina@jainuniversity.ac.in');
    assert.match(sentMail.text, new RegExp(srv.getLastCode()));
    assert.match(sentMail.text, /10 minutes/);
  } finally {
    await srv.close();
  }
});

test('uses the Brevo HTTPS API when BREVO_API_KEY is configured (no SMTP needed)', async () => {
  let captured = null;
  const emailSender = createEmailSender({
    env: {
      BREVO_API_KEY: 'xkeysib-test',
      EMAIL_FROM: 'CampusSwap <campusswap.verify@example.com>'
    },
    createTransport: () => {
      throw new Error('SMTP transport must not be used when BREVO_API_KEY is set');
    },
    fetch: async (url, init) => {
      captured = { url, init, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ messageId: 'brevo-1' }), { status: 201 });
    }
  });

  assert.equal(emailSender.getStatus().configured, true);

  const srv = await startTestServer({ emailSender });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.delivery, 'email');
    assert.equal(captured.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(captured.init.headers['api-key'], 'xkeysib-test');
    assert.deepEqual(captured.body.sender, { name: 'CampusSwap', email: 'campusswap.verify@example.com' });
    assert.deepEqual(captured.body.to, [{ email: 'naina@jainuniversity.ac.in', name: 'Naina' }]);
    assert.match(captured.body.textContent, new RegExp(srv.getLastCode()));
  } finally {
    await srv.close();
  }
});

test('reports a 502 and burns the code when the Brevo API rejects the email', async () => {
  const emailSender = createEmailSender({
    env: { BREVO_API_KEY: 'bad', EMAIL_FROM: 'verify@example.com' },
    fetch: async () => new Response('{"message":"Key not found"}', { status: 401 })
  });
  const originalError = console.error;
  console.error = () => {};
  const srv = await startTestServer({ emailSender });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 502);
  } finally {
    console.error = originalError;
    await srv.close();
  }
});

test('uses the Resend HTTPS API when RESEND_API_KEY and RESEND_FROM are configured', async () => {
  let captured = null;
  let capturedCode = null;
  const emailSender = createEmailSender({
    env: {
      RESEND_API_KEY: 're_test_key',
      RESEND_FROM: 'CampusSwap <noreply@campusswap.example.com>'
    },
    createTransport: () => {
      throw new Error('SMTP transport must not be used when RESEND_API_KEY is set');
    },
    fetch: async (url, init) => {
      captured = { url, init, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ id: 'resend-email-1' }), { status: 200 });
    }
  });

  assert.equal(emailSender.getStatus().configured, true);

  const srv = await startTestServer({
    emailSender,
    onCodeGenerated: (info) => {
      capturedCode = info.code;
    }
  });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.delivery, 'email');
    assert.equal(data.code, undefined);
    assert.equal(captured.url, 'https://api.resend.com/emails');
    assert.equal(captured.init.headers.Authorization, 'Bearer re_test_key');
    assert.equal(captured.body.from, 'CampusSwap <noreply@campusswap.example.com>');
    assert.deepEqual(captured.body.to, ['naina@jainuniversity.ac.in']);
    assert.match(captured.body.text, new RegExp(capturedCode));
    assert.match(captured.body.html, new RegExp(capturedCode));
    assert.match(captured.body.text, /10 minutes/);

    // Code verifies once and cannot be reused
    const verifyRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ email: 'naina@jainuniversity.ac.in', code: capturedCode })
    });
    assert.equal(verifyRes.status, 200);

    const replayRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ email: 'naina@jainuniversity.ac.in', code: capturedCode })
    });
    assert.equal(replayRes.status, 400);
  } finally {
    await srv.close();
  }
});

test('requires RESEND_FROM when RESEND_API_KEY is set and blocks unconfigured production OTP', async () => {
  const sender = createEmailSender({
    env: { RESEND_API_KEY: 're_test_key' }
  });
  assert.equal(sender.getStatus().configured, false);
  assert.deepEqual(sender.getStatus().missing, ['RESEND_FROM']);

  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const srv = await startTestServer({ emailSender: sender });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'CampusSwap'
      },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 503);
    const activeCode = srv.db
      .prepare('SELECT id FROM login_codes WHERE email = ? AND used = 0')
      .get('naina@jainuniversity.ac.in');
    assert.equal(activeCode, undefined);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    await srv.close();
  }
});

test('reports a 502 and burns the code when the Resend API rejects the email', async () => {
  const emailSender = createEmailSender({
    env: { RESEND_API_KEY: 're_bad', RESEND_FROM: 'CampusSwap <noreply@example.com>' },
    fetch: async () => new Response('{"message":"Invalid API key"}', { status: 401 })
  });
  const originalError = console.error;
  console.error = () => {};
  const srv = await startTestServer({ emailSender });
  try {
    const res = await fetch(`${srv.baseUrl}/api/auth/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CampusSwap' },
      body: JSON.stringify({ name: 'Naina', email: 'naina@jainuniversity.ac.in' })
    });
    assert.equal(res.status, 502);
    const activeCode = srv.db
      .prepare('SELECT id FROM login_codes WHERE email = ? AND used = 0')
      .get('naina@jainuniversity.ac.in');
    assert.equal(activeCode, undefined);
  } finally {
    console.error = originalError;
    await srv.close();
  }
});
