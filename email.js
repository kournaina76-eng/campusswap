const nodemailer = require('nodemailer');

const RESEND_API_URL = 'https://api.resend.com/emails';
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

// Parse "Name <email@example.com>" or a bare "email@example.com".
function parseFromAddress(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) {
    return { name: match[1].trim() || 'CampusSwap', email: match[2].trim() };
  }
  return { name: 'CampusSwap', email: raw };
}

function getSmtpConfig(env = process.env) {
  // Primary production provider: Resend HTTPS API (works reliably on Railway without SMTP ports).
  const resendApiKey = (env.RESEND_API_KEY || '').trim();
  if (resendApiKey) {
    const from = (env.RESEND_FROM || env.EMAIL_FROM || env.SMTP_FROM || '').trim();
    const missing = [];
    if (!from) missing.push('RESEND_FROM');
    return {
      provider: 'resend-api',
      configured: missing.length === 0,
      missing,
      host: 'api.resend.com (HTTPS API)',
      apiKey: resendApiKey,
      from
    };
  }

  // Optional fallback HTTPS email API (Brevo).
  const brevoApiKey = (env.BREVO_API_KEY || '').trim();
  if (brevoApiKey) {
    const from = (env.EMAIL_FROM || env.SMTP_FROM || '').trim();
    const missing = [];
    if (!from) missing.push('EMAIL_FROM');
    return {
      provider: 'brevo-api',
      configured: missing.length === 0,
      missing,
      host: 'api.brevo.com (HTTPS API)',
      apiKey: brevoApiKey,
      from
    };
  }

  const host = (env.SMTP_HOST || '').trim();
  const port = Number(env.SMTP_PORT) || 587;
  const user = (env.SMTP_USER || '').trim();
  const pass = (env.SMTP_PASS || '').trim();
  const from = (env.SMTP_FROM || user || 'CampusSwap <no-reply@campusswap.local>').trim();

  if (host || user || pass) {
    const missing = [];
    if (!host) missing.push('SMTP_HOST');
    if (!user) missing.push('SMTP_USER');
    if (!pass) missing.push('SMTP_PASS');

    return {
      provider: 'smtp',
      configured: missing.length === 0,
      missing,
      host,
      port,
      secure: port === 465,
      user,
      pass,
      from
    };
  }

  return {
    provider: 'resend-api',
    configured: false,
    missing: ['RESEND_API_KEY', 'RESEND_FROM'],
    host: 'api.resend.com (HTTPS API)',
    apiKey: '',
    from: ''
  };
}

function printDevOtp({ email, name, code, expiresInMinutes, missing }) {
  console.log('');
  console.log('==================================================');
  console.log('[DEV MODE] Email NOT sent (email credentials missing)');
  console.log(`Missing config: ${missing.join(', ')}`);
  console.log(`Student: ${name} <${email}>`);
  console.log(`6-digit OTP: ${code}  (valid for ${expiresInMinutes} minutes)`);
  console.log('==================================================');
  console.log('');
}

function createEmailSender(options = {}) {
  const createTransport = options.createTransport || nodemailer.createTransport.bind(nodemailer);
  const fetchImpl = options.fetch || globalThis.fetch;

  return {
    getStatus() {
      const cfg = getSmtpConfig(options.env || process.env);
      return {
        configured: cfg.configured,
        missing: cfg.missing
      };
    },

    async sendLoginOtp({ email, name, code, expiresInMinutes = 10 }) {
      const cfg = getSmtpConfig(options.env || process.env);

      if (!cfg.configured) {
        if (typeof options.onDevOtp === 'function') {
          options.onDevOtp({ email, name, code, expiresInMinutes, missing: cfg.missing });
        } else {
          printDevOtp({ email, name, code, expiresInMinutes, missing: cfg.missing });
        }
        return {
          sent: false,
          delivery: 'terminal',
          missing: cfg.missing
        };
      }

      const subject = `Your CampusSwap sign-in OTP: ${code}`;
      const text = [
        `Hi ${name},`,
        '',
        `Your CampusSwap sign-in OTP is: ${code}`,
        `This code is valid for ${expiresInMinutes} minutes.`,
        '',
        'If you did not request this code, you can ignore this email.'
      ].join('\n');
      const html = `
        <div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#101636">
          <h2 style="margin:0 0 12px">CampusSwap Sign-In Code</h2>
          <p style="margin:0 0 16px">Hi ${escapeHtml(name)},</p>
          <p style="margin:0 0 12px">Use this 6-digit verification code to sign in to CampusSwap:</p>
          <div style="font-size:28px;font-weight:800;letter-spacing:6px;padding:14px 18px;background:#f4f6ff;border:2px solid #101636;border-radius:10px;display:inline-block;margin:4px 0 16px">
            ${escapeHtml(code)}
          </div>
          <p style="margin:0 0 8px;color:#4a5275">This code expires in ${expiresInMinutes} minutes and can only be used once.</p>
          <p style="margin:0;color:#6e7594;font-size:13px">If you did not request this code, you can safely ignore this email.</p>
        </div>
      `.trim();

      if (cfg.provider === 'resend-api') {
        const res = await fetchImpl(RESEND_API_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: cfg.from,
            to: [email],
            subject,
            text,
            html
          }),
          signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`Resend API responded ${res.status}: ${detail.slice(0, 300)}`);
        }
        const body = await res.json().catch(() => ({}));
        return {
          sent: true,
          delivery: 'email',
          messageId: body?.id || null
        };
      }

      if (cfg.provider === 'brevo-api') {
        const res = await fetchImpl(BREVO_API_URL, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'api-key': cfg.apiKey
          },
          body: JSON.stringify({
            sender: parseFromAddress(cfg.from),
            to: [{ email, name }],
            subject,
            textContent: text
          }),
          signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`Brevo API responded ${res.status}: ${detail.slice(0, 300)}`);
        }
        const body = await res.json().catch(() => ({}));
        return {
          sent: true,
          delivery: 'email',
          messageId: body?.messageId || null
        };
      }

      const transporter = createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: {
          user: cfg.user,
          pass: cfg.pass
        }
      });

      const info = await transporter.sendMail({
        from: cfg.from,
        to: email,
        subject,
        text
      });

      return {
        sent: true,
        delivery: 'email',
        messageId: info?.messageId || null
      };
    }
  };
}

module.exports = {
  createEmailSender,
  getSmtpConfig,
  parseFromAddress
};
