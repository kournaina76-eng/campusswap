const nodemailer = require('nodemailer');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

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
  // HTTPS email API (Brevo). Use this on hosts that block outbound SMTP,
  // such as Railway's Free/Trial/Hobby plans.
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

function printDevOtp({ email, name, code, expiresInMinutes, missing }) {
  console.log('');
  console.log('==================================================');
  console.log('[DEV MODE] Email NOT sent (SMTP credentials missing)');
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
