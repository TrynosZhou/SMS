import { AppDataSource } from '../config/database';
import { Settings } from '../entities/Settings';

type SendMailResult = { ok: boolean; error?: string };

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
};

/** Shape of settings.emailSettings (System Settings → Email Settings). */
export type EmailSettingsInput = {
  smtpHost?: string;
  smtpPort?: number | string;
  smtpUsername?: string;
  smtpPassword?: string;
  fromName?: string;
  fromAddress?: string;
};

const NOT_CONFIGURED_ERROR =
  'SMTP is not configured. Set it up under Settings → Email Settings (or the SMTP_* environment variables).';

async function loadSavedEmailSettings(): Promise<EmailSettingsInput> {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const settings = await AppDataSource.getRepository(Settings).findOne({
      where: {},
      order: { createdAt: 'DESC' },
    });
    return (settings?.emailSettings as EmailSettingsInput) || {};
  } catch (e: any) {
    console.warn('[mailer] Could not load email settings from database:', e?.message || e);
    return {};
  }
}

function formatFrom(name: string, address: string): string {
  const cleanName = name.replace(/["<>\r\n]/g, '').trim();
  return cleanName ? `"${cleanName}" <${address}>` : address;
}

/**
 * SMTP config used for every outgoing email.
 * Order: saved Email Settings (database) first, then SMTP_* environment variables.
 * `override` lets the Settings page test unsaved form values; a blank password in it
 * falls back to the saved one.
 */
export async function resolveSmtpConfig(
  override?: EmailSettingsInput
): Promise<{ config?: SmtpConfig; error?: string }> {
  const saved = await loadSavedEmailSettings();
  const pick = (key: keyof EmailSettingsInput): string => {
    const o = override?.[key];
    const v = o !== undefined && o !== null && String(o).trim() !== '' ? o : saved[key];
    return String(v ?? '').trim();
  };

  let host = pick('smtpHost');
  let portRaw = pick('smtpPort');
  let user = pick('smtpUsername');
  let pass = String(
    (override?.smtpPassword !== undefined && override.smtpPassword !== '' ? override.smtpPassword : saved.smtpPassword) ??
      ''
  );
  const fromAddress = pick('fromAddress');
  const fromName = pick('fromName');
  let from = '';
  let secureFlag = false;

  const dbConfigured = !!(host && user && pass);
  if (dbConfigured) {
    // The saved/placeholder host from a fresh install is not a real server.
    if (/^smtp\.example\.com$/i.test(host)) {
      return { error: 'Replace the placeholder SMTP host (smtp.example.com) with your real mail server.' };
    }
    const sender = fromAddress || (user.includes('@') ? user : '');
    if (!sender) {
      return { error: 'Set a From Address under Settings → Email Settings.' };
    }
    from = formatFrom(fromName, sender);
  } else {
    host = process.env.SMTP_HOST || '';
    portRaw = process.env.SMTP_PORT || '';
    user = process.env.SMTP_USER || '';
    pass = process.env.SMTP_PASS || '';
    from = process.env.SMTP_FROM || user;
    secureFlag = process.env.SMTP_SECURE === 'true';
    if (!host || !portRaw || !user || !pass || !from) {
      return { error: NOT_CONFIGURED_ERROR };
    }
  }

  const port = Number(portRaw) || 587;
  // Gmail app passwords are displayed with spaces; the server expects them without.
  if (/gmail\.com$/i.test(host)) {
    pass = pass.replace(/\s+/g, '');
  }
  return {
    config: { host, port, secure: secureFlag || port === 465, user, pass, from },
  };
}

async function loadNodemailer(): Promise<{ nodemailer?: any; error?: string }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return { nodemailer: require('nodemailer') };
  } catch (e: any) {
    try {
      const imported = await import('nodemailer');
      return { nodemailer: (imported as any).default || imported };
    } catch (e2: any) {
      return { error: `Failed to load nodemailer: ${e2?.message || e?.message || 'Unknown error'}` };
    }
  }
}

function friendlyMailError(e: any): string {
  const msg = e?.message || 'Failed to send email';
  if (e?.code === 'EAUTH') {
    return `${msg} (check the SMTP username and password; Gmail needs an App Password)`;
  }
  if (e?.code === 'ECONNECTION' || e?.code === 'ETIMEDOUT' || e?.code === 'ESOCKET' || e?.code === 'EDNS') {
    return `${msg} (check the SMTP host and port)`;
  }
  return msg;
}

async function sendMailWithConfig(
  to: string,
  subject: string,
  text: string,
  html: string,
  override?: EmailSettingsInput
): Promise<SendMailResult> {
  try {
    const { config, error } = await resolveSmtpConfig(override);
    if (!config) {
      return { ok: false, error };
    }
    const { nodemailer, error: loadError } = await loadNodemailer();
    if (!nodemailer) {
      return { ok: false, error: loadError };
    }
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
    await transporter.sendMail({ from: config.from, to, subject, text, html });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: friendlyMailError(e) };
  }
}

export async function sendPasswordResetEmail(to: string, resetLink: string): Promise<SendMailResult> {
  const subject = 'Password Reset - School Management System';
  const text = `You requested a password reset.\n\nOpen this link to reset your password (valid for 1 hour):\n${resetLink}\n\nIf you did not request this, please ignore this email.`;

  const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Password Reset</h2>
        <p>You requested a password reset for your School Management System account.</p>
        <p><strong>This link is valid for 1 hour.</strong></p>
        <p>
          <a href="${resetLink}" style="display:inline-block;padding:10px 14px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;">
            Reset Password
          </a>
        </p>
        <p>If the button does not work, copy and paste this link into your browser:</p>
        <p><code>${resetLink}</code></p>
        <p>If you did not request this, please ignore this email.</p>
      </div>
    `;
  return sendMailWithConfig(to, subject, text, html);
}

export async function sendTransactionalEmail(
  to: string,
  subject: string,
  text: string,
  html: string
): Promise<SendMailResult> {
  return sendMailWithConfig(to, subject, text, html);
}

/** Settings page "Send test email": uses the form values (blank password = saved one). */
export async function sendTestEmail(to: string, override?: EmailSettingsInput): Promise<SendMailResult> {
  const subject = 'Test email - School Management System';
  const text = 'This is a test email. Your SMTP settings are working.';
  const html =
    '<div style="font-family: Arial, sans-serif; line-height: 1.5;"><h3>Test email</h3>' +
    '<p>This is a test email. Your SMTP settings are working.</p></div>';
  return sendMailWithConfig(to, subject, text, html, override);
}
