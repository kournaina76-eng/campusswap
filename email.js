const nodemailer = require('nodemailer');

function getSmtpConfig(env = process.env) {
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
        subject: `Your CampusSwap sign-in OTP: ${code}`,
        text: [
          `Hi ${name},`,
          '',
          `Your CampusSwap sign-in OTP is: ${code}`,
          `This code is valid for ${expiresInMinutes} minutes.`,
          '',
          'If you did not request this code, you can ignore this email.'
        ].join('\n')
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
  getSmtpConfig
};
