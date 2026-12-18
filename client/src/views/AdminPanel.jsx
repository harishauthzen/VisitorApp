import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAdminController } from '../controllers/useAdminController.js'
import NameInput from './NameInput.jsx'
import AdminQrScanner from './AdminQrScanner.jsx'
import DateTimePicker from './DateTimePicker.jsx'
import { getBrowserTimeZone, getDateTimeParts, localDateTimeToIso } from '../utils/eventTime.js'
import {
  compareEventsByBookingState,
  computeLiveEventState,
  formatEventTimestamp,
  getEventStateMeta,
} from '../utils/eventState.js'
import { sanitizeName } from '../utils/nameText.js'

const PAGE_SIZE = 10

function registrationEventName(registration) {
  const snapshot = registration.eventNameSnapshot
  return snapshot && snapshot !== 'Deleted event'
    ? snapshot
    : registration.event?.name || snapshot || 'Deleted event'
}

function registrationPassName(registration) {
  if (registration.passName && registration.passName !== 'Deleted pass') {
    return registration.passName
  }
  const snapshot = registration.passNameSnapshot
  return snapshot && snapshot !== 'Deleted pass'
    ? snapshot
    : (registration.pass?.name !== 'Deleted pass' ? registration.pass?.name : null) || snapshot || 'Deleted pass'
}

function registrationPassPrice(registration) {
  return registration.passPrice ?? registration.passPriceSnapshot ?? registration.pass?.price
}

function getPageItems(items, page) {
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const startIndex = (currentPage - 1) * PAGE_SIZE

  return {
    items: items.slice(startIndex, startIndex + PAGE_SIZE),
    currentPage,
    pageCount,
    startIndex,
  }
}

function useTableSelection(allItems, pageItems) {
  const [selectedIds, setSelectedIds] = useState([])
  const validIdSet = useMemo(
    () => new Set(allItems.filter((item) => item.id != null).map((item) => item.id)),
    [allItems],
  )
  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => validIdSet.has(id)),
    [selectedIds, validIdSet],
  )
  const selectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds])
  const pageIds = useMemo(
    () => pageItems.filter((item) => item.id != null).map((item) => item.id),
    [pageItems],
  )
  const pageSelectedCount = pageIds.filter((id) => selectedSet.has(id)).length
  const allPageSelected = pageIds.length > 0 && pageSelectedCount === pageIds.length
  const somePageSelected = pageSelectedCount > 0 && !allPageSelected

  function toggleOne(id) {
    const next = new Set(activeSelectedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedIds([...next])
  }

  function togglePage() {
    const next = new Set(activeSelectedIds)
    if (allPageSelected) {
      pageIds.forEach((id) => next.delete(id))
    } else {
      pageIds.forEach((id) => next.add(id))
    }
    setSelectedIds([...next])
  }

  function selectAll() {
    setSelectedIds([...validIdSet])
  }

  function clear() {
    setSelectedIds([])
  }

  function removeIds(ids) {
    const removedSet = new Set(ids)
    setSelectedIds((prev) => prev.filter((id) => !removedSet.has(id)))
  }

  return {
    selectedIds: activeSelectedIds,
    selectedSet,
    selectedCount: activeSelectedIds.length,
    totalCount: validIdSet.size,
    allPageSelected,
    somePageSelected,
    toggleOne,
    togglePage,
    selectAll,
    clear,
    removeIds,
  }
}

function SelectAllCheckbox({ checked, indeterminate, disabled, onChange, ariaLabel }) {
  const checkboxRef = useRef(null)

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = indeterminate
    }
  }, [indeterminate])

  return (
    <input
      ref={checkboxRef}
      type="checkbox"
      className="admin-table-checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={ariaLabel}
    />
  )
}

function BulkActionBar({
  selectedCount,
  totalCount,
  allPageSelected,
  onSelectAll,
  onClear,
  onRestore,
  restoreLabel = 'Restore selected',
  restoreCount = selectedCount,
  restoreDisabled = false,
  restoreTitle,
  onDelete,
  deleteLabel,
  busy,
  busyAction = '',
}) {
  if (selectedCount === 0) return null

  return (
    <div className="admin-bulk-bar" role="region" aria-label="Bulk selection actions">
      <div className="admin-bulk-summary">
        <strong>{selectedCount} selected</strong>
        {allPageSelected && selectedCount < totalCount && (
          <button type="button" className="admin-bulk-link" onClick={onSelectAll} disabled={busy}>
            Select all {totalCount}
          </button>
        )}
        <button type="button" className="admin-bulk-link" onClick={onClear} disabled={busy}>
          Clear selection
        </button>
      </div>
      <div className="admin-bulk-actions">
        {onRestore && (
          <button
            type="button"
            className="admin-secondary-button row-edit-button admin-bulk-restore-button"
            onClick={onRestore}
            disabled={busy || restoreDisabled}
            title={restoreTitle}
          >
            <Icon name="restore" /> {busy && busyAction === 'restore' ? 'Restoring…' : `${restoreLabel} (${restoreCount})`}
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            className="admin-secondary-button row-edit-button admin-bulk-delete-button"
            onClick={onDelete}
            disabled={busy}
          >
            <Icon name="trash" /> {busy && busyAction !== 'restore' ? 'Deleting…' : `${deleteLabel} (${selectedCount})`}
          </button>
        )}
      </div>
    </div>
  )
}

function Pagination({ total, page, onPageChange }) {
  if (total <= PAGE_SIZE) return null
  const pageCount = Math.ceil(total / PAGE_SIZE)
  const currentPage = Math.min(page, pageCount)
  const firstItem = (currentPage - 1) * PAGE_SIZE + 1
  const lastItem = Math.min(currentPage * PAGE_SIZE, total)

  return (
    <nav className="admin-pagination" aria-label="List pagination">
      <span>Showing {firstItem}–{lastItem} of {total}</span>
      <div>
        <button type="button" className="admin-secondary-button" onClick={() => onPageChange(currentPage - 1)} disabled={currentPage === 1}>Previous</button>
        <span className="admin-pagination-page">Page {currentPage} of {pageCount}</span>
        <button type="button" className="admin-secondary-button" onClick={() => onPageChange(currentPage + 1)} disabled={currentPage === pageCount}>Next</button>
      </div>
    </nav>
  )
}

function formatMoney(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

function formatDate(value, withTime = false) {
  if (!value) return 'Not set'
  if (!withTime) {
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim())
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch.map(Number)
      return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    }
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not set'
  return date.toLocaleString('en-IN', withTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { day: '2-digit', month: 'short', year: 'numeric' })
}

function Icon({ name, className = '' }) {
  const paths = {
    overview: <><path d="M3 3h8v8H3z" /><path d="M13 3h8v5h-8z" /><path d="M13 10h8v11h-8z" /><path d="M3 13h8v8H3z" /></>,
    events: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
    registrations: <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>,
    eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.5-2L20 12M4 12l2.9 5a7 7 0 0 0 11.5-2" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    edit: <><path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15z" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6m4 4v7m6-7v7" /></>,
    restore: <><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2" /></>,
    qr: (<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><path d="M14 14h3v3h-3z" />
      <path d="M19 14v3h2" /><path d="M14 19h3v2" /><path d="M19 19h2v2" /></>),
    history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  }
  return <svg className={`admin-icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function Metric({ label, value, note, icon, accent }) {
  return (
    <article className="admin-metric">
      <span className={`metric-symbol metric-${accent}`}><Icon name={icon} /></span>
      <div><p>{label}</p><strong>{value}</strong><span>{note}</span></div>
    </article>
  )
}

function getQuickBookingAction(event) {
  const meta = getEventStateMeta(event)
  if (meta.bookingState === 'ended') return null
  if (!meta.isPublished) {
    return {
      label: 'Publish',
      patch: { isPublished: true },
      message: `“${event.name}” published and visible to visitors.`,
      tone: 'publish',
    }
  }
  if (meta.bookingState === 'closed') {
    const endWindowPassed = Boolean(event.bookingEndDate && new Date(event.bookingEndDate) <= new Date())
    return {
      label: 'Reopen',
      patch: { bookingMode: endWindowPassed ? 'open' : 'auto' },
      message: `Booking reopened for “${event.name}”.`,
      tone: 'reopen',
    }
  }
  return {
    label: 'Close',
    patch: { bookingMode: 'closed' },
    message: `Booking closed for “${event.name}”.`,
    tone: 'close',
  }
}

function getEventSecondaryStateNote(event, meta) {
  const timeZone = event.timeZone || getBrowserTimeZone()
  if (meta.bookingState === 'draft') return 'Hidden from visitors'
  if (meta.bookingState === 'upcoming' && event.bookingStartDate) {
    return `Opens ${formatEventTimestamp(event.bookingStartDate, timeZone)}`
  }
  if (meta.bookingState === 'closed') {
    if (meta.bookingMode === 'closed') return 'Closed by organizer'
    if (event.bookingEndDate) return `Closed ${formatEventTimestamp(event.bookingEndDate, timeZone)}`
    return 'Registration closed'
  }
  if (meta.bookingState === 'sold_out') return '0 seats left'
  if (meta.bookingState === 'ended') return 'Past end time'
  if (meta.eventPhase === 'ongoing') return 'Event live now'
  if (meta.bookingMode === 'open') return 'Forced open'
  if (event.bookingEndDate) return `Closes ${formatEventTimestamp(event.bookingEndDate, timeZone)}`
  return 'Auto schedule'
}

function EventEditorWorkspace({ event, admin, onBack, onReload, onViewRegistrations, onCreated }) {
  const isEditing = Boolean(event?.id)
  const eventTimeZone = event?.timeZone || getBrowserTimeZone()
  const [formError, setFormError] = useState('')
  const [passDialog, setPassDialog] = useState(null)
  const [name, setName] = useState(() => sanitizeName(event?.name || ''))
  const [location, setLocation] = useState(() => event?.location || '')
  const [description, setDescription] = useState(() => event?.description || '')
  const [startDateValue, setStartDateValue] = useState(
    () => (event?.startDate ? getDateTimeParts(event.startDate, eventTimeZone).localDateTime : ''),
  )
  const [endDateValue, setEndDateValue] = useState(
    () => (event?.endDate ? getDateTimeParts(event.endDate, eventTimeZone).localDateTime : ''),
  )
  const [bookingStartDateValue, setBookingStartDateValue] = useState(
    () => (event?.bookingStartDate ? getDateTimeParts(event.bookingStartDate, eventTimeZone).localDateTime : ''),
  )
  const [bookingEndDateValue, setBookingEndDateValue] = useState(
    () => (event?.bookingEndDate ? getDateTimeParts(event.bookingEndDate, eventTimeZone).localDateTime : ''),
  )
  const [bookingMode, setBookingMode] = useState(
    () => (event?.bookingMode === 'open' || event?.bookingMode === 'closed' ? event.bookingMode : 'auto'),
  )
  const [isPublished, setIsPublished] = useState(() => event?.isPublished !== false)
  const [timeSlotsEnabled, setTimeSlotsEnabled] = useState(() => event?.timeSlotsEnabled === true)
  const [dynamicPricingEnabled, setDynamicPricingEnabled] = useState(() => event?.dynamicPricingEnabled === true)

  const livePreview = useMemo(() => {
    let previewStart = event?.startDate || null
    let previewEnd = event?.endDate || null
    let previewBookingStart = null
    let previewBookingEnd = null
    try {
      if (startDateValue) previewStart = localDateTimeToIso(startDateValue, eventTimeZone)
    } catch {
      // keep previous valid value while user edits
    }
    try {
      if (endDateValue) previewEnd = localDateTimeToIso(endDateValue, eventTimeZone)
    } catch {
      // keep previous valid value while user edits
    }
    try {
      if (bookingStartDateValue) previewBookingStart = localDateTimeToIso(bookingStartDateValue, eventTimeZone)
    } catch {
      // ignore incomplete value
    }
    try {
      if (bookingEndDateValue) previewBookingEnd = localDateTimeToIso(bookingEndDateValue, eventTimeZone)
    } catch {
      // ignore incomplete value
    }

    const rawPreview = {
      startDate: previewStart,
      endDate: previewEnd,
      bookingStartDate: previewBookingStart,
      bookingEndDate: previewBookingEnd,
      bookingMode,
      isPublished,
      timeZone: eventTimeZone,
      isActive: event?.isActive,
      isSoldOut: event?.isSoldOut,
    }
    const computed = computeLiveEventState(rawPreview)
    return {
      ...rawPreview,
      meta: getEventStateMeta({ ...rawPreview, ...computed }),
    }
  }, [
    event?.startDate,
    event?.endDate,
    event?.isActive,
    event?.isSoldOut,
    startDateValue,
    endDateValue,
    bookingStartDateValue,
    bookingEndDateValue,
    bookingMode,
    isPublished,
    eventTimeZone,
  ])

  async function handleEventSubmit(formEvent) {
    formEvent.preventDefault()
    setFormError('')
    const trimmedName = sanitizeName(name).trim()
    if (!trimmedName) {
      setFormError('Enter an event name.')
      return
    }
    if (!startDateValue || !endDateValue) {
      setFormError('Select both event start and end dates and times.')
      return
    }

    let startDate
    let endDate
    let bookingStartDate = null
    let bookingEndDate = null
    try {
      startDate = localDateTimeToIso(startDateValue, eventTimeZone)
      endDate = localDateTimeToIso(endDateValue, eventTimeZone)
      if (bookingStartDateValue) {
        bookingStartDate = localDateTimeToIso(bookingStartDateValue, eventTimeZone)
      }
      if (bookingEndDateValue) {
        bookingEndDate = localDateTimeToIso(bookingEndDateValue, eventTimeZone)
      }
    } catch (error) {
      setFormError(error.message || 'Enter valid dates and times.')
      return
    }

    const startMs = Date.parse(startDate)
    const endMs = Date.parse(endDate)
    if (endMs <= startMs) {
      setFormError('Event end date must be later than the start date.')
      return
    }
    if (bookingStartDate && Date.parse(bookingStartDate) >= endMs) {
      setFormError('Booking open time must be before the event end time.')
      return
    }
    if (bookingEndDate && Date.parse(bookingEndDate) > endMs) {
      setFormError('Booking close time cannot be after the event end time.')
      return
    }
    if (bookingStartDate && bookingEndDate && Date.parse(bookingEndDate) <= Date.parse(bookingStartDate)) {
      setFormError('Booking close time must be after the booking open time.')
      return
    }

    const payload = {
      name: trimmedName,
      description: description.trim(),
      location: location.trim(),
      startDate,
      endDate,
      bookingStartDate,
      bookingEndDate,
      bookingMode,
      isPublished,
      timeZone: eventTimeZone,
      timeSlotsEnabled,
      dynamicPricingEnabled,
    }

    const saved = await admin.saveEvent(event?.id, payload)
    if (!saved) {
      setFormError(admin.getLastError() || admin.error || 'Unable to save event details.')
      return
    }

    if (isEditing) {
      await onReload()
    } else if (saved?.id) {
      onCreated(saved.id)
    } else {
      onBack()
    }
  }

  async function handleQuickStateAction() {
    if (!event?.id) return
    const action = getQuickBookingAction(event)
    if (!action) return
    setFormError('')
    const updated = await admin.quickUpdateEventBooking(event.id, action.patch, action.message)
    if (updated) {
      await onReload()
    } else {
      setFormError(admin.getLastError() || admin.error || 'Unable to update booking state.')
    }
  }

  async function handleDeleteEvent() {
    if (!event?.id || !window.confirm(`Move “${event.name}” and its passes to trash? You can restore them later.`)) return
    const removed = await admin.removeEvent(event.id)
    if (removed) onBack()
    else setFormError(admin.getLastError() || admin.error || 'Unable to delete event.')
  }

  const passes = Array.isArray(event?.passes) ? event.passes : []
  const timeSlots = Array.isArray(event?.timeSlots) ? event.timeSlots : []
  const totalSold = passes.reduce((sum, pass) => sum + Number(pass.soldSlots || 0), 0)
  const totalCapacity = passes.reduce((sum, pass) => sum + Number(pass.totalSlots || 0), 0)
  const quickAction = isEditing ? getQuickBookingAction(event) : null
  const nowEventParts = getDateTimeParts(new Date(), eventTimeZone)
  const minNewEventStart = !isEditing ? nowEventParts.localDateTime : undefined

  return (
    <section className="event-editor-page">
      <div className="event-editor-page-header">
        <div className="event-editor-header-left">
          <button type="button" className="admin-secondary-button compact-button event-editor-back" onClick={onBack}>
            <Icon name="arrow" className="back-arrow" /> Back to events
          </button>
          <span className="admin-kicker">
            {isEditing ? `EVENT #${event.id} · ${eventTimeZone}` : `NEW EVENT · ${eventTimeZone}`}
          </span>
          <div className="event-editor-title-row">
            <h1>{isEditing ? (name || event.name) : 'Create new event'}</h1>
            <span className={`admin-status is-${livePreview.meta.tone}`}>
              <i />
              {livePreview.meta.label}
            </span>
            <span className="admin-phase-pill">{livePreview.meta.eventPhaseLabel}</span>
          </div>
          <p className="event-editor-subtitle">
            {isEditing
              ? 'Update schedule, booking window, visibility, passes, and time slots.'
              : 'Configure event details and booking controls. You can add passes and time slots immediately after creating.'}
          </p>
        </div>
        {isEditing && (
          <div className="event-editor-header-actions">
            {quickAction && (
              <button
                type="button"
                className={`admin-secondary-button compact-button quick-state-button is-${quickAction.tone}`}
                onClick={handleQuickStateAction}
                disabled={admin.busy}
              >
                {quickAction.label === 'Close'
                  ? 'Close booking'
                  : quickAction.label === 'Reopen'
                    ? 'Reopen booking'
                    : 'Publish event'}
              </button>
            )}
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => onViewRegistrations(event)}
            >
              <Icon name="eye" /> Registrations
            </button>
            <button
              type="button"
              className="admin-danger-text"
              onClick={handleDeleteEvent}
              disabled={admin.busy}
            >
              <Icon name="trash" /> Move to trash
            </button>
          </div>
        )}
      </div>

      <div className="event-editor-layout">
        <div className="event-editor-main">
          <form className="event-editor-form-stack" onSubmit={handleEventSubmit}>
            <section className="event-editor-card">
              <div className="event-editor-card-head">
                <div>
                  <span className="admin-kicker">EVENT DETAILS</span>
                  <h2>Information & schedule</h2>
                </div>
                <span className="admin-tz-badge">{eventTimeZone}</span>
              </div>
              <div className="admin-form">
                <div className="admin-form-grid">
                  <label className="wide-field">
                    Event name
                    <NameInput
                      name="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      maxLength="100"
                      placeholder="e.g. Summer makers market"
                    />
                  </label>
                  <label className="wide-field">
                    Location
                    <input
                      name="location"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="City or venue"
                    />
                  </label>
                  <label>
                    Event starts
                    <DateTimePicker
                      type="datetime"
                      name="startDate"
                      label="Event starts"
                      min={minNewEventStart}
                      today={nowEventParts.date}
                      value={startDateValue}
                      onChange={setStartDateValue}
                      placeholder="Select start date & time"
                      required
                    />
                  </label>
                  <label>
                    Event ends
                    <DateTimePicker
                      type="datetime"
                      name="endDate"
                      label="Event ends"
                      min={startDateValue || minNewEventStart}
                      today={nowEventParts.date}
                      value={endDateValue}
                      onChange={setEndDateValue}
                      initialFocusValue={startDateValue || undefined}
                      placeholder="Select end date & time"
                      required
                    />
                  </label>
                  <label className="wide-field">
                    Description
                    <textarea
                      name="description"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows="4"
                      placeholder="What should guests know before booking?"
                    />
                  </label>
                </div>

                <div className="event-editor-toggles">
                  <label className="admin-feature-toggle">
                    <input
                      name="timeSlotsEnabled"
                      type="checkbox"
                      checked={timeSlotsEnabled}
                      onChange={(e) => setTimeSlotsEnabled(e.target.checked)}
                    />
                    <span>
                      <strong>Enable time-slot booking</strong>
                      <small>Visitors pick a specific visit time slot for this event.</small>
                    </span>
                  </label>
                  <label className="admin-feature-toggle">
                    <input
                      name="dynamicPricingEnabled"
                      type="checkbox"
                      checked={dynamicPricingEnabled}
                      onChange={(e) => setDynamicPricingEnabled(e.target.checked)}
                    />
                    <span>
                      <strong>Enable capacity-based dynamic pricing</strong>
                      <small>Under 50% remaining: +5%; under 25%: +10%; under 10%: +15%. Uses pass or slot capacity.</small>
                    </span>
                  </label>
                </div>
              </div>
            </section>

            <section className="event-editor-card">
              <div className="event-editor-card-head">
                <div>
                  <span className="admin-kicker">BOOKING LIFECYCLE</span>
                  <h2>Visibility, mode & booking window</h2>
                </div>
              </div>

              <div className="admin-form">
                <div className="booking-control-group">
                  <span className="booking-control-label">Portal visibility</span>
                  <div className="booking-segment-grid cols-2" role="radiogroup" aria-label="Portal visibility">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isPublished}
                      className={`booking-segment-card${isPublished ? ' is-selected' : ''}`}
                      onClick={() => setIsPublished(true)}
                    >
                      <strong>Published</strong>
                      <small>Visible on the visitor portal according to booking state.</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!isPublished}
                      className={`booking-segment-card${!isPublished ? ' is-selected' : ''}`}
                      onClick={() => setIsPublished(false)}
                    >
                      <strong>Draft</strong>
                      <small>Hidden from visitors while you prepare details and passes.</small>
                    </button>
                  </div>
                </div>

                <div className="booking-control-group">
                  <span className="booking-control-label">Booking mode</span>
                  <div className="booking-segment-grid cols-3" role="radiogroup" aria-label="Booking mode">
                    {[
                      {
                        value: 'auto',
                        title: 'Automatic',
                        hint: 'Follows booking open/close dates (or open until event ends).',
                      },
                      {
                        value: 'open',
                        title: 'Force open',
                        hint: 'Accepts bookings immediately until the event ends.',
                      },
                      {
                        value: 'closed',
                        title: 'Close booking',
                        hint: 'Pauses new registrations; existing QR passes stay valid.',
                      },
                    ].map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={bookingMode === option.value}
                        className={`booking-segment-card${bookingMode === option.value ? ' is-selected' : ''}`}
                        onClick={() => setBookingMode(option.value)}
                      >
                        <strong>{option.title}</strong>
                        <small>{option.hint}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="booking-window-fields">
                  <div className="admin-form-grid">
                    <div className="optional-datetime-field">
                      <div className="optional-field-head">
                        <span>Booking opens at (optional)</span>
                        {bookingStartDateValue && (
                          <button
                            type="button"
                            className="inline-clear-link"
                            onClick={() => setBookingStartDateValue('')}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <DateTimePicker
                        type="datetime"
                        name="bookingStartDate"
                        label="Booking opens at"
                        max={endDateValue || undefined}
                        today={nowEventParts.date}
                        value={bookingStartDateValue}
                        onChange={setBookingStartDateValue}
                        placeholder="Open immediately when published"
                      />
                    </div>
                    <div className="optional-datetime-field">
                      <div className="optional-field-head">
                        <span>Booking closes at (optional)</span>
                        {bookingEndDateValue && (
                          <button
                            type="button"
                            className="inline-clear-link"
                            onClick={() => setBookingEndDateValue('')}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <DateTimePicker
                        type="datetime"
                        name="bookingEndDate"
                        label="Booking closes at"
                        min={bookingStartDateValue || undefined}
                        max={endDateValue || undefined}
                        today={nowEventParts.date}
                        value={bookingEndDateValue}
                        onChange={setBookingEndDateValue}
                        initialFocusValue={bookingStartDateValue || startDateValue || undefined}
                        placeholder="Close when event ends"
                      />
                    </div>
                  </div>
                  <p className="admin-muted">
                    {bookingMode === 'auto'
                      ? 'Leave blank to accept bookings immediately until the event ends. Set a future open time to display the event as Upcoming.'
                      : bookingMode === 'open'
                        ? 'Force open overrides the optional open/close timestamps until the event ends.'
                        : 'Booking is manually closed. Switch back to Automatic or Force open whenever you are ready to accept registrations.'}
                  </p>
                </div>

                {formError && <p className="admin-form-error" role="alert">{formError}</p>}

                <div className="admin-form-actions event-editor-submit-bar">
                  <button type="button" className="admin-secondary-button" onClick={onBack} disabled={admin.busy}>
                    Cancel
                  </button>
                  <button className="admin-primary-button" disabled={admin.busy}>
                    {admin.busy ? 'Saving…' : isEditing ? 'Save changes' : 'Create event & add passes'} <Icon name="arrow" />
                  </button>
                </div>
              </div>
            </section>
          </form>

          {isEditing && (
            <section className="event-editor-card">
              <div className="pass-management-heading">
                <div>
                  <span className="admin-kicker">TICKETS & CAPACITY</span>
                  <h3>Passes</h3>
                </div>
                <button
                  type="button"
                  className="admin-secondary-button compact-button"
                  onClick={() => setPassDialog({})}
                >
                  <Icon name="plus" /> Add pass
                </button>
              </div>
              {passes.length ? (
                <div className="managed-pass-list">
                  {passes.map((pass) => (
                    <div className="managed-pass-row" key={pass.id}>
                      <div>
                        <strong>{pass.name}</strong>
                        <span>
                          {event.timeSlotsEnabled
                            ? `${Number(pass.soldSlots || 0)} sold across times · ${pass.totalSlots} places per time slot`
                            : `${Number(pass.soldSlots || 0)} sold of ${pass.totalSlots}`}
                          {' · '}
                          {formatMoney(pass.price)}
                        </span>
                      </div>
                      <div className="managed-pass-actions">
                        <button
                          type="button"
                          className="icon-button small-icon-button"
                          onClick={() => setPassDialog(pass)}
                          aria-label={`Edit ${pass.name}`}
                        >
                          <Icon name="edit" />
                        </button>
                        <button
                          type="button"
                          className="icon-button small-icon-button danger-icon"
                          onClick={async () => {
                            if (window.confirm(`Move pass “${pass.name}” to trash? You can restore it later.`)) {
                              const removed = await admin.removePass(event.id, pass.id)
                              if (removed) await onReload()
                            }
                          }}
                          aria-label={`Move ${pass.name} to trash`}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="admin-muted">No passes yet. Add a pass to open reservations.</p>
              )}
            </section>
          )}

          {isEditing && event.timeSlotsEnabled && (
            <section className="event-editor-card event-editor-slots-card">
              <TimeSlotManagement event={event} admin={admin} onChange={onReload} />
            </section>
          )}
        </div>

        <aside className="event-editor-sidebar">
          <div className="event-editor-card event-state-preview-card">
            <span className="admin-kicker">LIVE VISITOR PREVIEW</span>
            <h3>How this event appears</h3>
            <div className="event-preview-status-box">
              <span className={`admin-status is-${livePreview.meta.tone}`}>
                <i />
                {livePreview.meta.label}
              </span>
              <p>{livePreview.meta.bookingMessage}</p>
            </div>
            <dl className="event-preview-dl">
              <div>
                <dt>Portal visibility</dt>
                <dd>{isPublished ? 'Published' : 'Hidden (Draft)'}</dd>
              </div>
              <div>
                <dt>New bookings</dt>
                <dd>{livePreview.meta.canBook ? 'Open' : 'Blocked'}</dd>
              </div>
              <div>
                <dt>Event schedule</dt>
                <dd>{livePreview.meta.eventPhaseLabel}</dd>
              </div>
              <div>
                <dt>QR check-in</dt>
                <dd>{livePreview.meta.eventPhase === 'ended' ? 'Closed (Ended)' : 'Active for confirmed passes'}</dd>
              </div>
              <div>
                <dt>Booking opens</dt>
                <dd>
                  {livePreview.bookingStartDate
                    ? formatEventTimestamp(livePreview.bookingStartDate, eventTimeZone)
                    : 'Immediately'}
                </dd>
              </div>
              <div>
                <dt>Booking closes</dt>
                <dd>
                  {livePreview.bookingEndDate
                    ? formatEventTimestamp(livePreview.bookingEndDate, eventTimeZone)
                    : 'At event end'}
                </dd>
              </div>
            </dl>
          </div>

          {isEditing && (
            <div className="event-editor-card event-snapshot-card">
              <span className="admin-kicker">EVENT SNAPSHOT</span>
              <h3>Inventory overview</h3>
              <dl className="event-preview-dl">
                <div>
                  <dt>Pass types</dt>
                  <dd>{passes.length}</dd>
                </div>
                <div>
                  <dt>Tickets sold</dt>
                  <dd>{event.timeSlotsEnabled ? totalSold : `${totalSold} / ${totalCapacity}`}</dd>
                </div>
                {event.timeSlotsEnabled && (
                  <div>
                    <dt>Time slots</dt>
                    <dd>{timeSlots.length}</dd>
                  </div>
                )}
              </dl>
              <button
                type="button"
                className="admin-secondary-button full-width-button"
                onClick={() => onViewRegistrations(event)}
              >
                <Icon name="eye" /> View event registrations
              </button>
            </div>
          )}
        </aside>
      </div>

      {isEditing && passDialog && (
        <PassDialog
          eventId={event.id}
          pass={passDialog.id ? passDialog : null}
          admin={admin}
          onClose={() => setPassDialog(null)}
          onSaved={async () => {
            setPassDialog(null)
            await onReload()
          }}
        />
      )}
    </section>
  )
}

function EventEditorPage({ mode, eventId, admin, onBack, onViewRegistrations, onCreated }) {
  const isManage = mode === 'manage' && Boolean(eventId)
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(isManage)
  const [loadError, setLoadError] = useState('')
  const [reloadCounter, setReloadCounter] = useState(0)

  useEffect(() => {
    if (!isManage) return undefined
    let active = true
    admin.getEvent(eventId)
      .then((result) => {
        if (!active) return
        setDetail(result)
        setLoadError('')
      })
      .catch((err) => {
        if (!active) return
        setLoadError(err.message || 'Unable to load event details.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [isManage, eventId, admin, reloadCounter])

  async function handleReload() {
    if (!isManage) return
    try {
      const fresh = await admin.getEvent(eventId)
      setDetail(fresh)
      setLoadError('')
    } catch (err) {
      setLoadError(err.message || 'Unable to refresh event details.')
    }
  }

  if (isManage && loading) {
    return <AdminLoading />
  }

  if (isManage && (loadError || !detail)) {
    return (
      <section className="admin-panel-section">
        <div className="admin-empty">
          <span className="empty-calendar"><Icon name="events" /></span>
          <h3>Event unavailable</h3>
          <p>{loadError || 'We could not find this event.'}</p>
          <div className="event-editor-error-actions">
            <button type="button" className="admin-secondary-button" onClick={onBack}>
              Back to events
            </button>
            <button
              type="button"
              className="admin-primary-button"
              onClick={() => {
                setLoading(true)
                setLoadError('')
                setReloadCounter((value) => value + 1)
              }}
            >
              Try again
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <EventEditorWorkspace
      key={isManage ? `${detail.id}:${detail.updatedAt || ''}:${detail.bookingMode || ''}:${detail.isPublished}` : 'new'}
      event={isManage ? detail : null}
      admin={admin}
      onBack={onBack}
      onReload={handleReload}
      onViewRegistrations={onViewRegistrations}
      onCreated={onCreated}
    />
  )
}

function validateSlotInput({
  slotDate,
  startTime,
  endTime,
  eventStartDate,
  eventEndDate,
  eventStartTime,
  eventEndTime,
  todayDate,
  nowTime,
}) {
  if (!slotDate || !startTime || !endTime) {
    return 'Select a date, start time, and end time.'
  }
  if (todayDate && slotDate < todayDate) {
    return 'Time slot date cannot be in the past.'
  }
  if (slotDate < eventStartDate || slotDate > eventEndDate) {
    return 'Time slot date must be within the event date range.'
  }
  if (endTime <= startTime) {
    return 'End time must be later than start time.'
  }
  if (todayDate && nowTime && slotDate === todayDate && endTime <= nowTime) {
    return 'Time slot end time cannot be in the past.'
  }
  if (slotDate === eventStartDate && startTime < eventStartTime) {
    return 'Time slot cannot start before the event start time on the event start date.'
  }
  if (slotDate === eventEndDate && endTime > eventEndTime) {
    return 'Time slot cannot end after the event end time on the event end date.'
  }
  return ''
}

function TimeSlotDialog({ event, slot, admin, onClose, onSaved }) {
  const [slotDate, setSlotDate] = useState(slot?.slotDate || '')
  const [startTime, setStartTime] = useState(String(slot?.startTime || '').slice(0, 5))
  const [endTime, setEndTime] = useState(String(slot?.endTime || '').slice(0, 5))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const timeZone = event.timeZone || getBrowserTimeZone()
  const eventStart = getDateTimeParts(event.startDate, timeZone)
  const eventEnd = getDateTimeParts(event.endDate, timeZone)
  const nowParts = getDateTimeParts(new Date(), timeZone)
  const eventStartDate = eventStart.date
  const eventEndDate = eventEnd.date
  const eventStartTime = eventStart.time
  const eventEndTime = eventEnd.time
  const minSlotDate = nowParts.date > eventStartDate ? nowParts.date : eventStartDate
  const minEndTime = slotDate === nowParts.date
    ? (slotDate === eventStartDate && eventStartTime > nowParts.time ? eventStartTime : nowParts.time)
    : (slotDate === eventStartDate ? eventStartTime : undefined)

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    const currentNow = getDateTimeParts(new Date(), timeZone)
    const validationError = validateSlotInput({
      slotDate,
      startTime,
      endTime,
      eventStartDate,
      eventEndDate,
      eventStartTime,
      eventEndTime,
      todayDate: currentNow.date,
      nowTime: currentNow.time,
    })
    if (validationError) {
      setError(validationError)
      return
    }
    setError('')
    setBusy(true)
    try {
      const saved = await admin.updateTimeSlot(event.id, slot.id, {
        slotDate,
        startTime,
        endTime,
      })
      if (saved) {
        await onSaved()
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to update this time slot.')
      }
    } finally {
      setBusy(false)
    }
  }

      return createPortal(
      <div
        className="admin-modal-backdrop nested-backdrop"
        onMouseDown={(e) => {
          e.stopPropagation()
          if (e.target === e.currentTarget) onClose()
        }}
      >
        <section className="admin-dialog pass-editor" role="dialog" aria-modal="true" aria-labelledby="timeslot-editor-title">
          <div className="admin-dialog-heading">
            <div><span className="admin-kicker">OPTIONAL SCHEDULE</span><h2 id="timeslot-editor-title">Edit time slot</h2></div>
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close time slot editor"><Icon name="close" /></button>
          </div>
          <form className="admin-form" onSubmit={handleSubmit}>
            <label>Date<DateTimePicker type="date" name="slotDate" label="Time slot date" min={minSlotDate} max={eventEndDate} today={nowParts.date} value={slotDate} onChange={setSlotDate} placeholder="Select date" required /></label>
            <div className="admin-form-grid">
              <label>Starts<DateTimePicker type="time" name="startTime" label="Time slot starts" min={slotDate === eventStartDate ? eventStartTime : undefined} max={slotDate === eventEndDate ? eventEndTime : undefined} value={startTime} onChange={setStartTime} placeholder="Select start time" required /></label>
              <label>Ends<DateTimePicker type="time" name="endTime" label="Time slot ends" min={minEndTime} max={slotDate === eventEndDate ? eventEndTime : undefined} value={endTime} onChange={setEndTime} initialFocusValue={startTime || undefined} placeholder="Select end time" required /></label>
            </div>
            {error && <p className="admin-form-error" role="alert">{error}</p>}
            <div className="admin-form-actions">
              <button type="button" className="admin-secondary-button" onClick={onClose} disabled={busy || admin.busy}>Cancel</button>
              <button className="admin-primary-button" disabled={busy || admin.busy}>{busy || admin.busy ? 'Saving…' : 'Save time slot'} <Icon name="arrow" /></button>
            </div>
          </form>
        </section>
    </div>,
    document.body,
  )
}

function TimeSlotManagement({ event, admin, onChange }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [slotDate, setSlotDate] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [editingSlot, setEditingSlot] = useState(null)
  const slots = Array.isArray(event.timeSlots) ? [...event.timeSlots] : []
  slots.sort((left, right) => `${left.slotDate}-${left.startTime}`.localeCompare(`${right.slotDate}-${right.startTime}`))
  const timeZone = event.timeZone || getBrowserTimeZone()
  const eventStart = getDateTimeParts(event.startDate, timeZone)
  const eventEnd = getDateTimeParts(event.endDate, timeZone)
  const nowParts = getDateTimeParts(new Date(), timeZone)
  const eventStartDate = eventStart.date
  const eventEndDate = eventEnd.date
  const eventStartTime = eventStart.time
  const eventEndTime = eventEnd.time
  const minSlotDate = nowParts.date > eventStartDate ? nowParts.date : eventStartDate
  const minEndTime = slotDate === nowParts.date
    ? (slotDate === eventStartDate && eventStartTime > nowParts.time ? eventStartTime : nowParts.time)
    : (slotDate === eventStartDate ? eventStartTime : undefined)

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    const currentNow = getDateTimeParts(new Date(), timeZone)
    const validationError = validateSlotInput({
      slotDate,
      startTime,
      endTime,
      eventStartDate,
      eventEndDate,
      eventStartTime,
      eventEndTime,
      todayDate: currentNow.date,
      nowTime: currentNow.time,
    })
    if (validationError) {
      setError(validationError)
      return
    }
    setError('')
    setBusy(true)
    try {
      const saved = await admin.saveTimeSlot(event.id, {
        slotDate,
        startTime,
        endTime,
        timeZone,
      })
      if (saved) {
        setSlotDate('')
        setStartTime('')
        setEndTime('')
        await onChange()
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to add this time slot.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function toggleSlot(slot) {
    setError('')
    setBusy(true)
    try {
      const saved = await admin.updateTimeSlot(event.id, slot.id, {
        isActive: !slot.isActive,
      })
      if (saved) await onChange()
      else setError(admin.getLastError() || admin.error || 'Unable to update this time slot.')
    } finally {
      setBusy(false)
    }
  }

  async function removeSlot(slot) {
    if (!window.confirm(`Remove the time slot on ${slot.slotDate} from ${String(slot.startTime).slice(0, 5)} to ${String(slot.endTime).slice(0, 5)}?`)) return
    setError('')
    setBusy(true)
    try {
      const removed = await admin.removeTimeSlot(event.id, slot.id)
      if (removed) await onChange()
      else setError(admin.getLastError() || admin.error || 'Unable to remove this time slot.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pass-management">
      <div className="pass-management-heading"><div><span className="admin-kicker">OPTIONAL SCHEDULE</span><h3>Time slots</h3></div></div>
      {slots.length ? <div className="managed-pass-list">
        {slots.map((slot) => <div className="managed-pass-row" key={slot.id}>
          <div><strong>{slot.slotDate} · {String(slot.startTime).slice(0, 5)}–{String(slot.endTime).slice(0, 5)}</strong><span>{slot.bookedSlots} held/booked across passes of {slot.capacity} total places · {slot.isActive ? 'Active' : 'Disabled'}</span></div>
          <div className="managed-pass-actions">
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => { setError(''); setEditingSlot(slot) }}
              disabled={admin.busy || busy || Number(slot.bookedSlots) > 0}
              title={Number(slot.bookedSlots) > 0 ? 'Slots with bookings cannot be edited' : 'Edit time slot'}
              aria-label={`Edit time slot on ${slot.slotDate}`}
            ><Icon name="edit" /> Edit</button>
            <button type="button" className="admin-secondary-button compact-button" onClick={() => toggleSlot(slot)} disabled={admin.busy || busy}>{slot.isActive ? 'Disable' : 'Enable'}</button>
            <button
              type="button"
              className="icon-button small-icon-button danger-icon"
              onClick={() => removeSlot(slot)}
              disabled={admin.busy || busy || Number(slot.bookedSlots) > 0}
              title={Number(slot.bookedSlots) > 0 ? 'Slots with bookings can only be disabled' : 'Remove time slot'}
              aria-label={`Remove time slot on ${slot.slotDate}`}
            ><Icon name="close" /></button>
          </div>
        </div>)}
      </div> : <p className="admin-muted">No time slots configured yet.</p>}
      <form className="admin-form" onSubmit={handleSubmit}>
        <div className="admin-form-grid">
          <label>Date<DateTimePicker type="date" name="slotDate" label="Time slot date" min={minSlotDate} max={eventEndDate} today={nowParts.date} value={slotDate} onChange={setSlotDate} placeholder="Select date" required /></label>
          <label>Starts<DateTimePicker type="time" name="startTime" label="Time slot starts" min={slotDate === eventStartDate ? eventStartTime : undefined} max={slotDate === eventEndDate ? eventEndTime : undefined} value={startTime} onChange={setStartTime} placeholder="Select start time" required /></label>
          <label>Ends<DateTimePicker type="time" name="endTime" label="Time slot ends" min={minEndTime} max={slotDate === eventEndDate ? eventEndTime : undefined} value={endTime} onChange={setEndTime} initialFocusValue={startTime || undefined} placeholder="Select end time" required /></label>
        </div>
        <p className="admin-muted">Each time slot uses the capacity configured on each pass. Availability is tracked separately for every pass, date, and time.</p>
        {error && <p className="admin-form-error" role="alert">{error}</p>}
        <button className="admin-primary-button" disabled={busy || admin.busy}>{busy || admin.busy ? 'Saving…' : 'Add time slot'} <Icon name="arrow" /></button>
      </form>
      {editingSlot && (
        <TimeSlotDialog
          key={editingSlot.id}
          event={event}
          slot={editingSlot}
          admin={admin}
          onClose={() => setEditingSlot(null)}
          onSaved={async () => {
            setEditingSlot(null)
            await onChange()
          }}
        />
      )}
    </section>
  )
}

function PassDialog({ eventId, pass, admin, onClose, onSaved }) {
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const result = await admin.savePass(eventId, pass?.id, {
      name: sanitizeName(form.get('name')).trim(),
      description: form.get('description').trim(),
      price: Number(form.get('price')),
      totalSlots: Number(form.get('totalSlots')),
    })
    if (result) await onSaved()
    else setError(admin.getLastError() || admin.error || 'Unable to save pass.')
  }

      return createPortal(
      <div
        className="admin-modal-backdrop nested-backdrop"
        onMouseDown={(event) => {
          event.stopPropagation()
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <section className="admin-dialog pass-editor" role="dialog" aria-modal="true" aria-labelledby="pass-editor-title">
          <div className="admin-dialog-heading"><div><span className="admin-kicker">EVENT PASS</span><h2 id="pass-editor-title">{pass ? 'Edit pass' : 'Add a pass'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close pass editor"><Icon name="close" /></button></div>
          <form className="admin-form" onSubmit={handleSubmit}>
            <label>Pass name<NameInput name="name" defaultValue={sanitizeName(pass?.name || '')} required /></label>
            <label>Description<input name="description" defaultValue={pass?.description || ''} /></label>
            <div className="admin-form-grid"><label>Price (INR)<input name="price" type="number" min="0" step="0.01" defaultValue={pass?.price ?? 0} required /></label><label>Total slots<input name="totalSlots" type="number" min={Math.max(1, Number(pass?.soldSlots || 0))} step="1" defaultValue={pass?.totalSlots ?? 100} required /></label></div>
            {error && <p className="admin-form-error" role="alert">{error}</p>}
            <div className="admin-form-actions"><button type="button" className="admin-secondary-button" onClick={onClose}>Cancel</button><button className="admin-primary-button" disabled={admin.busy}>{admin.busy ? 'Saving…' : 'Save pass'} <Icon name="arrow" /></button></div>
          </form>
        </section>
    </div>,
    document.body,
  )
}

function AdminPanel({ visitor }) {
  const admin = useAdminController(visitor.token)
  const [eventSearch, setEventSearch] = useState('')
  const [eventStatusFilter, setEventStatusFilter] = useState('all')
  const browserTimeZone = getBrowserTimeZone()
  const todayDateKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [registrationSearch, setRegistrationSearch] = useState('')
  const [registrationEventFilter, setRegistrationEventFilter] = useState('all')
  const [registrationStatusFilter, setRegistrationStatusFilter] = useState('all')
  const [registrationDateMode, setRegistrationDateMode] = useState('all')
  const [registrationSpecificDate, setRegistrationSpecificDate] = useState(todayDateKey)
  const [eventPage, setEventPage] = useState(1)
  const [registrationPage, setRegistrationPage] = useState(1)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const sortedEvents = useMemo(
    () => [...admin.events].sort(compareEventsByBookingState),
    [admin.events],
  )
  const filteredEvents = useMemo(() => {
    const query = eventSearch.trim().toLowerCase()
    return sortedEvents.filter((event) => {
      if (eventStatusFilter !== 'all') {
        const meta = getEventStateMeta(event)
        if (meta.bookingState !== eventStatusFilter) return false
      }
      if (query) {
        const haystack = `${event.name} ${event.location || ''} ${event.description || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [sortedEvents, eventSearch, eventStatusFilter])
  const hasEventFilters = Boolean(eventSearch.trim() || eventStatusFilter !== 'all')
  function clearEventFilters() {
    setEventSearch('')
    setEventStatusFilter('all')
    setEventPage(1)
  }
  const sortedRegistrations = useMemo(() => [...admin.registrations].sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)), [admin.registrations])
  const registrationEventOptions = useMemo(() => {
    const names = new Set()
    admin.events.forEach((event) => {
      if (event?.name) names.add(event.name)
    })
    sortedRegistrations.forEach((registration) => {
      const name = registrationEventName(registration)
      if (name) names.add(name)
    })
    return [...names].sort((left, right) => left.localeCompare(right))
  }, [admin.events, sortedRegistrations])
  const filteredRegistrations = useMemo(() => {
    const query = registrationSearch.trim().toLowerCase()
    return sortedRegistrations.filter((registration) => {
      if (!admin.eventId && registrationEventFilter !== 'all' && registrationEventName(registration) !== registrationEventFilter) {
        return false
      }
      if (
        registrationStatusFilter !== 'all'
        && String(registration.status || '').toLowerCase() !== registrationStatusFilter
      ) {
        return false
      }
      if (registrationDateMode === 'today' || (registrationDateMode === 'date' && registrationSpecificDate)) {
        const targetDate = registrationDateMode === 'today' ? todayDateKey : registrationSpecificDate
        const visitDateKey = String(registration.selectedDate || '').slice(0, 10)
        if (visitDateKey !== targetDate) return false
      }
      if (query) {
        const haystack = `${registration.attendeeName || ''} ${registration.email || ''} ${registration.phone || ''} ${registrationEventName(registration)} ${registrationPassName(registration)} ${registration.id || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [
    sortedRegistrations,
    admin.eventId,
    registrationSearch,
    registrationEventFilter,
    registrationStatusFilter,
    registrationDateMode,
    registrationSpecificDate,
    todayDateKey,
  ])
  const hasRegistrationFilters = Boolean(
    registrationSearch.trim()
    || (!admin.eventId && registrationEventFilter !== 'all')
    || registrationStatusFilter !== 'all'
    || registrationDateMode !== 'all',
  )
  function clearRegistrationFilters() {
    setRegistrationSearch('')
    setRegistrationEventFilter('all')
    setRegistrationStatusFilter('all')
    setRegistrationDateMode('all')
    setRegistrationSpecificDate(todayDateKey)
    setRegistrationPage(1)
  }
  const pagedEvents = getPageItems(filteredEvents, eventPage)
  const pagedRegistrations = getPageItems(filteredRegistrations, registrationPage)

  const summary = admin.summary || {}

  function changeSection(section) {
    admin.selectSection(section)
    setMobileNavOpen(false)
  }

  // ****
  useEffect(() => {
    function handleResize() {
      if (window.innerWidth > 768) {
        setMobileNavOpen(false)
      }
    }

    window.addEventListener('resize', handleResize)
    handleResize()

    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }, [])

  async function viewEventRegistrations(event) {
    if (!event?.id) return
    setMobileNavOpen(false)
    await admin.viewEventRegistrations(event)
  }

  function editEvent(event) {
    if (!event?.id) return
    setMobileNavOpen(false)
    admin.openManageEvent(event)
  }

  function createNewEvent() {
    setMobileNavOpen(false)
    admin.openNewEvent()
  }

  async function handleQuickBookingToggle(event) {
    const action = getQuickBookingAction(event)
    if (!action) return
    await admin.quickUpdateEventBooking(event.id, action.patch, action.message)
  }

  function backToRegistrations() {
    admin.backToRegistrations()
  }

  return (
    <div className="admin-shell">
      {mobileNavOpen && (
        <div
          className="admin-sidebar-overlay"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`admin-sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <a className="admin-brand" href="/?page=admin"><span className="admin-brand-mark">g</span><span>gather<span>.</span><small>ADMIN CONSOLE</small></span></a>
        <div className="sidebar-section-label">WORKSPACE</div>
        <nav className="admin-nav" aria-label="Admin navigation">
          {[
            ['overview', 'Overview', 'overview'],
            ['events', 'Events', 'events'],
            ['registrations', 'Registrations', 'registrations'],
            ['trash', 'Trash', 'trash'],
            ['scanner', 'Scan QR', 'qr'],
            ['scan-history', 'Scan History', 'history'],
          ].map(([section, label, icon]) => (
            <button
              key={section}
              className={
                admin.section === section
                  ? 'admin-nav-active'
                  : ''
              }
              onClick={() => changeSection(section)}
            >
              <Icon name={icon} />
              <span>{label}</span>
              {section === 'events' && (
                <b>{admin.events.length}</b>
              )}
              {section === 'scan-history' && admin.totalScanCount?.totalScanCount != null && (
                <b>{admin.totalScanCount.totalScanCount}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="admin-user-chip"><span className="admin-user-avatar">{visitor.email?.[0]?.toUpperCase() || 'A'}</span><span><strong>{visitor.email || 'Administrator'}</strong><small>Administrator</small></span></div><button className="admin-view-as-visitor" onClick={visitor.viewAsVisitor}><Icon name="eye" /> View as visitor</button><button className="admin-signout" onClick={visitor.signOut}>Sign out <Icon name="arrow" /></button></div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">{!mobileNavOpen && (
          <button
            className="admin-mobile-menu"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open admin navigation"
          >
            ☰
          </button>
        )}        <div><span className="admin-breadcrumb">Workspace</span><span className="breadcrumb-divider">/</span><strong>{admin.registrationId ? `Registration #${admin.registrationId}` : admin.eventEditorMode === 'new' ? 'New event' : admin.eventEditorMode === 'manage' ? `Manage event #${admin.managedEventId}` : admin.section === 'overview' ? 'Overview' : admin.section === 'events' ? 'Events' : admin.section === 'trash' ? 'Trash' : admin.section === 'scanner' ? 'Scan QR' : admin.section === 'scan-history' ? 'Scan History' : 'Registrations'}</strong></div><button className="admin-refresh" onClick={() => admin.refresh()} disabled={admin.loading}><Icon name="refresh" /> <span>{admin.loading ? 'Refreshing' : 'Refresh data'}</span></button></header>
        <div className="admin-content">
          {admin.error && <div className="admin-alert" role="alert"><span>{admin.error}</span><button onClick={() => admin.refresh()}>Retry</button></div>}
          {admin.section === 'overview' && <>
            <div className="admin-page-title"><div><span className="admin-kicker">EVENT OPERATIONS</span><h1>Overview</h1><p>A clear view of your events and attendance.</p></div><button className="admin-primary-button" onClick={createNewEvent}><Icon name="plus" /> New event</button></div>
            <div className="admin-metrics">
              <Metric label="Total revenue" value={formatMoney(summary.totalRevenue)} note="Across all registrations" icon="overview" accent="green" />
              <Metric label="Registrations" value={summary.totalRegistrations ?? '—'} note={`${summary.totalSoldSlots ?? 0} tickets reserved`} icon="registrations" accent="coral" />
              <Metric label="Booking open" value={summary.activeEvents ?? '—'} note={`${summary.upcomingEvents ?? 0} upcoming · ${(summary.closedEvents ?? 0) + (summary.draftEvents ?? 0)} closed/draft`} icon="events" accent="gold" />
              <Metric label="Pass types" value={summary.totalPasses ?? '—'} note="Across all events" icon="overview" accent="blue" />
            </div>
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">YOUR CALENDAR</span><h2>Recent events</h2></div><button className="admin-link-button" onClick={() => changeSection('events')}>View all <Icon name="arrow" /></button></div>
              <EventTable
                events={sortedEvents.slice(0, 5)}
                allEvents={sortedEvents.slice(0, 5)}
                onEdit={editEvent}
                onView={viewEventRegistrations}
                onQuickToggle={handleQuickBookingToggle}
                onBulkDelete={admin.removeEvents}
                busy={admin.busy}
              />
            </section>
            <section className="admin-panel-section recent-registrations">
              <div className="admin-section-heading"><div><span className="admin-kicker">ATTENDEE ACTIVITY</span><h2>Latest registrations</h2></div><button className="admin-link-button" onClick={() => changeSection('registrations')}>View all <Icon name="arrow" /></button></div>
              <RegistrationTable
                registrations={sortedRegistrations.slice(0, 5)}
                allRegistrations={sortedRegistrations.slice(0, 5)}
                onView={admin.viewRegistration}
                onDelete={admin.removeRegistration}
                onBulkDelete={admin.removeRegistrations}
                busy={admin.busy}
              />
            </section>
          </>}
          {admin.section === 'events' && admin.eventEditorMode ? (
            <EventEditorPage
              key={`${admin.eventEditorMode}:${admin.managedEventId}:${admin.detailRefreshKey}`}
              mode={admin.eventEditorMode}
              eventId={admin.managedEventId}
              admin={admin}
              onBack={admin.backToEvents}
              onViewRegistrations={viewEventRegistrations}
              onCreated={(newEventId) => admin.openManageEvent(newEventId)}
            />
          ) : admin.section === 'events' && <>
            <div className="admin-page-title"><div><span className="admin-kicker">EVENT CATALOG</span><h1>Events</h1><p>Create events, control booking windows, and manage passes.</p></div><button className="admin-primary-button" onClick={createNewEvent}><Icon name="plus" /> New event</button></div>
            <div className="admin-toolbar scan-filters-bar">
              <label className="admin-search"><span>⌕</span><input value={eventSearch} onChange={(event) => { setEventSearch(event.target.value); setEventPage(1) }} placeholder="Search events or locations" /></label>
              <div className="scan-filter-controls">
                <select
                  className="admin-filter-select"
                  aria-label="Filter events by booking state"
                  value={eventStatusFilter}
                  onChange={(event) => {
                    setEventStatusFilter(event.target.value)
                    setEventPage(1)
                  }}
                >
                  <option value="all">All booking states</option>
                  <option value="active">Booking Open</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="closed">Booking Closed</option>
                  <option value="sold_out">Sold Out</option>
                  <option value="draft">Draft</option>
                  <option value="ended">Ended</option>
                </select>
                {hasEventFilters && (
                  <button type="button" className="admin-secondary-button compact-button" onClick={clearEventFilters}>
                    Clear filters
                  </button>
                )}
              </div>
              <span className="admin-results-count">{filteredEvents.length} {filteredEvents.length === 1 ? 'event' : 'events'}</span>
            </div>
            {admin.loading ? <AdminLoading /> : (
              <EventTable
                events={pagedEvents.items}
                allEvents={filteredEvents}
                onEdit={editEvent}
                onView={viewEventRegistrations}
                onQuickToggle={handleQuickBookingToggle}
                onBulkDelete={admin.removeEvents}
                busy={admin.busy}
                filteredEmpty={hasEventFilters}
              />
            )}
            {!admin.loading && <Pagination total={filteredEvents.length} page={pagedEvents.currentPage} onPageChange={setEventPage} />}
          </>}
          {admin.section === 'trash' && <TrashSection admin={admin} />}
          {admin.section === 'registrations' &&
            admin.registrationId ? (
            <RegistrationDetail
              key={`${admin.registrationId}:${admin.detailRefreshKey}`}
              registrationId={admin.registrationId}
              admin={admin}
              onBack={backToRegistrations}
            />
          ) : admin.section === 'registrations' ? (
            <>
              <div className="admin-page-title">
                <div>
                  <span className="admin-kicker">
                    ATTENDEE DIRECTORY
                  </span>

                  <h1>
                    {admin.eventId
                      ? `${admin.events.find(
                        (event) => String(event.id) === String(admin.eventId),
                      )?.name || 'Event'
                      } Registrations`
                      : 'Registrations'}
                  </h1>
                  <p>
                    {admin.eventId
                      ? 'Showing registrations for this event.'
                      : 'Review reservations and ticket allocations.'}
                  </p>
                </div>
                {admin.eventId && (
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => admin.selectSection('registrations')}
                  >
                    View all registrations
                  </button>
                )}
              </div>

              <div className="admin-toolbar scan-filters-bar">
                <label className="admin-search">
                  <span>⌕</span>

                  <input
                    value={registrationSearch}
                    onChange={(event) => {
                      setRegistrationSearch(event.target.value)
                      setRegistrationPage(1)
                    }}
                    placeholder="Search attendee, phone, email, event, or pass"
                  />
                </label>

                <div className="scan-filter-controls">
                  {!admin.eventId && (
                    <select
                      className="admin-filter-select"
                      aria-label="Filter registrations by event"
                      value={registrationEventFilter}
                      onChange={(event) => {
                        setRegistrationEventFilter(event.target.value)
                        setRegistrationPage(1)
                      }}
                    >
                      <option value="all">All events</option>
                      {registrationEventOptions.map((eventName) => (
                        <option key={eventName} value={eventName}>{eventName}</option>
                      ))}
                    </select>
                  )}

                  <select
                    className="admin-filter-select"
                    aria-label="Filter registrations by payment status"
                    value={registrationStatusFilter}
                    onChange={(event) => {
                      setRegistrationStatusFilter(event.target.value)
                      setRegistrationPage(1)
                    }}
                  >
                    <option value="all">All statuses</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="pending">Pending</option>
                    <option value="cancelled">Cancelled</option>
                  </select>

                  <select
                    className="admin-filter-select"
                    aria-label="Filter registrations by visit date"
                    value={registrationDateMode}
                    onChange={(event) => {
                      setRegistrationDateMode(event.target.value)
                      setRegistrationPage(1)
                    }}
                  >
                    <option value="all">All visit dates</option>
                    <option value="today">Today</option>
                    <option value="date">Specific date</option>
                  </select>

                  {registrationDateMode === 'date' && (
                    <div className="scan-date-filter-picker">
                      <DateTimePicker
                        type="date"
                        label="Filter visit date"
                        value={registrationSpecificDate}
                        onChange={(nextDate) => {
                          setRegistrationSpecificDate(nextDate)
                          setRegistrationPage(1)
                        }}
                        placeholder="Select date"
                      />
                    </div>
                  )}

                  {hasRegistrationFilters && (
                    <button type="button" className="admin-secondary-button compact-button" onClick={clearRegistrationFilters}>
                      Clear filters
                    </button>
                  )}
                </div>

                <span className="admin-results-count">
                  {filteredRegistrations.length} {filteredRegistrations.length === 1 ? 'registration' : 'registrations'}
                </span>
              </div>

              {admin.loading ? (
                <AdminLoading />
              ) : (
                <RegistrationTable
                  registrations={pagedRegistrations.items}
                  allRegistrations={filteredRegistrations}
                  onView={admin.viewRegistration}
                  onDelete={admin.removeRegistration}
                  onBulkDelete={admin.removeRegistrations}
                  busy={admin.busy}
                  filteredEmpty={hasRegistrationFilters}
                />
              )}
              {!admin.loading && <Pagination total={filteredRegistrations.length} page={pagedRegistrations.currentPage} onPageChange={setRegistrationPage} />}
            </>
          ) : null}

          {admin.section === 'scanner' && (
            <AdminQrScanner admin={admin} />
          )}

          {admin.section === 'scan-history' && (
            <ScanHistorySection admin={admin} />
          )}
        </div>
      </main>
      {admin.notice && <div className="admin-toast" role="status"><span>{admin.notice.message}</span><button onClick={admin.dismissNotice} aria-label="Dismiss notification"><Icon name="close" /></button></div>}
    </div>
  )
}

function EventTable({ events, allEvents = events, onEdit, onView, onQuickToggle, onBulkDelete, busy, filteredEmpty = false }) {
  const selection = useTableSelection(allEvents, events)

  async function handleBulkDelete() {
    if (!onBulkDelete || selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'event and its passes' : 'events and their passes'
    if (!window.confirm(`Move ${count} selected ${label} to trash? You can restore them later.`)) return
    const { deletedIds } = await onBulkDelete(selection.selectedIds)
    if (deletedIds.length > 0) selection.removeIds(deletedIds)
  }

  if (!events.length) {
    return (
      <div className="admin-empty">
        <span className="empty-calendar"><Icon name="events" /></span>
        <h3>{filteredEmpty ? 'No matching events' : 'No events yet'}</h3>
        <p>{filteredEmpty ? 'Try adjusting your search or booking state filter.' : 'Create an event to begin managing your calendar.'}</p>
      </div>
    )
  }

  return (
    <>
      <BulkActionBar
        selectedCount={selection.selectedCount}
        totalCount={selection.totalCount}
        allPageSelected={selection.allPageSelected}
        onSelectAll={selection.selectAll}
        onClear={selection.clear}
        onDelete={handleBulkDelete}
        deleteLabel="Move to trash"
        busy={busy}
      />
      <div className="admin-table-wrap"><table className="admin-table has-select-col"><thead><tr>
        <th className="table-select-col">
          <SelectAllCheckbox
            checked={selection.allPageSelected}
            indeterminate={selection.somePageSelected}
            disabled={busy}
            onChange={selection.togglePage}
            ariaLabel="Select all events on this page"
          />
        </th>
        <th>EVENT</th><th>LOCATION</th><th>DATE</th><th>BOOKING STATE</th><th className="table-actions-col">ACTIONS</th>
      </tr></thead><tbody>{events.map((event) => {
        const isSelected = event.id != null && selection.selectedSet.has(event.id)
        const meta = getEventStateMeta(event)
        const secondaryNote = getEventSecondaryStateNote(event, meta)
        const quickAction = onQuickToggle ? getQuickBookingAction(event) : null
        return <tr key={event.id} className={isSelected ? 'is-selected' : ''}>
          <td className="table-select-col">
            <input
              type="checkbox"
              className="admin-table-checkbox"
              checked={isSelected}
              disabled={busy || event.id == null}
              onChange={() => selection.toggleOne(event.id)}
              aria-label={`Select event ${event.name}`}
            />
          </td>
          <td><strong className="table-primary">{event.name}</strong><span className="table-secondary">{event.description || 'No description added'}</span></td>
          <td><span className="table-location"><Icon name="pin" />{event.location || 'Not set'}</span></td>
          <td><span className="table-date">{formatDate(event.startDate)}</span><span className="table-secondary">Ends {formatDate(event.endDate)}</span></td>
          <td>
            <span className={`admin-status is-${meta.tone}`}><i />{meta.label}</span>
            <span className="table-secondary">{secondaryNote}</span>
          </td>
          <td className="event-table-actions">
            <div className="table-action-group">
              <button type="button" className="admin-secondary-button row-edit-button" onClick={() => onEdit(event)}><Icon name="edit" /> Manage</button>
              {quickAction && (
                <button
                  type="button"
                  className={`admin-secondary-button row-edit-button quick-state-button is-${quickAction.tone}`}
                  onClick={() => onQuickToggle(event)}
                  disabled={busy}
                >
                  {quickAction.label}
                </button>
              )}
              <button type="button" className="admin-secondary-button row-view-button" onClick={() => onView(event)}><Icon name="eye" /> Registrations</button>
            </div>
          </td>
        </tr>
      })}</tbody></table></div>
    </>
  )
}

function RegistrationTable({ registrations, allRegistrations = registrations, onView, onDelete, onBulkDelete, busy, filteredEmpty = false }) {
  const selection = useTableSelection(allRegistrations, registrations)

  async function handleDelete(registration) {
    const attendee = registration.attendeeName || 'this visitor'
    if (!window.confirm(`Move ${attendee}'s registration to trash? You can restore it later.`)) return
    const deleted = await onDelete(registration.id)
    if (deleted) selection.removeIds([registration.id])
  }

  async function handleBulkDelete() {
    if (!onBulkDelete || selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'registration' : 'registrations'
    if (!window.confirm(`Move ${count} selected ${label} to trash? You can restore them later.`)) return
    const { deletedIds } = await onBulkDelete(selection.selectedIds)
    if (deletedIds.length > 0) selection.removeIds(deletedIds)
  }

  if (!registrations.length) {
    return (
      <div className="admin-empty compact-empty">
        <span className="empty-calendar"><Icon name="registrations" /></span>
        <h3>{filteredEmpty ? 'No matching registrations' : 'No registrations yet'}</h3>
        <p>{filteredEmpty ? 'Try adjusting or clearing your filters.' : 'Visitor bookings will appear here.'}</p>
      </div>
    )
  }
  return (
    <>
      <BulkActionBar
        selectedCount={selection.selectedCount}
        totalCount={selection.totalCount}
        allPageSelected={selection.allPageSelected}
        onSelectAll={selection.selectAll}
        onClear={selection.clear}
        onDelete={handleBulkDelete}
        deleteLabel="Delete selected"
        busy={busy}
      />
      <div className="admin-table-wrap"><table className="admin-table registration-table has-select-col"><thead><tr>
        <th className="table-select-col">
          <SelectAllCheckbox
            checked={selection.allPageSelected}
            indeterminate={selection.somePageSelected}
            disabled={busy}
            onChange={selection.togglePage}
            ariaLabel="Select all registrations on this page"
          />
        </th>
        <th>ATTENDEE</th><th>EVENT & PASS</th><th>REGISTERED</th><th>VISIT DATE</th><th>PEOPLE</th><th>AMOUNT</th><th>STATUS</th><th className="table-actions-col">ACTIONS</th>
      </tr></thead><tbody>{registrations.map((registration, index) => {
        const isSelected = registration.id != null && selection.selectedSet.has(registration.id)
        return <tr key={registration.id || `${registration.email}-${index}`} className={isSelected ? 'is-selected' : ''}>
          <td className="table-select-col">
            <input
              type="checkbox"
              className="admin-table-checkbox"
              checked={isSelected}
              disabled={busy || registration.id == null}
              onChange={() => selection.toggleOne(registration.id)}
              aria-label={`Select registration ${registration.id || index + 1}`}
            />
          </td>
          <td><strong className="table-primary">{registration.attendeeName || 'Visitor'}</strong><span className="table-secondary">{registration.email || 'No email provided'}</span></td>
          <td><strong className="table-primary">{registrationEventName(registration)}</strong><span className="table-secondary">{registrationPassName(registration)}{registrationPassPrice(registration) != null && ` · ${formatMoney(registrationPassPrice(registration))} per person`}</span></td>
          <td><span className="table-date">{formatDate(registration.createdAt, true)}</span></td>
          <td><span className="table-date">{formatDate(registration.selectedDate)}</span></td>
          <td><span className="people-count">{registration.quantity ?? 1}</span></td>
          <td><strong className="amount-cell">{formatMoney(registration.amount)}</strong></td>
          <td><span className={`payment-status ${registration.status}`}><i />{registration.status}</span></td>
          <td className="registration-actions">
            <div className="table-action-group">
              <button type="button" className="admin-secondary-button row-edit-button registration-view-button" onClick={() => onView(registration.id)} aria-label={`View registration ${registration.id}`}><Icon name="eye" /> View</button>
              <button type="button" className="admin-secondary-button row-edit-button registration-delete-button" onClick={() => handleDelete(registration)} disabled={busy} aria-label={`Move registration ${registration.id} to trash`}><Icon name="trash" /> Delete</button>
            </div>
          </td>
        </tr>
      })}</tbody></table></div>
    </>
  )
}

function RegistrationDetail({ registrationId, admin, onBack }) {
  const [registration, setRegistration] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const { getRegistration } = admin

  async function handleDelete() {
    if (!window.confirm('Move this registration to trash? You can restore it later.')) return
    const deleted = await admin.removeRegistration(registrationId)
    if (deleted) onBack()
  }

  useEffect(() => {
    let active = true
    getRegistration(registrationId)
      .then((result) => {
        if (active) setRegistration(result)
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Unable to load registration details.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [getRegistration, registrationId])

  return (
    <section className="registration-detail">
      <div className="admin-page-title registration-detail-heading">
        <div><span className="admin-kicker">REGISTRATION DETAILS</span><h1>Registration #{registrationId}</h1><p>Complete attendee and reservation information.</p></div>
        <div className="registration-detail-actions">
          <button className="admin-danger-text" onClick={handleDelete} disabled={admin.busy}><Icon name="trash" /> Move to trash</button>
          <button className="admin-secondary-button" onClick={onBack}><Icon name="arrow" className="back-arrow" /> Back to registrations</button>
        </div>
      </div>
      {loading ? <AdminLoading /> : error ? <div className="admin-alert" role="alert">{error}</div> : registration ? <>
        <div className="registration-detail-grid">
          <article className="registration-detail-card">
            <span className="admin-kicker">ATTENDEE</span>
            <h2>{registration.attendeeName || 'Visitor'}</h2>
            <dl className="registration-detail-list">
              <div><dt>Email</dt><dd>{registration.email || 'Not provided'}</dd></div>
              <div><dt>Phone</dt><dd>{registration.phone || 'Not provided'}</dd></div>
              <div><dt>User ID</dt><dd>{registration.userId ?? 'Not available'}</dd></div>
            </dl>
          </article>
          <article className="registration-detail-card">
            <span className="admin-kicker">RESERVATION</span>
            <h2>{registrationEventName(registration)}</h2>
            <dl className="registration-detail-list">
              <div><dt>Pass</dt><dd>{registrationPassName(registration)}</dd></div>
              {registrationPassPrice(registration) != null && <div><dt>Pass price</dt><dd>{formatMoney(registrationPassPrice(registration))} per person</dd></div>}
              <div><dt>Visit date</dt><dd>{formatDate(registration.selectedDate)}</dd></div>
              {registration.slotStartTime && <div><dt>Visit time</dt><dd>{String(registration.slotStartTime).slice(0, 5)}–{String(registration.slotEndTime).slice(0, 5)}</dd></div>}
              <div><dt>Registered</dt><dd>{formatDate(registration.createdAt, true)}</dd></div>
              <div><dt>Quantity</dt><dd>{registration.quantity ?? 1}</dd></div>
              <div><dt>Amount</dt><dd>{formatMoney(registration.amount)}</dd></div>
              <div><dt>Payment status</dt><dd><span className={`payment-status ${registration.status || ''}`}>{registration.status || 'Unknown'}</span></dd></div>
            </dl>
          </article>
        </div>
      </> : <div className="admin-alert" role="alert">Registration details were not returned.</div>}
    </section>
  )
}

function matchesDateFilter(value, dateFilterMode, specificDate, todayKey, timeZone) {
  if (dateFilterMode === 'all') return true
  const targetDate = dateFilterMode === 'today' ? todayKey : specificDate
  if (!targetDate) return true
  let itemDateKey
  try {
    itemDateKey = value ? getDateTimeParts(value, timeZone).date : ''
  } catch {
    itemDateKey = ''
  }
  return itemDateKey === targetDate
}

function TrashSection({ admin }) {
  const browserTimeZone = getBrowserTimeZone()
  const todayKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [dateFilterMode, setDateFilterMode] = useState('all')
  const [specificDate, setSpecificDate] = useState(todayKey)
  const [eventPage, setEventPage] = useState(1)
  const [passPage, setPassPage] = useState(1)
  const [registrationPage, setRegistrationPage] = useState(1)
  const [scanPage, setScanPage] = useState(1)
  const [busyAction, setBusyAction] = useState('')

  const query = search.trim().toLowerCase()

  const filteredDeletedEvents = useMemo(
    () => admin.deletedEvents.filter((event) => {
      if (!matchesDateFilter(event.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
      if (query) {
        const haystack = `${event.name || ''} ${event.description || ''} ${event.location || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    }),
    [admin.deletedEvents, query, dateFilterMode, specificDate, todayKey, browserTimeZone],
  )

  const filteredDeletedPasses = useMemo(
    () => admin.deletedPasses.filter((pass) => {
      if (!matchesDateFilter(pass.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
      if (query) {
        const haystack = `${pass.name || ''} ${pass.eventName || ''} ${pass.description || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    }),
    [admin.deletedPasses, query, dateFilterMode, specificDate, todayKey, browserTimeZone],
  )

  const filteredDeletedRegistrations = useMemo(
    () => admin.deletedRegistrations.filter((registration) => {
      if (!matchesDateFilter(registration.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
      if (query) {
        const haystack = `${registration.attendeeName || ''} ${registration.email || ''} ${registration.phone || ''} ${registration.eventName || registration.eventNameSnapshot || ''} ${registration.passName || registration.passNameSnapshot || ''} ${registration.id || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    }),
    [admin.deletedRegistrations, query, dateFilterMode, specificDate, todayKey, browserTimeZone],
  )

  const filteredDeletedScans = useMemo(
    () => admin.deletedScanHistory.filter((scan) => {
      if (!matchesDateFilter(scan.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
      if (query) {
        const haystack = `${scan.attendeeName || ''} ${scan.email || ''} ${scan.phone || ''} ${scan.eventName || ''} ${scan.passName || ''} ${scan.registrationId || ''} ${scan.scanResult || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    }),
    [admin.deletedScanHistory, query, dateFilterMode, specificDate, todayKey, browserTimeZone],
  )

  const pagedEvents = getPageItems(filteredDeletedEvents, eventPage)
  const pagedPasses = getPageItems(filteredDeletedPasses, passPage)
  const pagedRegistrations = getPageItems(filteredDeletedRegistrations, registrationPage)
  const pagedScans = getPageItems(filteredDeletedScans, scanPage)

  const eventSelection = useTableSelection(filteredDeletedEvents, pagedEvents.items)
  const passSelection = useTableSelection(filteredDeletedPasses, pagedPasses.items)
  const registrationSelection = useTableSelection(filteredDeletedRegistrations, pagedRegistrations.items)
  const scanSelection = useTableSelection(filteredDeletedScans, pagedScans.items)

  const restorableSelectedPasses = useMemo(
    () => filteredDeletedPasses.filter((pass) => passSelection.selectedSet.has(pass.id) && !pass.deletedWithEvent),
    [filteredDeletedPasses, passSelection.selectedSet],
  )

  const hasTrashFilters = Boolean(search.trim() || typeFilter !== 'all' || dateFilterMode !== 'all')
  const showEvents = typeFilter === 'all' || typeFilter === 'events'
  const showPasses = typeFilter === 'all' || typeFilter === 'passes'
  const showRegistrations = typeFilter === 'all' || typeFilter === 'registrations'
  const showScans = typeFilter === 'all' || typeFilter === 'scan-history'

  const totalMatchingTrash = (showEvents ? filteredDeletedEvents.length : 0)
    + (showPasses ? filteredDeletedPasses.length : 0)
    + (showRegistrations ? filteredDeletedRegistrations.length : 0)
    + (showScans ? filteredDeletedScans.length : 0)

  function resetTrashPages() {
    setEventPage(1)
    setPassPage(1)
    setRegistrationPage(1)
    setScanPage(1)
  }

  function clearTrashFilters() {
    setSearch('')
    setTypeFilter('all')
    setDateFilterMode('all')
    setSpecificDate(todayKey)
    resetTrashPages()
  }

  async function restoreEvent(event) {
    if (window.confirm(`Restore “${event.name}”? Passes deleted with this event will also be restored.`)) {
      const restored = await admin.restoreEvent(event.id)
      if (restored) eventSelection.removeIds([event.id])
    }
  }

  async function restoreSelectedEvents() {
    const count = eventSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'event' : 'events'
    if (!window.confirm(`Restore ${count} selected ${label}? Passes deleted with ${count === 1 ? 'this event' : 'these events'} will also be restored.`)) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreEvents(eventSelection.selectedIds)
      if (succeededIds.length > 0) eventSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteEvent(event) {
    if (window.confirm(`Permanently delete “${event.name}” and its passes? This cannot be undone.`)) {
      const deleted = await admin.permanentlyDeleteEvent(event.id)
      if (deleted) eventSelection.removeIds([event.id])
    }
  }

  async function permanentlyDeleteSelectedEvents() {
    const count = eventSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'event and its passes' : 'events and their passes'
    if (!window.confirm(`Permanently delete ${count} selected ${label}? This cannot be undone.`)) return
    setBusyAction('delete')
    try {
      const { deletedIds } = await admin.permanentlyDeleteEvents(eventSelection.selectedIds)
      if (deletedIds.length > 0) eventSelection.removeIds(deletedIds)
    } finally {
      setBusyAction('')
    }
  }

  async function restorePass(pass) {
    if (pass.deletedWithEvent) return
    if (window.confirm(`Restore pass “${pass.name}”?`)) {
      const restored = await admin.restorePass(pass.eventId, pass.id)
      if (restored) passSelection.removeIds([pass.id])
    }
  }

  async function restoreSelectedPasses() {
    const count = restorableSelectedPasses.length
    if (count === 0) return
    const skippedCount = passSelection.selectedCount - count
    const label = count === 1 ? 'pass' : 'passes'
    const skippedNote = skippedCount > 0
      ? ` (${skippedCount} ${skippedCount === 1 ? 'pass' : 'passes'} deleted with ${skippedCount === 1 ? 'its' : 'their'} event will be skipped.)`
      : ''
    if (!window.confirm(`Restore ${count} selected ${label}?${skippedNote}`)) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restorePasses(restorableSelectedPasses)
      if (succeededIds.length > 0) passSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeletePass(pass) {
    if (window.confirm(`Permanently delete pass “${pass.name}”? This cannot be undone.`)) {
      const deleted = await admin.permanentlyDeletePass(pass.eventId, pass.id)
      if (deleted) passSelection.removeIds([pass.id])
    }
  }

  async function permanentlyDeleteSelectedPasses() {
    const count = passSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'pass' : 'passes'
    if (!window.confirm(`Permanently delete ${count} selected ${label}? This cannot be undone.`)) return
    const selectedPasses = filteredDeletedPasses.filter((pass) => passSelection.selectedSet.has(pass.id))
    setBusyAction('delete')
    try {
      const { deletedIds } = await admin.permanentlyDeletePasses(selectedPasses)
      if (deletedIds.length > 0) passSelection.removeIds(deletedIds)
    } finally {
      setBusyAction('')
    }
  }

  async function restoreRegistration(registration) {
    if (window.confirm(`Restore registration #${registration.id} for ${registration.attendeeName || 'this visitor'}?`)) {
      const restored = await admin.restoreRegistration(registration.id)
      if (restored) registrationSelection.removeIds([registration.id])
    }
  }

  async function restoreSelectedRegistrations() {
    const count = registrationSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'registration' : 'registrations'
    if (!window.confirm(`Restore ${count} selected ${label}?`)) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreRegistrations(registrationSelection.selectedIds)
      if (succeededIds.length > 0) registrationSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteRegistration(registration) {
    if (window.confirm(`Permanently delete registration #${registration.id} for ${registration.attendeeName || 'this visitor'}? This cannot be undone.`)) {
      const deleted = await admin.permanentlyDeleteRegistration(registration.id)
      if (deleted) registrationSelection.removeIds([registration.id])
    }
  }

  async function permanentlyDeleteSelectedRegistrations() {
    const count = registrationSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'registration' : 'registrations'
    if (!window.confirm(`Permanently delete ${count} selected ${label}? This cannot be undone.`)) return
    setBusyAction('delete')
    try {
      const { deletedIds } = await admin.permanentlyDeleteRegistrations(registrationSelection.selectedIds)
      if (deletedIds.length > 0) registrationSelection.removeIds(deletedIds)
    } finally {
      setBusyAction('')
    }
  }

  async function restoreScanRecord(scan) {
    if (window.confirm(`Restore scan record #${scan.id} for ${scan.attendeeName || 'this visitor'}?`)) {
      const restored = await admin.restoreScanRecord(scan.id)
      if (restored) scanSelection.removeIds([scan.id])
    }
  }

  async function restoreSelectedScanRecords() {
    const count = scanSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'scan record' : 'scan records'
    if (!window.confirm(`Restore ${count} selected ${label}?`)) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreScanRecords(scanSelection.selectedIds)
      if (succeededIds.length > 0) scanSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteScanRecord(scan) {
    if (window.confirm(`Permanently delete scan record #${scan.id} for ${scan.attendeeName || 'this visitor'}? This cannot be undone.`)) {
      const deleted = await admin.permanentlyDeleteScanRecord(scan.id)
      if (deleted) scanSelection.removeIds([scan.id])
    }
  }

  async function permanentlyDeleteSelectedScanRecords() {
    const count = scanSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'scan record' : 'scan records'
    if (!window.confirm(`Permanently delete ${count} selected ${label}? This cannot be undone.`)) return
    setBusyAction('delete')
    try {
      const { deletedIds } = await admin.permanentlyDeleteScanRecords(scanSelection.selectedIds)
      if (deletedIds.length > 0) scanSelection.removeIds(deletedIds)
    } finally {
      setBusyAction('')
    }
  }

  const actionButton = (label, onClick, disabled = false) => (
    <button
      type="button"
      className={`admin-secondary-button row-edit-button${label === 'Restore' ? ' trash-restore-button' : ' registration-delete-button'}`}
      onClick={onClick}
      disabled={disabled || admin.busy}
    >
      <Icon name={label === 'Restore' ? 'restore' : 'trash'} /> {label}
    </button>
  )

  return (
    <>
      <div className="admin-page-title">
        <div><span className="admin-kicker">RECOVER OR REMOVE RECORDS</span><h1>Trash</h1><p>Restore deleted records or permanently remove them.</p></div>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              resetTrashPages()
            }}
            placeholder="Search deleted events, passes, registrations, or scans"
          />
        </label>

        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter trash by record type"
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value)
              resetTrashPages()
            }}
          >
            <option value="all">All types</option>
            <option value="events">Deleted events</option>
            <option value="passes">Deleted passes</option>
            <option value="registrations">Deleted registrations</option>
            <option value="scan-history">Deleted scan history</option>
          </select>

          <select
            className="admin-filter-select"
            aria-label="Filter trash by deleted date"
            value={dateFilterMode}
            onChange={(event) => {
              setDateFilterMode(event.target.value)
              resetTrashPages()
            }}
          >
            <option value="all">All deleted dates</option>
            <option value="today">Deleted today</option>
            <option value="date">Specific date</option>
          </select>

          {dateFilterMode === 'date' && (
            <div className="scan-date-filter-picker">
              <DateTimePicker
                type="date"
                label="Filter deleted date"
                value={specificDate}
                onChange={(nextDate) => {
                  setSpecificDate(nextDate)
                  resetTrashPages()
                }}
                placeholder="Select date"
              />
            </div>
          )}

          {hasTrashFilters && (
            <button type="button" className="admin-secondary-button compact-button" onClick={clearTrashFilters}>
              Clear filters
            </button>
          )}
        </div>

        <span className="admin-results-count">
          {totalMatchingTrash} {totalMatchingTrash === 1 ? 'record' : 'records'}
        </span>
      </div>

      {admin.loading ? <AdminLoading /> : (
        <div className="trash-sections">
          {showEvents && (
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">EVENTS</span><h2>Deleted events <span className="trash-count">{filteredDeletedEvents.length}</span></h2></div></div>
              {filteredDeletedEvents.length ? <>
                <BulkActionBar
                  selectedCount={eventSelection.selectedCount}
                  totalCount={eventSelection.totalCount}
                  allPageSelected={eventSelection.allPageSelected}
                  onSelectAll={eventSelection.selectAll}
                  onClear={eventSelection.clear}
                  onRestore={restoreSelectedEvents}
                  restoreLabel="Restore selected"
                  onDelete={permanentlyDeleteSelectedEvents}
                  deleteLabel="Delete forever"
                  busy={admin.busy}
                  busyAction={busyAction}
                />
                <div className="admin-table-wrap"><table className="admin-table has-select-col"><thead><tr>
                  <th className="table-select-col">
                    <SelectAllCheckbox
                      checked={eventSelection.allPageSelected}
                      indeterminate={eventSelection.somePageSelected}
                      disabled={admin.busy}
                      onChange={eventSelection.togglePage}
                      ariaLabel="Select all deleted events on this page"
                    />
                  </th>
                  <th>EVENT</th><th>LOCATION</th><th>DELETED</th><th className="table-actions-col">ACTIONS</th>
                </tr></thead><tbody>{pagedEvents.items.map((event) => {
                  const isSelected = eventSelection.selectedSet.has(event.id)
                  return <tr key={event.id} className={isSelected ? 'is-selected' : ''}>
                    <td className="table-select-col">
                      <input
                        type="checkbox"
                        className="admin-table-checkbox"
                        checked={isSelected}
                        disabled={admin.busy}
                        onChange={() => eventSelection.toggleOne(event.id)}
                        aria-label={`Select deleted event ${event.name}`}
                      />
                    </td>
                    <td><strong className="table-primary">{event.name}</strong><span className="table-secondary">{event.description || 'No description added'}</span></td>
                    <td>{event.location || 'Not set'}</td><td>{formatDate(event.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreEvent(event))}{actionButton('Delete forever', () => permanentlyDeleteEvent(event))}</div></td>
                  </tr>
                })}</tbody></table></div>
                <Pagination total={filteredDeletedEvents.length} page={pagedEvents.currentPage} onPageChange={setEventPage} />
              </> : <TrashEmpty label={hasTrashFilters ? 'No matching deleted events' : 'No deleted events'} filtered={hasTrashFilters} />}
            </section>
          )}
          {showPasses && (
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">PASSES</span><h2>Deleted passes <span className="trash-count">{filteredDeletedPasses.length}</span></h2></div></div>
              {filteredDeletedPasses.length ? <>
                <BulkActionBar
                  selectedCount={passSelection.selectedCount}
                  totalCount={passSelection.totalCount}
                  allPageSelected={passSelection.allPageSelected}
                  onSelectAll={passSelection.selectAll}
                  onClear={passSelection.clear}
                  onRestore={restoreSelectedPasses}
                  restoreLabel="Restore selected"
                  restoreCount={restorableSelectedPasses.length}
                  restoreDisabled={restorableSelectedPasses.length === 0}
                  restoreTitle={restorableSelectedPasses.length === 0 ? 'Passes deleted with an event can only be restored by restoring the event' : undefined}
                  onDelete={permanentlyDeleteSelectedPasses}
                  deleteLabel="Delete forever"
                  busy={admin.busy}
                  busyAction={busyAction}
                />
                <div className="admin-table-wrap"><table className="admin-table has-select-col"><thead><tr>
                  <th className="table-select-col">
                    <SelectAllCheckbox
                      checked={passSelection.allPageSelected}
                      indeterminate={passSelection.somePageSelected}
                      disabled={admin.busy}
                      onChange={passSelection.togglePage}
                      ariaLabel="Select all deleted passes on this page"
                    />
                  </th>
                  <th>PASS</th><th>EVENT</th><th>DELETED</th><th className="table-actions-col">ACTIONS</th>
                </tr></thead><tbody>{pagedPasses.items.map((pass) => {
                  const isSelected = passSelection.selectedSet.has(pass.id)
                  return <tr key={pass.id} className={isSelected ? 'is-selected' : ''}>
                    <td className="table-select-col">
                      <input
                        type="checkbox"
                        className="admin-table-checkbox"
                        checked={isSelected}
                        disabled={admin.busy}
                        onChange={() => passSelection.toggleOne(pass.id)}
                        aria-label={`Select deleted pass ${pass.name}`}
                      />
                    </td>
                    <td><strong className="table-primary">{pass.name}</strong><span className="table-secondary">{formatMoney(pass.price)} · {pass.totalSlots} slots</span></td>
                    <td>{pass.eventName}{pass.deletedWithEvent && <span className="table-secondary">Deleted with event</span>}</td><td>{formatDate(pass.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restorePass(pass), pass.deletedWithEvent)}{actionButton('Delete forever', () => permanentlyDeletePass(pass))}</div></td>
                  </tr>
                })}</tbody></table></div>
                <Pagination total={filteredDeletedPasses.length} page={pagedPasses.currentPage} onPageChange={setPassPage} />
              </> : <TrashEmpty label={hasTrashFilters ? 'No matching deleted passes' : 'No deleted passes'} filtered={hasTrashFilters} />}
            </section>
          )}
          {showRegistrations && (
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">REGISTRATIONS</span><h2>Deleted registrations <span className="trash-count">{filteredDeletedRegistrations.length}</span></h2></div></div>
              {filteredDeletedRegistrations.length ? <>
                <BulkActionBar
                  selectedCount={registrationSelection.selectedCount}
                  totalCount={registrationSelection.totalCount}
                  allPageSelected={registrationSelection.allPageSelected}
                  onSelectAll={registrationSelection.selectAll}
                  onClear={registrationSelection.clear}
                  onRestore={restoreSelectedRegistrations}
                  restoreLabel="Restore selected"
                  onDelete={permanentlyDeleteSelectedRegistrations}
                  deleteLabel="Delete forever"
                  busy={admin.busy}
                  busyAction={busyAction}
                />
                <div className="admin-table-wrap"><table className="admin-table has-select-col"><thead><tr>
                  <th className="table-select-col">
                    <SelectAllCheckbox
                      checked={registrationSelection.allPageSelected}
                      indeterminate={registrationSelection.somePageSelected}
                      disabled={admin.busy}
                      onChange={registrationSelection.togglePage}
                      ariaLabel="Select all deleted registrations on this page"
                    />
                  </th>
                  <th>ATTENDEE</th><th>EVENT & PASS</th><th>DELETED</th><th className="table-actions-col">ACTIONS</th>
                </tr></thead><tbody>{pagedRegistrations.items.map((registration) => {
                  const isSelected = registrationSelection.selectedSet.has(registration.id)
                  return <tr key={registration.id} className={isSelected ? 'is-selected' : ''}>
                    <td className="table-select-col">
                      <input
                        type="checkbox"
                        className="admin-table-checkbox"
                        checked={isSelected}
                        disabled={admin.busy}
                        onChange={() => registrationSelection.toggleOne(registration.id)}
                        aria-label={`Select deleted registration ${registration.id}`}
                      />
                    </td>
                    <td><strong className="table-primary">{registration.attendeeName || 'Visitor'}</strong><span className="table-secondary">Registration #{registration.id}</span></td>
                    <td><strong className="table-primary">{registration.eventName || registration.eventNameSnapshot || 'Deleted event'}</strong><span className="table-secondary">{registration.passName || registration.passNameSnapshot || 'Deleted pass'}{registration.passPrice != null && ` · ${formatMoney(registration.passPrice)} per person`} · {registration.quantity} {Number(registration.quantity) === 1 ? 'person' : 'people'} · {formatMoney(registration.amount)} total</span></td>
                    <td>{formatDate(registration.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreRegistration(registration))}{actionButton('Delete forever', () => permanentlyDeleteRegistration(registration))}</div></td>
                  </tr>
                })}</tbody></table></div>
                <Pagination total={filteredDeletedRegistrations.length} page={pagedRegistrations.currentPage} onPageChange={setRegistrationPage} />
              </> : <TrashEmpty label={hasTrashFilters ? 'No matching deleted registrations' : 'No deleted registrations'} filtered={hasTrashFilters} />}
            </section>
          )}
          {showScans && (
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">SCAN HISTORY</span><h2>Deleted scan history <span className="trash-count">{filteredDeletedScans.length}</span></h2></div></div>
              {filteredDeletedScans.length ? <>
                <BulkActionBar
                  selectedCount={scanSelection.selectedCount}
                  totalCount={scanSelection.totalCount}
                  allPageSelected={scanSelection.allPageSelected}
                  onSelectAll={scanSelection.selectAll}
                  onClear={scanSelection.clear}
                  onRestore={restoreSelectedScanRecords}
                  restoreLabel="Restore selected"
                  onDelete={permanentlyDeleteSelectedScanRecords}
                  deleteLabel="Delete forever"
                  busy={admin.busy}
                  busyAction={busyAction}
                />
                <div className="admin-table-wrap"><table className="admin-table has-select-col"><thead><tr>
                  <th className="table-select-col">
                    <SelectAllCheckbox
                      checked={scanSelection.allPageSelected}
                      indeterminate={scanSelection.somePageSelected}
                      disabled={admin.busy}
                      onChange={scanSelection.togglePage}
                      ariaLabel="Select all deleted scan records on this page"
                    />
                  </th>
                  <th>ATTENDEE</th><th>EVENT & PASS</th><th>SCANNED AT</th><th>DELETED</th><th className="table-actions-col">ACTIONS</th>
                </tr></thead><tbody>{pagedScans.items.map((scan) => {
                  const isSelected = scanSelection.selectedSet.has(scan.id)
                  const contact = [scan.phone, scan.email].filter(Boolean).join(' · ') || `Scan #${scan.id}`
                  return <tr key={scan.id} className={isSelected ? 'is-selected' : ''}>
                    <td className="table-select-col">
                      <input
                        type="checkbox"
                        className="admin-table-checkbox"
                        checked={isSelected}
                        disabled={admin.busy}
                        onChange={() => scanSelection.toggleOne(scan.id)}
                        aria-label={`Select deleted scan record ${scan.id}`}
                      />
                    </td>
                    <td><strong className="table-primary">{scan.attendeeName || 'Visitor'}</strong><span className="table-secondary">{contact}</span></td>
                    <td><strong className="table-primary">{scan.eventName || 'Deleted event'}</strong><span className="table-secondary">{scan.passName || 'Deleted pass'} · Scan #{scan.scanNumber ?? 1} · {scan.scanResult === 'repeated' ? 'Repeated' : 'Allowed'}</span></td>
                    <td>{formatDate(scan.scannedAt, true)}</td>
                    <td>{formatDate(scan.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreScanRecord(scan))}{actionButton('Delete forever', () => permanentlyDeleteScanRecord(scan))}</div></td>
                  </tr>
                })}</tbody></table></div>
                <Pagination total={filteredDeletedScans.length} page={pagedScans.currentPage} onPageChange={setScanPage} />
              </> : <TrashEmpty label={hasTrashFilters ? 'No matching deleted scan records' : 'No deleted scan records'} filtered={hasTrashFilters} />}
            </section>
          )}
        </div>
      )}
    </>
  )
}

function ScanHistorySection({ admin }) {
  const browserTimeZone = getBrowserTimeZone()
  const todayKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [search, setSearch] = useState('')
  const [eventFilter, setEventFilter] = useState('all')
  const [resultFilter, setResultFilter] = useState('all')
  const [dateFilterMode, setDateFilterMode] = useState('all')
  const [specificDate, setSpecificDate] = useState(todayKey)
  const [page, setPage] = useState(1)

  const eventOptions = useMemo(() => {
    const names = new Set()
    admin.events.forEach((event) => {
      if (event?.name) names.add(event.name)
    })
    admin.scanHistory.forEach((scan) => {
      if (scan?.eventName) names.add(scan.eventName)
    })
    return [...names].sort((left, right) => left.localeCompare(right))
  }, [admin.events, admin.scanHistory])

  const filteredScans = useMemo(() => {
    const query = search.trim().toLowerCase()
    return admin.scanHistory.filter((scan) => {
      if (eventFilter !== 'all' && scan.eventName !== eventFilter) return false
      if (resultFilter !== 'all' && scan.scanResult !== resultFilter) return false

      if (dateFilterMode === 'today' || (dateFilterMode === 'date' && specificDate)) {
        const targetDate = dateFilterMode === 'today' ? todayKey : specificDate
        let scanDateKey
        try {
          scanDateKey = scan.scannedAt ? getDateTimeParts(scan.scannedAt, browserTimeZone).date : ''
        } catch {
          scanDateKey = ''
        }
        if (scanDateKey !== targetDate) return false
      }

      if (query) {
        const haystack = `${scan.attendeeName || ''} ${scan.email || ''} ${scan.phone || ''} ${scan.eventName || ''} ${scan.passName || ''} ${scan.registrationId || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }

      return true
    })
  }, [admin.scanHistory, search, eventFilter, resultFilter, dateFilterMode, specificDate, todayKey, browserTimeZone])

  const pagedScans = getPageItems(filteredScans, page)
  const selection = useTableSelection(filteredScans, pagedScans.items)
  const stats = admin.totalScanCount || {}
  const hasActiveFilters = Boolean(
    search.trim()
    || eventFilter !== 'all'
    || resultFilter !== 'all'
    || dateFilterMode !== 'all',
  )

  function clearFilters() {
    setSearch('')
    setEventFilter('all')
    setResultFilter('all')
    setDateFilterMode('all')
    setSpecificDate(todayKey)
    setPage(1)
  }

  async function handleDeleteOne(scan) {
    const attendee = scan.attendeeName || 'this visitor'
    if (!window.confirm(`Move scan record #${scan.id} for ${attendee} to trash? You can restore it later.`)) return
    const deleted = await admin.removeScanRecord(scan.id)
    if (deleted) selection.removeIds([scan.id])
  }

  async function handleBulkDelete() {
    if (selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'scan record' : 'scan records'
    if (!window.confirm(`Move ${count} selected ${label} to trash? You can restore them later.`)) return
    const { deletedIds } = await admin.removeScanRecords(selection.selectedIds)
    if (deletedIds.length > 0) selection.removeIds(deletedIds)
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">ENTRY TRACKING</span>
          <h1>Scan History</h1>
          <p>Track scanned visitor records and entry counts. History persists even if registrations are deleted.</p>
        </div>
        <button type="button" className="admin-primary-button" onClick={() => admin.selectSection('scanner')}>
          <Icon name="qr" /> Scan QR
        </button>
      </div>

      <div className="admin-metrics">
        <Metric label="Total scans" value={stats.totalScanCount ?? admin.scanHistory.length} note="All-time recorded QR scans" icon="history" accent="green" />
        <Metric label="Today's scans" value={stats.todayScanCount ?? 0} note={`Scanned today (${browserTimeZone})`} icon="events" accent="coral" />
        <Metric label="Allowed entries" value={stats.allowedScanCount ?? 0} note="First-time verified check-ins" icon="registrations" accent="blue" />
        <Metric label="Repeat scans" value={stats.repeatedScanCount ?? 0} note="Already checked-in scans" icon="overview" accent="gold" />
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            placeholder="Search attendee, phone, email, event, or pass"
          />
        </label>

        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter by event"
            value={eventFilter}
            onChange={(event) => {
              setEventFilter(event.target.value)
              setPage(1)
            }}
          >
            <option value="all">All events</option>
            {eventOptions.map((eventName) => (
              <option key={eventName} value={eventName}>{eventName}</option>
            ))}
          </select>

          <select
            className="admin-filter-select"
            aria-label="Filter by scan result"
            value={resultFilter}
            onChange={(event) => {
              setResultFilter(event.target.value)
              setPage(1)
            }}
          >
            <option value="all">All results</option>
            <option value="allowed">Entry allowed</option>
            <option value="repeated">Repeated scan</option>
          </select>

          <select
            className="admin-filter-select"
            aria-label="Filter by scan date"
            value={dateFilterMode}
            onChange={(event) => {
              setDateFilterMode(event.target.value)
              setPage(1)
            }}
          >
            <option value="all">All dates</option>
            <option value="today">Today</option>
            <option value="date">Specific date</option>
          </select>

          {dateFilterMode === 'date' && (
            <div className="scan-date-filter-picker">
              <DateTimePicker
                type="date"
                label="Filter scan date"
                value={specificDate}
                onChange={(nextDate) => {
                  setSpecificDate(nextDate)
                  setPage(1)
                }}
                placeholder="Select date"
              />
            </div>
          )}

          {hasActiveFilters && (
            <button type="button" className="admin-secondary-button compact-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>

        <span className="admin-results-count">
          {filteredScans.length} {filteredScans.length === 1 ? 'scan' : 'scans'}
        </span>
      </div>

      {admin.loading ? (
        <AdminLoading />
      ) : filteredScans.length ? (
        <>
          <BulkActionBar
            selectedCount={selection.selectedCount}
            totalCount={selection.totalCount}
            allPageSelected={selection.allPageSelected}
            onSelectAll={selection.selectAll}
            onClear={selection.clear}
            onDelete={handleBulkDelete}
            deleteLabel="Delete selected"
            busy={admin.busy}
          />
          <div className="admin-table-wrap">
            <table className="admin-table registration-table has-select-col">
              <thead>
                <tr>
                  <th className="table-select-col">
                    <SelectAllCheckbox
                      checked={selection.allPageSelected}
                      indeterminate={selection.somePageSelected}
                      disabled={admin.busy}
                      onChange={selection.togglePage}
                      ariaLabel="Select all scan records on this page"
                    />
                  </th>
                  <th>ATTENDEE</th>
                  <th>EVENT & PASS</th>
                  <th>SCANNED AT</th>
                  <th>VISIT DATE</th>
                  <th>PEOPLE</th>
                  <th>SCAN #</th>
                  <th>RESULT</th>
                  <th className="table-actions-col">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {pagedScans.items.map((scan) => {
                  const isSelected = selection.selectedSet.has(scan.id)
                  const contact = [scan.phone, scan.email].filter(Boolean).join(' · ') || 'No contact provided'
                  return (
                    <tr key={scan.id} className={isSelected ? 'is-selected' : ''}>
                      <td className="table-select-col">
                        <input
                          type="checkbox"
                          className="admin-table-checkbox"
                          checked={isSelected}
                          disabled={admin.busy}
                          onChange={() => selection.toggleOne(scan.id)}
                          aria-label={`Select scan record ${scan.id}`}
                        />
                      </td>
                      <td>
                        <strong className="table-primary">{scan.attendeeName || 'Visitor'}</strong>
                        <span className="table-secondary">{contact}</span>
                      </td>
                      <td>
                        <strong className="table-primary">{scan.eventName || 'Deleted event'}</strong>
                        <span className="table-secondary">{scan.passName || 'Deleted pass'}{scan.registrationId ? ` · Reg #${scan.registrationId}` : ' · Registration removed'}</span>
                      </td>
                      <td><span className="table-date">{formatDate(scan.scannedAt, true)}</span></td>
                      <td>
                        <span className="table-date">{formatDate(scan.selectedDate)}</span>
                        {scan.slotStartTime && (
                          <span className="table-secondary">{String(scan.slotStartTime).slice(0, 5)}–{String(scan.slotEndTime || '').slice(0, 5)}</span>
                        )}
                      </td>
                      <td><span className="people-count">{scan.quantity ?? 1}</span></td>
                      <td><span className="people-count">#{scan.scanNumber ?? 1}</span></td>
                      <td>
                        <span className={`payment-status ${scan.scanResult === 'repeated' ? 'pending' : 'confirmed'}`}>
                          {scan.scanResult === 'repeated' ? 'Repeated' : 'Allowed'}
                        </span>
                      </td>
                      <td className="registration-actions">
                        <div className="table-action-group">
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button registration-view-button"
                            onClick={() => admin.viewRegistration(scan.registrationId)}
                            disabled={!scan.registrationActive || !scan.registrationId}
                            title={!scan.registrationActive || !scan.registrationId ? 'Registration was moved to trash or deleted' : `View registration #${scan.registrationId}`}
                            aria-label={`View registration ${scan.registrationId || scan.id}`}
                          >
                            <Icon name="eye" /> View
                          </button>
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button registration-delete-button"
                            onClick={() => handleDeleteOne(scan)}
                            disabled={admin.busy}
                            aria-label={`Delete scan record ${scan.id}`}
                          >
                            <Icon name="trash" /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination total={filteredScans.length} page={pagedScans.currentPage} onPageChange={setPage} />
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <span className="empty-calendar"><Icon name="history" /></span>
          <h3>{hasActiveFilters ? 'No matching scan records' : 'No QR scans recorded yet'}</h3>
          <p>{hasActiveFilters ? 'Try adjusting or clearing your filters.' : 'Verified QR scans will appear here automatically.'}</p>
        </div>
      )}
    </>
  )
}

function TrashEmpty({ label, filtered = false }) {
  return <div className="admin-empty compact-empty"><span className="empty-calendar"><Icon name="trash" /></span><h3>{label}</h3><p>{filtered ? 'Try adjusting or clearing your filters.' : 'Deleted items will appear here.'}</p></div>
}

function AdminLoading() {
  return <div className="admin-loading"><span /><span /><span /></div>
}

export default AdminPanel