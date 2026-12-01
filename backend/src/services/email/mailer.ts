/**
 * Outgoing email: verification codes and password resets.
 *
 * With EMAIL_USER and EMAIL_APP_PASSWORD set, mail goes out over SMTP
 * (Gmail by default) through nodemailer. Without them, development prints the
 * email to the console so nobody needs a mail account to work on the app;
 * production refuses a send it cannot finish.
 *
 * A failed send throws EmailDeliveryError. app.ts turns that into a clean 503
 * ("couldn't send that, try again") instead of a bare 500.
 */

import nodemailer from "nodemailer";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export type SendEmail = (email: OutgoingEmail) => Promise<void>;

export class EmailDeliveryError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EmailDeliveryError";
  }
}

const SEND_TIMEOUT_MS = 10_000;

export interface MailerEnv {
  EMAIL_HOST?: string;
  EMAIL_USER?: string;
  EMAIL_APP_PASSWORD?: string;
  EMAIL_FROM?: string;
  NODE_ENV?: string;
}

/** The one thing the mailer needs from a transport; tests pass a fake. */
export interface MailTransport {
  sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

export type CreateTransport = (options: {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
}) => MailTransport;

const smtpTransport: CreateTransport = (options) =>
  nodemailer.createTransport({
    ...options,
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
  });

/** True when a real mail account is configured. */
export function emailConfigured(env: MailerEnv = process.env): boolean {
  return Boolean(env.EMAIL_USER?.trim() && env.EMAIL_APP_PASSWORD?.trim());
}

export function createMailer(
  env: MailerEnv = process.env,
  createTransport: CreateTransport = smtpTransport,
  log: (message: string) => void = console.info,
): SendEmail {
  if (!emailConfigured(env)) {
    return async (email) => {
      if (env.NODE_ENV === "production") {
        throw new EmailDeliveryError("Email is not configured: set EMAIL_USER and EMAIL_APP_PASSWORD");
      }
      log(`[email to ${email.to}] ${email.subject}\n${email.text}`);
    };
  }

  const user = env.EMAIL_USER!.trim();
  const transport = createTransport({
    host: env.EMAIL_HOST?.trim() || "smtp.gmail.com",
    port: 465,
    secure: true,
    // App passwords are shown with spaces; SMTP wants them without.
    auth: { user, pass: env.EMAIL_APP_PASSWORD!.replace(/\s+/g, "") },
  });
  const from = env.EMAIL_FROM?.trim() || `UpTo <${user}>`;

  return async (email) => {
    try {
      await transport.sendMail({ from, to: email.to, subject: email.subject, text: email.text });
    } catch (error) {
      // The provider's reason, never the password.
      const detail = error instanceof Error ? error.message.slice(0, 300) : "unknown error";
      throw new EmailDeliveryError(`Email send failed: ${detail}`, { cause: error });
    }
  };
}

// ---------------------------------------------------------------------------
// The emails themselves. Plain text: it survives every client and spam filter.
// ---------------------------------------------------------------------------

export function verificationCodeEmail(to: string, code: string): OutgoingEmail {
  return {
    to,
    subject: `Your UpTo code: ${code}`,
    text: [
      `Your UpTo verification code is ${code}.`,
      "",
      "Enter it in the app to confirm you're at Santa Clara. It expires in 15 minutes.",
      "",
      "Nobody from UpTo will ever ask you for this code. If you didn't ask for it, ignore this email.",
    ].join("\n"),
  };
}

export function passwordResetEmail(to: string, link: string): OutgoingEmail {
  return {
    to,
    subject: "Reset your UpTo password",
    text: [
      "Someone asked to reset the password for your UpTo account.",
      "",
      `Set a new one here (the link works once and expires in an hour):`,
      link,
      "",
      "If that wasn't you, ignore this email. Your password stays the same.",
    ].join("\n"),
  };
}
