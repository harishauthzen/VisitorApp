import { describe, expect, it } from 'vitest';
import { resolveEventState } from './event-state.js';

describe('resolveEventState', () => {
  const now = new Date('2026-05-10T10:00:00.000Z');
  const baseEvent = {
    startDate: '2026-05-20T09:00:00.000Z',
    endDate: '2026-05-22T18:00:00.000Z',
    timeZone: 'UTC',
    isActive: true,
    isPublished: true,
    bookingMode: 'auto',
    bookingStartDate: null,
    bookingEndDate: null,
    timeSlotsEnabled: false,
    passes: [{ totalSlots: 50, soldSlots: 10, isActive: true }],
  };

  it('returns active when published, in window, and seats remain', () => {
    const state = resolveEventState(baseEvent, now);
    expect(state.eventPhase).toBe('upcoming');
    expect(state.bookingState).toBe('active');
    expect(state.canBook).toBe(true);
    expect(state.isSoldOut).toBe(false);
  });

  it('returns draft when event is unpublished', () => {
    const state = resolveEventState({ ...baseEvent, isPublished: false }, now);
    expect(state.bookingState).toBe('draft');
    expect(state.canBook).toBe(false);
  });

  it('returns upcoming when bookingStartDate is in the future in auto mode', () => {
    const state = resolveEventState(
      { ...baseEvent, bookingStartDate: '2026-05-15T10:00:00.000Z' },
      now,
    );
    expect(state.bookingState).toBe('upcoming');
    expect(state.canBook).toBe(false);
    expect(state.bookingMessage).toContain('Booking opens on');
  });

  it('allows force-open to override future bookingStartDate before endDate', () => {
    const state = resolveEventState(
      {
        ...baseEvent,
        bookingMode: 'open',
        bookingStartDate: '2026-05-15T10:00:00.000Z',
      },
      now,
    );
    expect(state.bookingState).toBe('active');
    expect(state.canBook).toBe(true);
  });

  it('returns closed when bookingMode is closed or bookingEndDate has passed', () => {
    const manualClosed = resolveEventState(
      { ...baseEvent, bookingMode: 'closed' },
      now,
    );
    expect(manualClosed.bookingState).toBe('closed');
    expect(manualClosed.canBook).toBe(false);

    const scheduleClosed = resolveEventState(
      { ...baseEvent, bookingEndDate: '2026-05-09T23:59:00.000Z' },
      now,
    );
    expect(scheduleClosed.bookingState).toBe('closed');
    expect(scheduleClosed.canBook).toBe(false);
    expect(scheduleClosed.bookingMessage).toContain('Booking closed on');
  });

  it('returns sold_out when all active passes are full', () => {
    const state = resolveEventState(
      {
        ...baseEvent,
        passes: [
          { totalSlots: 20, soldSlots: 20, isActive: true },
          { totalSlots: 50, soldSlots: 0, isActive: false },
        ],
      },
      now,
    );
    expect(state.bookingState).toBe('sold_out');
    expect(state.canBook).toBe(false);
    expect(state.isSoldOut).toBe(true);
  });

  it('returns ended once event endDate passes even if bookingMode is open', () => {
    const state = resolveEventState(
      {
        ...baseEvent,
        bookingMode: 'open',
        startDate: '2026-05-01T09:00:00.000Z',
        endDate: '2026-05-05T18:00:00.000Z',
      },
      now,
    );
    expect(state.eventPhase).toBe('ended');
    expect(state.bookingState).toBe('ended');
    expect(state.canBook).toBe(false);
  });

  it('reports ongoing eventPhase while between startDate and endDate', () => {
    const state = resolveEventState(
      {
        ...baseEvent,
        startDate: '2026-05-09T09:00:00.000Z',
        endDate: '2026-05-12T18:00:00.000Z',
      },
      now,
    );
    expect(state.eventPhase).toBe('ongoing');
    expect(state.bookingState).toBe('active');
    expect(state.canBook).toBe(true);
  });

  it('ignores expired past time slots when computing sold_out state', () => {
    const state = resolveEventState(
      {
        ...baseEvent,
        startDate: '2026-05-09T09:00:00.000Z',
        endDate: '2026-05-12T18:00:00.000Z',
        timeSlotsEnabled: true,
        passes: [{ totalSlots: 10, soldSlots: 10, isActive: true }],
        timeSlots: [
          {
            slotDate: '2026-05-09',
            startTime: '09:00:00',
            endTime: '11:00:00',
            bookedSlots: 2,
            isActive: true,
          },
          {
            slotDate: '2026-05-10',
            startTime: '14:00:00',
            endTime: '16:00:00',
            bookedSlots: 10,
            isActive: true,
          },
        ],
      },
      now,
    );
    expect(state.isSoldOut).toBe(true);
    expect(state.bookingState).toBe('sold_out');
    expect(state.canBook).toBe(false);
  });
});
