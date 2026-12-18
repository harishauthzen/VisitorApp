export type BookingMode = 'auto' | 'open' | 'closed';

export type EventPhase = 'upcoming' | 'ongoing' | 'ended';

export type BookingState =
  | 'draft'
  | 'upcoming'
  | 'active'
  | 'closed'
  | 'sold_out'
  | 'ended';

export const VALID_BOOKING_MODES: readonly BookingMode[] = [
  'auto',
  'open',
  'closed',
] as const;

export interface EventStatePassInput {
  totalSlots: number;
  soldSlots: number;
  isActive?: boolean;
}

export interface EventStateTimeSlotInput {
  slotDate: string;
  startTime: string;
  endTime: string;
  bookedSlots: number;
  isActive?: boolean;
}

export interface EventStateInput {
  startDate: Date | string;
  endDate: Date | string;
  timeZone?: string | null;
  isActive?: boolean;
  isPublished?: boolean;
  bookingMode?: string | null;
  bookingStartDate?: Date | string | null;
  bookingEndDate?: Date | string | null;
  timeSlotsEnabled?: boolean;
  passes?: EventStatePassInput[];
  timeSlots?: EventStateTimeSlotInput[];
}

export interface ResolvedEventState {
  eventPhase: EventPhase;
  bookingState: BookingState;
  canBook: boolean;
  bookingMessage: string;
  isSoldOut: boolean;
  bookingMode: BookingMode;
  isPublished: boolean;
  bookingStartDate: Date | null;
  bookingEndDate: Date | null;
}

export function normalizeBookingMode(value: unknown): BookingMode {
  if (value === 'open' || value === 'closed' || value === 'auto') {
    return value;
  }
  return 'auto';
}

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatInEventTimeZone(date: Date, timeZone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  };
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-IN', { ...options, timeZone }).format(date);
    } catch {
      // Fallback to default timezone if an invalid timezone slips through.
    }
  }
  return new Intl.DateTimeFormat('en-IN', options).format(date);
}

function getDateTimePartsInZone(date: Date, timeZone?: string | null): {
  date: string;
  timeSeconds: number;
} {
  const safeZone = timeZone || 'UTC';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
  }
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    timeSeconds:
      Number(values.hour) * 3600 + Number(values.minute) * 60 + Number(values.second),
  };
}

function parseTimeSeconds(value: string): number {
  const [hours = '0', minutes = '0', seconds = '0'] = String(value || '').split(':');
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function isTimeSlotEnded(
  slot: EventStateTimeSlotInput,
  now: Date,
  timeZone?: string | null,
): boolean {
  const nowParts = getDateTimePartsInZone(now, timeZone);
  if (slot.slotDate < nowParts.date) return true;
  if (slot.slotDate === nowParts.date && parseTimeSeconds(slot.endTime) <= nowParts.timeSeconds) {
    return true;
  }
  return false;
}

function computeSoldOut(event: EventStateInput, now: Date): boolean {
  if (!Array.isArray(event.passes)) return false;

  const activePasses = event.passes.filter((pass) => pass.isActive !== false);
  if (activePasses.length === 0) return false;

  if (event.timeSlotsEnabled) {
    const totalPassCapacityPerSlot = activePasses.reduce(
      (sum, pass) => sum + Math.max(0, Number(pass.totalSlots || 0)),
      0,
    );
    if (totalPassCapacityPerSlot <= 0) return true;

    if (!Array.isArray(event.timeSlots)) return false;
    const activeSlots = event.timeSlots.filter((slot) => slot.isActive !== false);
    if (activeSlots.length === 0) return false;

    const remainingSlots = activeSlots.filter(
      (slot) => !isTimeSlotEnded(slot, now, event.timeZone),
    );
    if (remainingSlots.length === 0) return false;

    return remainingSlots.every(
      (slot) => Number(slot.bookedSlots || 0) >= totalPassCapacityPerSlot,
    );
  }

  return activePasses.every(
    (pass) => Math.max(0, Number(pass.totalSlots || 0) - Number(pass.soldSlots || 0)) === 0,
  );
}

export function resolveEventState(
  event: EventStateInput,
  now: Date = new Date(),
): ResolvedEventState {
  const startDate = toValidDate(event.startDate);
  const endDate = toValidDate(event.endDate);
  const bookingStartDate = toValidDate(event.bookingStartDate);
  const bookingEndDate = toValidDate(event.bookingEndDate);
  const bookingMode = normalizeBookingMode(event.bookingMode);
  const isPublished = event.isPublished !== false;
  const timeZone = event.timeZone ?? 'UTC';

  const eventPhase: EventPhase =
    endDate && now >= endDate
      ? 'ended'
      : startDate && now >= startDate
        ? 'ongoing'
        : 'upcoming';

  const isSoldOut = computeSoldOut(event, now);

  let bookingState: BookingState;
  let bookingMessage: string;

  if (!isPublished) {
    bookingState = 'draft';
    bookingMessage = 'This event is a draft and not visible to visitors yet.';
  } else if (eventPhase === 'ended') {
    bookingState = 'ended';
    bookingMessage = 'This event has ended.';
  } else if (bookingMode === 'closed') {
    bookingState = 'closed';
    bookingMessage = 'Booking is currently closed by the organizer.';
  } else if (
    bookingMode === 'auto' &&
    bookingEndDate &&
    now >= bookingEndDate
  ) {
    bookingState = 'closed';
    bookingMessage = `Booking closed on ${formatInEventTimeZone(bookingEndDate, timeZone)}.`;
  } else if (
    bookingMode === 'auto' &&
    bookingStartDate &&
    now < bookingStartDate
  ) {
    bookingState = 'upcoming';
    bookingMessage = `Booking opens on ${formatInEventTimeZone(bookingStartDate, timeZone)}.`;
  } else if (event.isActive === false && bookingMode !== 'open') {
    bookingState = 'closed';
    bookingMessage = 'Booking is currently closed.';
  } else if (isSoldOut) {
    bookingState = 'sold_out';
    bookingMessage = 'All passes for this event are currently sold out.';
  } else {
    bookingState = 'active';
    bookingMessage =
      bookingMode === 'auto' && bookingEndDate
        ? `Booking open until ${formatInEventTimeZone(bookingEndDate, timeZone)}.`
        : 'Booking is open.';
  }

  return {
    eventPhase,
    bookingState,
    canBook: bookingState === 'active',
    bookingMessage,
    isSoldOut,
    bookingMode,
    isPublished,
    bookingStartDate,
    bookingEndDate,
  };
}
