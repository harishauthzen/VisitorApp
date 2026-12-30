import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import type {
  DocumentEventInput,
  DocumentPassInput,
  DocumentRegistrationInput,
} from './document-generator.service.js';

export interface MailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
}

export interface MailDeliveryResult {
  sent: boolean;
  mode: 'smtp' | 'console_preview';
  messageId?: string;
  error?: string;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAppPublicUrl(): string {
  return (process.env.APP_PUBLIC_URL || 'http://localhost:5173').trim().replace(/\/+$/, '');
}

function renderGatherEmailShell(params: {
  kicker: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const { kicker, heading, bodyHtml, ctaLabel, ctaUrl, footerNote } = params;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#16302a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7f5;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dce6e0;">
          <tr>
            <td style="background:#173c36;padding:24px 28px;">
              <div style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.02em;">
                gather<span style="color:#ec8a72;">.</span>
              </div>
              <div style="margin-top:4px;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#a8c7bc;">
                ${escapeHtml(kicker)}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:#112d28;">${escapeHtml(heading)}</h1>
              <div style="font-size:14.5px;line-height:1.68;color:#3d554e;">
                ${bodyHtml}
              </div>
              ${
                ctaLabel && ctaUrl
                  ? `<div style="margin-top:24px;">
                      <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#18794e;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;">
                        ${escapeHtml(ctaLabel)} →
                      </a>
                    </div>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="background:#f8faf8;padding:18px 28px;border-top:1px solid #e6eee9;font-size:12px;line-height:1.6;color:#667d75;">
              ${escapeHtml(footerNote || 'Sent by Gather Events Platform. Please do not share your verification codes or QR tokens publicly.')}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;

  constructor() {
    this.initTransporter();
  }

  private initTransporter() {
    const smtpUrl = (process.env.SMTP_URL || '').trim();
    const smtpHost = (process.env.SMTP_HOST || '').trim();

    if (smtpUrl) {
      this.transporter = nodemailer.createTransport(smtpUrl);
      return;
    }

    if (smtpHost) {
      const port = Number(process.env.SMTP_PORT || 587);
      const secure =
        String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
      const user = (process.env.SMTP_USER || '').trim();
      const pass = (process.env.SMTP_PASS || '').trim();

      this.transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure,
        ...(user ? { auth: { user, pass } } : {}),
      });
    }
  }

  isConfigured(): boolean {
    return Boolean(this.transporter);
  }

  getFromAddress(): string {
    return (process.env.SMTP_FROM || 'Gather Events <no-reply@gather.local>').trim();
  }

  getDeliveryStatus() {
    const configured = this.isConfigured();
    return {
      configured,
      mode: configured ? ('smtp' as const) : ('console_preview' as const),
      host: configured
        ? (process.env.SMTP_HOST || 'SMTP URL configured').trim()
        : null,
      port: configured ? Number(process.env.SMTP_PORT || 587) : null,
      from: this.getFromAddress(),
      reminderSchedulerEnabled:
        process.env.NODE_ENV !== 'test' &&
        String(process.env.ENABLE_REMINDER_SCHEDULER || 'true').toLowerCase() !== 'false',
    };
  }

  async sendMail(params: {
    to: string;
    subject: string;
    html: string;
    text?: string;
    attachments?: MailAttachment[];
    throwOnError?: boolean;
  }): Promise<MailDeliveryResult> {
    const recipient = String(params.to || '').trim();
    if (!recipient) {
      return { sent: false, mode: 'console_preview', error: 'Missing recipient email' };
    }

    if (!this.transporter) {
      this.logger.log(
        `[Mail Preview] To: ${recipient} | Subject: ${params.subject} | Attachments: ${(params.attachments || []).map((a) => a.filename).join(', ') || 'none'}`,
      );
      return { sent: false, mode: 'console_preview' };
    }

    try {
      const info = await this.transporter.sendMail({
        from: this.getFromAddress(),
        to: recipient,
        subject: params.subject,
        html: params.html,
        text: params.text,
        attachments: (params.attachments || []).map((att) => ({
          filename: att.filename,
          content: att.content,
          contentType: att.contentType,
        })),
      });
      return {
        sent: true,
        mode: 'smtp',
        messageId: info?.messageId,
      };
    } catch (error: any) {
      this.logger.error(`Failed sending email to ${recipient}: ${error?.message || error}`);
      if (params.throwOnError) {
        throw error;
      }
      return {
        sent: false,
        mode: 'smtp',
        error: error?.message || 'SMTP send failed',
      };
    }
  }

  async sendOtpEmail(params: {
    to: string;
    otp: string;
    purpose: 'registration' | 'password_reset';
    expiresMinutes?: number;
  }): Promise<MailDeliveryResult> {
    const expires = params.expiresMinutes ?? 5;
    const isReset = params.purpose === 'password_reset';
    const subject = isReset
      ? `Your Gather password reset code: ${params.otp}`
      : `Verify your Gather account: ${params.otp}`;

    const html = renderGatherEmailShell({
      kicker: isReset ? 'PASSWORD RECOVERY' : 'ACCOUNT VERIFICATION',
      heading: isReset ? 'Reset your Gather password' : 'Verify your email address',
      bodyHtml: `
        <p style="margin:0 0 14px;">
          ${
            isReset
              ? 'Use the one-time verification code below to reset your Gather account password:'
              : 'Welcome to Gather! Enter the one-time verification code below to complete your sign-up:'
          }
        </p>
        <div style="margin:18px 0;padding:16px 20px;border-radius:12px;background:#eef6f1;border:1px solid #cde3d7;text-align:center;">
          <span style="font-family:monospace;font-size:30px;font-weight:800;letter-spacing:0.24em;color:#112d28;">
            ${escapeHtml(params.otp)}
          </span>
        </div>
        <p style="margin:0;font-size:13.5px;color:#5a7069;">
          This code expires in <strong>${expires} minutes</strong>. If you didn’t request this, you can safely ignore this email.
        </p>
      `,
    });

    return this.sendMail({
      to: params.to,
      subject,
      html,
      text: `Your Gather verification code is ${params.otp}. It expires in ${expires} minutes.`,
    });
  }

  async sendBookingConfirmationEmail(params: {
    to: string;
    registration: DocumentRegistrationInput;
    event?: DocumentEventInput | null;
    pass?: DocumentPassInput | null;
    ticketPdf?: Buffer;
    receiptPdf?: Buffer;
    calendarIcs?: string;
  }): Promise<MailDeliveryResult> {
    const { registration, event, pass } = params;
    const bookingRef = registration.publicId || `REG-${registration.id}`;
    const eventName = event?.name || registration.eventNameSnapshot || 'Your Gather Event';
    const location = event?.location || 'See event listing';
    const passName = pass?.name || registration.passNameSnapshot || 'Event Pass';
    const qty = Math.max(1, Number(registration.quantity || 1));
    const slot = registration.slotStartTimeSnapshot
      ? ` · ${String(registration.slotStartTimeSnapshot).slice(0, 5)}–${String(registration.slotEndTimeSnapshot || '').slice(0, 5)}`
      : '';
    const appUrl = getAppPublicUrl();

    const attachments: MailAttachment[] = [];
    if (params.ticketPdf) {
      attachments.push({
        filename: `gather-ticket-${bookingRef}.pdf`,
        content: params.ticketPdf,
        contentType: 'application/pdf',
      });
    }
    if (params.receiptPdf) {
      attachments.push({
        filename: `gather-receipt-${bookingRef}.pdf`,
        content: params.receiptPdf,
        contentType: 'application/pdf',
      });
    }
    if (params.calendarIcs) {
      attachments.push({
        filename: `gather-event-${bookingRef}.ics`,
        content: params.calendarIcs,
        contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
      });
    }

    const html = renderGatherEmailShell({
      kicker: 'BOOKING CONFIRMED',
      heading: `You’re going to ${eventName}!`,
      bodyHtml: `
        <p style="margin:0 0 16px;">Hi ${escapeHtml(registration.attendeeName || 'there')}, your registration is confirmed and your digital QR pass is ready.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6faf7;border:1px solid #dce7e0;border-radius:12px;padding:16px;">
          <tr><td style="padding:4px 0;font-size:13px;color:#5e756d;">Booking ID</td><td style="padding:4px 0;font-size:13.5px;font-weight:700;color:#112d28;text-align:right;">${escapeHtml(bookingRef)}</td></tr>
          <tr><td style="padding:4px 0;font-size:13px;color:#5e756d;">Pass</td><td style="padding:4px 0;font-size:13.5px;font-weight:700;color:#112d28;text-align:right;">${escapeHtml(passName)} × ${qty}</td></tr>
          <tr><td style="padding:4px 0;font-size:13px;color:#5e756d;">Visit Date</td><td style="padding:4px 0;font-size:13.5px;font-weight:700;color:#112d28;text-align:right;">${escapeHtml(`${String(registration.selectedDate || '').slice(0, 10)}${slot}`)}</td></tr>
          <tr><td style="padding:4px 0;font-size:13px;color:#5e756d;">Venue</td><td style="padding:4px 0;font-size:13.5px;font-weight:700;color:#112d28;text-align:right;">${escapeHtml(location)}</td></tr>
        </table>
        <p style="margin:16px 0 0;font-size:13.5px;color:#4e665f;">
          Attached to this email: your <strong>PDF QR Entry Ticket</strong>, <strong>Payment Receipt PDF</strong>, and <strong>Calendar Invite (.ics)</strong>.
        </p>
      `,
      ctaLabel: 'View QR Pass Online',
      ctaUrl: `${appUrl}/registrations/${bookingRef}`,
    });

    return this.sendMail({
      to: params.to,
      subject: `Confirmed: ${eventName} (${bookingRef})`,
      html,
      text: `Your booking ${bookingRef} for ${eventName} (${passName} x ${qty}) is confirmed. View your QR pass at ${appUrl}/registrations/${bookingRef}`,
      attachments,
    });
  }

  async sendEventReminderEmail(params: {
    to: string;
    registration: DocumentRegistrationInput;
    event?: DocumentEventInput | null;
    pass?: DocumentPassInput | null;
    windowLabel: '24 hours' | '2 hours';
    calendarIcs?: string;
  }): Promise<MailDeliveryResult> {
    const { registration, event, pass, windowLabel } = params;
    const bookingRef = registration.publicId || `REG-${registration.id}`;
    const eventName = event?.name || registration.eventNameSnapshot || 'Your Upcoming Event';
    const location = event?.location || 'Venue details on event listing';
    const passName = pass?.name || registration.passNameSnapshot || 'Event Pass';
    const appUrl = getAppPublicUrl();

    const attachments: MailAttachment[] = params.calendarIcs
      ? [
          {
            filename: `gather-event-${bookingRef}.ics`,
            content: params.calendarIcs,
            contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
          },
        ]
      : [];

    const html = renderGatherEmailShell({
      kicker: `EVENT REMINDER · STARTS IN ${windowLabel.toUpperCase()}`,
      heading: `See you soon at ${eventName}`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Hi ${escapeHtml(registration.attendeeName || 'there')}, just a quick reminder that <strong>${escapeHtml(eventName)}</strong> begins in about <strong>${escapeHtml(windowLabel)}</strong>.</p>
        <p style="margin:0 0 8px;"><strong>Venue:</strong> ${escapeHtml(location)}</p>
        <p style="margin:0 0 8px;"><strong>Pass:</strong> ${escapeHtml(passName)} (${escapeHtml(bookingRef)})</p>
        <p style="margin:12px 0 0;font-size:13.5px;color:#526b63;">Have your Gather QR pass open on your phone before reaching the entry gate for fast check-in.</p>
      `,
      ctaLabel: 'Open My QR Pass',
      ctaUrl: `${appUrl}/registrations/${bookingRef}`,
    });

    return this.sendMail({
      to: params.to,
      subject: `Reminder: ${eventName} starts in ${windowLabel} (${bookingRef})`,
      html,
      text: `Reminder: ${eventName} starts in ${windowLabel}. Open your QR pass at ${appUrl}/registrations/${bookingRef}`,
      attachments,
    });
  }

  async sendSupportReplyEmail(params: {
    to: string;
    recipientName?: string | null;
    ticketPublicId: string;
    subject: string;
    senderName: string;
    body: string;
    actionPath?: string;
  }): Promise<MailDeliveryResult> {
    const appUrl = getAppPublicUrl();
    const actionUrl = `${appUrl}${params.actionPath || `/admin/support/${params.ticketPublicId}`}`;
    const snippet = String(params.body || '').trim().slice(0, 600);

    const html = renderGatherEmailShell({
      kicker: `SUPPORT DESK · ${params.ticketPublicId}`,
      heading: `New reply on "${params.subject}"`,
      bodyHtml: `
        <p style="margin:0 0 12px;">Hi ${escapeHtml(params.recipientName || 'there')}, <strong>${escapeHtml(params.senderName)}</strong> replied to support ticket <strong>${escapeHtml(params.ticketPublicId)}</strong>:</p>
        <blockquote style="margin:14px 0;padding:12px 16px;border-left:3px solid #18794e;background:#f6faf7;border-radius:0 10px 10px 0;color:#1d3b34;">
          ${escapeHtml(snippet)}
        </blockquote>
      `,
      ctaLabel: 'Open Support Ticket',
      ctaUrl: actionUrl,
    });

    return this.sendMail({
      to: params.to,
      subject: `[${params.ticketPublicId}] Reply: ${params.subject}`,
      html,
      text: `${params.senderName} replied to ${params.ticketPublicId}: ${snippet}\nView ticket: ${actionUrl}`,
    });
  }

  async sendTestEmail(to: string): Promise<MailDeliveryResult> {
    const html = renderGatherEmailShell({
      kicker: 'SMTP CONFIGURATION TEST',
      heading: 'Gather email delivery is working!',
      bodyHtml: `
        <p style="margin:0 0 12px;">This test email confirms that your Gather backend SMTP transport is properly configured and able to deliver transactional emails.</p>
        <p style="margin:0;font-size:13.5px;color:#5a7069;">OTP codes, booking confirmations with PDF QR tickets &amp; receipts, calendar invites, and event reminders will now be delivered automatically.</p>
      `,
      ctaLabel: 'Open Gather',
      ctaUrl: getAppPublicUrl(),
    });

    return this.sendMail({
      to,
      subject: 'Gather SMTP Test — Email delivery verified',
      html,
      text: 'This test email confirms that Gather SMTP delivery is properly configured.',
      throwOnError: true,
    });
  }
}
