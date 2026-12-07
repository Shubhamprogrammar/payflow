import nodemailer from "nodemailer";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export type SendEmail = (message: EmailMessage) => Promise<void>;

// returns the function the rest of the app uses to send email.
// with SMTP configured it sends through nodemailer. without it (dev/test only,
// env.ts refuses to start production without SMTP_HOST) it writes the email to
// the log so you can still click the links locally.
export const createEmailSender = (config: AppConfig, logger: Logger): SendEmail => {
  const smtp = config.email.smtp;

  if (!smtp) {
    return (message) => {
      logger.info(
        { emailTo: message.to, subject: message.subject, body: message.text },
        "Email not sent (SMTP_HOST not set), logging it instead",
      );
      return Promise.resolve();
    };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
    // do not let a slow mail server hold the http request for long
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  return async (message) => {
    await transporter.sendMail({
      from: config.email.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
  };
};

// ---------- email texts ----------

export const verificationEmail = (to: string, name: string, link: string): EmailMessage => ({
  to,
  subject: "Verify your PayFlow email",
  text: [
    `Hi ${name},`,
    "",
    "Please confirm your email address by opening this link:",
    link,
    "",
    "The link is valid for 24 hours. If you did not create a PayFlow account, ignore this email.",
  ].join("\n"),
});

export const passwordResetEmail = (to: string, name: string, link: string): EmailMessage => ({
  to,
  subject: "Reset your PayFlow password",
  text: [
    `Hi ${name},`,
    "",
    "Someone asked to reset your PayFlow password. To choose a new one, open this link:",
    link,
    "",
    "The link is valid for 30 minutes and works once. If it was not you, ignore this email.",
  ].join("\n"),
});
