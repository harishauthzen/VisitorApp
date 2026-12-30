import { describe, expect, it } from 'vitest';
import { DocumentGeneratorService } from './document-generator.service.js';

describe('DocumentGeneratorService', () => {
  const generator = new DocumentGeneratorService();

  const sampleRegistration = {
    id: 42,
    publicId: 'REG-7K4M2P',
    attendeeName: 'Aarav Sharma',
    email: 'aarav@example.com',
    phone: '9876543210',
    quantity: 2,
    amount: 1500,
    status: 'confirmed',
    selectedDate: '2026-12-31',
    slotStartTimeSnapshot: '18:00:00',
    slotEndTimeSnapshot: '20:00:00',
    eventNameSnapshot: 'Gather Winter Summit',
    passNameSnapshot: 'VIP Pass',
    passPriceSnapshot: '750',
    priceIncreasePercentSnapshot: 10,
    qrToken: 'EVT-9T2N6B:REG-7K4M2P:SIG123456',
    createdAt: new Date('2026-12-30T09:00:00.000Z'),
  };

  const sampleEvent = {
    id: 9,
    publicId: 'EVT-9T2N6B',
    name: 'Gather Winter Summit',
    location: 'Hall 4, Convention Center, Ahmedabad',
    timeZone: 'Asia/Kolkata',
    startDate: new Date('2026-12-31T12:30:00.000Z'),
    endDate: new Date('2026-12-31T17:30:00.000Z'),
    organizer: {
      firstName: 'Nik',
      lastName: 'Patel',
      company: 'Club 777 Events',
      email: 'nik@example.com',
    },
  };

  it('generates a valid PDF ticket buffer with embedded QR code', async () => {
    const buffer = await generator.generateTicketPdfBuffer({
      registration: sampleRegistration,
      event: sampleEvent,
    });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(2000);
    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('generates a valid PDF payment receipt buffer', async () => {
    const buffer = await generator.generateReceiptPdfBuffer({
      registration: sampleRegistration,
      event: sampleEvent,
    });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1500);
    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('generates an RFC 5545 .ics calendar invite with timezone, slot, and reminders', () => {
    const ics = generator.generateCalendarIcs({
      registration: sampleRegistration,
      event: sampleEvent,
    });

    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('UID:REG-7K4M2P@gather.events');
    expect(ics).toContain('DTSTART;TZID=Asia/Kolkata:20261231T180000');
    expect(ics).toContain('DTEND;TZID=Asia/Kolkata:20261231T200000');
    expect(ics).toContain('SUMMARY:Gather Winter Summit');
    expect(ics).toContain('LOCATION:Hall 4\\, Convention Center\\, Ahmedabad');
    expect(ics).toContain('TRIGGER:-PT24H');
    expect(ics).toContain('TRIGGER:-PT2H');
    expect(ics).toContain('END:VCALENDAR');
  });
});
