import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export interface DocumentRegistrationInput {
  id: number;
  publicId?: string | null;
  attendeeName?: string | null;
  email?: string | null;
  phone?: string | null;
  quantity?: number | null;
  amount?: number | string | null;
  status?: string | null;
  selectedDate?: string | Date | null;
  slotStartTimeSnapshot?: string | null;
  slotEndTimeSnapshot?: string | null;
  eventNameSnapshot?: string | null;
  passNameSnapshot?: string | null;
  passPriceSnapshot?: string | number | null;
  basePriceSnapshot?: string | number | null;
  priceIncreasePercentSnapshot?: number | null;
  qrToken?: string | null;
  createdAt?: Date | string | null;
}

export interface DocumentEventInput {
  id?: number | null;
  publicId?: string | null;
  name?: string | null;
  location?: string | null;
  description?: string | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  timeZone?: string | null;
  organizer?: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    company?: string | null;
  } | null;
}

export interface DocumentPassInput {
  id?: number | null;
  publicId?: string | null;
  name?: string | null;
  price?: number | string | null;
}

function formatInrAscii(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return 'Free (INR 0.00)';
  return `INR ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatReadableDate(value: Date | string | null | undefined): string {
  if (!value) return 'To be announced';
  const raw = String(value).trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const [, y, m, d] = dateOnly.map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return 'To be announced';
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeWindow(start?: string | null, end?: string | null): string {
  if (!start) return '';
  const s = String(start).slice(0, 5);
  const e = end ? String(end).slice(0, 5) : '';
  return e ? `${s} - ${e}` : s;
}

function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < line.length) {
    const chunkLen = cursor === 0 ? 74 : 73;
    const chunk = line.slice(cursor, cursor + chunkLen);
    parts.push(cursor === 0 ? chunk : ` ${chunk}`);
    cursor += chunkLen;
  }
  return parts.join('\r\n');
}

function formatIcsUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function formatIcsFloatingDateTime(dateStr: string, timeStr: string): string {
  const dateCompact = dateStr.replace(/-/g, '').slice(0, 8);
  const [h = '09', m = '00', s = '00'] = String(timeStr || '09:00:00').split(':');
  return `${dateCompact}T${h.padStart(2, '0')}${m.padStart(2, '0')}${s.slice(0, 2).padStart(2, '0')}`;
}

function collectPdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

@Injectable()
export class DocumentGeneratorService {
  async generateTicketPdfBuffer(params: {
    registration: DocumentRegistrationInput;
    event?: DocumentEventInput | null;
    pass?: DocumentPassInput | null;
  }): Promise<Buffer> {
    const { registration, event, pass } = params;
    const bookingRef = registration.publicId || `REG-${registration.id}`;
    const eventName = event?.name || registration.eventNameSnapshot || 'Gather Event';
    const eventLocation = event?.location || 'Venue details on event page';
    const passName = pass?.name || registration.passNameSnapshot || 'General Pass';
    const attendeeName = registration.attendeeName || 'Registered Visitor';
    const visitDate = formatReadableDate(registration.selectedDate);
    const visitTime = formatTimeWindow(
      registration.slotStartTimeSnapshot,
      registration.slotEndTimeSnapshot,
    );
    const qty = Math.max(1, Number(registration.quantity || 1));
    const qrToken = String(registration.qrToken || bookingRef).trim();

    const qrPngBuffer = await QRCode.toBuffer(qrToken, {
      type: 'png',
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#112d28', light: '#ffffff' },
    });

    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: {
        Title: `Gather Entry Ticket - ${bookingRef}`,
        Author: 'Gather Events Platform',
        Subject: `Entry pass for ${eventName}`,
      },
    });

    const pageW = doc.page.width;
    const contentX = 44;
    const contentW = pageW - 88;

    // Top forest-green brand header
    doc.roundedRect(contentX, 42, contentW, 86, 12).fill('#173c36');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('gather.', contentX + 24, 62);
    doc
      .fillColor('#a8c7bc')
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .text('OFFICIAL DIGITAL ENTRY PASS', contentX + 24, 92);

    // Status pill & Booking ref on top-right
    doc.roundedRect(contentX + contentW - 148, 56, 124, 24, 12).fill('#207a62');
    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .text('CONFIRMED PASS', contentX + contentW - 148, 64, {
        width: 124,
        align: 'center',
      });
    doc
      .fillColor('#d2e4dc')
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text(bookingRef, contentX + contentW - 168, 90, {
        width: 144,
        align: 'right',
      });

    // Event title & venue card
    let y = 148;
    doc.fillColor('#112d28').font('Helvetica-Bold').fontSize(20).text(eventName, contentX, y, {
      width: contentW,
    });
    y = doc.y + 6;
    doc.fillColor('#4e665f').font('Helvetica').fontSize(11).text(`Venue: ${eventLocation}`, contentX, y, {
      width: contentW,
    });
    y = doc.y + 10;

    // Pass tier pill
    doc.roundedRect(contentX, y, Math.min(contentW, 280), 24, 6).fill('#e9f4ee');
    doc
      .fillColor('#155c3c')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(`PASS TIER: ${passName.toUpperCase()}`, contentX + 10, y + 7, {
        width: 260,
        ellipsis: true,
      });

    y += 40;
    doc.moveTo(contentX, y).lineTo(contentX + contentW, y).lineWidth(1).strokeColor('#dde7e1').stroke();
    y += 18;

    // 2x2 attendee details grid
    const colW = (contentW - 14) / 2;
    const cells = [
      { label: 'ATTENDEE', value: attendeeName },
      { label: 'CONTACT', value: [registration.email, registration.phone].filter(Boolean).join(' · ') || 'Registered visitor' },
      {
        label: visitTime ? 'VISIT DATE & SLOT' : 'VISIT DATE',
        value: visitTime ? `${visitDate} (${visitTime})` : visitDate,
      },
      {
        label: 'ADMISSION & AMOUNT',
        value: `${qty} ${qty === 1 ? 'Person' : 'People'} · ${formatInrAscii(registration.amount)}`,
      },
    ];

    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        const cell = cells[row * 2 + col];
        const cx = contentX + col * (colW + 14);
        const cy = y + row * 64;
        doc.roundedRect(cx, cy, colW, 54, 8).fillAndStroke('#f7faf8', '#e1ebe5');
        doc
          .fillColor('#6a8078')
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .text(cell.label, cx + 12, cy + 10, { width: colW - 24 });
        doc
          .fillColor('#14312b')
          .font('Helvetica-Bold')
          .fontSize(11)
          .text(cell.value, cx + 12, cy + 25, {
            width: colW - 24,
            height: 24,
            ellipsis: true,
          });
      }
    }

    y += 144;

    // Dashed ticket perforation divider
    doc
      .save()
      .dash(6, { space: 5 })
      .moveTo(contentX, y)
      .lineTo(contentX + contentW, y)
      .lineWidth(1.2)
      .strokeColor('#bfd1c7')
      .stroke()
      .restore();

    y += 24;

    // QR Code section
    doc
      .fillColor('#112d28')
      .font('Helvetica-Bold')
      .fontSize(13)
      .text('Present this QR code at the venue gate', contentX, y, {
        width: contentW,
        align: 'center',
      });
    y += 24;

    const qrBoxSize = 204;
    const qrBoxX = contentX + (contentW - qrBoxSize) / 2;
    doc.roundedRect(qrBoxX, y, qrBoxSize, qrBoxSize, 12).fillAndStroke('#ffffff', '#d3e1d9');
    doc.image(qrPngBuffer, qrBoxX + 12, y + 12, { width: qrBoxSize - 24, height: qrBoxSize - 24 });

    y += qrBoxSize + 20;

    // Manual verification code box
    doc.roundedRect(contentX, y, contentW, 66, 10).fillAndStroke('#f2f7f4', '#d4e2da');
    doc
      .fillColor('#5c736b')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text('MANUAL VERIFICATION CODE (BACKUP IF QR CANNOT BE SCANNED)', contentX + 14, y + 12, {
        width: contentW - 28,
        align: 'center',
      });
    doc
      .fillColor('#112d28')
      .font('Courier-Bold')
      .fontSize(10.5)
      .text(qrToken, contentX + 14, y + 30, {
        width: contentW - 28,
        align: 'center',
        ellipsis: true,
      });

    y += 84;
    doc
      .fillColor('#667c75')
      .font('Helvetica')
      .fontSize(9)
      .text(
        'Important: Carry a digital or printed copy of this ticket. For group bookings, gate staff can admit members incrementally up to your confirmed headcount. Do not share your QR token publicly.',
        contentX,
        y,
        { width: contentW, align: 'center', lineGap: 3 },
      );

    return collectPdfBuffer(doc);
  }

  async generateReceiptPdfBuffer(params: {
    registration: DocumentRegistrationInput;
    event?: DocumentEventInput | null;
    pass?: DocumentPassInput | null;
  }): Promise<Buffer> {
    const { registration, event, pass } = params;
    const bookingRef = registration.publicId || `REG-${registration.id}`;
    const invoiceNo = `INV-${bookingRef}`;
    const eventName = event?.name || registration.eventNameSnapshot || 'Gather Event';
    const eventLocation = event?.location || 'Venue on event listing';
    const passName = pass?.name || registration.passNameSnapshot || 'Event Pass';
    const qty = Math.max(1, Number(registration.quantity || 1));
    const totalAmount = Number(registration.amount || 0);
    const unitPrice =
      Number(registration.passPriceSnapshot ?? pass?.price ?? (qty > 0 ? totalAmount / qty : 0)) || 0;
    const surgePct = Number(registration.priceIncreasePercentSnapshot || 0);
    const issueDate = formatReadableDate(registration.createdAt || new Date());
    const visitDate = formatReadableDate(registration.selectedDate);
    const visitTime = formatTimeWindow(
      registration.slotStartTimeSnapshot,
      registration.slotEndTimeSnapshot,
    );

    const organizerName =
      [event?.organizer?.firstName, event?.organizer?.lastName].filter(Boolean).join(' ').trim()
      || event?.organizer?.company
      || 'Gather Event Organizer';
    const organizerCompany = event?.organizer?.company || '';
    const organizerEmail = event?.organizer?.email || '';

    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `Gather Payment Receipt - ${invoiceNo}`,
        Author: 'Gather Events Platform',
        Subject: `Payment receipt for ${bookingRef}`,
      },
    });

    const contentX = 48;
    const contentW = doc.page.width - 96;

    // Header
    doc.fillColor('#173c36').font('Helvetica-Bold').fontSize(24).text('gather.', contentX, 48);
    doc
      .fillColor('#5c736b')
      .font('Helvetica')
      .fontSize(9.5)
      .text('Event Ticketing & Visitor Operations Platform', contentX, 76);

    doc
      .fillColor('#112d28')
      .font('Helvetica-Bold')
      .fontSize(16)
      .text('PAYMENT RECEIPT', contentX, 48, { width: contentW, align: 'right' });
    doc
      .fillColor('#4e665f')
      .font('Helvetica')
      .fontSize(10)
      .text(`Receipt No: ${invoiceNo}`, contentX, 70, { width: contentW, align: 'right' })
      .text(`Booking ID: ${bookingRef}`, contentX, 85, { width: contentW, align: 'right' })
      .text(`Issued On: ${issueDate}`, contentX, 100, { width: contentW, align: 'right' });

    doc.moveTo(contentX, 126).lineTo(contentX + contentW, 126).lineWidth(1).strokeColor('#d8e4dd').stroke();

    // Billed To & Organizer Info
    const colW = (contentW - 20) / 2;
    let y = 144;

    doc.fillColor('#18794e').font('Helvetica-Bold').fontSize(9).text('BILLED TO (ATTENDEE)', contentX, y);
    doc.fillColor('#112d28').font('Helvetica-Bold').fontSize(11.5).text(registration.attendeeName || 'Visitor', contentX, y + 15, { width: colW });
    doc.fillColor('#49615a').font('Helvetica').fontSize(10);
    if (registration.email) doc.text(registration.email, contentX, doc.y + 3, { width: colW });
    if (registration.phone) doc.text(registration.phone, contentX, doc.y + 2, { width: colW });

    const rightX = contentX + colW + 20;
    doc.fillColor('#18794e').font('Helvetica-Bold').fontSize(9).text('EVENT ORGANIZER', rightX, y);
    doc.fillColor('#112d28').font('Helvetica-Bold').fontSize(11.5).text(organizerCompany || organizerName, rightX, y + 15, { width: colW });
    doc.fillColor('#49615a').font('Helvetica').fontSize(10);
    if (organizerCompany && organizerName !== organizerCompany) {
      doc.text(`Host: ${organizerName}`, rightX, doc.y + 3, { width: colW });
    }
    if (organizerEmail) doc.text(organizerEmail, rightX, doc.y + 2, { width: colW });

    // Event summary strip
    y = 228;
    doc.roundedRect(contentX, y, contentW, 56, 8).fillAndStroke('#f4f8f5', '#dce7e0');
    doc.fillColor('#5c736b').font('Helvetica-Bold').fontSize(8.5).text('EVENT & SCHEDULE', contentX + 14, y + 10);
    doc.fillColor('#112d28').font('Helvetica-Bold').fontSize(12).text(eventName, contentX + 14, y + 23, { width: contentW - 28, ellipsis: true });
    doc
      .fillColor('#4e665f')
      .font('Helvetica')
      .fontSize(9.5)
      .text(
        `${eventLocation}  |  Visit: ${visitDate}${visitTime ? ` (${visitTime})` : ''}`,
        contentX + 14,
        y + 40,
        { width: contentW - 28, ellipsis: true },
      );

    // Line items table
    y = 308;
    doc.roundedRect(contentX, y, contentW, 28, 6).fill('#173c36');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9.5);
    doc.text('DESCRIPTION', contentX + 12, y + 9, { width: 230 });
    doc.text('QTY', contentX + 250, y + 9, { width: 45, align: 'center' });
    doc.text('UNIT PRICE', contentX + 300, y + 9, { width: 95, align: 'right' });
    doc.text('AMOUNT', contentX + 400, y + 9, { width: contentW - 412, align: 'right' });

    y += 36;
    const lineDesc = `${passName}${surgePct > 0 ? ` (incl. ${surgePct}% dynamic tier)` : ''}`;
    doc.fillColor('#112d28').font('Helvetica-Bold').fontSize(10.5).text(lineDesc, contentX + 12, y, { width: 230 });
    doc.fillColor('#49615a').font('Helvetica').fontSize(10);
    doc.text(String(qty), contentX + 250, y, { width: 45, align: 'center' });
    doc.text(formatInrAscii(unitPrice), contentX + 300, y, { width: 95, align: 'right' });
    doc.fillColor('#112d28').font('Helvetica-Bold').text(formatInrAscii(totalAmount), contentX + 400, y, {
      width: contentW - 412,
      align: 'right',
    });

    y += 36;
    doc.moveTo(contentX, y).lineTo(contentX + contentW, y).lineWidth(1).strokeColor('#dce7e0').stroke();
    y += 18;

    // Totals block
    const summaryX = contentX + contentW - 230;
    doc.fillColor('#5a7068').font('Helvetica').fontSize(10).text('Subtotal', summaryX, y);
    doc.fillColor('#112d28').font('Helvetica').text(formatInrAscii(totalAmount), summaryX, y, { width: 230, align: 'right' });
    y += 18;
    doc.fillColor('#5a7068').text('Platform Convenience Fee', summaryX, y);
    doc.fillColor('#112d28').text('INR 0.00', summaryX, y, { width: 230, align: 'right' });
    y += 22;

    doc.roundedRect(summaryX - 10, y - 6, 240, 34, 8).fill('#eef6f1');
    doc.fillColor('#145c3c').font('Helvetica-Bold').fontSize(11).text('TOTAL PAID', summaryX, y + 4);
    doc.text(formatInrAscii(totalAmount), summaryX, y + 4, { width: 220, align: 'right' });

    y += 56;
    const statusText = String(registration.status || 'confirmed').toUpperCase();
    doc.fillColor('#145c3c').font('Helvetica-Bold').fontSize(10).text(`Payment Status: ${statusText}`, contentX, y);
    doc
      .fillColor('#60766f')
      .font('Helvetica')
      .fontSize(9)
      .text(
        'All ticket prices shown are inclusive of applicable organizer taxes unless specified separately by the organizer. This is a computer-generated receipt issued by Gather.',
        contentX,
        y + 18,
        { width: contentW, lineGap: 3 },
      );

    return collectPdfBuffer(doc);
  }

  generateCalendarIcs(params: {
    registration: DocumentRegistrationInput;
    event?: DocumentEventInput | null;
    pass?: DocumentPassInput | null;
  }): string {
    const { registration, event, pass } = params;
    const bookingRef = registration.publicId || `REG-${registration.id}`;
    const eventName = event?.name || registration.eventNameSnapshot || 'Gather Event';
    const location = event?.location || '';
    const passName = pass?.name || registration.passNameSnapshot || 'Event Pass';
    const qty = Math.max(1, Number(registration.quantity || 1));
    const timeZone = event?.timeZone || 'UTC';
    const nowStamp = formatIcsUtcStamp(new Date());

    const selectedDateStr = registration.selectedDate
      ? String(registration.selectedDate).trim().slice(0, 10)
      : '';

    let dtStartLine: string;
    let dtEndLine: string;

    if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDateStr) && registration.slotStartTimeSnapshot) {
      const startLocal = formatIcsFloatingDateTime(selectedDateStr, registration.slotStartTimeSnapshot);
      const endLocal = formatIcsFloatingDateTime(
        selectedDateStr,
        registration.slotEndTimeSnapshot || registration.slotStartTimeSnapshot,
      );
      dtStartLine = `DTSTART;TZID=${timeZone}:${startLocal}`;
      dtEndLine = `DTEND;TZID=${timeZone}:${endLocal}`;
    } else if (event?.startDate && !Number.isNaN(new Date(event.startDate).getTime())) {
      const startDt = new Date(event.startDate);
      const endDt =
        event.endDate && !Number.isNaN(new Date(event.endDate).getTime())
          ? new Date(event.endDate)
          : new Date(startDt.getTime() + 2 * 60 * 60 * 1000);
      dtStartLine = `DTSTART:${formatIcsUtcStamp(startDt)}`;
      dtEndLine = `DTEND:${formatIcsUtcStamp(endDt)}`;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDateStr)) {
      const dateCompact = selectedDateStr.replace(/-/g, '');
      const nextDay = new Date(`${selectedDateStr}T00:00:00Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const nextCompact = nextDay.toISOString().slice(0, 10).replace(/-/g, '');
      dtStartLine = `DTSTART;VALUE=DATE:${dateCompact}`;
      dtEndLine = `DTEND;VALUE=DATE:${nextCompact}`;
    } else {
      const fallbackStart = new Date();
      const fallbackEnd = new Date(fallbackStart.getTime() + 2 * 60 * 60 * 1000);
      dtStartLine = `DTSTART:${formatIcsUtcStamp(fallbackStart)}`;
      dtEndLine = `DTEND:${formatIcsUtcStamp(fallbackEnd)}`;
    }

    const descParts = [
      `Booking Reference: ${bookingRef}`,
      `Pass: ${passName} (${qty} ${qty === 1 ? 'person' : 'people'})`,
      `Attendee: ${registration.attendeeName || 'Registered Visitor'}`,
      registration.qrToken ? `Entry Code: ${registration.qrToken}` : '',
      'Bring your Gather QR pass for smooth gate check-in.',
    ].filter(Boolean);

    const rawLines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Gather Events//Visitor Operations//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${bookingRef}@gather.events`,
      `DTSTAMP:${nowStamp}`,
      dtStartLine,
      dtEndLine,
      `SUMMARY:${escapeIcsText(eventName)}`,
      ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
      `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
      'STATUS:CONFIRMED',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Reminder: ${eventName} starts in 24 hours (${bookingRef})`)}`,
      'TRIGGER:-PT24H',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Starting soon: ${eventName} in 2 hours (${bookingRef})`)}`,
      'TRIGGER:-PT2H',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ];

    return `${rawLines.map(foldIcsLine).join('\r\n')}\r\n`;
  }
}
