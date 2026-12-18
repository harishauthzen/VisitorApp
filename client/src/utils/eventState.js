import { getBrowserTimeZone } from './eventTime.js'

const BOOKING_STATE_ORDER = {
  active: 0,
  upcoming: 1,
  sold_out: 2,
  closed: 3,
  draft: 4,
  ended: 5,
}

const BOOKING_STATE_META = {
  active: {
    label: 'Booking Open',
    shortLabel: 'Open',
    visitorCardBadge: 'BOOKING OPEN',
    tone: 'active',
    ctaLabel: 'Reserve this pass',
  },
  upcoming: {
    label: 'Upcoming',
    shortLabel: 'Upcoming',
    visitorCardBadge: 'UPCOMING',
    tone: 'upcoming',
    ctaLabel: 'Booking opens soon',
  },
  closed: {
    label: 'Booking Closed',
    shortLabel: 'Closed',
    visitorCardBadge: 'BOOKING CLOSED',
    tone: 'closed',
    ctaLabel: 'Booking closed',
  },
  sold_out: {
    label: 'Sold Out',
    shortLabel: 'Sold out',
    visitorCardBadge: 'SOLD OUT',
    tone: 'sold-out',
    ctaLabel: 'Sold out',
  },
  draft: {
    label: 'Draft',
    shortLabel: 'Draft',
    visitorCardBadge: 'DRAFT',
    tone: 'draft',
    ctaLabel: 'Not published',
  },
  ended: {
    label: 'Ended',
    shortLabel: 'Ended',
    visitorCardBadge: 'ENDED',
    tone: 'ended',
    ctaLabel: 'Event ended',
  },
}

const EVENT_PHASE_LABELS = {
  upcoming: 'Scheduled',
  ongoing: 'Live now',
  ended: 'Ended',
}

function toValidDate(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatEventTimestamp(value, timeZone) {
  const date = toValidDate(value)
  if (!date) return ''
  const options = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }
  const tz = timeZone || getBrowserTimeZone()
  try {
    return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: tz }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-IN', options).format(date)
  }
}

export function computeLiveEventState(event, now = new Date()) {
  const startDate = toValidDate(event?.startDate)
  const endDate = toValidDate(event?.endDate)
  const bookingStartDate = toValidDate(event?.bookingStartDate)
  const bookingEndDate = toValidDate(event?.bookingEndDate)
  const bookingMode = event?.bookingMode === 'open' || event?.bookingMode === 'closed'
    ? event.bookingMode
    : 'auto'
  const isPublished = event?.isPublished !== false
  const timeZone = event?.timeZone || getBrowserTimeZone()

  const eventPhase = endDate && now >= endDate
    ? 'ended'
    : startDate && now >= startDate
      ? 'ongoing'
      : 'upcoming'

  let bookingState
  let bookingMessage

  if (!isPublished) {
    bookingState = 'draft'
    bookingMessage = 'Hidden from visitors until published.'
  } else if (eventPhase === 'ended') {
    bookingState = 'ended'
    bookingMessage = 'This event has ended.'
  } else if (bookingMode === 'closed') {
    bookingState = 'closed'
    bookingMessage = 'Booking is currently closed by the organizer.'
  } else if (bookingMode === 'auto' && bookingEndDate && now >= bookingEndDate) {
    bookingState = 'closed'
    bookingMessage = `Booking closed on ${formatEventTimestamp(bookingEndDate, timeZone)}.`
  } else if (bookingMode === 'auto' && bookingStartDate && now < bookingStartDate) {
    bookingState = 'upcoming'
    bookingMessage = `Booking opens on ${formatEventTimestamp(bookingStartDate, timeZone)}.`
  } else if (event?.isActive === false && bookingMode !== 'open') {
    bookingState = 'closed'
    bookingMessage = 'Booking is currently closed.'
  } else if (event?.isSoldOut === true) {
    bookingState = 'sold_out'
    bookingMessage = 'All passes for this event are currently sold out.'
  } else {
    bookingState = 'active'
    bookingMessage = bookingMode === 'auto' && bookingEndDate
      ? `Booking open until ${formatEventTimestamp(bookingEndDate, timeZone)}.`
      : 'Booking is open.'
  }

  return {
    eventPhase,
    bookingState,
    canBook: bookingState === 'active',
    bookingMessage,
    bookingMode,
    isPublished,
  }
}

export function getEventStateMeta(event) {
  const computed = computeLiveEventState(event)
  const bookingState = event?.bookingState && BOOKING_STATE_META[event.bookingState]
    ? event.bookingState
    : computed.bookingState
  const eventPhase = event?.eventPhase && EVENT_PHASE_LABELS[event.eventPhase]
    ? event.eventPhase
    : computed.eventPhase
  const meta = BOOKING_STATE_META[bookingState] || BOOKING_STATE_META.active
  const canBook = typeof event?.canBook === 'boolean' ? event.canBook : bookingState === 'active'
  const bookingMessage = event?.bookingMessage || computed.bookingMessage

  return {
    ...meta,
    bookingState,
    eventPhase,
    eventPhaseLabel: EVENT_PHASE_LABELS[eventPhase] || 'Scheduled',
    canBook,
    bookingMessage,
    sortRank: BOOKING_STATE_ORDER[bookingState] ?? 9,
    bookingMode: event?.bookingMode || computed.bookingMode,
    isPublished: event?.isPublished !== false,
  }
}

export function compareEventsByBookingState(left, right) {
  const leftMeta = getEventStateMeta(left)
  const rightMeta = getEventStateMeta(right)
  if (leftMeta.sortRank !== rightMeta.sortRank) {
    return leftMeta.sortRank - rightMeta.sortRank
  }
  const leftDate = Date.parse(left?.startDate) || 0
  const rightDate = Date.parse(right?.startDate) || 0
  if (leftMeta.bookingState === 'ended') {
    return rightDate - leftDate
  }
  return leftDate - rightDate
}
