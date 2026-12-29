import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAdminController } from '../controllers/useAdminController.js'
import NameInput from './NameInput.jsx'
import AdminQrScanner from './AdminQrScanner.jsx'
import DateTimePicker from './DateTimePicker.jsx'
import EventImage from './EventImage.jsx'
import { getBrowserTimeZone, getDateTimeParts, localDateTimeToIso } from '../utils/eventTime.js'
import {
  compareEventsByBookingState,
  computeLiveEventState,
  formatEventTimestamp,
  getEventStateMeta,
} from '../utils/eventState.js'
import { sanitizeName } from '../utils/nameText.js'
import { getRoleLabel } from '../utils/rbac.js'
import { resolveMediaUrl } from '../models/visitorModel.js'
import { EMPTY_SORT, nextSortState, sortItems, toTimestamp } from '../utils/tableSort.js'
import { formatEntityRef } from '../utils/publicId.js'
import {
  downloadEventsCsv,
  downloadRegistrationsCsv,
  downloadScanHistoryCsv,
} from '../utils/csvExport.js'
import SortableTh from './SortableTh.jsx'
import GateStaffSection from './GateStaffSection.jsx'
import EventHighlightsSection, { HighlightsPasswordModal } from './EventHighlightsSection.jsx'
import { AdminConfirmProvider } from './AdminConfirmModal.jsx'
import { useAdminConfirm } from '../controllers/useAdminConfirm.js'
import { SupportSection } from './SupportSection.jsx'
import {
  ApprovalsSection,
  AuditLogsSection,
  OrganizersSection,
  PlatformSettingsSection,
  SuperAdminDashboardBlock,
  UsersDirectorySection,
} from './SuperAdminSections.jsx'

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
    shield: <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" />,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
    database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" /><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" /></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
    upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></>,
    download: <><path d="M12 3v12m0 0-4-4m4 4 4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
    badge: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2.2" /><path d="M6 17c.6-1.8 2-2.8 3-2.8s2.4 1 3 2.8M14.5 10h3.5M14.5 14h2.5" /></>,
    sparkles: <><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" /><path d="M19 16.5 19.8 18.7 22 19.5l-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" /></>,
    replace: <><path d="M21 7v6h-6" /><path d="M3 17v-6h6" /><path d="M20.49 13A9 9 0 0 1 5.64 16.36L3 13m.51-2A9 9 0 0 1 18.36 7.64L21 11" /></>,
    copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    pause: <><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></>,
    play: <path d="M6 4l14 8-14 8V4z" />,
    alert: <><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" /><path d="M12 9v4M12 17h.01" /></>,
    layers: <><path d="m12 2 10 5-10 5L2 7l10-5Z" /><path d="m2 12 10 5 10-5" /><path d="m2 17 10 5 10-5" /></>,
    support: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /><path d="m5.64 5.64 3.89 3.89M14.47 14.47l3.89 3.89M18.36 5.64l-3.89 3.89M9.53 14.47l-3.89 3.89" /></>,
    approvals: <><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>,
    audit: <><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12h6M9 16h4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></>,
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

function getEventSecondaryStateNote(event, meta, canPublish = true) {
  const timeZone = event.timeZone || getBrowserTimeZone()
  if (meta.bookingState === 'draft') {
    return canPublish ? 'Hidden from visitors' : 'Pending Super Admin approval'
  }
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

function QuotaRequestModal({ admin, onClose }) {
  const currentLimit = Number(admin.maxActiveEvents ?? 0)
  const [requestedLimit, setRequestedLimit] = useState(String(Math.max(currentLimit + 3, 2)))
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !admin.busy && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [admin.busy, submitting, onClose])

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    const parsed = Number(requestedLimit)
    if (!Number.isInteger(parsed) || parsed <= currentLimit || parsed > 1000) {
      setError(`Enter a whole number greater than your current limit (${currentLimit}) and up to 1000.`)
      return
    }
    if (reason.trim().length < 5) {
      setError('Please provide a brief reason (at least 5 characters) for your quota request.')
      return
    }
    setSubmitting(true)
    try {
      const result = await admin.createQuotaRequest({
        requestedLimit: parsed,
        reason: reason.trim(),
      })
      if (result?.ok) {
        onClose()
      } else {
        setError(result?.message || 'Unable to submit quota increase request.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const parsedLimit = Number(requestedLimit)
  const isQuotaFormValid = Number.isInteger(parsedLimit)
    && parsedLimit > currentLimit
    && parsedLimit <= 1000
    && reason.trim().length >= 5

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !admin.busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="org-quota-request-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">QUOTA INCREASE REQUEST</span>
            <h2 id="org-quota-request-title">Request higher event quota</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={admin.busy || submitting}
            aria-label="Close quota request dialog"
          >
            <Icon name="close" />
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="org-quota-req-current">
            <span>Current allowance</span>
            <strong>
              {currentLimit} active published {currentLimit === 1 ? 'event' : 'events'} + 1 extra draft slot
            </strong>
            <small>
              Currently using {admin.activeQuotaUsed}/{currentLimit} published · {admin.draftQuotaUsed} draft
            </small>
          </div>

          <label>
            Requested active published event limit
            <input
              type="number"
              min={currentLimit + 1}
              max={1000}
              step={1}
              value={requestedLimit}
              onChange={(e) => { setRequestedLimit(e.target.value); setError('') }}
              required
            />
            <small className="sa-field-hint">
              Ended events never count toward this limit, and +1 extra draft slot is always included.
            </small>
          </label>

          <label>
            Reason / upcoming event plans
            <textarea
              rows={4}
              maxLength={600}
              value={reason}
              onChange={(e) => { setReason(e.target.value); setError('') }}
              placeholder="e.g. Launching 4 multi-city workshops next month and need room to keep all registrations open simultaneously."
              required
            />
            <small className="sa-field-hint">{reason.length}/600 characters</small>
          </label>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={admin.busy || submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-primary-button"
              disabled={admin.busy || submitting || !isQuotaFormValid}
            >
              {submitting || admin.busy ? 'Submitting…' : 'Submit request'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function OrganizerQuotaBreakdownModal({ admin, onManageEvent, onRequestQuota, onClose }) {
  const confirmAction = useAdminConfirm()
  const maxActive = Number(admin.maxActiveEvents ?? 0)
  const publishedUsed = Number(admin.activeQuotaUsed ?? 0)
  const draftUsed = Number(admin.draftQuotaUsed ?? 0)
  const totalNonEnded = Number(admin.totalNonEndedQuotaUsed ?? 0)
  const maxTotal = maxActive + 1
  const publishedPct = maxActive === 0
    ? (publishedUsed > 0 ? 100 : 0)
    : Math.min(100, Math.round((publishedUsed / maxActive) * 100))
  const [openedAt] = useState(() => Date.now())

  const activeEvents = useMemo(
    () => (admin.events || [])
      .filter((evt) => {
        const end = Date.parse(evt.endDate)
        return !Number.isNaN(end) && end > openedAt
      })
      .sort((a, b) => {
        const pubDiff = (a.isPublished === false ? 1 : 0) - (b.isPublished === false ? 1 : 0)
        if (pubDiff !== 0) return pubDiff
        return (Date.parse(a.endDate) || 0) - (Date.parse(b.endDate) || 0)
      }),
    [admin.events, openedAt],
  )

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function handleCancelRequest(req) {
    const ok = await confirmAction({
      kicker: 'CANCEL QUOTA REQUEST',
      title: `Cancel pending request ${req.publicId || `#${req.id}`}?`,
      description: `This withdraws your pending request for ${req.requestedLimit} active published events.`,
      confirmLabel: 'Cancel request',
      tone: 'warning',
    })
    if (!ok) return
    await admin.cancelMyQuotaRequest(req.publicId || req.id)
  }

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section
        className="admin-dialog quota-breakdown-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quota-breakdown-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">EVENT QUOTA BREAKDOWN</span>
            <h2 id="quota-breakdown-title">Active Event Quota</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close quota breakdown">
            <Icon name="close" />
          </button>
        </div>

        <div className="quota-breakdown-body">
          <div className="quota-breakdown-summary-grid">
            <div className="quota-breakdown-stat">
              <span>Published active</span>
              <strong>{publishedUsed} / {maxActive}</strong>
              <div className="sa-quota-bar-track">
                <span
                  className={`sa-quota-bar-fill ${publishedPct >= 100 ? 'is-full' : publishedPct >= 80 ? 'is-warn' : 'is-ok'}`}
                  style={{ width: `${publishedPct}%` }}
                />
              </div>
              <small>Live &amp; upcoming published events</small>
            </div>

            <div className="quota-breakdown-stat">
              <span>Total with +1 extra draft</span>
              <strong>{totalNonEnded} / {maxTotal}</strong>
              <small>
                {draftUsed} active {draftUsed === 1 ? 'draft' : 'drafts'} ·{' '}
                {Math.max(0, maxTotal - totalNonEnded)} {maxTotal - totalNonEnded === 1 ? 'slot' : 'slots'} left
              </small>
            </div>

            <div className="quota-breakdown-stat">
              <span>Ended / archived</span>
              <strong>{admin.endedArchivedCount}</strong>
              <small>0 quota used — stored free</small>
            </div>
          </div>

          {admin.nextQuotaSlotOpensAt && (
            <div className="quota-next-slot-callout">
              <Icon name="events" />
              <span>
                Next published slot opens on <strong>{formatDate(admin.nextQuotaSlotOpensAt, true)}</strong>
                {admin.nextQuotaSlotEventName ? ` (when “${admin.nextQuotaSlotEventName}” ends)` : ''}.
              </span>
            </div>
          )}

          <div className="quota-breakdown-section">
            <span className="admin-kicker">EVENTS CURRENTLY USING QUOTA ({activeEvents.length})</span>
            {activeEvents.length > 0 ? (
              <ul className="quota-event-list">
                {activeEvents.map((evt) => {
                  const isDraft = evt.isPublished === false
                  return (
                    <li key={evt.id}>
                      <div>
                        <strong>{evt.name}</strong>
                        <span>
                          {evt.publicId ? `${evt.publicId} · ` : ''}
                          Ends {formatDate(evt.endDate, true)}
                        </span>
                      </div>
                      <div className="quota-event-row-right">
                        <span className={`pass-status-pill ${isDraft ? 'is-paused' : 'is-active'}`}>
                          {isDraft ? 'Draft' : 'Published'}
                        </span>
                        <button
                          type="button"
                          className="admin-secondary-button compact-button"
                          onClick={() => {
                            onClose()
                            onManageEvent(evt)
                          }}
                        >
                          Manage
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="admin-muted" style={{ margin: 0 }}>No non-ended events are using quota right now.</p>
            )}
          </div>

          {admin.myQuotaRequests?.length > 0 && (
            <div className="quota-breakdown-section">
              <span className="admin-kicker">YOUR QUOTA REQUESTS</span>
              <ul className="quota-request-history-list">
                {admin.myQuotaRequests.slice(0, 4).map((req) => (
                  <li key={req.id}>
                    <div>
                      <strong>
                        {req.publicId || `#${req.id}`} · {req.currentLimit} → {req.requestedLimit} active events
                      </strong>
                      <span>
                        Submitted {formatDate(req.createdAt, true)}
                        {req.status === 'approved' && req.approvedLimit != null
                          ? ` · Approved at ${req.approvedLimit}`
                          : ''}
                        {req.reviewNote ? ` — “${req.reviewNote}”` : ''}
                      </span>
                    </div>
                    <div className="quota-event-row-right">
                      <span
                        className={`payment-status ${req.status === 'approved' ? 'confirmed' : req.status === 'declined' ? 'cancelled' : 'pending'}`}
                      >
                        {req.status}
                      </span>
                      {req.status === 'pending' && (
                        <button
                          type="button"
                          className="admin-secondary-button compact-button registration-delete-button"
                          onClick={() => handleCancelRequest(req)}
                          disabled={admin.busy}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="admin-form-actions quota-breakdown-footer">
            <button type="button" className="admin-secondary-button" onClick={onClose}>
              Close
            </button>
            {admin.pendingQuotaRequest ? (
              <span className="quota-pending-pill">
                Pending request: → {admin.pendingQuotaRequest.requestedLimit} active events
              </span>
            ) : (
              <button
                type="button"
                className="admin-primary-button"
                onClick={() => {
                  onClose()
                  onRequestQuota()
                }}
              >
                Request quota increase
              </button>
            )}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

function OrganizerQuotaBanner({ admin, context = 'events', inline = false, onOpenBreakdown, onRequestQuota }) {
  if (!admin.isOrganizer || admin.maxActiveEvents === null) return null
  if (!admin.isQuotaReached && !admin.isPublishedQuotaReached) return null

  const isFullyBlocked = admin.isQuotaReached
  const nextDateText = admin.nextQuotaSlotOpensAt
    ? ` Next slot opens ${formatDate(admin.nextQuotaSlotOpensAt)}.`
    : ''
  const message = isFullyBlocked
    ? context === 'manage'
      ? `Event quota reached (${admin.activeQuotaUsed}/${admin.maxActiveEvents} published · ${admin.draftQuotaUsed} draft). Duplicating this event is disabled until an active event ends or a draft is removed.${nextDateText}`
      : `Event quota reached (${admin.activeQuotaUsed}/${admin.maxActiveEvents} published · ${admin.draftQuotaUsed} draft). Creating or duplicating events is disabled until an active event ends or a draft is removed.${nextDateText}`
    : `Published active limit reached (${admin.activeQuotaUsed}/${admin.maxActiveEvents}). You still have 1 extra Draft slot available to prepare or duplicate your next event.${nextDateText}`

  return (
    <div
      className={`organizer-quota-banner${inline ? ' is-inline' : ''}${isFullyBlocked ? '' : ' is-draft-buffer'}`}
      role="alert"
    >
      <div className="organizer-quota-banner-copy">
        <Icon name="alert" className="organizer-alert-icon" />
        <span>{message}</span>
      </div>
      <div className="organizer-quota-banner-actions">
        <button
          type="button"
          className="admin-secondary-button compact-button"
          onClick={onOpenBreakdown}
        >
          View breakdown
        </button>
        {admin.pendingQuotaRequest ? (
          <span className="quota-pending-pill">
            Request pending (→ {admin.pendingQuotaRequest.requestedLimit})
          </span>
        ) : (
          <button
            type="button"
            className="admin-primary-button compact-button"
            onClick={onRequestQuota}
          >
            Request increase
          </button>
        )}
      </div>
    </div>
  )
}

function OrganizerOverviewBlock({
  admin,
  summary,
  onNavigate,
  onCreateEvent,
  onManageEvent,
  onExportAttendees,
  onOpenQuotaModal,
  onRequestQuota,
}) {
  const confirmedCount = summary.confirmedRegistrations ?? 0
  const pendingCount = summary.pendingRegistrations ?? 0
  const expectedAttendees = summary.totalExpectedAttendees ?? summary.totalSoldSlots ?? 0
  const checkedInAttendees = summary.checkedInAttendees ?? 0
  const attendancePct = expectedAttendees > 0
    ? Math.round((checkedInAttendees / expectedAttendees) * 100)
    : 0
  const todayScans = admin.totalScanCount?.todayScanCount ?? 0
  const liveUpcomingCount = (summary.activeEvents ?? 0) + (summary.upcomingEvents ?? 0)
  const quotaNote = admin.maxActiveEvents !== null
    ? `Quota ${admin.activeQuotaUsed}/${admin.maxActiveEvents} published · ${admin.draftQuotaUsed} draft (+1 extra)`
    : `${summary.activeEvents ?? 0} booking open · ${summary.draftEvents ?? 0} draft · ${summary.endedEvents ?? 0} ended`

  const eventsWithoutPasses = Array.isArray(summary.eventsWithoutPasses) ? summary.eventsWithoutPasses : []
  const eventsWithoutTimeSlots = Array.isArray(summary.eventsWithoutTimeSlots) ? summary.eventsWithoutTimeSlots : []
  const draftsAwaitingApproval = Array.isArray(summary.draftsAwaitingApproval) ? summary.draftsAwaitingApproval : []

  const alerts = [
    ...eventsWithoutPasses.map((evt) => ({
      id: `no-pass-${evt.id}`,
      tone: 'warning',
      title: `“${evt.name}” has no active passes`,
      detail: 'Visitors cannot book tickets until at least one active pass is added.',
      actionLabel: 'Add passes →',
      onAction: () => onManageEvent(evt),
    })),
    ...eventsWithoutTimeSlots.map((evt) => ({
      id: `no-slot-${evt.id}`,
      tone: 'warning',
      title: `“${evt.name}” has time-slot booking enabled with 0 active slots`,
      detail: 'Add or bulk-generate time slots so visitors can select a visit time.',
      actionLabel: 'Add time slots →',
      onAction: () => onManageEvent(evt),
    })),
    ...draftsAwaitingApproval.map((evt) => ({
      id: `pending-draft-${evt.id}`,
      tone: 'info',
      title: `“${evt.name}” is pending Super Admin publishing approval`,
      detail: 'Your account saves new events as drafts until approved by a Super Admin.',
      actionLabel: 'Review event →',
      onAction: () => onManageEvent(evt),
    })),
  ]

  return (
    <div className="organizer-overview-stack">
      <div className="admin-metrics">
        <Metric
          label="Confirmed revenue"
          value={formatMoney(summary.totalRevenue)}
          note={`${confirmedCount} confirmed ${confirmedCount === 1 ? 'booking' : 'bookings'}`}
          icon="overview"
          accent="green"
        />
        <Metric
          label="Confirmed bookings"
          value={confirmedCount}
          note={`${pendingCount} pending · ${expectedAttendees} expected ${expectedAttendees === 1 ? 'attendee' : 'attendees'}`}
          icon="registrations"
          accent="coral"
        />
        <Metric
          label="Live & upcoming"
          value={liveUpcomingCount}
          note={quotaNote}
          icon="events"
          accent="gold"
        />
        <Metric
          label="Check-in attendance"
          value={`${checkedInAttendees} / ${expectedAttendees}`}
          note={`${attendancePct}% checked in · ${todayScans} ${todayScans === 1 ? 'scan' : 'scans'} today`}
          icon="qr"
          accent="blue"
        />
      </div>

      <OrganizerQuotaBanner
        admin={admin}
        context="overview"
        inline
        onOpenBreakdown={onOpenQuotaModal}
        onRequestQuota={onRequestQuota}
      />

      <div className="organizer-quick-actions" role="region" aria-label="Organizer quick actions">
        {admin.canCreateEvents && (
          <button
            type="button"
            className="admin-secondary-button compact-button"
            onClick={onCreateEvent}
            disabled={admin.isQuotaReached}
            title={admin.isQuotaReached
              ? `Event quota reached (${admin.maxActiveEvents} published + 1 draft)`
              : admin.isPublishedQuotaReached
                ? 'Published quota full — create using your +1 extra Draft slot'
                : 'Create a new event'}
          >
            <Icon name="plus" /> {admin.isPublishedQuotaReached && admin.canCreateExtraDraft ? 'New draft event' : 'New event'}
          </button>
        )}
        {admin.canScanQr && (
          <button
            type="button"
            className="admin-secondary-button compact-button"
            onClick={() => onNavigate('scanner')}
          >
            <Icon name="qr" /> Open QR Scanner
          </button>
        )}
        {admin.canManageGateStaff && (
          <button
            type="button"
            className="admin-secondary-button compact-button"
            onClick={() => onNavigate('gate-staff')}
          >
            <Icon name="badge" /> Manage Gate Staff
          </button>
        )}
        {admin.maxActiveEvents !== null && (
          <button
            type="button"
            className="admin-secondary-button compact-button"
            onClick={onOpenQuotaModal}
          >
            <Icon name="layers" /> Quota breakdown
          </button>
        )}
        <button
          type="button"
          className="admin-secondary-button compact-button"
          onClick={onExportAttendees}
          disabled={admin.registrations.length === 0}
        >
          <Icon name="download" /> Export Attendees CSV
        </button>
      </div>

      {alerts.length > 0 && (
        <section className="organizer-alerts-card" role="region" aria-label="Action needed">
          <div className="organizer-alerts-head">
            <span className="admin-kicker">ACTION NEEDED</span>
            <strong>{alerts.length} {alerts.length === 1 ? 'item requires' : 'items require'} attention</strong>
          </div>
          <ul className="organizer-alerts-list">
            {alerts.map((item) => (
              <li key={item.id} className={`organizer-alert-row is-${item.tone}`}>
                <div className="organizer-alert-copy">
                  <Icon name="alert" className="organizer-alert-icon" />
                  <div>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                </div>
                {item.onAction && (
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={item.onAction}
                  >
                    {item.actionLabel}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function EventEditorWorkspace({
  event,
  admin,
  onBack,
  onReload,
  onViewRegistrations,
  onCreated,
  onOpenQuotaModal,
  onRequestQuota,
}) {
  const confirmAction = useAdminConfirm()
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
  const [isPublished, setIsPublished] = useState(
    () => (event
      ? event.isPublished !== false
      : (admin.canPublishEvents && !admin.isPublishedQuotaReached)),
  )
  const [timeSlotsEnabled, setTimeSlotsEnabled] = useState(() => event?.timeSlotsEnabled === true)
  const [dynamicPricingEnabled, setDynamicPricingEnabled] = useState(() => event?.dynamicPricingEnabled === true)
  const [highlightsEnabled, setHighlightsEnabled] = useState(() => event?.highlightsEnabled === true)
  const [verifiedHighlightsPassword, setVerifiedHighlightsPassword] = useState('')
  const [showHighlightsVerifyModal, setShowHighlightsVerifyModal] = useState(false)
  const [highlightsToggleBusy, setHighlightsToggleBusy] = useState(false)
  const [featureToggleBusy, setFeatureToggleBusy] = useState('')
  const [assignedOrganizerId, setAssignedOrganizerId] = useState(() => (
    event?.organizerId != null ? String(event.organizerId) : ''
  ))
  const [draftPasses, setDraftPasses] = useState([])
  const [draftTimeSlots, setDraftTimeSlots] = useState([])
  const [draftSlotsListOpen, setDraftSlotsListOpen] = useState(true)
  const [draftOpenDate, setDraftOpenDate] = useState(null)
  const [showDraftBulkDialog, setShowDraftBulkDialog] = useState(false)
  const [draftSlotDate, setDraftSlotDate] = useState('')
  const [draftSlotStart, setDraftSlotStart] = useState('')
  const [draftSlotEnd, setDraftSlotEnd] = useState('')
  const [draftSlotError, setDraftSlotError] = useState('')
  const [pendingCardFile, setPendingCardFile] = useState(null)
  const [pendingBannerFile, setPendingBannerFile] = useState(null)
  const [mediaError, setMediaError] = useState('')
  const [mediaBusySlot, setMediaBusySlot] = useState('')
  const [mediaBusyAction, setMediaBusyAction] = useState('')
  const [loadedImageUrls, setLoadedImageUrls] = useState({})
  const [fallbackUrls, setFallbackUrls] = useState({})
  const [scheduleNote, setScheduleNote] = useState('')
  const [bookingWindowNote, setBookingWindowNote] = useState('')

  const pendingCardPreviewUrl = useMemo(
    () => (pendingCardFile ? URL.createObjectURL(pendingCardFile) : ''),
    [pendingCardFile],
  )
  const pendingBannerPreviewUrl = useMemo(
    () => (pendingBannerFile ? URL.createObjectURL(pendingBannerFile) : ''),
    [pendingBannerFile],
  )

  useEffect(() => () => {
    if (pendingCardPreviewUrl) URL.revokeObjectURL(pendingCardPreviewUrl)
  }, [pendingCardPreviewUrl])

  useEffect(() => () => {
    if (pendingBannerPreviewUrl) URL.revokeObjectURL(pendingBannerPreviewUrl)
  }, [pendingBannerPreviewUrl])

  const cardImagePreview = pendingCardPreviewUrl || resolveMediaUrl(event?.cardImageUrl)
  const bannerImagePreview = pendingBannerPreviewUrl || resolveMediaUrl(event?.bannerImageUrl)
  const cardUsingFallback = Boolean(cardImagePreview) && Boolean(fallbackUrls[cardImagePreview])
  const bannerUsingFallback = Boolean(bannerImagePreview) && Boolean(fallbackUrls[bannerImagePreview])
  const isCardBusy = mediaBusySlot === 'card' || mediaBusySlot === 'both'
  const isBannerBusy = mediaBusySlot === 'banner' || mediaBusySlot === 'both'
  const isCardImageLoading = Boolean(cardImagePreview) && !loadedImageUrls[cardImagePreview]
  const isBannerImageLoading = Boolean(bannerImagePreview) && !loadedImageUrls[bannerImagePreview]

  function markImageLoaded(url) {
    if (!url) return
    setLoadedImageUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }))
  }

  function markImageFallback(url) {
    if (!url) return
    setFallbackUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }))
    markImageLoaded(url)
  }

  function handleStartDateChange(nextStart) {
    setFormError('')
    setStartDateValue(nextStart)
    if (nextStart && endDateValue && endDateValue <= nextStart) {
      setEndDateValue('')
      setScheduleNote('Event end date was cleared because the new start date is later. Please select a new end date.')
    } else {
      setScheduleNote('')
    }
  }

  function handleEndDateChange(nextEnd) {
    setFormError('')
    setEndDateValue(nextEnd)
    const cleared = []
    if (nextEnd && startDateValue && startDateValue >= nextEnd) {
      setStartDateValue('')
      cleared.push('start date')
    }
    if (nextEnd && bookingStartDateValue && bookingStartDateValue >= nextEnd) {
      setBookingStartDateValue('')
      cleared.push('booking open time')
    }
    if (nextEnd && bookingEndDateValue && bookingEndDateValue > nextEnd) {
      setBookingEndDateValue('')
      cleared.push('booking close time')
    }
    if (cleared.length > 0) {
      setScheduleNote(
        `Cleared ${cleared.join(' and ')} to match the new end date. Please set ${cleared.length === 1 ? 'it' : 'them'} again if needed.`,
      )
    } else {
      setScheduleNote('')
    }
  }

  function handleBookingStartDateChange(nextBookingStart) {
    setFormError('')
    setBookingStartDateValue(nextBookingStart)
    if (nextBookingStart && bookingEndDateValue && bookingEndDateValue <= nextBookingStart) {
      setBookingEndDateValue('')
      setBookingWindowNote('Booking close time was cleared because the new open time is later.')
    } else {
      setBookingWindowNote('')
    }
  }

  function handleBookingEndDateChange(nextBookingEnd) {
    setFormError('')
    setBookingEndDateValue(nextBookingEnd)
    if (nextBookingEnd && bookingStartDateValue && bookingStartDateValue >= nextBookingEnd) {
      setBookingStartDateValue('')
      setBookingWindowNote('Booking open time was cleared because the new close time is earlier.')
    } else {
      setBookingWindowNote('')
    }
  }

  const { isSuperAdmin, organizers, loadOrganizers } = admin
  useEffect(() => {
    if (isSuperAdmin && organizers.length === 0) {
      loadOrganizers()
    }
  }, [isSuperAdmin, organizers.length, loadOrganizers])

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
      ...(!isEditing && admin.isOrganizer && highlightsEnabled && verifiedHighlightsPassword
        ? {
          highlightsEnabled: true,
          highlightsPassword: verifiedHighlightsPassword,
        }
        : {}),
      ...(admin.isSuperAdmin && !isEditing && assignedOrganizerId
        ? { organizerId: Number(assignedOrganizerId) }
        : {}),
    }

    const eventApiId = event?.publicId || event?.id
    const saved = await admin.saveEvent(eventApiId, payload)
    if (!saved) {
      setFormError(admin.getLastError() || admin.error || 'Unable to save event details.')
      return
    }

    if (
      isEditing
      && admin.isSuperAdmin
      && assignedOrganizerId
      && Number(assignedOrganizerId) !== Number(event.organizerId)
    ) {
      const reassigned = await admin.reassignEventOrganizer(eventApiId, Number(assignedOrganizerId))
      if (!reassigned) {
        setFormError(admin.getLastError() || admin.error || 'Event saved, but organizer reassignment failed.')
        return
      }
    }

    if (isEditing) {
      await onReload()
    } else if (saved?.id) {
      const savedEventApiId = saved.publicId || saved.id
      const postCreateWarnings = []

      if (draftPasses.length > 0 || (timeSlotsEnabled && draftTimeSlots.length > 0)) {
        const batchResult = await admin.saveEventSetupBatch(savedEventApiId, {
          passes: draftPasses,
          timeSlots: timeSlotsEnabled ? draftTimeSlots : [],
          timeZone: eventTimeZone,
        })
        if (batchResult?.failedItems?.length) {
          postCreateWarnings.push(...batchResult.failedItems)
        }
      }

      if (pendingCardFile || pendingBannerFile) {
        setMediaBusySlot(pendingCardFile && pendingBannerFile ? 'both' : pendingCardFile ? 'card' : 'banner')
        setMediaBusyAction('upload')
        try {
          await admin.uploadEventImages(savedEventApiId, {
            cardImage: pendingCardFile || undefined,
            bannerImage: pendingBannerFile || undefined,
          })
        } finally {
          setMediaBusySlot('')
          setMediaBusyAction('')
        }
      }

      if (postCreateWarnings.length > 0) {
        setFormError(`Event created, but some items could not be saved: ${postCreateWarnings.join(', ')}.`)
      }
      onCreated(savedEventApiId)
    } else {
      onBack()
    }
  }

  async function handleImagePick(slot, fileList) {
    const file = fileList?.[0]
    if (!file) return
    setMediaError('')
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']
    if (!allowedTypes.includes(String(file.type || '').toLowerCase())) {
      setMediaError('Please select a JPG, PNG, WebP, or GIF image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setMediaError('Image size must be 5 MB or smaller.')
      return
    }

    if (!isEditing) {
      if (slot === 'card') setPendingCardFile(file)
      else setPendingBannerFile(file)
      return
    }

    setMediaBusySlot(slot)
    setMediaBusyAction('upload')
    try {
      const uploaded = await admin.uploadEventImages(
        event.publicId || event.id,
        slot === 'card' ? { cardImage: file } : { bannerImage: file },
      )
      if (uploaded) {
        await onReload()
      } else {
        setMediaError(admin.getLastError() || admin.error || 'Unable to upload image.')
      }
    } finally {
      setMediaBusySlot('')
      setMediaBusyAction('')
    }
  }

  async function handleImageRemove(slot) {
    setMediaError('')
    if (!isEditing) {
      if (slot === 'card') setPendingCardFile(null)
      else setPendingBannerFile(null)
      return
    }
    const slotLabel = slot === 'banner' ? 'detail banner' : 'card'
    const ok = await confirmAction({
      kicker: 'EVENT MEDIA',
      title: `Remove ${slotLabel} image?`,
      description: `This removes the custom ${slotLabel} image from “${event.name}”. The event will fall back to its default cover artwork.`,
      confirmLabel: 'Remove image',
      tone: 'warning',
    })
    if (!ok) return
    setMediaBusySlot(slot)
    setMediaBusyAction('remove')
    try {
      const removed = await admin.removeEventImage(event.publicId || event.id, slot)
      if (removed) {
        await onReload()
      } else {
        setMediaError(admin.getLastError() || admin.error || 'Unable to remove image.')
      }
    } finally {
      setMediaBusySlot('')
      setMediaBusyAction('')
    }
  }

  async function handleQuickStateAction() {
    if (!event?.id) return
    const action = getQuickBookingAction(event)
    if (!action) return
    setFormError('')
    const updated = await admin.quickUpdateEventBooking(
      event.publicId || event.id,
      action.patch,
      action.message,
    )
    if (updated) {
      if (action.patch.bookingMode !== undefined) setBookingMode(action.patch.bookingMode)
      if (action.patch.isPublished !== undefined) setIsPublished(Boolean(action.patch.isPublished))
      await onReload()
    } else {
      setFormError(admin.getLastError() || admin.error || 'Unable to update booking state.')
    }
  }

  async function handleToggleEventFeature(featureKey, nextEnabled) {
    if (isOrganizerEndedLocked) return
    setFormError('')

    if (featureKey === 'timeSlotsEnabled') {
      if (nextEnabled && !admin.canUseTimeSlots) return
      if (!isEditing) {
        setTimeSlotsEnabled(nextEnabled)
        if (!nextEnabled) {
          setDraftSlotError('')
        }
        return
      }
      setFeatureToggleBusy('timeSlotsEnabled')
      try {
        const updated = await admin.quickUpdateEventBooking(
          event.publicId || event.id,
          { timeSlotsEnabled: nextEnabled },
          nextEnabled ? 'Time-slot booking enabled. You can manage slots below.' : 'Time-slot booking disabled.',
        )
        if (updated) {
          setTimeSlotsEnabled(nextEnabled)
          await onReload()
        } else {
          setFormError(admin.getLastError() || admin.error || 'Unable to update time-slot booking setting.')
        }
      } finally {
        setFeatureToggleBusy('')
      }
      return
    }

    if (featureKey === 'dynamicPricingEnabled') {
      if (nextEnabled && !admin.canUseDynamicPricing) return
      if (!isEditing) {
        setDynamicPricingEnabled(nextEnabled)
        return
      }
      setFeatureToggleBusy('dynamicPricingEnabled')
      try {
        const updated = await admin.quickUpdateEventBooking(
          event.publicId || event.id,
          { dynamicPricingEnabled: nextEnabled },
          nextEnabled ? 'Capacity-based dynamic pricing enabled.' : 'Capacity-based dynamic pricing disabled.',
        )
        if (updated) {
          setDynamicPricingEnabled(nextEnabled)
          await onReload()
        } else {
          setFormError(admin.getLastError() || admin.error || 'Unable to update dynamic pricing setting.')
        }
      } finally {
        setFeatureToggleBusy('')
      }
    }
  }

  function handleSaveDraftPass(passInput, editingLocalId) {
    setDraftPasses((prev) => {
      if (editingLocalId) {
        return prev.map((item) => (item.localId === editingLocalId ? { ...item, ...passInput } : item))
      }
      return [
        ...prev,
        {
          localId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          ...passInput,
          isActive: true,
          soldSlots: 0,
        },
      ]
    })
    setPassDialog(null)
  }

  function handleAddDraftTimeSlot(e) {
    e.preventDefault()
    setDraftSlotError('')
    const eventStartDate = startDateValue ? startDateValue.slice(0, 10) : ''
    const eventStartTime = startDateValue ? startDateValue.slice(11, 16) : ''
    const eventEndDate = endDateValue ? endDateValue.slice(0, 10) : ''
    const eventEndTime = endDateValue ? endDateValue.slice(11, 16) : ''
    if (!eventStartDate || !eventEndDate) {
      setDraftSlotError('Set Event starts and Event ends above before queuing time slots.')
      return
    }
    const currentNow = getDateTimeParts(new Date(), eventTimeZone)
    const validationError = validateSlotInput({
      slotDate: draftSlotDate,
      startTime: draftSlotStart,
      endTime: draftSlotEnd,
      eventStartDate,
      eventEndDate,
      eventStartTime,
      eventEndTime,
      todayDate: currentNow.date,
      nowTime: currentNow.time,
    })
    if (validationError) {
      setDraftSlotError(validationError)
      return
    }
    const overlaps = draftTimeSlots.some(
      (item) => item.slotDate === draftSlotDate
        && draftSlotStart < item.endTime
        && draftSlotEnd > item.startTime,
    )
    if (overlaps) {
      setDraftSlotError('This time slot overlaps another queued slot on the same date.')
      return
    }
    setDraftTimeSlots((prev) => [
      ...prev,
      {
        localId: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        slotDate: draftSlotDate,
        startTime: draftSlotStart,
        endTime: draftSlotEnd,
        isActive: true,
      },
    ].sort((a, b) => `${a.slotDate}-${a.startTime}`.localeCompare(`${b.slotDate}-${b.startTime}`)))
    setDraftSlotsListOpen(true)
    setDraftOpenDate(draftSlotDate)
    setDraftSlotDate('')
    setDraftSlotStart('')
    setDraftSlotEnd('')
  }

  function handleQueueBulkDraftSlots(generatedSlots) {
    if (!Array.isArray(generatedSlots) || generatedSlots.length === 0) return
    setDraftTimeSlots((prev) => {
      const merged = [...prev]
      for (const candidate of generatedSlots) {
        const overlaps = merged.some(
          (existing) => existing.slotDate === candidate.slotDate
            && candidate.startTime < existing.endTime
            && candidate.endTime > existing.startTime,
        )
        if (!overlaps) {
          merged.push({
            localId: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            slotDate: candidate.slotDate,
            startTime: candidate.startTime,
            endTime: candidate.endTime,
            isActive: true,
          })
        }
      }
      return merged.sort((a, b) => `${a.slotDate}-${a.startTime}`.localeCompare(`${b.slotDate}-${b.startTime}`))
    })
    setShowDraftBulkDialog(false)
    setDraftSlotsListOpen(true)
    setDraftOpenDate(generatedSlots[0].slotDate)
    setDraftSlotError('')
  }

  const isPersistedEventEnded = isEditing && getEventStateMeta(event).bookingState === 'ended'
  const isOrganizerEndedLocked = isPersistedEventEnded && admin.isOrganizer
  const isHighlightsPermissionLocked = admin.isOrganizer && !admin.canEnableHighlights && !highlightsEnabled

  async function handleDuplicateCurrentEvent() {
    if (!event?.id || !admin.canCreateEvents || admin.isQuotaReached) return
    const ok = await confirmAction({
      kicker: 'DUPLICATE EVENT',
      title: `Duplicate “${event.name}”?`,
      description: 'Creates a new Draft copy scheduled 7 days ahead with all pass tiers cloned (starting at 0 sold).',
      note: 'Time slots and past registrations are not copied so you can start fresh.',
      confirmLabel: 'Duplicate as Draft',
      tone: 'primary',
    })
    if (!ok) return
    const cloned = await admin.duplicateEvent(event.publicId || event.id)
    if (cloned?.id) {
      onCreated(cloned.publicId || cloned.id)
    } else {
      setFormError(admin.getLastError() || admin.error || 'Unable to duplicate event.')
    }
  }

  async function handleTogglePassActive(pass) {
    if (isOrganizerEndedLocked) return
    const nextActive = pass.isActive === false
    const updated = await admin.savePass(
      event.publicId || event.id,
      pass.publicId || pass.id,
      { isActive: nextActive },
    )
    if (updated) {
      await onReload()
    } else {
      setFormError(admin.getLastError() || admin.error || 'Unable to update pass status.')
    }
  }

  async function handleToggleHighlightsSwitch(nextEnabled) {
    setFormError('')
    if (isPersistedEventEnded) return
    if (nextEnabled && !admin.canEnableHighlights) return
    if (nextEnabled) {
      setShowHighlightsVerifyModal(true)
      return
    }
    if (!isEditing) {
      setHighlightsEnabled(false)
      setVerifiedHighlightsPassword('')
      return
    }
    const ok = await confirmAction({
      kicker: 'SPONSORS & GUESTS',
      title: 'Turn off Sponsors & Guests?',
      description: `This hides the Sponsors & Guests showcase from “${event.name}” on the visitor portal.`,
      note: 'Your saved sponsors and guest entries will remain safely stored if you turn this feature back on later.',
      confirmLabel: 'Turn off showcase',
      tone: 'warning',
    })
    if (!ok) {
      return
    }
    setHighlightsToggleBusy(true)
    try {
      const result = await admin.toggleEventHighlightsFeature(event.publicId || event.id, {
        enabled: false,
      })
      if (result.ok) {
        setHighlightsEnabled(false)
        await onReload()
      } else {
        setFormError(result.message || 'Unable to disable Sponsors & Guests.')
      }
    } finally {
      setHighlightsToggleBusy(false)
    }
  }

  async function handleVerifyHighlightsPassword(password) {
    if (isEditing) {
      setHighlightsToggleBusy(true)
      try {
        const result = await admin.toggleEventHighlightsFeature(event.publicId || event.id, {
          enabled: true,
          password,
        })
        if (result.ok) {
          setHighlightsEnabled(true)
          setShowHighlightsVerifyModal(false)
          await onReload()
        }
        return result
      } finally {
        setHighlightsToggleBusy(false)
      }
    }

    const verified = await admin.verifyHighlightsPassword(password)
    if (verified.ok) {
      setVerifiedHighlightsPassword(password)
      setHighlightsEnabled(true)
      setShowHighlightsVerifyModal(false)
    }
    return verified
  }

  async function handleDeleteEvent() {
    if (!event?.id) return
    const ok = await confirmAction({
      kicker: 'MOVE TO TRASH',
      title: `Move “${event.name}” to trash?`,
      description: 'This event and its passes will be hidden from the visitor portal and moved to Trash.',
      note: 'You can restore this event and its passes later from the Trash section.',
      confirmLabel: 'Move to trash',
      tone: 'danger',
    })
    if (!ok) return
    const removed = await admin.removeEvent(event.publicId || event.id)
    if (removed) onBack()
    else setFormError(admin.getLastError() || admin.error || 'Unable to delete event.')
  }

  const passes = isEditing ? (Array.isArray(event?.passes) ? event.passes : []) : draftPasses
  const timeSlots = isEditing ? (Array.isArray(event?.timeSlots) ? event.timeSlots : []) : draftTimeSlots
  const totalSold = passes.reduce((sum, pass) => sum + Number(pass.soldSlots || 0), 0)
  const totalCapacity = passes.reduce((sum, pass) => sum + Number(pass.totalSlots || 0), 0)
  const isPublishBlockedByQuota = admin.isOrganizer
    && admin.isPublishedQuotaReached
    && (!isEditing || event?.isPublished === false)
  const quickAction = isEditing ? getQuickBookingAction(event) : null
  const showQuickAction = Boolean(
    quickAction && (quickAction.tone !== 'publish' || admin.canPublishEvents),
  )
  const isQuickPublishQuotaDisabled = Boolean(
    quickAction && quickAction.tone === 'publish' && isPublishBlockedByQuota,
  )
  const reassignmentQuotaWarning = useMemo(() => {
    if (!admin.isSuperAdmin || !assignedOrganizerId || !isPublished) return ''
    if (isEditing && String(event?.organizerId ?? '') === String(assignedOrganizerId)) return ''
    if (isPersistedEventEnded) return ''
    const targetOrg = (admin.organizers || []).find(
      (org) => String(org.id) === String(assignedOrganizerId),
    )
    if (!targetOrg || targetOrg.permissions?.maxActiveEvents == null) return ''
    const maxLimit = Number(targetOrg.permissions.maxActiveEvents)
    const used = Number(targetOrg.activeEventCount ?? 0)
    if (used < maxLimit) return ''
    return `Quota notice: ${targetOrg.name} is currently at ${used} / ${maxLimit} active published events. Assigning this published event will place them at ${used + 1} / ${maxLimit} (Super Admin override).`
  }, [
    admin.isSuperAdmin,
    admin.organizers,
    assignedOrganizerId,
    isPublished,
    isEditing,
    event?.organizerId,
    isPersistedEventEnded,
  ])
  const initialEventValues = useMemo(() => ({
    name: sanitizeName(event?.name || ''),
    location: event?.location || '',
    description: event?.description || '',
    startDateValue: event?.startDate ? getDateTimeParts(event.startDate, eventTimeZone).localDateTime : '',
    endDateValue: event?.endDate ? getDateTimeParts(event.endDate, eventTimeZone).localDateTime : '',
    bookingStartDateValue: event?.bookingStartDate ? getDateTimeParts(event.bookingStartDate, eventTimeZone).localDateTime : '',
    bookingEndDateValue: event?.bookingEndDate ? getDateTimeParts(event.bookingEndDate, eventTimeZone).localDateTime : '',
    bookingMode: event?.bookingMode === 'open' || event?.bookingMode === 'closed' ? event.bookingMode : 'auto',
    isPublished: event
      ? event.isPublished !== false
      : (admin.canPublishEvents && !admin.isPublishedQuotaReached),
    timeSlotsEnabled: event?.timeSlotsEnabled === true,
    dynamicPricingEnabled: event?.dynamicPricingEnabled === true,
    assignedOrganizerId: event?.organizerId != null ? String(event.organizerId) : '',
  }), [event, eventTimeZone, admin.canPublishEvents, admin.isPublishedQuotaReached])

  const hasEventChanges = isEditing && (
    sanitizeName(name).trim() !== initialEventValues.name.trim()
    || location.trim() !== initialEventValues.location.trim()
    || description.trim() !== initialEventValues.description.trim()
    || startDateValue !== initialEventValues.startDateValue
    || endDateValue !== initialEventValues.endDateValue
    || bookingStartDateValue !== initialEventValues.bookingStartDateValue
    || bookingEndDateValue !== initialEventValues.bookingEndDateValue
    || bookingMode !== initialEventValues.bookingMode
    || isPublished !== initialEventValues.isPublished
    || (admin.isSuperAdmin && assignedOrganizerId !== initialEventValues.assignedOrganizerId)
  )

  const canCreateEvent = !isEditing && Boolean(
    sanitizeName(name).trim()
    && startDateValue
    && endDateValue,
  )

  const canSubmitEvent = isEditing ? hasEventChanges : canCreateEvent

  function handleDiscardEventChanges() {
    setFormError('')
    setScheduleNote('')
    setBookingWindowNote('')
    setName(initialEventValues.name)
    setLocation(initialEventValues.location)
    setDescription(initialEventValues.description)
    setStartDateValue(initialEventValues.startDateValue)
    setEndDateValue(initialEventValues.endDateValue)
    setBookingStartDateValue(initialEventValues.bookingStartDateValue)
    setBookingEndDateValue(initialEventValues.bookingEndDateValue)
    setBookingMode(initialEventValues.bookingMode)
    setIsPublished(initialEventValues.isPublished)
    setAssignedOrganizerId(initialEventValues.assignedOrganizerId)
  }

  const unifiedHeaderStatus = useMemo(() => {
    const primary = String(livePreview.meta.label || '').trim()
    const phase = String(livePreview.meta.eventPhaseLabel || '').trim()
    if (!phase || primary.toLowerCase() === phase.toLowerCase()) return primary
    if (primary.toLowerCase().includes(phase.toLowerCase())) return primary
    return `${primary} · ${phase}`
  }, [livePreview.meta.label, livePreview.meta.eventPhaseLabel])

  const nowEventParts = getDateTimeParts(new Date(), eventTimeZone)
  const minNewEventStart = !isEditing ? nowEventParts.localDateTime : undefined
  const draftEventStartDate = startDateValue ? startDateValue.slice(0, 10) : ''
  const draftEventStartTime = startDateValue ? startDateValue.slice(11, 16) : ''
  const draftEventEndDate = endDateValue ? endDateValue.slice(0, 10) : ''
  const draftEventEndTime = endDateValue ? endDateValue.slice(11, 16) : ''
  const draftMinSlotDate = draftEventStartDate
    ? (nowEventParts.date > draftEventStartDate ? nowEventParts.date : draftEventStartDate)
    : nowEventParts.date

  const draftGroupedTimeSlots = useMemo(() => {
    const map = new Map()
    for (const slot of draftTimeSlots) {
      const list = map.get(slot.slotDate) || []
      list.push(slot)
      map.set(slot.slotDate, list)
    }
    return [...map.entries()].map(([date, daySlots]) => ({
      date,
      label: formatSlotDayLabel(date),
      slots: daySlots,
    }))
  }, [draftTimeSlots])

  const draftBulkEvent = useMemo(() => {
    if (isEditing || !startDateValue || !endDateValue) return null
    try {
      const startIso = localDateTimeToIso(startDateValue, eventTimeZone)
      const endIso = localDateTimeToIso(endDateValue, eventTimeZone)
      if (Date.parse(endIso) <= Date.parse(startIso)) return null
      return {
        startDate: startIso,
        endDate: endIso,
        timeZone: eventTimeZone,
        timeSlots: draftTimeSlots,
      }
    } catch {
      return null
    }
  }, [isEditing, startDateValue, endDateValue, eventTimeZone, draftTimeSlots])

  return (
    <section className="event-editor-page">
      <div className="event-editor-page-header">
        <div className="event-editor-header-left">
          <button type="button" className="admin-secondary-button compact-button event-editor-back" onClick={onBack}>
            <Icon name="arrow" className="back-arrow" /> Back to events
          </button>
          <span className="admin-kicker">
            {isEditing ? `${formatEntityRef(event.publicId, event.id, 'EVENT #')} · ${eventTimeZone}` : `NEW EVENT · ${eventTimeZone}`}
          </span>
          <div className="event-editor-title-row">
            <h1>{isEditing ? (name || event.name) : 'Create new event'}</h1>
            <span className={`admin-status event-header-status is-${livePreview.meta.tone}`}>
              {unifiedHeaderStatus}
            </span>
          </div>
          <p className="event-editor-subtitle">
            {isEditing
              ? 'Update schedule, booking window, visibility, passes, and time slots.'
              : 'Configure details, passes, and optional time slots in one place before creating your event.'}
          </p>
        </div>
        {isEditing && (
          <div className="event-editor-header-actions">
            {showQuickAction && (
              <button
                type="button"
                className={`admin-secondary-button compact-button quick-state-button is-${quickAction.tone}`}
                onClick={handleQuickStateAction}
                disabled={admin.busy || isQuickPublishQuotaDisabled}
                title={isQuickPublishQuotaDisabled
                  ? `Published active event quota (${admin.activeQuotaUsed}/${admin.maxActiveEvents}) is full`
                  : undefined}
              >
                {quickAction.label === 'Close'
                  ? 'Close booking'
                  : quickAction.label === 'Reopen'
                    ? 'Reopen booking'
                    : 'Publish event'}
              </button>
            )}
            {admin.canCreateEvents && (
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={handleDuplicateCurrentEvent}
                disabled={admin.busy || admin.isQuotaReached}
                title={admin.isQuotaReached ? `Active event quota (${admin.maxActiveEvents}) reached` : 'Clone this event and its passes into a new Draft'}
              >
                <Icon name="copy" /> Duplicate
              </button>
            )}
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => onViewRegistrations(event)}
            >
              <Icon name="eye" /> Registrations
            </button>
            {admin.canDeleteRecords && (
              <button
                type="button"
                className="admin-secondary-button compact-button event-header-delete-btn"
                onClick={handleDeleteEvent}
                disabled={admin.busy}
              >
                <Icon name="trash" /> Move to trash
              </button>
            )}
          </div>
        )}
      </div>

      {admin.canCreateEvents && (
        <OrganizerQuotaBanner
          admin={admin}
          context={isEditing ? 'manage' : 'events'}
          onOpenBreakdown={onOpenQuotaModal}
          onRequestQuota={onRequestQuota}
        />
      )}

      {isOrganizerEndedLocked && (
        <div className="ended-archive-banner" role="status">
          <div className="ended-archive-banner-copy">
            <Icon name="alert" className="ended-archive-icon" />
            <div>
              <strong>Event Ended — Archived (Read-Only)</strong>
              <span>Past events are locked to preserve registration, ticket, and check-in history. Duplicate this event to run a new edition.</span>
            </div>
          </div>
          {admin.canCreateEvents && (
            <button
              type="button"
              className="admin-primary-button compact-button"
              onClick={handleDuplicateCurrentEvent}
              disabled={admin.busy || admin.isQuotaReached}
              title={admin.isQuotaReached ? `Active event quota (${admin.maxActiveEvents}) reached` : 'Duplicate this event for a new edition'}
            >
              <Icon name="copy" /> Duplicate for new edition
            </button>
          )}
        </div>
      )}

      <div className="event-editor-layout">
        <div className="event-editor-main">
          <form id="event-editor-form" className="event-editor-form-stack" onSubmit={handleEventSubmit}>
            <fieldset className="event-editor-fieldset" disabled={isOrganizerEndedLocked}>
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
                      onChange={handleStartDateChange}
                      initialFocusValue={endDateValue || undefined}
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
                      min={minNewEventStart}
                      today={nowEventParts.date}
                      value={endDateValue}
                      onChange={handleEndDateChange}
                      initialFocusValue={startDateValue || undefined}
                      placeholder="Select end date & time"
                      required
                    />
                  </label>
                  {scheduleNote && (
                    <p className="schedule-sync-note wide-field" role="status">
                      {scheduleNote}
                    </p>
                  )}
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
                  {admin.isSuperAdmin && admin.organizers.length > 0 && (
                    <label className="wide-field">
                      Assigned organizer
                      <select
                        className="admin-full-select"
                        name="organizerId"
                        value={assignedOrganizerId}
                        onChange={(e) => setAssignedOrganizerId(e.target.value)}
                      >
                        <option value="">Default (current Super Admin)</option>
                        {admin.organizers.map((account) => {
                          const maxLimit = account.permissions?.maxActiveEvents
                          const quotaTag = maxLimit != null
                            ? ` · Quota ${account.activeEventCount ?? 0}/${maxLimit}`
                            : ''
                          return (
                            <option key={account.id} value={account.id}>
                              {account.name} ({account.email}) · {getRoleLabel(account.role)}{quotaTag}
                            </option>
                          )
                        })}
                      </select>
                      {reassignmentQuotaWarning && (
                        <span className="reassignment-quota-warning" role="status">
                          <Icon name="alert" /> {reassignmentQuotaWarning}
                        </span>
                      )}
                    </label>
                  )}
                </div>

                <div className="event-editor-toggles">
                  <div className={`highlights-toggle-card feature-instant-card${timeSlotsEnabled ? ' is-enabled' : ''}${!admin.canUseTimeSlots && !timeSlotsEnabled ? ' is-locked' : ''}`}>
                    <div className="highlights-toggle-main">
                      <div className="highlights-toggle-copy">
                        <div className="highlights-toggle-title-row">
                          <strong>Time-slot booking</strong>
                          <span className={`feature-instant-tag${timeSlotsEnabled ? ' is-on' : ''}`}>
                            {!admin.canUseTimeSlots && !timeSlotsEnabled
                              ? 'Restricted'
                              : featureToggleBusy === 'timeSlotsEnabled'
                                ? 'Updating…'
                                : timeSlotsEnabled
                                  ? 'Active'
                                  : 'Off'}
                          </span>
                        </div>
                        <small>
                          {admin.canUseTimeSlots
                            ? isEditing
                              ? 'Visitors pick a specific visit time slot. Takes effect immediately—manage slots in the Time Slots section below without saving first.'
                              : 'Visitors pick a specific visit time slot. Enabling reveals the Time Slots section below right away.'
                            : 'Restricted by Super Admin permissions for your organizer account.'}
                        </small>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={timeSlotsEnabled}
                        aria-label="Toggle time-slot booking"
                        className={`highlights-switch${timeSlotsEnabled ? ' is-on' : ''}`}
                        disabled={admin.busy || Boolean(featureToggleBusy) || isOrganizerEndedLocked || (!admin.canUseTimeSlots && !timeSlotsEnabled)}
                        onClick={() => handleToggleEventFeature('timeSlotsEnabled', !timeSlotsEnabled)}
                      >
                        <span className="highlights-switch-thumb" />
                      </button>
                    </div>
                  </div>

                  <div className={`highlights-toggle-card feature-instant-card${dynamicPricingEnabled ? ' is-enabled' : ''}${!admin.canUseDynamicPricing && !dynamicPricingEnabled ? ' is-locked' : ''}`}>
                    <div className="highlights-toggle-main">
                      <div className="highlights-toggle-copy">
                        <div className="highlights-toggle-title-row">
                          <strong>Capacity-based dynamic pricing</strong>
                          <span className={`feature-instant-tag${dynamicPricingEnabled ? ' is-on' : ''}`}>
                            {!admin.canUseDynamicPricing && !dynamicPricingEnabled
                              ? 'Restricted'
                              : featureToggleBusy === 'dynamicPricingEnabled'
                                ? 'Updating…'
                                : dynamicPricingEnabled
                                  ? 'Active'
                                  : 'Off'}
                          </span>
                        </div>
                        <small>
                          {admin.canUseDynamicPricing
                            ? isEditing
                              ? 'Under 50% remaining: +5%; under 25%: +10%; under 10%: +15%. Activates immediately without pre-saving.'
                              : 'Under 50% remaining: +5%; under 25%: +10%; under 10%: +15%. Uses pass or slot capacity.'
                            : 'Restricted by Super Admin permissions for your organizer account.'}
                        </small>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={dynamicPricingEnabled}
                        aria-label="Toggle capacity-based dynamic pricing"
                        className={`highlights-switch${dynamicPricingEnabled ? ' is-on' : ''}`}
                        disabled={admin.busy || Boolean(featureToggleBusy) || isOrganizerEndedLocked || (!admin.canUseDynamicPricing && !dynamicPricingEnabled)}
                        onClick={() => handleToggleEventFeature('dynamicPricingEnabled', !dynamicPricingEnabled)}
                      >
                        <span className="highlights-switch-thumb" />
                      </button>
                    </div>
                  </div>

                  {admin.isOrganizer ? (
                    <div className={`highlights-toggle-card${highlightsEnabled ? ' is-enabled' : ''}${isPersistedEventEnded ? ' is-ended' : ''}${isHighlightsPermissionLocked ? ' is-locked' : ''}`}>
                      <div className="highlights-toggle-main">
                        <div className="highlights-toggle-copy">
                          <div className="highlights-toggle-title-row">
                            <strong>Sponsors, Chief Guests &amp; Celebrities</strong>
                            <span className={`highlights-lock-badge${isPersistedEventEnded || isHighlightsPermissionLocked ? ' is-ended' : ''}`}>
                              {isPersistedEventEnded
                                ? 'Event ended · Locked'
                                : isHighlightsPermissionLocked
                                  ? 'Restricted by Super Admin'
                                  : 'Password verified'}
                            </span>
                          </div>
                          <small>
                            {isPersistedEventEnded
                              ? highlightsEnabled
                                ? 'This event has ended. Saved Sponsors & Guests remain visible in read-only archive mode and can no longer be edited.'
                                : 'This event has already ended. Sponsors & Guests cannot be enabled on past events.'
                              : isHighlightsPermissionLocked
                                ? 'Restricted by Super Admin permissions for your organizer account. Contact the platform administrator to enable this feature.'
                                : highlightsEnabled
                                  ? isEditing
                                    ? 'Enabled for this event. Use the Sponsors & Guests tab in your sidebar to add sponsors, chief guests, anchors, celebrities, and speakers.'
                                    : 'Verified! After saving this event, open Sponsors & Guests in your sidebar to add entries.'
                                  : 'Optional showcase for events with sponsors, chief guests, anchors, or celebrities. Turning this on unlocks the Sponsors & Guests tab in your sidebar.'}
                          </small>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={highlightsEnabled}
                          aria-label="Toggle Sponsors, Chief Guests and Celebrities"
                          className={`highlights-switch${highlightsEnabled ? ' is-on' : ''}`}
                          disabled={admin.busy || highlightsToggleBusy || isPersistedEventEnded || isHighlightsPermissionLocked}
                          title={isPersistedEventEnded
                            ? 'Ended events cannot toggle Sponsors & Guests'
                            : isHighlightsPermissionLocked
                              ? 'Restricted by Super Admin permissions'
                              : undefined}
                          onClick={() => handleToggleHighlightsSwitch(!highlightsEnabled)}
                        >
                          <span className="highlights-switch-thumb" />
                        </button>
                      </div>

                      {isEditing && highlightsEnabled && (
                        <div className="highlights-toggle-footer">
                          <span>
                            {Number(event?.highlightsCount || 0) === 1
                              ? '1 active entry shown on event details'
                              : `${Number(event?.highlightsCount || 0)} active entries shown on event details`}
                          </span>
                          <button
                            type="button"
                            className="admin-secondary-button compact-button"
                            onClick={() => admin.openHighlightsForEvent(event)}
                          >
                            {isPersistedEventEnded ? 'View Sponsors & Guests →' : 'Manage Sponsors & Guests →'}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : isEditing && event?.highlightsEnabled ? (
                    <div className="highlights-toggle-card is-enabled is-readonly">
                      <div className="highlights-toggle-copy">
                        <div className="highlights-toggle-title-row">
                          <strong>Sponsors, Chief Guests &amp; Celebrities</strong>
                          <span className="payment-status confirmed">Enabled by organizer</span>
                        </div>
                        <small>
                          {Number(event?.highlightsCount || 0)} active {Number(event?.highlightsCount || 0) === 1 ? 'entry' : 'entries'} managed by the event organizer.
                        </small>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            <section className="event-editor-card">
              <div className="event-editor-card-head">
                <div>
                  <span className="admin-kicker">EVENT MEDIA</span>
                  <h2>Card &amp; detail banner images</h2>
                </div>
                <span className="admin-tz-badge">JPG · PNG · WebP · Max 5 MB</span>
              </div>
              <div className="admin-form">
                <div className="event-media-grid">
                  <div className="event-media-slot">
                    <div className="event-media-slot-head">
                      <div>
                        <strong>Event card image</strong>
                        <small>Shown on the Home page event cards (recommended 900 × 630).</small>
                      </div>
                      {pendingCardFile ? (
                        <span className="event-media-file-badge is-pending">Ready on save</span>
                      ) : cardUsingFallback ? (
                        <span className="event-media-file-badge is-fallback">Default shown</span>
                      ) : event?.cardImageUrl ? (
                        <span className="event-media-file-badge">Uploaded</span>
                      ) : (
                        <span className="event-media-file-badge is-default">Default cover</span>
                      )}
                    </div>
                    <div className={`event-media-preview is-card has-image${isCardBusy || isCardImageLoading ? ' is-loading' : ''}`}>
                      <EventImage
                        event={event}
                        slot="card"
                        srcOverride={pendingCardPreviewUrl}
                        includeOppositeSlot={false}
                        alt="Event card preview"
                        className={isCardImageLoading ? 'is-decoding' : 'is-ready'}
                        onLoad={() => markImageLoaded(cardImagePreview)}
                        onFallbackChange={() => markImageFallback(cardImagePreview)}
                      />
                      {(isCardBusy || isCardImageLoading) && (
                        <div
                          className={`event-media-skeleton${mediaBusyAction === 'remove' ? ' is-removing' : ''}`}
                          role="status"
                          aria-live="polite"
                          aria-label={isCardBusy
                            ? (mediaBusyAction === 'remove' ? 'Removing card image' : 'Uploading card image')
                            : 'Loading card image preview'}
                        >
                          <span className="event-media-skeleton-shimmer" aria-hidden="true" />
                          <div className="event-media-drive-frame" aria-hidden="true">
                            <span className="drive-ghost-icon">
                              <Icon name={mediaBusyAction === 'remove' ? 'trash' : 'upload'} />
                            </span>
                            <div className="drive-skeleton-bars">
                              <span />
                              <span />
                            </div>
                          </div>
                          <span className="event-media-drive-track" aria-hidden="true">
                            <span className="event-media-drive-bar" />
                          </span>
                        </div>
                      )}
                    </div>
                    <div className={`event-media-actions${cardImagePreview ? ' has-remove' : ''}`}>
                      <label className={`admin-secondary-button compact-button event-media-upload-btn${admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked ? ' is-disabled' : ''}`}>
                        <Icon name={cardImagePreview ? 'replace' : 'upload'} />
                        <span>{cardImagePreview ? 'Replace' : 'Upload card'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          disabled={admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked}
                          onChange={(e) => {
                            handleImagePick('card', e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </label>
                      {cardImagePreview && (
                        <button
                          type="button"
                          className="admin-secondary-button compact-button event-media-remove-btn"
                          disabled={admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked}
                          onClick={() => handleImageRemove('card')}
                        >
                          <Icon name="trash" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="event-media-slot">
                    <div className="event-media-slot-head">
                      <div>
                        <strong>Detail page banner</strong>
                        <small>Wide hero image shown at the top of the event details page (recommended 1600 × 700).</small>
                      </div>
                      {pendingBannerFile ? (
                        <span className="event-media-file-badge is-pending">Ready on save</span>
                      ) : bannerUsingFallback ? (
                        <span className="event-media-file-badge is-fallback">Default shown</span>
                      ) : event?.bannerImageUrl ? (
                        <span className="event-media-file-badge">Uploaded</span>
                      ) : (
                        <span className="event-media-file-badge is-default">Default banner</span>
                      )}
                    </div>
                    <div className={`event-media-preview is-banner has-image${isBannerBusy || isBannerImageLoading ? ' is-loading' : ''}`}>
                      <EventImage
                        event={event}
                        slot="banner"
                        srcOverride={pendingBannerPreviewUrl}
                        includeOppositeSlot={false}
                        alt="Event detail banner preview"
                        className={isBannerImageLoading ? 'is-decoding' : 'is-ready'}
                        onLoad={() => markImageLoaded(bannerImagePreview)}
                        onFallbackChange={() => markImageFallback(bannerImagePreview)}
                      />
                      {(isBannerBusy || isBannerImageLoading) && (
                        <div
                          className={`event-media-skeleton${mediaBusyAction === 'remove' ? ' is-removing' : ''}`}
                          role="status"
                          aria-live="polite"
                          aria-label={isBannerBusy
                            ? (mediaBusyAction === 'remove' ? 'Removing banner image' : 'Uploading banner image')
                            : 'Loading banner preview'}
                        >
                          <span className="event-media-skeleton-shimmer" aria-hidden="true" />
                          <div className="event-media-drive-frame" aria-hidden="true">
                            <span className="drive-ghost-icon">
                              <Icon name={mediaBusyAction === 'remove' ? 'trash' : 'upload'} />
                            </span>
                            <div className="drive-skeleton-bars">
                              <span />
                              <span />
                            </div>
                          </div>
                          <span className="event-media-drive-track" aria-hidden="true">
                            <span className="event-media-drive-bar" />
                          </span>
                        </div>
                      )}
                    </div>
                    <div className={`event-media-actions${bannerImagePreview ? ' has-remove' : ''}`}>
                      <label className={`admin-secondary-button compact-button event-media-upload-btn${admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked ? ' is-disabled' : ''}`}>
                        <Icon name={bannerImagePreview ? 'replace' : 'upload'} />
                        <span>{bannerImagePreview ? 'Replace' : 'Upload banner'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          disabled={admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked}
                          onChange={(e) => {
                            handleImagePick('banner', e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </label>
                      {bannerImagePreview && (
                        <button
                          type="button"
                          className="admin-secondary-button compact-button event-media-remove-btn"
                          disabled={admin.busy || Boolean(mediaBusySlot) || isOrganizerEndedLocked}
                          onClick={() => handleImageRemove('banner')}
                        >
                          <Icon name="trash" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {mediaError && <p className="admin-form-error" role="alert">{mediaError}</p>}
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
                      disabled={(!admin.canPublishEvents || isPublishBlockedByQuota) && !isPublished}
                      className={`booking-segment-card${isPublished ? ' is-selected' : ''}${(!admin.canPublishEvents || isPublishBlockedByQuota) && !isPublished ? ' is-locked' : ''}`}
                      onClick={() => setIsPublished(true)}
                    >
                      <strong>Published</strong>
                      <small>
                        {!admin.canPublishEvents
                          ? 'Publishing requires Super Admin approval on your account.'
                          : isPublishBlockedByQuota
                            ? `Active published quota (${admin.activeQuotaUsed}/${admin.maxActiveEvents}) is full. Save as Draft (+1 extra slot) or request a quota increase.`
                            : 'Visible on the visitor portal according to booking state.'}
                      </small>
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
                        onChange={handleBookingStartDateChange}
                        initialFocusValue={bookingEndDateValue || startDateValue || undefined}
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
                            onClick={() => { setBookingEndDateValue(''); setBookingWindowNote('') }}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <DateTimePicker
                        type="datetime"
                        name="bookingEndDate"
                        label="Booking closes at"
                        max={endDateValue || undefined}
                        today={nowEventParts.date}
                        value={bookingEndDateValue}
                        onChange={handleBookingEndDateChange}
                        initialFocusValue={bookingStartDateValue || startDateValue || undefined}
                        placeholder="Close when event ends"
                      />
                    </div>
                  </div>
                  {bookingWindowNote && (
                    <p className="schedule-sync-note" role="status">
                      {bookingWindowNote}
                    </p>
                  )}
                  <p className="admin-muted">
                    {bookingMode === 'auto'
                      ? 'Leave blank to accept bookings immediately until the event ends. Set a future open time to display the event as Upcoming.'
                      : bookingMode === 'open'
                        ? 'Force open overrides the optional open/close timestamps until the event ends.'
                        : 'Booking is manually closed. Switch back to Automatic or Force open whenever you are ready to accept registrations.'}
                  </p>
                </div>
              </div>
            </section>
            </fieldset>
          </form>

          <section className="event-editor-card">
            <div className="pass-management-heading">
              <div>
                <span className="admin-kicker">TICKETS &amp; CAPACITY</span>
                <h3>Passes {passes.length > 0 ? `(${passes.length})` : ''}</h3>
              </div>
              {!isOrganizerEndedLocked && (
                <button
                  type="button"
                  className="admin-secondary-button compact-button"
                  onClick={() => setPassDialog({})}
                >
                  <Icon name="plus" /> Add pass
                </button>
              )}
            </div>
            {passes.length ? (
              <div className="managed-pass-list">
                {passes.map((pass) => {
                  const isPaused = pass.isActive === false
                  const passKey = pass.id ?? pass.localId
                  return (
                    <div className={`managed-pass-row${isPaused ? ' is-paused' : ''}`} key={passKey}>
                      <div>
                        <div className="managed-pass-title-row">
                          <strong>{pass.name}</strong>
                          <span className={`pass-status-pill ${isEditing ? (isPaused ? 'is-paused' : 'is-active') : 'is-active'}`}>
                            {isEditing ? (isPaused ? 'Paused' : 'Active') : 'Ready on create'}
                          </span>
                        </div>
                        <span>
                          {pass.publicId ? `${pass.publicId} · ` : ''}
                          {timeSlotsEnabled
                            ? isEditing
                              ? `${Number(pass.soldSlots || 0)} sold across times · ${pass.totalSlots} places per time slot`
                              : `${pass.totalSlots} places per time slot`
                            : isEditing
                              ? `${Number(pass.soldSlots || 0)} sold of ${pass.totalSlots}`
                              : `${pass.totalSlots} total slots`}
                          {' · '}
                          {formatMoney(pass.price)}
                        </span>
                      </div>
                      {!isOrganizerEndedLocked && (
                        <div className="managed-pass-actions">
                          {isEditing && (
                            <button
                              type="button"
                              className={`admin-secondary-button compact-button pass-toggle-btn${isPaused ? ' is-resume' : ''}`}
                              onClick={() => handleTogglePassActive(pass)}
                              disabled={admin.busy}
                              title={isPaused ? 'Activate this pass for visitor bookings' : 'Pause sales for this pass without deleting it'}
                            >
                              <Icon name={isPaused ? 'play' : 'pause'} /> {isPaused ? 'Activate' : 'Pause'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-button small-icon-button"
                            onClick={() => setPassDialog(pass)}
                            aria-label={`Edit ${pass.name}`}
                          >
                            <Icon name="edit" />
                          </button>
                          {(isEditing ? admin.canDeleteRecords : true) && (
                            <button
                              type="button"
                              className="icon-button small-icon-button danger-icon"
                              onClick={async () => {
                                if (!isEditing) {
                                  setDraftPasses((prev) => prev.filter((item) => item.localId !== pass.localId))
                                  return
                                }
                                const ok = await confirmAction({
                                  kicker: 'MOVE PASS TO TRASH',
                                  title: `Move pass “${pass.name}” to trash?`,
                                  description: 'This pass will no longer be selectable for new registrations.',
                                  note: 'Existing bookings remain intact, and you can restore this pass later from Trash.',
                                  confirmLabel: 'Move to trash',
                                  tone: 'danger',
                                })
                                if (ok) {
                                  const removed = await admin.removePass(
                                    event.publicId || event.id,
                                    pass.publicId || pass.id,
                                  )
                                  if (removed) await onReload()
                                }
                              }}
                              aria-label={isEditing ? `Move ${pass.name} to trash` : `Remove ${pass.name}`}
                            >
                              <Icon name="trash" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="event-no-pass-callout">
                <div>
                  <strong>No passes added yet</strong>
                  <p>
                    {isEditing
                      ? 'Visitors cannot register until at least one active pass is configured for this event.'
                      : 'Add at least one pass now so visitors can book immediately once this event is created.'}
                  </p>
                </div>
                {!isOrganizerEndedLocked && (
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={() => setPassDialog({})}
                  >
                    <Icon name="plus" /> Add first pass
                  </button>
                )}
              </div>
            )}
          </section>

          {timeSlotsEnabled && (
            isEditing ? (
              <section className="event-editor-card event-editor-slots-card">
                <TimeSlotManagement
                  event={event}
                  admin={admin}
                  onChange={onReload}
                  readOnly={isOrganizerEndedLocked}
                />
              </section>
            ) : (
              <section className="event-editor-card event-editor-slots-card">
                <div className="pass-management-heading">
                  <div>
                    <span className="admin-kicker">OPTIONAL SCHEDULE</span>
                    <h3>Initial time slots</h3>
                    {draftTimeSlots.length > 0 && (
                      <p className="ts-summary-line">
                        <strong>{draftTimeSlots.length}</strong> queued {draftTimeSlots.length === 1 ? 'slot' : 'slots'} across{' '}
                        <strong>{draftGroupedTimeSlots.length}</strong> {draftGroupedTimeSlots.length === 1 ? 'date' : 'dates'} · ready on create
                      </p>
                    )}
                  </div>
                  <div className="ts-header-actions">
                    {draftTimeSlots.length > 0 && (
                      <button
                        type="button"
                        className={`admin-secondary-button compact-button ts-collapse-toggle${draftSlotsListOpen ? ' is-open' : ''}`}
                        aria-expanded={draftSlotsListOpen}
                        onClick={() => setDraftSlotsListOpen((open) => !open)}
                      >
                        <span>{draftSlotsListOpen ? 'Hide slots' : `Show slots (${draftTimeSlots.length})`}</span>
                        <span className="ts-chevron" aria-hidden="true">{draftSlotsListOpen ? '▴' : '▾'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => { setDraftSlotError(''); setShowDraftBulkDialog(true) }}
                      disabled={!draftBulkEvent || admin.busy}
                      title={!draftBulkEvent ? 'Select valid Event starts and Event ends above to use Bulk generate' : 'Generate multiple time slots across dates'}
                    >
                      <Icon name="layers" /> Bulk generate
                    </button>
                  </div>
                </div>

                {draftTimeSlots.length > 0 && (
                  draftSlotsListOpen ? (
                    <div className="ts-drawer">
                      <div className="ts-day-groups">
                        {draftGroupedTimeSlots.map((group) => {
                          const effectiveOpen = draftOpenDate !== null
                            ? draftOpenDate === group.date
                            : group.date === draftGroupedTimeSlots[0].date
                          return (
                            <div className={`ts-day-group${effectiveOpen ? ' is-open' : ''}`} key={group.date}>
                              <div className="ts-day-group-head">
                                <button
                                  type="button"
                                  className="ts-day-group-toggle"
                                  aria-expanded={effectiveOpen}
                                  onClick={() => setDraftOpenDate(effectiveOpen ? '' : group.date)}
                                >
                                  <span className="ts-day-group-title">
                                    <strong>{group.label}</strong>
                                    <span className="ts-day-badges">
                                      <span className="ts-day-pill">
                                        {group.slots.length} {group.slots.length === 1 ? 'slot' : 'slots'}
                                      </span>
                                      <span className="ts-day-pill is-active">Ready on create</span>
                                    </span>
                                  </span>
                                  <span className="ts-day-chevron-btn" aria-hidden="true">
                                    {effectiveOpen ? '▴' : '▾'}
                                  </span>
                                </button>
                              </div>
                              {effectiveOpen && (
                                <div className="ts-day-slot-list">
                                  {group.slots.map((slot) => (
                                    <div className="ts-slot-row" key={slot.localId}>
                                      <div className="ts-slot-row-left">
                                        <div className="ts-slot-meta">
                                          <div className="ts-slot-time-line">
                                            <strong>{slot.startTime} – {slot.endTime}</strong>
                                            <span className="pass-status-pill is-active">Queued</span>
                                          </div>
                                          <span>Will be created automatically when you click Create event.</span>
                                        </div>
                                      </div>
                                      <div className="managed-pass-actions ts-slot-actions">
                                        <button
                                          type="button"
                                          className="icon-button small-icon-button danger-icon"
                                          onClick={() => setDraftTimeSlots((prev) => prev.filter((item) => item.localId !== slot.localId))}
                                          aria-label={`Remove queued slot ${slot.startTime}–${slot.endTime} on ${slot.slotDate}`}
                                        >
                                          <Icon name="trash" />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                      <div className="draft-slots-clear-row">
                        <button
                          type="button"
                          className="admin-bulk-link"
                          onClick={() => { setDraftTimeSlots([]); setDraftOpenDate(null) }}
                        >
                          Clear all queued slots ({draftTimeSlots.length})
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="ts-collapsed-bar">
                      <span>
                        <strong>{draftTimeSlots.length}</strong> queued {draftTimeSlots.length === 1 ? 'slot is' : 'slots are'} hidden to keep this page compact.
                      </span>
                      <button
                        type="button"
                        className="admin-link-button"
                        onClick={() => setDraftSlotsListOpen(true)}
                      >
                        Show queued slots ▾
                      </button>
                    </div>
                  )
                )}

                {draftEventStartDate && draftEventEndDate ? (
                  <form className="admin-form ts-add-single-form draft-slot-form" onSubmit={handleAddDraftTimeSlot}>
                    <div className="ts-add-single-head">
                      <span className="admin-kicker">ADD SINGLE SLOT</span>
                    </div>
                    <div className="admin-form-grid ts-single-slot-grid">
                      <label>
                        Date
                        <DateTimePicker
                          type="date"
                          name="draftSlotDate"
                          label="Time slot date"
                          min={draftMinSlotDate}
                          max={draftEventEndDate}
                          today={nowEventParts.date}
                          value={draftSlotDate}
                          onChange={(next) => { setDraftSlotError(''); setDraftSlotDate(next) }}
                          placeholder="Select date"
                        />
                      </label>
                      <label>
                        Starts
                        <DateTimePicker
                          type="time"
                          name="draftSlotStart"
                          label="Time slot starts"
                          min={draftSlotDate === draftEventStartDate ? draftEventStartTime : undefined}
                          max={draftSlotDate === draftEventEndDate ? draftEventEndTime : undefined}
                          value={draftSlotStart}
                          onChange={(next) => { setDraftSlotError(''); setDraftSlotStart(next) }}
                          placeholder="Start time"
                        />
                      </label>
                      <label>
                        Ends
                        <DateTimePicker
                          type="time"
                          name="draftSlotEnd"
                          label="Time slot ends"
                          min={draftSlotStart || undefined}
                          max={draftSlotDate === draftEventEndDate ? draftEventEndTime : undefined}
                          value={draftSlotEnd}
                          onChange={(next) => { setDraftSlotError(''); setDraftSlotEnd(next) }}
                          initialFocusValue={draftSlotStart || undefined}
                          placeholder="End time"
                        />
                      </label>
                    </div>
                    {draftSlotError && <p className="admin-form-error" role="alert">{draftSlotError}</p>}
                    <div className="admin-form-actions ts-add-single-actions">
                      {(draftSlotDate || draftSlotStart || draftSlotEnd) && (
                        <button
                          type="button"
                          className="admin-secondary-button"
                          onClick={() => { setDraftSlotDate(''); setDraftSlotStart(''); setDraftSlotEnd(''); setDraftSlotError('') }}
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="submit"
                        className="admin-secondary-button"
                        disabled={!draftSlotDate || !draftSlotStart || !draftSlotEnd}
                      >
                        <Icon name="plus" /> Queue time slot
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="admin-muted">Select Event starts and Event ends above to queue or bulk-generate time slots before creating.</p>
                )}
              </section>
            )
          )}

          {!isOrganizerEndedLocked && (
            <div className={`event-editor-card event-editor-sticky-bar${hasEventChanges ? ' is-dirty' : ''}`}>
              {formError && <p className="admin-form-error event-sticky-error" role="alert">{formError}</p>}
              <div className="admin-form-actions event-editor-submit-bar">
                <span className={`form-dirty-indicator${isEditing ? (hasEventChanges ? ' is-dirty' : '') : (passes.length === 0 ? ' is-dirty' : '')}`}>
                  {isEditing
                    ? (hasEventChanges ? 'You have unsaved event changes' : 'All event details saved')
                    : passes.length > 0
                      ? `Ready to create · ${passes.length} ${passes.length === 1 ? 'pass' : 'passes'}${draftTimeSlots.length > 0 ? ` · ${draftTimeSlots.length} ${draftTimeSlots.length === 1 ? 'slot' : 'slots'}` : ''} queued`
                      : 'Tip: Add at least one pass above before creating'}
                </span>
                <div className="form-action-buttons-group">
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={isEditing ? handleDiscardEventChanges : onBack}
                    disabled={admin.busy || (isEditing && !hasEventChanges)}
                    title={isEditing && !hasEventChanges ? 'No unsaved changes to cancel' : undefined}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="event-editor-form"
                    className="admin-primary-button"
                    disabled={admin.busy || !canSubmitEvent}
                    title={isEditing && !hasEventChanges ? 'Make a change before saving' : undefined}
                  >
                    {admin.busy ? 'Saving…' : isEditing ? 'Save changes' : 'Create event'} <Icon name="arrow" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="event-editor-sidebar">
          <div className="event-editor-card event-state-preview-card">
            <div className="event-preview-header">
              <div>
                <span className="admin-kicker">LIVE VISITOR PREVIEW</span>
                <h3>How this event appears</h3>
              </div>
              <span className={`admin-status event-header-status is-${livePreview.meta.tone}`}>
                {livePreview.meta.label}
              </span>
            </div>
            <div className={`event-preview-status-bar tone-${livePreview.meta.tone}`}>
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
                <dd>{livePreview.meta.eventPhase === 'ended' ? 'Closed (Ended)' : 'Active (confirmed)'}</dd>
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
              <div>
                <dt>Passes</dt>
                <dd>{passes.length > 0 ? `${passes.length} configured` : 'None yet'}</dd>
              </div>
              <div>
                <dt>Time-slot booking</dt>
                <dd>{timeSlotsEnabled ? 'Enabled' : 'Standard pass'}</dd>
              </div>
              <div>
                <dt>Dynamic pricing</dt>
                <dd>{dynamicPricingEnabled ? 'Active' : 'Fixed price'}</dd>
              </div>
              <div>
                <dt>Card image</dt>
                <dd>{cardImagePreview ? 'Custom uploaded' : 'Default cover'}</dd>
              </div>
              <div>
                <dt>Detail banner</dt>
                <dd>{bannerImagePreview ? 'Custom uploaded' : cardImagePreview ? 'Uses card image' : 'Default banner'}</dd>
              </div>
            </dl>
          </div>

          {isEditing && (
            <div className="event-editor-card event-snapshot-card">
              <span className="admin-kicker">EVENT PERFORMANCE</span>
              <h3>Analytics &amp; inventory</h3>
              <dl className="event-preview-dl">
                {event.analytics && (
                  <>
                    <div>
                      <dt>Confirmed revenue</dt>
                      <dd>{formatMoney(event.analytics.confirmedRevenue)}</dd>
                    </div>
                    <div>
                      <dt>Confirmed bookings</dt>
                      <dd>{event.analytics.confirmedRegistrations}</dd>
                    </div>
                    <div>
                      <dt>Pending holds</dt>
                      <dd>{event.analytics.pendingRegistrations}</dd>
                    </div>
                    <div>
                      <dt>Checked-in attendees</dt>
                      <dd>
                        {event.analytics.checkedInAttendees} / {event.analytics.expectedAttendees}
                      </dd>
                    </div>
                  </>
                )}
                <div>
                  <dt>Active passes</dt>
                  <dd>
                    {passes.filter((p) => p.isActive !== false).length} / {passes.length}
                  </dd>
                </div>
                <div>
                  <dt>Tickets sold</dt>
                  <dd>{timeSlotsEnabled ? totalSold : `${totalSold} / ${totalCapacity}`}</dd>
                </div>
                {timeSlotsEnabled && (
                  <div>
                    <dt>Active time slots</dt>
                    <dd>{timeSlots.filter((s) => s.isActive !== false).length} / {timeSlots.length}</dd>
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

      {passDialog && (
        <PassDialog
          eventId={isEditing ? (event.publicId || event.id) : null}
          pass={passDialog.id || passDialog.localId ? passDialog : null}
          admin={admin}
          onClose={() => setPassDialog(null)}
          onSaveLocal={!isEditing ? (values) => handleSaveDraftPass(values, passDialog.localId || null) : undefined}
          onSaved={async () => {
            setPassDialog(null)
            await onReload()
          }}
        />
      )}

      {!isEditing && showDraftBulkDialog && draftBulkEvent && (
        <BulkTimeSlotDialog
          event={draftBulkEvent}
          admin={admin}
          onClose={() => setShowDraftBulkDialog(false)}
          onGenerateLocal={handleQueueBulkDraftSlots}
        />
      )}

      {showHighlightsVerifyModal && (
        <HighlightsPasswordModal
          eventName={name.trim() || event?.name || 'this event'}
          busy={highlightsToggleBusy}
          onVerify={handleVerifyHighlightsPassword}
          onClose={() => setShowHighlightsVerifyModal(false)}
        />
      )}
    </section>
  )
}

function EventEditorPage({
  mode,
  eventId,
  admin,
  onBack,
  onViewRegistrations,
  onCreated,
  onOpenQuotaModal,
  onRequestQuota,
}) {
  const isManage = mode === 'manage' && Boolean(eventId)
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(isManage)
  const [loadError, setLoadError] = useState('')
  const [reloadCounter, setReloadCounter] = useState(0)
  const loadedPublicIdRef = useRef('')
  const { getEvent, canonicalizeManagedEvent } = admin

  useEffect(() => {
    if (!isManage) return undefined
    if (loadedPublicIdRef.current && loadedPublicIdRef.current === eventId) {
      return undefined
    }
    let active = true
    getEvent(eventId)
      .then((result) => {
        if (!active) return
        setDetail(result)
        setLoadError('')
        loadedPublicIdRef.current = result?.publicId || ''
        if (result?.publicId && result.publicId !== eventId) {
          canonicalizeManagedEvent(result.publicId)
        }
      })
      .catch((err) => {
        if (!active) return
        loadedPublicIdRef.current = ''
        setLoadError(err.message || 'Unable to load event details.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [isManage, eventId, getEvent, reloadCounter, canonicalizeManagedEvent])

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
      key={isManage ? String(detail.id) : 'new'}
      event={isManage ? detail : null}
      admin={admin}
      onBack={onBack}
      onReload={handleReload}
      onViewRegistrations={onViewRegistrations}
      onCreated={onCreated}
      onOpenQuotaModal={onOpenQuotaModal}
      onRequestQuota={onRequestQuota}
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
  const initialSlotDate = slot?.slotDate || ''
  const initialStartTime = String(slot?.startTime || '').slice(0, 5)
  const initialEndTime = String(slot?.endTime || '').slice(0, 5)
  const [slotDate, setSlotDate] = useState(initialSlotDate)
  const [startTime, setStartTime] = useState(initialStartTime)
  const [endTime, setEndTime] = useState(initialEndTime)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const hasChanges = slotDate !== initialSlotDate
    || startTime !== initialStartTime
    || endTime !== initialEndTime
  const isComplete = Boolean(slotDate && startTime && endTime)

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

  function handleSlotDateChange(nextDate) {
    setError('')
    setSlotDate(nextDate)
    const nextMinStart = nextDate === eventStartDate ? eventStartTime : ''
    const nextMaxTime = nextDate === eventEndDate ? eventEndTime : ''
    const nextMinEnd = nextDate === nowParts.date
      ? (nextDate === eventStartDate && eventStartTime > nowParts.time ? eventStartTime : nowParts.time)
      : nextMinStart
    if (startTime && ((nextMinStart && startTime < nextMinStart) || (nextMaxTime && startTime > nextMaxTime))) {
      setStartTime('')
    }
    if (endTime && ((nextMinEnd && endTime <= nextMinEnd) || (nextMaxTime && endTime > nextMaxTime))) {
      setEndTime('')
    }
  }

  function handleSlotStartChange(nextStart) {
    setError('')
    setStartTime(nextStart)
    if (nextStart && endTime && endTime <= nextStart) {
      setEndTime('')
    }
  }

  function handleSlotEndChange(nextEnd) {
    setError('')
    setEndTime(nextEnd)
    if (nextEnd && startTime && startTime >= nextEnd) {
      setStartTime('')
    }
  }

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
      const saved = await admin.updateTimeSlot(event.publicId || event.id, slot.id, {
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
            <label>Date<DateTimePicker type="date" name="slotDate" label="Time slot date" min={minSlotDate} max={eventEndDate} today={nowParts.date} value={slotDate} onChange={handleSlotDateChange} placeholder="Select date" required /></label>
            <div className="admin-form-grid">
              <label>Starts<DateTimePicker type="time" name="startTime" label="Time slot starts" min={slotDate === eventStartDate ? eventStartTime : undefined} max={slotDate === eventEndDate ? eventEndTime : undefined} value={startTime} onChange={handleSlotStartChange} placeholder="Select start time" required /></label>
              <label>Ends<DateTimePicker type="time" name="endTime" label="Time slot ends" min={minEndTime} max={slotDate === eventEndDate ? eventEndTime : undefined} value={endTime} onChange={handleSlotEndChange} initialFocusValue={startTime || undefined} placeholder="Select end time" required /></label>
            </div>
            {error && <p className="admin-form-error" role="alert">{error}</p>}
            <div className="admin-form-actions">
              <button type="button" className="admin-secondary-button" onClick={onClose} disabled={busy || admin.busy}>Cancel</button>
              <button
                className="admin-primary-button"
                disabled={busy || admin.busy || !hasChanges || !isComplete}
                title={!hasChanges ? 'Make a change before saving' : undefined}
              >
                {busy || admin.busy ? 'Saving…' : 'Save time slot'} <Icon name="arrow" />
              </button>
            </div>
          </form>
        </section>
    </div>,
    document.body,
  )
}

const BULK_WEEKDAYS = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 0, short: 'Sun', label: 'Sunday' },
]

function clockToMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

function minutesToClock(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)))
  const hrs = Math.floor(clamped / 60)
  const mins = clamped % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
}

function suggestOpeningDayEnd(startHHMM, durationMinutes, eventEndDate, startDate, eventEndTime) {
  const startMin = clockToMinutes(startHHMM)
  if (startMin === null) return '23:00'
  const dur = Math.max(15, Number(durationMinutes) || 60)
  const maxAllowed = startDate === eventEndDate && clockToMinutes(eventEndTime) !== null
    ? clockToMinutes(eventEndTime)
    : 23 * 60 + 45
  const idealEnd = Math.min(maxAllowed, Math.max(startMin + dur * 3, 22 * 60))
  return minutesToClock(Math.min(maxAllowed, Math.max(startMin + dur, idealEnd)))
}

function BulkTimeSlotDialog({ event, admin, onClose, onSaved, onGenerateLocal }) {
  const timeZone = event.timeZone || getBrowserTimeZone()
  const eventStart = getDateTimeParts(event.startDate, timeZone)
  const eventEnd = getDateTimeParts(event.endDate, timeZone)
  const nowParts = getDateTimeParts(new Date(), timeZone)
  const minSlotDate = nowParts.date > eventStart.date ? nowParts.date : eventStart.date
  const defaultStart = minSlotDate <= eventEnd.date ? minSlotDate : eventStart.date

  const [startDate, setStartDate] = useState(defaultStart)
  const [endDate, setEndDate] = useState(eventEnd.date >= defaultStart ? eventEnd.date : defaultStart)
  const [dayStartTime, setDayStartTime] = useState('09:00')
  const [dayEndTime, setDayEndTime] = useState('18:00')
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [breakMinutes, setBreakMinutes] = useState(0)
  const [selectedWeekdays, setSelectedWeekdays] = useState([0, 1, 2, 3, 4, 5, 6])
  const [alignBoundaryDays, setAlignBoundaryDays] = useState(true)
  const [skipStartedSlots, setSkipStartedSlots] = useState(true)
  const [useFirstDayCustomHours, setUseFirstDayCustomHours] = useState(false)
  const [firstDayStartTime, setFirstDayStartTime] = useState(() => (
    defaultStart === eventStart.date && eventStart.time > '09:00' ? eventStart.time : '09:00'
  ))
  const [firstDayEndTime, setFirstDayEndTime] = useState(() => suggestOpeningDayEnd(
    defaultStart === eventStart.date && eventStart.time > '09:00' ? eventStart.time : '09:00',
    60,
    eventEnd.date,
    defaultStart,
    eventEnd.time,
  ))
  const [showDayPreview, setShowDayPreview] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const existingActiveByDate = useMemo(() => {
    const map = new Map()
    for (const slot of event.timeSlots || []) {
      if (slot.isActive === false) continue
      const sMin = clockToMinutes(slot.startTime)
      const eMin = clockToMinutes(slot.endTime)
      if (sMin === null || eMin === null) continue
      const list = map.get(slot.slotDate) || []
      list.push({ start: sMin, end: eMin })
      map.set(slot.slotDate, list)
    }
    return map
  }, [event.timeSlots])

  const previewPlan = useMemo(() => {
    const empty = {
      daysWithSlots: 0,
      totalDays: 0,
      totalSlots: 0,
      overLimit: false,
      skipped: { outsideEventHours: 0, inPast: 0, overlap: 0, weekdayExcluded: 0 },
      dayBreakdown: [],
      zeroSlotOpeningDay: null,
    }
    if (!startDate || !endDate || endDate < startDate || !dayStartTime || !dayEndTime) return empty
    const dayStartMin = clockToMinutes(dayStartTime)
    const dayEndMin = clockToMinutes(dayEndTime)
    const dur = Number(durationMinutes) || 0
    const brk = Math.max(0, Number(breakMinutes) || 0)
    if (dayStartMin === null || dayEndMin === null || dur < 15 || dur > 480 || dayStartMin + dur > dayEndMin) {
      return empty
    }

    const firstOverrideStartMin = useFirstDayCustomHours ? clockToMinutes(firstDayStartTime) : null
    const firstOverrideEndMin = useFirstDayCustomHours ? clockToMinutes(firstDayEndTime) : null
    if (
      useFirstDayCustomHours
      && (firstOverrideStartMin === null || firstOverrideEndMin === null || firstOverrideStartMin + dur > firstOverrideEndMin)
    ) {
      return empty
    }

    const startUtc = Date.parse(`${startDate}T00:00:00Z`)
    const endUtc = Date.parse(`${endDate}T00:00:00Z`)
    if (Number.isNaN(startUtc) || Number.isNaN(endUtc)) return empty
    const totalDays = Math.floor((endUtc - startUtc) / 86_400_000) + 1
    if (totalDays > 90) return { ...empty, totalDays }

    const allowedDays = new Set(selectedWeekdays)
    const eventStartMin = clockToMinutes(eventStart.time) ?? 0
    const eventEndMin = clockToMinutes(eventEnd.time) ?? (23 * 60 + 59)
    const nowMin = clockToMinutes(nowParts.time) ?? 0
    const step = dur + brk

    const skipped = { outsideEventHours: 0, inPast: 0, overlap: 0, weekdayExcluded: 0 }
    const dayBreakdown = []
    let totalSlots = 0
    let zeroSlotOpeningDay = null

    for (let offset = 0; offset < totalDays; offset += 1) {
      const dateObj = new Date(startUtc + offset * 86_400_000)
      const dateKey = dateObj.toISOString().slice(0, 10)
      const weekday = dateObj.getUTCDay()

      if (!allowedDays.has(weekday)) {
        skipped.weekdayExcluded += 1
        continue
      }

      const isFirstSelected = dateKey === startDate
      let effStart = isFirstSelected && useFirstDayCustomHours ? firstOverrideStartMin : dayStartMin
      let effEnd = isFirstSelected && useFirstDayCustomHours ? firstOverrideEndMin : dayEndMin

      if (alignBoundaryDays) {
        if (dateKey === eventStart.date && eventStartMin > effStart) {
          effStart = eventStartMin
        }
        if (dateKey === nowParts.date && skipStartedSlots) {
          const roundedNow = Math.ceil(nowMin / 5) * 5
          if (roundedNow > effStart) effStart = roundedNow
        }
        if (dateKey === eventEnd.date && eventEndMin < effEnd) {
          effEnd = eventEndMin
        }
      }

      const occupied = [...(existingActiveByDate.get(dateKey) || [])]
      const generatedForDay = []
      let daySkipOutside = 0
      let daySkipPast = 0
      let daySkipOverlap = 0

      if (effStart + dur > effEnd) {
        if (dateKey < nowParts.date || (dateKey === nowParts.date && effStart >= effEnd && nowMin >= dayEndMin)) {
          skipped.inPast += 1
          daySkipPast += 1
        } else {
          skipped.outsideEventHours += 1
          daySkipOutside += 1
        }
      } else {
        for (let cursor = effStart; cursor + dur <= effEnd; cursor += step) {
          const endCursor = cursor + dur
          if (
            (dateKey === eventStart.date && cursor < eventStartMin)
            || (dateKey === eventEnd.date && endCursor > eventEndMin)
          ) {
            skipped.outsideEventHours += 1
            daySkipOutside += 1
            continue
          }
          if (
            dateKey < nowParts.date
            || (dateKey === nowParts.date && (endCursor <= nowMin || (skipStartedSlots && cursor < nowMin)))
          ) {
            skipped.inPast += 1
            daySkipPast += 1
            continue
          }
          const overlaps = occupied.some((slot) => cursor < slot.end && endCursor > slot.start)
          if (overlaps) {
            skipped.overlap += 1
            daySkipOverlap += 1
            continue
          }
          occupied.push({ start: cursor, end: endCursor })
          generatedForDay.push({
            slotDate: dateKey,
            startTime: minutesToClock(cursor),
            endTime: minutesToClock(endCursor),
            label: `${minutesToClock(cursor)}–${minutesToClock(endCursor)}`,
          })
          totalSlots += 1
        }
      }

      if (
        isFirstSelected
        && dateKey === eventStart.date
        && generatedForDay.length === 0
        && daySkipOutside > 0
        && !useFirstDayCustomHours
        && eventStartMin + dur <= (dateKey === eventEnd.date ? eventEndMin : 23 * 60 + 55)
      ) {
        zeroSlotOpeningDay = {
          dateKey,
          label: formatSlotDayLabel(dateKey),
          eventStartTime: eventStart.time,
          suggestedEnd: suggestOpeningDayEnd(eventStart.time, dur, eventEnd.date, dateKey, eventEnd.time),
        }
      }

      dayBreakdown.push({
        dateKey,
        label: formatSlotDayLabel(dateKey),
        slots: generatedForDay,
        skippedOutside: daySkipOutside,
        skippedPast: daySkipPast,
        skippedOverlap: daySkipOverlap,
      })
    }

    return {
      daysWithSlots: dayBreakdown.filter((d) => d.slots.length > 0).length,
      totalDays,
      totalSlots,
      overLimit: totalSlots > 200,
      skipped,
      dayBreakdown,
      zeroSlotOpeningDay,
    }
  }, [
    startDate,
    endDate,
    dayStartTime,
    dayEndTime,
    durationMinutes,
    breakMinutes,
    selectedWeekdays,
    alignBoundaryDays,
    skipStartedSlots,
    useFirstDayCustomHours,
    firstDayStartTime,
    firstDayEndTime,
    existingActiveByDate,
    eventStart.date,
    eventStart.time,
    eventEnd.date,
    eventEnd.time,
    nowParts.date,
    nowParts.time,
  ])

  function toggleWeekday(dayVal) {
    setError('')
    setSelectedWeekdays((prev) => (
      prev.includes(dayVal)
        ? (prev.length > 1 ? prev.filter((d) => d !== dayVal) : prev)
        : [...prev, dayVal]
    ))
  }

  function enableOpeningDayEveningHours() {
    const startClock = startDate === eventStart.date ? eventStart.time : dayStartTime
    const endClock = suggestOpeningDayEnd(startClock, durationMinutes, eventEnd.date, startDate, eventEnd.time)
    setFirstDayStartTime(startClock)
    setFirstDayEndTime(endClock)
    setUseFirstDayCustomHours(true)
    setError('')
  }

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    setError('')
    if (!startDate || !endDate) {
      setError('Select both start and end dates.')
      return
    }
    if (endDate < startDate) {
      setError('End date must be on or after the start date.')
      return
    }
    if (!dayStartTime || !dayEndTime || dayEndTime <= dayStartTime) {
      setError('Daily end time must be later than daily start time.')
      return
    }
    if (selectedWeekdays.length === 0) {
      setError('Select at least one day of the week.')
      return
    }
    if (useFirstDayCustomHours && (!firstDayStartTime || !firstDayEndTime || firstDayEndTime <= firstDayStartTime)) {
      setError('Opening day end time must be later than opening day start time.')
      return
    }
    if (previewPlan.totalSlots === 0) {
      setError('No new slots can be generated with these settings. Check the skipped breakdown or enable opening-day custom hours.')
      return
    }
    if (previewPlan.overLimit) {
      setError(`This would generate ${previewPlan.totalSlots} slots (max 200 per batch). Narrow the date range or increase slot duration.`)
      return
    }

    if (typeof onGenerateLocal === 'function') {
      const generatedSlots = previewPlan.dayBreakdown.flatMap((day) => day.slots.map((slot) => ({
        slotDate: slot.slotDate,
        startTime: slot.startTime,
        endTime: slot.endTime,
      })))
      onGenerateLocal(generatedSlots)
      return
    }

    setBusy(true)
    try {
      const result = await admin.bulkCreateTimeSlots(event.publicId || event.id, {
        startDate,
        endDate,
        dayStartTime,
        dayEndTime,
        durationMinutes: Number(durationMinutes),
        breakMinutes: Number(breakMinutes) || 0,
        timeZone,
        daysOfWeek: selectedWeekdays,
        alignBoundaryDays,
        skipStartedSlots,
        ...(useFirstDayCustomHours
          ? { firstDayStartTime, firstDayEndTime }
          : {}),
      })
      if (result) {
        await onSaved()
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to generate time slots.')
      }
    } finally {
      setBusy(false)
    }
  }

  const skippedSummaryParts = []
  if (previewPlan.skipped.overlap > 0) skippedSummaryParts.push(`${previewPlan.skipped.overlap} overlapping existing`)
  if (previewPlan.skipped.outsideEventHours > 0) skippedSummaryParts.push(`${previewPlan.skipped.outsideEventHours} outside event hours`)
  if (previewPlan.skipped.inPast > 0) skippedSummaryParts.push(`${previewPlan.skipped.inPast} in past`)
  if (previewPlan.skipped.weekdayExcluded > 0) skippedSummaryParts.push(`${previewPlan.skipped.weekdayExcluded} day${previewPlan.skipped.weekdayExcluded === 1 ? '' : 's'} excluded`)

  const firstDayLabel = formatSlotDayLabel(startDate)

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop audit-modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <section className="admin-dialog bulk-slots-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-slots-title">
        <div className="admin-dialog-heading bulk-slots-header">
          <div>
            <span className="admin-kicker">BULK SCHEDULE GENERATOR</span>
            <h2 id="bulk-slots-title">Generate multiple time slots</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Close bulk time slot generator">
            <Icon name="close" />
          </button>
        </div>
        <form className="admin-form bulk-slots-form" onSubmit={handleSubmit}>
          <div className="bulk-event-bounds-note">
            <span>Event window ({timeZone}):</span>
            <strong>
              {formatSlotDayLabel(eventStart.date)} {eventStart.time} → {formatSlotDayLabel(eventEnd.date)} {eventEnd.time}
            </strong>
          </div>

          <div className="admin-form-grid">
            <label>
              From date
              <DateTimePicker
                type="date"
                name="bulkStartDate"
                label="From date"
                min={minSlotDate}
                max={eventEnd.date}
                today={nowParts.date}
                value={startDate}
                onChange={(next) => {
                  setError('')
                  setStartDate(next)
                  if (next && endDate && endDate < next) setEndDate(next)
                  if (next === eventStart.date && eventStart.time > dayStartTime) {
                    setFirstDayStartTime(eventStart.time)
                    setFirstDayEndTime(suggestOpeningDayEnd(eventStart.time, durationMinutes, eventEnd.date, next, eventEnd.time))
                  }
                }}
                placeholder="Start date"
                required
              />
            </label>
            <label>
              To date
              <DateTimePicker
                type="date"
                name="bulkEndDate"
                label="To date"
                min={startDate || minSlotDate}
                max={eventEnd.date}
                today={nowParts.date}
                value={endDate}
                onChange={(next) => {
                  setError('')
                  setEndDate(next)
                }}
                placeholder="End date"
                required
              />
            </label>
            <label>
              Daily start time
              <DateTimePicker
                type="time"
                name="dayStartTime"
                label="Daily start time"
                value={dayStartTime}
                onChange={(next) => {
                  setError('')
                  setDayStartTime(next)
                }}
                placeholder="09:00"
                required
              />
            </label>
            <label>
              Daily end time
              <DateTimePicker
                type="time"
                name="dayEndTime"
                label="Daily end time"
                value={dayEndTime}
                onChange={(next) => {
                  setError('')
                  setDayEndTime(next)
                }}
                initialFocusValue={dayStartTime || undefined}
                placeholder="18:00"
                required
              />
            </label>
            <label>
              Slot duration (minutes)
              <input
                type="number"
                min="15"
                max="480"
                step="5"
                value={durationMinutes}
                onChange={(e) => {
                  setError('')
                  setDurationMinutes(e.target.value)
                }}
                required
              />
            </label>
            <label>
              Break between slots (minutes)
              <input
                type="number"
                min="0"
                max="180"
                step="5"
                value={breakMinutes}
                onChange={(e) => {
                  setError('')
                  setBreakMinutes(e.target.value)
                }}
              />
            </label>
          </div>

          <div className="bulk-duration-presets" aria-label="Duration quick presets">
            <span>Quick duration:</span>
            {[30, 45, 60, 90, 120].map((mins) => (
              <button
                key={mins}
                type="button"
                className={`bulk-preset-chip${Number(durationMinutes) === mins ? ' is-active' : ''}`}
                onClick={() => {
                  setError('')
                  setDurationMinutes(mins)
                }}
              >
                {mins}m
              </button>
            ))}
          </div>

          <div className="bulk-weekdays-box">
            <div className="bulk-weekdays-head">
              <span>Days of week</span>
              <div className="bulk-weekday-presets">
                <button type="button" onClick={() => setSelectedWeekdays([0, 1, 2, 3, 4, 5, 6])}>All</button>
                <button type="button" onClick={() => setSelectedWeekdays([1, 2, 3, 4, 5])}>Weekdays</button>
                <button type="button" onClick={() => setSelectedWeekdays([0, 6])}>Weekends</button>
              </div>
            </div>
            <div className="bulk-weekdays-row" role="group" aria-label="Select days of week">
              {BULK_WEEKDAYS.map((day) => {
                const active = selectedWeekdays.includes(day.value)
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={active}
                    aria-label={day.label}
                    className={`bulk-weekday-chip${active ? ' is-active' : ''}`}
                    onClick={() => toggleWeekday(day.value)}
                  >
                    {day.short}
                  </button>
                )
              })}
            </div>
          </div>

          {previewPlan.zeroSlotOpeningDay && (
            <div className="bulk-boundary-callout" role="note">
              <div>
                <strong>
                  Opening day ({previewPlan.zeroSlotOpeningDay.label}) has 0 slots in this window
                </strong>
                <p>
                  The event starts at <strong>{previewPlan.zeroSlotOpeningDay.eventStartTime}</strong>, which is after your daily window ({dayStartTime}–{dayEndTime}).
                </p>
              </div>
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={enableOpeningDayEveningHours}
              >
                Add opening-day hours ({previewPlan.zeroSlotOpeningDay.eventStartTime}–{previewPlan.zeroSlotOpeningDay.suggestedEnd})
              </button>
            </div>
          )}

          <div className="bulk-options-stack">
            <label className="bulk-option-toggle">
              <input
                type="checkbox"
                checked={useFirstDayCustomHours}
                onChange={(e) => {
                  const checked = e.target.checked
                  setUseFirstDayCustomHours(checked)
                  if (checked) {
                    const baseStart = startDate === eventStart.date && eventStart.time > dayStartTime
                      ? eventStart.time
                      : dayStartTime
                    setFirstDayStartTime(baseStart)
                    setFirstDayEndTime(suggestOpeningDayEnd(baseStart, durationMinutes, eventEnd.date, startDate, eventEnd.time))
                  }
                  setError('')
                }}
              />
              <span>
                <strong>Custom hours for first selected day ({firstDayLabel})</strong>
                <small>Useful when an event opens late on Day 1 (e.g. evening launch) while later days use daytime hours.</small>
              </span>
            </label>

            {useFirstDayCustomHours && (
              <div className="admin-form-grid bulk-first-day-grid">
                <label>
                  First day starts ({firstDayLabel})
                  <DateTimePicker
                    type="time"
                    name="firstDayStartTime"
                    label="First day start time"
                    min={startDate === eventStart.date ? eventStart.time : undefined}
                    max={startDate === eventEnd.date ? eventEnd.time : undefined}
                    value={firstDayStartTime}
                    onChange={(next) => { setError(''); setFirstDayStartTime(next) }}
                    placeholder={eventStart.time}
                    required
                  />
                </label>
                <label>
                  First day ends ({firstDayLabel})
                  <DateTimePicker
                    type="time"
                    name="firstDayEndTime"
                    label="First day end time"
                    min={firstDayStartTime || undefined}
                    max={startDate === eventEnd.date ? eventEnd.time : undefined}
                    value={firstDayEndTime}
                    onChange={(next) => { setError(''); setFirstDayEndTime(next) }}
                    initialFocusValue={firstDayStartTime || undefined}
                    placeholder="23:00"
                    required
                  />
                </label>
              </div>
            )}

            <div className="bulk-options-inline-grid">
              <label className="bulk-option-toggle">
                <input
                  type="checkbox"
                  checked={alignBoundaryDays}
                  onChange={(e) => { setAlignBoundaryDays(e.target.checked); setError('') }}
                />
                <span>
                  <strong>Align partial boundary days</strong>
                  <small>Start slots right at event start time (or next 5m mark today) instead of wasting partial hours.</small>
                </span>
              </label>
              <label className="bulk-option-toggle">
                <input
                  type="checkbox"
                  checked={skipStartedSlots}
                  onChange={(e) => { setSkipStartedSlots(e.target.checked); setError('') }}
                />
                <span>
                  <strong>Skip already-started slots today</strong>
                  <small>Prevents generating slots whose start time has already passed today.</small>
                </span>
              </label>
            </div>
          </div>

          <div className={`bulk-slots-preview${previewPlan.overLimit ? ' is-warning' : ''}`}>
            <div className="bulk-preview-top">
              <div>
                <strong>
                  {previewPlan.totalSlots > 0
                    ? `Will create ${previewPlan.totalSlots} new slot${previewPlan.totalSlots === 1 ? '' : 's'} across ${previewPlan.daysWithSlots} ${previewPlan.daysWithSlots === 1 ? 'day' : 'days'}`
                    : '0 new slots match this schedule'}
                </strong>
                <small>
                  {skippedSummaryParts.length > 0
                    ? `Automatically skipped: ${skippedSummaryParts.join(' · ')}.`
                    : 'Existing overlapping active slots and out-of-bounds times are safely skipped.'}
                </small>
              </div>
              {previewPlan.dayBreakdown.length > 0 && (
                <button
                  type="button"
                  className="admin-link-button bulk-preview-toggle-btn"
                  onClick={() => setShowDayPreview((v) => !v)}
                >
                  {showDayPreview ? 'Hide day breakdown ▴' : 'Preview by day ▾'}
                </button>
              )}
            </div>

            {showDayPreview && previewPlan.dayBreakdown.length > 0 && (
              <ul className="bulk-preview-day-list">
                {previewPlan.dayBreakdown.map((day) => (
                  <li key={day.dateKey} className={day.slots.length === 0 ? 'is-empty-day' : ''}>
                    <div className="bulk-preview-day-head">
                      <strong>{day.label}</strong>
                      <span>
                        {day.slots.length > 0
                          ? `${day.slots.length} new`
                          : day.skippedOverlap > 0
                            ? 'Already covered'
                            : day.skippedOutside > 0
                              ? 'Outside event hours'
                              : 'No slots'}
                      </span>
                    </div>
                    {day.slots.length > 0 && (
                      <div className="bulk-preview-slot-chips">
                        {day.slots.map((slot) => (
                          <span key={`${day.dateKey}-${slot.label}`}>{slot.label}</span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && <p className="admin-form-error" role="alert">{error}</p>}
          <div className="admin-form-actions bulk-slots-footer">
            <button type="button" className="admin-secondary-button" onClick={onClose} disabled={busy || admin.busy}>Cancel</button>
            <button
              className="admin-primary-button"
              disabled={busy || admin.busy || previewPlan.totalSlots === 0 || previewPlan.overLimit}
            >
              {busy || admin.busy
                ? 'Generating…'
                : `Generate ${previewPlan.totalSlots > 0 ? `${previewPlan.totalSlots} ` : ''}slot${previewPlan.totalSlots === 1 ? '' : 's'}`} <Icon name="arrow" />
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function formatSlotDayLabel(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim())
  if (!match) return dateKey || 'Date'
  const [, year, month, day] = match.map(Number)
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function TimeSlotManagement({ event, admin, onChange, readOnly = false }) {
  const confirmAction = useAdminConfirm()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [slotDate, setSlotDate] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [editingSlot, setEditingSlot] = useState(null)
  const [showBulkDialog, setShowBulkDialog] = useState(false)

  const timeZone = event.timeZone || getBrowserTimeZone()
  const eventStart = getDateTimeParts(event.startDate, timeZone)
  const eventEnd = getDateTimeParts(event.endDate, timeZone)
  const nowParts = getDateTimeParts(new Date(), timeZone)
  const eventStartDate = eventStart.date
  const eventEndDate = eventEnd.date
  const eventStartTime = eventStart.time
  const eventEndTime = eventEnd.time
  const todayDateKey = nowParts.date
  const currentTimeKey = nowParts.time

  const slots = useMemo(() => {
    const list = Array.isArray(event.timeSlots) ? [...event.timeSlots] : []
    list.sort((left, right) => `${left.slotDate}-${left.startTime}`.localeCompare(`${right.slotDate}-${right.startTime}`))
    return list.map((slot) => {
      const startHHMM = String(slot.startTime || '').slice(0, 5)
      const endHHMM = String(slot.endTime || '').slice(0, 5)
      const isOutOfRange = Boolean(
        (eventStartDate && slot.slotDate < eventStartDate)
        || (eventEndDate && slot.slotDate > eventEndDate)
        || (slot.slotDate === eventStartDate && eventStartTime && startHHMM < eventStartTime)
        || (slot.slotDate === eventEndDate && eventEndTime && endHHMM > eventEndTime),
      )
      const isEnded = Boolean(
        (todayDateKey && slot.slotDate < todayDateKey)
        || (slot.slotDate === todayDateKey && currentTimeKey && endHHMM <= currentTimeKey),
      )
      const isArchived = isOutOfRange || isEnded
      const canEnable = !slot.isActive && !isArchived
      return {
        ...slot,
        startHHMM,
        endHHMM,
        isOutOfRange,
        isEnded,
        isArchived,
        canEnable,
      }
    })
  }, [event.timeSlots, eventStartDate, eventEndDate, eventStartTime, eventEndTime, todayDateKey, currentTimeKey])

  const [isListOpen, setIsListOpen] = useState(() => slots.length > 0 && slots.length <= 6)
  const [dateFilter, setDateFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [openDates, setOpenDates] = useState(null)
  const [selectedSlotIds, setSelectedSlotIds] = useState([])

  const canManage = admin.canUseTimeSlots && !readOnly
  const activeCount = slots.filter((slot) => slot.isActive && !slot.isArchived).length
  const disabledCount = slots.filter((slot) => !slot.isActive && !slot.isArchived).length
  const archivedCount = slots.filter((slot) => slot.isArchived).length
  const bookedTotalCount = slots.filter((slot) => Number(slot.bookedSlots) > 0).length

  const dateSummaries = useMemo(() => {
    const map = new Map()
    for (const slot of slots) {
      const bucket = map.get(slot.slotDate) || {
        date: slot.slotDate,
        count: 0,
        active: 0,
        booked: 0,
        archived: 0,
        outOfRange: 0,
      }
      bucket.count += 1
      if (slot.isActive && !slot.isArchived) bucket.active += 1
      if (Number(slot.bookedSlots) > 0) bucket.booked += 1
      if (slot.isArchived) bucket.archived += 1
      if (slot.isOutOfRange) bucket.outOfRange += 1
      map.set(slot.slotDate, bucket)
    }
    return [...map.values()]
  }, [slots])

  const effectiveDateFilter = dateFilter !== 'all' && !dateSummaries.some((d) => d.date === dateFilter)
    ? 'all'
    : dateFilter

  const filteredSlots = useMemo(() => slots.filter((slot) => {
    if (effectiveDateFilter !== 'all' && slot.slotDate !== effectiveDateFilter) return false
    if (statusFilter === 'active' && (!slot.isActive || slot.isArchived)) return false
    if (statusFilter === 'disabled' && (slot.isActive || slot.isArchived)) return false
    if (statusFilter === 'archived' && !slot.isArchived) return false
    if (statusFilter === 'booked' && Number(slot.bookedSlots) <= 0) return false
    if (statusFilter === 'unbooked' && Number(slot.bookedSlots) > 0) return false
    return true
  }), [slots, effectiveDateFilter, statusFilter])

  const groupedByDate = useMemo(() => {
    const map = new Map()
    for (const slot of filteredSlots) {
      const list = map.get(slot.slotDate) || []
      list.push(slot)
      map.set(slot.slotDate, list)
    }
    return [...map.entries()].map(([date, daySlots]) => {
      const allOutOfRange = daySlots.every((s) => s.isOutOfRange)
      const allEnded = daySlots.every((s) => s.isEnded)
      const allArchived = daySlots.every((s) => s.isArchived)
      return {
        date,
        label: formatSlotDayLabel(date),
        slots: daySlots,
        activeCount: daySlots.filter((s) => s.isActive && !s.isArchived).length,
        disabledCount: daySlots.filter((s) => !s.isActive && !s.isArchived).length,
        bookedCount: daySlots.filter((s) => Number(s.bookedSlots) > 0).length,
        allOutOfRange,
        allEnded,
        allArchived,
      }
    })
  }, [filteredSlots])

  const defaultExpandedDate = useMemo(() => {
    if (groupedByDate.length === 0) return null
    const firstUpcoming = groupedByDate.find((g) => !g.allArchived)
    return (firstUpcoming || groupedByDate[0]).date
  }, [groupedByDate])

  const effectiveOpenDateSet = useMemo(() => {
    if (openDates === null) {
      return defaultExpandedDate ? new Set([defaultExpandedDate]) : new Set()
    }
    return new Set(openDates)
  }, [openDates, defaultExpandedDate])

  function isGroupCollapsed(dateKey) {
    return !effectiveOpenDateSet.has(dateKey)
  }

  const validSlotIdSet = useMemo(() => new Set(slots.map((s) => s.id)), [slots])
  const activeSelectedIds = useMemo(
    () => selectedSlotIds.filter((id) => validSlotIdSet.has(id)),
    [selectedSlotIds, validSlotIdSet],
  )
  const selectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds])
  const selectedSlots = useMemo(
    () => slots.filter((s) => selectedSet.has(s.id)),
    [slots, selectedSet],
  )
  const selectedEnableableIds = useMemo(
    () => selectedSlots.filter((s) => s.canEnable).map((s) => s.id),
    [selectedSlots],
  )
  const selectedActiveIds = useMemo(
    () => selectedSlots.filter((s) => s.isActive).map((s) => s.id),
    [selectedSlots],
  )
  const selectedRemovableIds = useMemo(
    () => selectedSlots.filter((s) => Number(s.bookedSlots) <= 0 || s.isArchived).map((s) => s.id),
    [selectedSlots],
  )
  const selectedArchivedBookedCount = useMemo(
    () => selectedSlots.filter((s) => Number(s.bookedSlots) > 0 && s.isArchived).length,
    [selectedSlots],
  )
  const visibleIds = useMemo(() => filteredSlots.map((s) => s.id), [filteredSlots])
  const visibleSelectedCount = visibleIds.filter((id) => selectedSet.has(id)).length
  const allVisibleSelected = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected

  const allDaysExpanded = groupedByDate.length > 0
    && groupedByDate.every((group) => effectiveOpenDateSet.has(group.date))

  function toggleOneSlot(slotId) {
    setSelectedSlotIds((prev) => {
      const valid = prev.filter((id) => validSlotIdSet.has(id))
      return valid.includes(slotId)
        ? valid.filter((id) => id !== slotId)
        : [...valid, slotId]
    })
  }

  function toggleDaySelection(daySlotIds, allSelected) {
    setSelectedSlotIds((prev) => {
      const next = new Set(prev.filter((id) => validSlotIdSet.has(id)))
      if (allSelected) {
        daySlotIds.forEach((id) => next.delete(id))
      } else {
        daySlotIds.forEach((id) => next.add(id))
      }
      return [...next]
    })
  }

  function toggleVisibleSelection() {
    toggleDaySelection(visibleIds, allVisibleSelected)
  }

  function toggleDayCollapse(dateKey) {
    const isCurrentlyOpen = effectiveOpenDateSet.has(dateKey)
    if (isCurrentlyOpen) {
      const next = [...effectiveOpenDateSet].filter((d) => d !== dateKey)
      setOpenDates(next)
    } else {
      setOpenDates([dateKey])
    }
  }

  function toggleAllDaysCollapse() {
    if (allDaysExpanded) {
      setOpenDates([])
    } else {
      setOpenDates(groupedByDate.map((group) => group.date))
    }
  }

  const minSlotDate = nowParts.date > eventStartDate ? nowParts.date : eventStartDate
  const minEndTime = slotDate === nowParts.date
    ? (slotDate === eventStartDate && eventStartTime > nowParts.time ? eventStartTime : nowParts.time)
    : (slotDate === eventStartDate ? eventStartTime : undefined)

  function handleSlotDateChange(nextDate) {
    setError('')
    setSlotDate(nextDate)
    const nextMinStart = nextDate === eventStartDate ? eventStartTime : ''
    const nextMaxTime = nextDate === eventEndDate ? eventEndTime : ''
    const nextMinEnd = nextDate === nowParts.date
      ? (nextDate === eventStartDate && eventStartTime > nowParts.time ? eventStartTime : nowParts.time)
      : nextMinStart
    if (startTime && ((nextMinStart && startTime < nextMinStart) || (nextMaxTime && startTime > nextMaxTime))) {
      setStartTime('')
    }
    if (endTime && ((nextMinEnd && endTime <= nextMinEnd) || (nextMaxTime && endTime > nextMaxTime))) {
      setEndTime('')
    }
  }

  function handleSlotStartChange(nextStart) {
    setError('')
    setStartTime(nextStart)
    if (nextStart && endTime && endTime <= nextStart) {
      setEndTime('')
    }
  }

  function handleSlotEndChange(nextEnd) {
    setError('')
    setEndTime(nextEnd)
    if (nextEnd && startTime && startTime >= nextEnd) {
      setStartTime('')
    }
  }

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
      const saved = await admin.saveTimeSlot(event.publicId || event.id, {
        slotDate,
        startTime,
        endTime,
        timeZone,
      })
      if (saved) {
        const addedDate = slotDate
        setSlotDate('')
        setStartTime('')
        setEndTime('')
        setIsListOpen(true)
        setOpenDates([addedDate])
        await onChange()
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to add this time slot.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function toggleSlot(slot) {
    if (!slot.isActive && !slot.canEnable) return
    setError('')
    setBusy(true)
    try {
      const saved = await admin.updateTimeSlot(event.publicId || event.id, slot.id, {
        isActive: !slot.isActive,
      })
      if (saved) await onChange()
      else setError(admin.getLastError() || admin.error || 'Unable to update this time slot.')
    } finally {
      setBusy(false)
    }
  }

  async function removeSlot(slot) {
    const startLabel = slot.startHHMM
    const endLabel = slot.endHHMM
    const hasBookings = Number(slot.bookedSlots) > 0
    const isArchivedBooked = hasBookings && slot.isArchived
    const ok = await confirmAction({
      kicker: isArchivedBooked ? 'REMOVE ARCHIVED TIME SLOT' : 'REMOVE TIME SLOT',
      title: `Remove ${isArchivedBooked ? 'archived ' : ''}time slot ${startLabel}–${endLabel}?`,
      description: `This permanently removes the schedule slot on ${slot.slotDate} (${startLabel}–${endLabel}) from this event's slot list.`,
      note: isArchivedBooked
        ? `Existing historical bookings (${slot.bookedSlots} ticket${Number(slot.bookedSlots) === 1 ? '' : 's'}) and their check-in records remain safely preserved with their snapshotted date and time.`
        : 'Only unused or archived past/out-of-range time slots can be removed.',
      confirmLabel: isArchivedBooked ? 'Remove archived slot' : 'Remove slot',
      tone: 'danger',
    })
    if (!ok) return
    setError('')
    setBusy(true)
    try {
      const removed = await admin.removeTimeSlot(event.publicId || event.id, slot.id)
      if (removed) {
        setSelectedSlotIds((prev) => prev.filter((id) => id !== slot.id))
        await onChange()
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to remove this time slot.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleBulkToggleSelected(nextIsActive) {
    const targetIds = nextIsActive ? selectedEnableableIds : selectedActiveIds
    if (targetIds.length === 0) return
    setError('')
    setBusy(true)
    try {
      const { succeededIds } = await admin.updateTimeSlotsBulk(
        event.publicId || event.id,
        targetIds,
        nextIsActive,
      )
      if (succeededIds.length > 0) {
        setSelectedSlotIds([])
        await onChange()
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleBulkRemoveSelected() {
    if (selectedRemovableIds.length === 0) return
    const skippedUpcomingBooked = activeSelectedIds.length - selectedRemovableIds.length
    const count = selectedRemovableIds.length
    const notes = []
    if (selectedArchivedBookedCount > 0) {
      notes.push(
        `${selectedArchivedBookedCount} archived ${selectedArchivedBookedCount === 1 ? 'slot has' : 'slots have'} historical bookings whose registration & check-in records remain safely preserved.`,
      )
    }
    if (skippedUpcomingBooked > 0) {
      notes.push(
        `${skippedUpcomingBooked} upcoming booked ${skippedUpcomingBooked === 1 ? 'slot' : 'slots'} will be skipped (disable instead).`,
      )
    }
    const ok = await confirmAction({
      kicker: 'BULK REMOVE TIME SLOTS',
      title: `Remove ${count} selected time ${count === 1 ? 'slot' : 'slots'}?`,
      description: `This permanently removes ${count} eligible time ${count === 1 ? 'slot' : 'slots'} from this event.`,
      note: notes.length > 0
        ? notes.join(' ')
        : 'Removed slots can be recreated anytime individually or via Bulk generate.',
      confirmLabel: `Remove ${count} ${count === 1 ? 'slot' : 'slots'}`,
      tone: 'danger',
    })
    if (!ok) return
    setError('')
    setBusy(true)
    try {
      const { succeededIds } = await admin.removeTimeSlotsBulk(
        event.publicId || event.id,
        selectedRemovableIds,
      )
      if (succeededIds.length > 0) {
        const removedSet = new Set(succeededIds)
        setSelectedSlotIds((prev) => prev.filter((id) => !removedSet.has(id)))
        await onChange()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pass-management ts-section">
      <div className="pass-management-heading">
        <div>
          <span className="admin-kicker">OPTIONAL SCHEDULE</span>
          <h3>Time slots</h3>
          {slots.length > 0 && (
            <p className="ts-summary-line">
              <strong>{slots.length}</strong> {slots.length === 1 ? 'slot' : 'slots'} across{' '}
              <strong>{dateSummaries.length}</strong> {dateSummaries.length === 1 ? 'date' : 'dates'}
              {' · '}
              <span className="ts-summary-active">{activeCount} active</span>
              {disabledCount > 0 && <> · <span className="ts-summary-disabled">{disabledCount} disabled</span></>}
              {archivedCount > 0 && <> · <span className="ts-summary-archived">{archivedCount} past / archived</span></>}
              {bookedTotalCount > 0 && <> · {bookedTotalCount} booked</>}
            </p>
          )}
        </div>
        <div className="ts-header-actions">
          {slots.length > 0 && (
            <button
              type="button"
              className={`admin-secondary-button compact-button ts-collapse-toggle${isListOpen ? ' is-open' : ''}`}
              aria-expanded={isListOpen}
              onClick={() => setIsListOpen((open) => !open)}
            >
              <span>{isListOpen ? 'Hide slots' : `Show slots (${slots.length})`}</span>
              <span className="ts-chevron" aria-hidden="true">{isListOpen ? '▴' : '▾'}</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => { setError(''); setShowBulkDialog(true) }}
              disabled={admin.busy || busy}
            >
              <Icon name="layers" /> Bulk generate
            </button>
          )}
        </div>
      </div>

      {slots.length > 0 ? (
        isListOpen ? (
          <div className="ts-drawer">
            <div className="ts-filter-bar">
              {canManage && filteredSlots.length > 0 && (
                <label className="ts-select-all-label">
                  <SelectAllCheckbox
                    checked={allVisibleSelected}
                    indeterminate={someVisibleSelected}
                    disabled={admin.busy || busy}
                    onChange={toggleVisibleSelection}
                    ariaLabel="Select all visible time slots"
                  />
                  <span>Select all ({filteredSlots.length})</span>
                </label>
              )}
              <div className="ts-filter-controls">
                {dateSummaries.length > 1 && (
                  <select
                    className="admin-filter-select"
                    aria-label="Filter time slots by date"
                    value={effectiveDateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                  >
                    <option value="all">All dates ({dateSummaries.length})</option>
                    {dateSummaries.map((d) => (
                      <option key={d.date} value={d.date}>
                        {formatSlotDayLabel(d.date)} ({d.count}{d.outOfRange === d.count ? ' · outside dates' : ''})
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className="admin-filter-select"
                  aria-label="Filter time slots by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">All statuses ({slots.length})</option>
                  <option value="active">Active ({activeCount})</option>
                  <option value="disabled">Disabled ({disabledCount})</option>
                  {archivedCount > 0 && (
                    <option value="archived">Past / Archived ({archivedCount})</option>
                  )}
                  <option value="booked">With bookings ({bookedTotalCount})</option>
                  <option value="unbooked">Unbooked ({slots.length - bookedTotalCount})</option>
                </select>
                {groupedByDate.length > 1 && (
                  <button
                    type="button"
                    className="admin-secondary-button compact-button ts-expand-all-btn"
                    onClick={toggleAllDaysCollapse}
                  >
                    {allDaysExpanded ? 'Collapse all days' : 'Expand all days'}
                  </button>
                )}
                {(effectiveDateFilter !== 'all' || statusFilter !== 'all') && (
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={() => { setDateFilter('all'); setStatusFilter('all') }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {canManage && activeSelectedIds.length > 0 && (
              <div className="ts-bulk-bar" role="region" aria-label="Bulk time slot actions">
                <div className="ts-bulk-bar-info">
                  <strong>{activeSelectedIds.length} {activeSelectedIds.length === 1 ? 'slot' : 'slots'} selected</strong>
                  <button
                    type="button"
                    className="admin-bulk-link"
                    onClick={() => setSelectedSlotIds([])}
                    disabled={admin.busy || busy}
                  >
                    Clear
                  </button>
                </div>
                <div className="ts-bulk-bar-actions">
                  {selectedEnableableIds.length > 0 && (
                    <button
                      type="button"
                      className="admin-secondary-button compact-button trash-restore-button"
                      onClick={() => handleBulkToggleSelected(true)}
                      disabled={admin.busy || busy}
                    >
                      Enable ({selectedEnableableIds.length})
                    </button>
                  )}
                  {selectedActiveIds.length > 0 && (
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => handleBulkToggleSelected(false)}
                      disabled={admin.busy || busy}
                    >
                      Disable ({selectedActiveIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="admin-secondary-button compact-button registration-delete-button"
                    onClick={handleBulkRemoveSelected}
                    disabled={admin.busy || busy || selectedRemovableIds.length === 0}
                    title={selectedRemovableIds.length === 0
                      ? 'Selected slots have bookings and can only be disabled'
                      : `Remove ${selectedRemovableIds.length} unbooked slot(s)`}
                  >
                    <Icon name="trash" /> Remove ({selectedRemovableIds.length})
                  </button>
                </div>
              </div>
            )}

            {groupedByDate.length > 0 ? (
              <div className="ts-day-groups">
                {groupedByDate.map((group) => {
                  const isDayCollapsed = isGroupCollapsed(group.date)
                  const daySlotIds = group.slots.map((s) => s.id)
                  const daySelectedCount = daySlotIds.filter((id) => selectedSet.has(id)).length
                  const allDaySelected = daySlotIds.length > 0 && daySelectedCount === daySlotIds.length
                  const someDaySelected = daySelectedCount > 0 && !allDaySelected
                  return (
                    <div
                      className={`ts-day-group${!isDayCollapsed ? ' is-open' : ''}${group.allArchived ? ' is-archived' : ''}`}
                      key={group.date}
                    >
                      <div className="ts-day-group-head">
                        {canManage && (
                          <SelectAllCheckbox
                            checked={allDaySelected}
                            indeterminate={someDaySelected}
                            disabled={admin.busy || busy}
                            onChange={() => toggleDaySelection(daySlotIds, allDaySelected)}
                            ariaLabel={`Select all slots on ${group.label}`}
                          />
                        )}
                        <button
                          type="button"
                          className="ts-day-group-toggle"
                          aria-expanded={!isDayCollapsed}
                          onClick={() => toggleDayCollapse(group.date)}
                        >
                          <span className="ts-day-group-title">
                            <strong>{group.label}</strong>
                            <span className="ts-day-badges">
                              <span className="ts-day-pill">
                                {group.slots.length} {group.slots.length === 1 ? 'slot' : 'slots'}
                              </span>
                              {group.activeCount > 0 && (
                                <span className="ts-day-pill is-active">{group.activeCount} active</span>
                              )}
                              {group.disabledCount > 0 && (
                                <span className="ts-day-pill is-disabled">{group.disabledCount} disabled</span>
                              )}
                              {group.bookedCount > 0 && (
                                <span className="ts-day-pill is-booked">{group.bookedCount} booked</span>
                              )}
                              {group.allOutOfRange ? (
                                <span className="ts-day-pill is-archived">Outside event dates</span>
                              ) : group.allEnded ? (
                                <span className="ts-day-pill is-archived">Ended</span>
                              ) : null}
                            </span>
                          </span>
                          <span className="ts-day-chevron-btn" aria-hidden="true">
                            {isDayCollapsed ? '▾' : '▴'}
                          </span>
                        </button>
                      </div>

                      {!isDayCollapsed && (
                        <div className="ts-day-slot-list">
                          {group.allOutOfRange && (
                            <p className="ts-day-archive-note">
                              Archived slot{group.slots.length === 1 ? '' : 's'} from a previous schedule outside the current event dates ({eventStartDate} to {eventEndDate}). Cannot be re-enabled, and can be safely removed without losing historical ticket records.
                            </p>
                          )}
                          {group.slots.map((slot) => {
                            const isSelected = selectedSet.has(slot.id)
                            const hasBookings = Number(slot.bookedSlots) > 0
                            const statusLabel = slot.isOutOfRange
                              ? 'Outside dates'
                              : slot.isEnded
                                ? 'Ended'
                                : slot.isActive
                                  ? 'Active'
                                  : 'Disabled'
                            const statusClass = slot.isArchived
                              ? 'is-archived'
                              : slot.isActive
                                ? 'is-active'
                                : 'is-paused'
                            const toggleDisabledReason = !slot.isActive && !slot.canEnable
                              ? (slot.isOutOfRange
                                ? 'Outside current event dates — cannot be re-enabled'
                                : 'This time slot has already ended')
                              : ''

                            return (
                              <div
                                className={`ts-slot-row${!slot.isActive ? ' is-disabled' : ''}${slot.isArchived ? ' is-archived' : ''}${isSelected ? ' is-selected' : ''}`}
                                key={slot.id}
                              >
                                <div className="ts-slot-row-left">
                                  {canManage && (
                                    <input
                                      type="checkbox"
                                      className="admin-table-checkbox"
                                      checked={isSelected}
                                      disabled={admin.busy || busy}
                                      onChange={() => toggleOneSlot(slot.id)}
                                      aria-label={`Select time slot ${slot.startHHMM} to ${slot.endHHMM} on ${slot.slotDate}`}
                                    />
                                  )}
                                  <div className="ts-slot-meta">
                                    <div className="ts-slot-time-line">
                                      <strong>
                                        {slot.startHHMM} – {slot.endHHMM}
                                      </strong>
                                      <span className={`pass-status-pill ${statusClass}`}>
                                        {statusLabel}
                                      </span>
                                    </div>
                                    <span className={hasBookings ? 'ts-slot-booked-note' : undefined}>
                                      {slot.bookedSlots} / {slot.capacity} held or booked across passes
                                    </span>
                                  </div>
                                </div>

                                {canManage && (
                                  <div className="managed-pass-actions ts-slot-actions">
                                    <button
                                      type="button"
                                      className="admin-secondary-button compact-button"
                                      onClick={() => { setError(''); setEditingSlot(slot) }}
                                      disabled={admin.busy || busy || hasBookings || slot.isArchived}
                                      title={hasBookings
                                        ? 'Slots with bookings cannot be edited'
                                        : slot.isArchived
                                          ? 'Past or out-of-range slots cannot be edited'
                                          : 'Edit time slot'}
                                      aria-label={`Edit time slot on ${slot.slotDate}`}
                                    >
                                      <Icon name="edit" /> Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="admin-secondary-button compact-button"
                                      onClick={() => toggleSlot(slot)}
                                      disabled={admin.busy || busy || (!slot.isActive && !slot.canEnable)}
                                      title={toggleDisabledReason || (slot.isActive ? 'Disable this time slot' : 'Enable this time slot')}
                                    >
                                      {slot.isActive ? 'Disable' : 'Enable'}
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-button small-icon-button danger-icon"
                                      onClick={() => removeSlot(slot)}
                                      disabled={admin.busy || busy || (hasBookings && !slot.isArchived)}
                                      title={hasBookings && !slot.isArchived
                                        ? 'Upcoming slots with bookings can only be disabled'
                                        : hasBookings && slot.isArchived
                                          ? 'Remove archived slot (historical bookings remain preserved)'
                                          : 'Remove time slot'}
                                      aria-label={`Remove time slot on ${slot.slotDate}`}
                                    >
                                      <Icon name="trash" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="admin-muted ts-empty-filter">
                No time slots match the selected date or status filter.
              </p>
            )}
          </div>
        ) : (
          <div className="ts-collapsed-bar">
            <span>
              <strong>{slots.length}</strong> configured {slots.length === 1 ? 'time slot is' : 'time slots are'} hidden to keep this page compact.
            </span>
            <button
              type="button"
              className="admin-link-button"
              onClick={() => setIsListOpen(true)}
            >
              Show &amp; manage slots ▾
            </button>
          </div>
        )
      ) : (
        <p className="admin-muted">No time slots configured yet. Add a single slot below or use Bulk generate.</p>
      )}

      {readOnly ? (
        <p className="admin-muted">This event has ended. Time slots are archived in read-only mode.</p>
      ) : admin.canUseTimeSlots ? (
        <form className="admin-form ts-add-single-form" onSubmit={handleSubmit}>
          <div className="ts-add-single-head">
            <span className="admin-kicker">ADD SINGLE SLOT</span>
          </div>
          <div className="admin-form-grid ts-single-slot-grid">
            <label>Date<DateTimePicker type="date" name="slotDate" label="Time slot date" min={minSlotDate} max={eventEndDate} today={nowParts.date} value={slotDate} onChange={handleSlotDateChange} placeholder="Select date" required /></label>
            <label>Starts<DateTimePicker type="time" name="startTime" label="Time slot starts" min={slotDate === eventStartDate ? eventStartTime : undefined} max={slotDate === eventEndDate ? eventEndTime : undefined} value={startTime} onChange={handleSlotStartChange} placeholder="Select start time" required /></label>
            <label>Ends<DateTimePicker type="time" name="endTime" label="Time slot ends" min={minEndTime} max={slotDate === eventEndDate ? eventEndTime : undefined} value={endTime} onChange={handleSlotEndChange} initialFocusValue={startTime || undefined} placeholder="Select end time" required /></label>
          </div>
          <p className="admin-muted">Each time slot uses the capacity configured on each pass. Availability is tracked separately for every pass, date, and time.</p>
          {error && <p className="admin-form-error" role="alert">{error}</p>}
          <div className="admin-form-actions ts-add-single-actions">
            {(slotDate || startTime || endTime) && (
              <button
                type="button"
                className="admin-secondary-button"
                disabled={busy || admin.busy}
                onClick={() => { setSlotDate(''); setStartTime(''); setEndTime(''); setError('') }}
              >
                Cancel
              </button>
            )}
            <button
              className="admin-primary-button"
              disabled={busy || admin.busy || !slotDate || !startTime || !endTime}
            >
              {busy || admin.busy ? 'Saving…' : 'Add time slot'} <Icon name="arrow" />
            </button>
          </div>
        </form>
      ) : (
        <p className="admin-muted">Time-slot management is restricted by your Super Admin permissions.</p>
      )}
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
      {showBulkDialog && (
        <BulkTimeSlotDialog
          event={event}
          admin={admin}
          onClose={() => setShowBulkDialog(false)}
          onSaved={async () => {
            setShowBulkDialog(false)
            setIsListOpen(true)
            setOpenDates(null)
            await onChange()
          }}
        />
      )}
    </section>
  )
}

function PassDialog({ eventId, pass, admin, onClose, onSaved, onSaveLocal }) {
  const isEditing = Boolean(pass?.id || pass?.localId)
  const minTotalSlots = Math.max(1, Number(pass?.soldSlots || 0))
  const initialName = sanitizeName(pass?.name || '')
  const initialDescription = pass?.description || ''
  const initialPrice = String(pass?.price ?? 0)
  const initialTotalSlots = String(pass?.totalSlots ?? 100)

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription)
  const [price, setPrice] = useState(initialPrice)
  const [totalSlots, setTotalSlots] = useState(initialTotalSlots)
  const [error, setError] = useState('')

  const trimmedName = sanitizeName(name).trim()
  const parsedPrice = Number(price)
  const parsedSlots = Number(totalSlots)
  const isValid = Boolean(
    trimmedName
    && price !== ''
    && Number.isFinite(parsedPrice)
    && parsedPrice >= 0
    && totalSlots !== ''
    && Number.isInteger(parsedSlots)
    && parsedSlots >= minTotalSlots,
  )
  const hasChanges = !isEditing || (
    trimmedName !== initialName.trim()
    || description.trim() !== initialDescription.trim()
    || Number(price) !== Number(initialPrice)
    || Number(totalSlots) !== Number(initialTotalSlots)
  )

  async function handleSubmit(event) {
    event.preventDefault()
    if (!isValid || (isEditing && !hasChanges)) return
    setError('')
    const payload = {
      name: trimmedName,
      description: description.trim(),
      price: parsedPrice,
      totalSlots: parsedSlots,
    }
    if (typeof onSaveLocal === 'function') {
      onSaveLocal(payload)
      return
    }
    const result = await admin.savePass(eventId, pass?.publicId || pass?.id, payload)
    if (result) await onSaved()
    else setError(admin.getLastError() || admin.error || 'Unable to save pass.')
  }

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget && !admin.busy) onClose()
      }}
    >
      <section className="admin-dialog pass-editor" role="dialog" aria-modal="true" aria-labelledby="pass-editor-title">
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">EVENT PASS</span>
            <h2 id="pass-editor-title">{isEditing ? 'Edit pass' : 'Add a pass'}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={admin.busy} aria-label="Close pass editor"><Icon name="close" /></button>
        </div>
        <form className="admin-form" onSubmit={handleSubmit}>
          <label>
            Pass name
            <NameInput name="name" value={name} onChange={(e) => { setName(e.target.value); setError('') }} required />
          </label>
          <label>
            Description
            <input name="description" value={description} onChange={(e) => { setDescription(e.target.value); setError('') }} />
          </label>
          <div className="admin-form-grid">
            <label>
              Price (INR)
              <input name="price" type="number" min="0" step="0.01" value={price} onChange={(e) => { setPrice(e.target.value); setError('') }} required />
            </label>
            <label>
              Total slots
              <input name="totalSlots" type="number" min={minTotalSlots} step="1" value={totalSlots} onChange={(e) => { setTotalSlots(e.target.value); setError('') }} required />
            </label>
          </div>
          {error && <p className="admin-form-error" role="alert">{error}</p>}
          <div className="admin-form-actions">
            <button type="button" className="admin-secondary-button" onClick={onClose} disabled={admin.busy}>Cancel</button>
            <button
              className="admin-primary-button"
              disabled={admin.busy || !isValid || (isEditing && !hasChanges)}
              title={isEditing && !hasChanges ? 'Make a change before saving' : undefined}
            >
              {admin.busy ? 'Saving…' : isEditing ? 'Save changes' : 'Add pass'} <Icon name="arrow" />
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function AdminPanel({ visitor }) {
  const admin = useAdminController(visitor.token, visitor.role, visitor.permissions)
  const [eventSearch, setEventSearch] = useState('')
  const [eventStatusFilter, setEventStatusFilter] = useState('all')
  const [eventOrganizerFilter, setEventOrganizerFilter] = useState('all')
  const browserTimeZone = getBrowserTimeZone()
  const todayDateKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [registrationSearch, setRegistrationSearch] = useState('')
  const [registrationEventFilter, setRegistrationEventFilter] = useState('all')
  const [registrationOrganizerFilter, setRegistrationOrganizerFilter] = useState('all')
  const [registrationStatusFilter, setRegistrationStatusFilter] = useState('all')
  const [registrationCheckInFilter, setRegistrationCheckInFilter] = useState('all')
  const [registrationDateMode, setRegistrationDateMode] = useState('all')
  const [registrationSpecificDate, setRegistrationSpecificDate] = useState(todayDateKey)
  const [eventPage, setEventPage] = useState(1)
  const [registrationPage, setRegistrationPage] = useState(1)
  const [eventSort, setEventSort] = useState(EMPTY_SORT)
  const [overviewEventSort, setOverviewEventSort] = useState(EMPTY_SORT)
  const [registrationSort, setRegistrationSort] = useState(EMPTY_SORT)
  const [overviewRegistrationSort, setOverviewRegistrationSort] = useState(EMPTY_SORT)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [showQuotaBreakdown, setShowQuotaBreakdown] = useState(false)
  const [showQuotaRequest, setShowQuotaRequest] = useState(false)
  const eventSortAccessors = useMemo(() => ({
    event: (event) => event.name || '',
    organizer: (event) => event.organizer?.name || event.organizer?.email || '',
    location: (event) => event.location || '',
    date: (event) => toTimestamp(event.startDate),
    state: (event) => getEventStateMeta(event).label || '',
  }), [])
  const registrationSortAccessors = useMemo(() => ({
    attendee: (registration) => registration.attendeeName || registration.email || '',
    eventPass: (registration) => `${registrationEventName(registration)} ${registrationPassName(registration)}`,
    registered: (registration) => toTimestamp(registration.createdAt),
    visitDate: (registration) => toTimestamp(registration.selectedDate),
    people: (registration) => Number(registration.quantity ?? 1),
    amount: (registration) => Number(registration.amount ?? 0),
    status: (registration) => registration.status || '',
  }), [])
  const sortedEvents = useMemo(
    () => [...admin.events].sort(compareEventsByBookingState),
    [admin.events],
  )
  const overviewEvents = useMemo(
    () => sortItems(sortedEvents.slice(0, 5), overviewEventSort, eventSortAccessors),
    [sortedEvents, overviewEventSort, eventSortAccessors],
  )
  const organizerFilterOptions = useMemo(() => {
    if (!admin.isSuperAdmin) return []
    const map = new Map()
    for (const org of admin.organizers || []) {
      if (org?.id != null) {
        map.set(String(org.id), org.name || org.email || `Organizer #${org.id}`)
      }
    }
    for (const evt of admin.events || []) {
      if (evt?.organizerId != null && !map.has(String(evt.organizerId))) {
        map.set(
          String(evt.organizerId),
          evt.organizer?.name || evt.organizer?.email || `Account #${evt.organizerId}`,
        )
      }
    }
    for (const reg of admin.registrations || []) {
      if (reg?.organizerId != null && !map.has(String(reg.organizerId))) {
        map.set(
          String(reg.organizerId),
          reg.organizerName || `Account #${reg.organizerId}`,
        )
      }
    }
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [admin.isSuperAdmin, admin.organizers, admin.events, admin.registrations])

  const filteredEvents = useMemo(() => {
    const query = eventSearch.trim().toLowerCase()
    const matched = sortedEvents.filter((event) => {
      if (admin.isSuperAdmin && eventOrganizerFilter !== 'all') {
        if (String(event.organizerId ?? '') !== String(eventOrganizerFilter)) return false
      }
      if (eventStatusFilter !== 'all') {
        const meta = getEventStateMeta(event)
        if (meta.bookingState !== eventStatusFilter) return false
      }
      if (query) {
        const haystack = `${event.publicId || ''} ${event.name} ${event.location || ''} ${event.description || ''} ${event.organizer?.name || ''} ${event.organizer?.email || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
    return sortItems(matched, eventSort, eventSortAccessors)
  }, [sortedEvents, admin.isSuperAdmin, eventOrganizerFilter, eventSearch, eventStatusFilter, eventSort, eventSortAccessors])
  const hasEventFilters = Boolean(
    eventSearch.trim()
    || eventStatusFilter !== 'all'
    || (admin.isSuperAdmin && eventOrganizerFilter !== 'all'),
  )
  function clearEventFilters() {
    setEventSearch('')
    setEventStatusFilter('all')
    setEventOrganizerFilter('all')
    setEventPage(1)
  }
  const sortedRegistrations = useMemo(() => [...admin.registrations].sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)), [admin.registrations])
  const overviewRegistrations = useMemo(
    () => sortItems(sortedRegistrations.slice(0, 5), overviewRegistrationSort, registrationSortAccessors),
    [sortedRegistrations, overviewRegistrationSort, registrationSortAccessors],
  )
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
    const matched = sortedRegistrations.filter((registration) => {
      if (
        admin.isSuperAdmin
        && !admin.eventId
        && registrationOrganizerFilter !== 'all'
        && String(registration.organizerId ?? '') !== String(registrationOrganizerFilter)
      ) {
        return false
      }
      if (!admin.eventId && registrationEventFilter !== 'all' && registrationEventName(registration) !== registrationEventFilter) {
        return false
      }
      if (
        registrationStatusFilter !== 'all'
        && String(registration.status || '').toLowerCase() !== registrationStatusFilter
      ) {
        return false
      }
      if (registrationCheckInFilter !== 'all') {
        const regQty = Math.max(1, Number(registration.quantity ?? 1))
        const regCheckedIn = Math.min(
          regQty,
          Math.max(0, Number(registration.checkedInCount ?? (registration.isCheckedIn ? regQty : 0))),
        )
        if (registrationCheckInFilter === 'checked_in' && regCheckedIn < regQty) {
          return false
        }
        if (
          registrationCheckInFilter === 'partial_checked_in'
          && (regCheckedIn <= 0 || regCheckedIn >= regQty)
        ) {
          return false
        }
        if (
          registrationCheckInFilter === 'not_checked_in'
          && (regCheckedIn > 0 || String(registration.status || '').toLowerCase() !== 'confirmed')
        ) {
          return false
        }
      }
      if (registrationDateMode === 'today' || (registrationDateMode === 'date' && registrationSpecificDate)) {
        const targetDate = registrationDateMode === 'today' ? todayDateKey : registrationSpecificDate
        const visitDateKey = String(registration.selectedDate || '').slice(0, 10)
        if (visitDateKey !== targetDate) return false
      }
      if (query) {
        const haystack = `${registration.publicId || ''} ${registration.attendeeName || ''} ${registration.email || ''} ${registration.phone || ''} ${registrationEventName(registration)} ${registration.organizerName || ''} ${registration.event?.publicId || ''} ${registrationPassName(registration)} ${registration.pass?.publicId || ''} ${registration.id || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
    return sortItems(matched, registrationSort, registrationSortAccessors)
  }, [
    sortedRegistrations,
    admin.isSuperAdmin,
    admin.eventId,
    registrationSearch,
    registrationOrganizerFilter,
    registrationEventFilter,
    registrationStatusFilter,
    registrationCheckInFilter,
    registrationDateMode,
    registrationSpecificDate,
    todayDateKey,
    registrationSort,
    registrationSortAccessors,
  ])
  const hasRegistrationFilters = Boolean(
    registrationSearch.trim()
    || (admin.isSuperAdmin && !admin.eventId && registrationOrganizerFilter !== 'all')
    || (!admin.eventId && registrationEventFilter !== 'all')
    || registrationStatusFilter !== 'all'
    || registrationCheckInFilter !== 'all'
    || registrationDateMode !== 'all',
  )
  function clearRegistrationFilters() {
    setRegistrationSearch('')
    setRegistrationOrganizerFilter('all')
    setRegistrationEventFilter('all')
    setRegistrationStatusFilter('all')
    setRegistrationCheckInFilter('all')
    setRegistrationDateMode('all')
    setRegistrationSpecificDate(todayDateKey)
    setRegistrationPage(1)
  }

  const eventRegsAnalytics = useMemo(() => {
    if (!admin.eventId) return null
    let confirmed = 0
    let pending = 0
    let cancelled = 0
    let revenue = 0
    let expectedAttendees = 0
    let checkedInAttendees = 0
    for (const reg of admin.registrations) {
      const qty = Math.max(1, Number(reg.quantity ?? 1))
      if (reg.status === 'confirmed') {
        confirmed += 1
        revenue += Number(reg.amount ?? 0)
        expectedAttendees += qty
        const regCheckedIn = Math.min(
          qty,
          Math.max(0, Number(reg.checkedInCount ?? (reg.isCheckedIn ? qty : 0))),
        )
        checkedInAttendees += regCheckedIn
      } else if (reg.status === 'pending') {
        pending += 1
      } else if (reg.status === 'cancelled') {
        cancelled += 1
      }
    }
    return { confirmed, pending, cancelled, revenue, expectedAttendees, checkedInAttendees }
  }, [admin.eventId, admin.registrations])
  function handleEventSort(key) {
    setEventSort((prev) => nextSortState(prev, key))
    setEventPage(1)
  }

  function handleOverviewEventSort(key) {
    setOverviewEventSort((prev) => nextSortState(prev, key))
  }

  function handleRegistrationSort(key) {
    setRegistrationSort((prev) => nextSortState(prev, key))
    setRegistrationPage(1)
  }

  function handleOverviewRegistrationSort(key) {
    setOverviewRegistrationSort((prev) => nextSortState(prev, key))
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
    await admin.quickUpdateEventBooking(event.publicId || event.id, action.patch, action.message)
  }

  async function handlePublishDraft(draft) {
    if (!draft?.id) return
    await admin.quickUpdateEventBooking(
      draft.publicId || draft.id,
      { isPublished: true },
      `“${draft.name}” approved and published to the visitor portal.`,
    )
  }

  async function handleDuplicateEvent(event) {
    if (!event?.id || !admin.canCreateEvents || admin.isQuotaReached) return
    const cloned = await admin.duplicateEvent(event.publicId || event.id)
    if (cloned?.id) {
      admin.openManageEvent(cloned)
    }
  }

  function backToRegistrations() {
    admin.backToRegistrations()
  }

  return (
    <AdminConfirmProvider>
    <div className="admin-shell">
      {mobileNavOpen && (
        <div
          className="admin-sidebar-overlay"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`admin-sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="admin-sidebar-top">
          <a className="admin-brand" href={admin.isGateStaff ? '/admin/scanner' : '/admin'}><span className="admin-brand-mark">g</span><span>gather<span>.</span><small>{admin.isSuperAdmin ? 'SUPER ADMIN' : admin.isGateStaff ? 'GATE STAFF' : 'ORGANIZER'}</small></span></a>
          <button
            type="button"
            className="admin-sidebar-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="admin-sidebar-scroll">
          {(() => {
            const approvalsBadge = admin.platformOverview?.approvalsSummary?.totalPendingApprovals
              ?? admin.approvals?.summary?.totalPendingApprovals
              ?? 0
            const supportAttentionBadge = admin.supportSummary?.needsAttentionCount ?? 0
            const supportOpenFallback = admin.supportSummary?.open ?? 0
            const organizersBadge = admin.organizers.length || admin.platformOverview?.accounts?.organizers || 0
            const usersBadge = admin.users.length || admin.platformOverview?.accounts?.total || 0
            const auditBadge = admin.platformOverview?.auditLogCount ?? admin.auditLogsMeta?.total ?? 0

            const sidebarGroups = admin.isSuperAdmin
              ? [
                  {
                    id: 'platform',
                    label: 'PLATFORM',
                    items: [
                      { section: 'overview', label: 'Overview', icon: 'overview' },
                      { section: 'events', label: 'Events', icon: 'events', badge: admin.events.length },
                      { section: 'registrations', label: 'Registrations', icon: 'registrations' },
                    ],
                  },
                  {
                    id: 'operations',
                    label: 'OPERATIONS',
                    items: [
                      {
                        section: 'approvals',
                        label: 'Approvals',
                        icon: 'approvals',
                        badge: approvalsBadge > 0 ? approvalsBadge : null,
                        alert: approvalsBadge > 0,
                      },
                      {
                        section: 'support',
                        label: 'Support Desk',
                        icon: 'support',
                        badge: supportAttentionBadge > 0 ? supportAttentionBadge : null,
                        alert: supportAttentionBadge > 0,
                      },
                    ],
                  },
                  {
                    id: 'administration',
                    label: 'ADMINISTRATION',
                    items: [
                      { section: 'organizers', label: 'Organizers', icon: 'shield', badge: organizersBadge > 0 ? organizersBadge : null },
                      { section: 'users', label: 'Users', icon: 'users', badge: usersBadge > 0 ? usersBadge : null },
                      { section: 'audit-logs', label: 'Audit Log', icon: 'audit', badge: auditBadge > 0 ? auditBadge : null },
                      { section: 'trash', label: 'Trash', icon: 'trash', badge: admin.trashCount > 0 ? admin.trashCount : null, visible: admin.canSeeTrash },
                      { section: 'settings', label: 'Settings', icon: 'settings' },
                    ],
                  },
                ]
              : admin.isGateStaff
                ? [
                    {
                      id: 'gate-checkin',
                      label: 'GATE CHECK-IN',
                      items: [
                        { section: 'scanner', label: 'Scan QR', icon: 'qr', visible: admin.canScanQr },
                        {
                          section: 'scan-history',
                          label: 'Scan History',
                          icon: 'history',
                          badge: admin.totalScanCount?.totalScanCount != null ? admin.totalScanCount.totalScanCount : null,
                          visible: admin.canViewScanHistory,
                        },
                      ],
                    },
                    {
                      id: 'help',
                      label: 'HELP',
                      items: [
                        {
                          section: 'support',
                          label: 'Support',
                          icon: 'support',
                          badge: supportAttentionBadge > 0 ? supportAttentionBadge : supportOpenFallback > 0 ? supportOpenFallback : null,
                          alert: supportAttentionBadge > 0,
                        },
                      ],
                    },
                  ]
                : [
                    {
                      id: 'workspace',
                      label: 'WORKSPACE',
                      items: [
                        { section: 'overview', label: 'Overview', icon: 'overview' },
                        { section: 'events', label: 'Events', icon: 'events', badge: admin.events.length },
                        {
                          section: 'highlights',
                          label: 'Sponsors & Guests',
                          icon: 'sparkles',
                          badge: admin.highlightsEnabledEvents.length,
                          visible: admin.canManageHighlights,
                        },
                        { section: 'registrations', label: 'Registrations', icon: 'registrations' },
                      ],
                    },
                    {
                      id: 'gate-operations',
                      label: 'GATE OPERATIONS',
                      items: [
                        { section: 'scanner', label: 'Scan QR', icon: 'qr', visible: admin.canScanQr },
                        {
                          section: 'scan-history',
                          label: 'Scan History',
                          icon: 'history',
                          badge: admin.totalScanCount?.totalScanCount != null ? admin.totalScanCount.totalScanCount : null,
                          visible: admin.canViewScanHistory,
                        },
                        {
                          section: 'gate-staff',
                          label: 'Gate Staff',
                          icon: 'badge',
                          badge: admin.gateStaff.length > 0 ? admin.gateStaff.length : null,
                          visible: admin.canManageGateStaff,
                        },
                      ],
                    },
                    {
                      id: 'support-archive',
                      label: 'SUPPORT & ARCHIVE',
                      items: [
                        {
                          section: 'support',
                          label: 'Support',
                          icon: 'support',
                          badge: supportAttentionBadge > 0 ? supportAttentionBadge : supportOpenFallback > 0 ? supportOpenFallback : null,
                          alert: supportAttentionBadge > 0,
                        },
                        {
                          section: 'trash',
                          label: 'Trash',
                          icon: 'trash',
                          badge: admin.trashCount > 0 ? admin.trashCount : null,
                          visible: admin.canSeeTrash,
                        },
                      ],
                    },
                  ]

            const visibleGroups = sidebarGroups
              .map((group) => ({
                ...group,
                items: group.items.filter((item) => item.visible !== false),
              }))
              .filter((group) => group.items.length > 0)

            return visibleGroups.map((group, groupIndex) => (
              <div key={group.id} className="sidebar-nav-group">
                <div className={`sidebar-section-label${groupIndex > 0 ? ' sidebar-section-divider' : ''}`}>
                  {group.label}
                </div>
                <nav className="admin-nav" aria-label={group.label}>
                  {group.items.map((item) => (
                    <button
                      key={item.section}
                      type="button"
                      className={admin.section === item.section ? 'admin-nav-active' : ''}
                      onClick={() => changeSection(item.section)}
                    >
                      <Icon name={item.icon} />
                      <span>{item.label}</span>
                      {item.badge != null && (
                        <b className={item.alert ? 'sidebar-badge-alert' : ''}>{item.badge}</b>
                      )}
                    </button>
                  ))}
                </nav>
              </div>
            ))
          })()}
        </div>
        <div className="sidebar-bottom"><div className="admin-user-chip"><span className="admin-user-avatar">{visitor.email?.[0]?.toUpperCase() || 'A'}</span><span><strong>{visitor.email || getRoleLabel(visitor.role)}</strong><small>{getRoleLabel(visitor.role)}</small></span></div><button className="admin-view-as-visitor" onClick={visitor.viewAsVisitor}><Icon name="eye" /> View as visitor</button><button className="admin-signout" onClick={visitor.signOut}>Sign out <Icon name="arrow" /></button></div>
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
        )}        <div><span className="admin-breadcrumb">{admin.isSuperAdmin ? (['approvals', 'support'].includes(admin.section) ? 'Operations' : ['organizers', 'users', 'audit-logs', 'trash', 'settings'].includes(admin.section) ? 'Administration' : 'Platform') : admin.isGateStaff ? (admin.section === 'support' ? 'Help' : 'Gate Check-In') : (['scanner', 'scan-history', 'gate-staff'].includes(admin.section) ? 'Gate Operations' : ['support', 'trash'].includes(admin.section) ? 'Support & Archive' : 'Workspace')}</span><span className="breadcrumb-divider">/</span><strong>{admin.registrationId ? `Registration ${formatEntityRef(null, admin.registrationId)}` : admin.supportTicketId ? `Ticket ${formatEntityRef(null, admin.supportTicketId)}` : admin.eventEditorMode === 'new' ? 'New event' : admin.eventEditorMode === 'manage' ? `Manage ${formatEntityRef(null, admin.managedEventId, 'event #')}` : admin.section === 'overview' ? 'Overview' : admin.section === 'events' ? 'Events' : admin.section === 'highlights' ? 'Sponsors & Guests' : admin.section === 'trash' ? 'Trash' : admin.section === 'scanner' ? 'Scan QR' : admin.section === 'scan-history' ? 'Scan History' : admin.section === 'gate-staff' ? 'Gate Staff' : admin.section === 'support' ? (admin.isSuperAdmin ? 'Support Desk' : 'Support') : admin.section === 'approvals' ? 'Approvals' : admin.section === 'organizers' ? 'Organizers' : admin.section === 'users' ? 'Users' : admin.section === 'audit-logs' ? 'Audit Log' : admin.section === 'settings' ? 'Platform Settings' : 'Registrations'}</strong></div><button className="admin-refresh" onClick={() => admin.refresh()} disabled={admin.loading}><Icon name="refresh" /> <span>{admin.loading ? 'Refreshing' : 'Refresh data'}</span></button></header>
        <div className="admin-content">
          {admin.error && <div className="admin-alert" role="alert"><span>{admin.error}</span><button onClick={() => admin.refresh()}>Retry</button></div>}
          {admin.section === 'overview' && <>
            <div className="admin-page-title">
              <div>
                <span className="admin-kicker">{admin.isSuperAdmin ? 'SUPER ADMIN · PLATFORM CONTROL' : 'ORGANIZER OPERATIONS'}</span>
                <div className="admin-title-with-badge">
                  <h1>Overview</h1>
                  {admin.isOrganizer && admin.maxActiveEvents !== null && (
                    <span
                      className={`organizer-quota-pill${admin.isQuotaReached ? ' is-full' : admin.isPublishedQuotaReached ? ' is-warn' : ''}`}
                    >
                      Quota: {admin.activeQuotaUsed}/{admin.maxActiveEvents} published
                      {admin.draftQuotaUsed > 0 ? ` · ${admin.draftQuotaUsed} draft` : ' (+1 draft)'}
                    </span>
                  )}
                </div>
                <p>{admin.isSuperAdmin ? 'Unified view of platform accounts, approvals, database health, events, and revenue.' : 'Revenue, attendance, setup alerts, and quick actions across your events.'}</p>
              </div>
              {admin.canCreateEvents && (
                <button
                  className="admin-primary-button"
                  onClick={createNewEvent}
                  disabled={admin.isQuotaReached}
                  title={admin.isQuotaReached
                    ? `Event quota reached (${admin.maxActiveEvents} published + 1 draft)`
                    : admin.isPublishedQuotaReached
                      ? 'Published quota full — create using your +1 extra Draft slot'
                      : 'Create a new event'}
                >
                  <Icon name="plus" /> {admin.isPublishedQuotaReached && admin.canCreateExtraDraft ? 'New draft' : 'New event'}
                </button>
              )}
            </div>
            {admin.isSuperAdmin ? (
              <SuperAdminDashboardBlock
                admin={admin}
                summary={summary}
                onNavigate={changeSection}
                onManageEvent={editEvent}
                onPublishDraft={handlePublishDraft}
              />
            ) : (
              <OrganizerOverviewBlock
                admin={admin}
                summary={summary}
                onNavigate={changeSection}
                onCreateEvent={createNewEvent}
                onManageEvent={editEvent}
                onExportAttendees={() => downloadRegistrationsCsv(sortedRegistrations, { includeOrganizer: false })}
                onOpenQuotaModal={() => setShowQuotaBreakdown(true)}
                onRequestQuota={() => setShowQuotaRequest(true)}
              />
            )}
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">YOUR CALENDAR</span><h2>Recent events</h2></div><button className="admin-link-button" onClick={() => changeSection('events')}>View all <Icon name="arrow" /></button></div>
              <EventTable
                events={overviewEvents}
                allEvents={overviewEvents}
                onEdit={editEvent}
                onView={viewEventRegistrations}
                onQuickToggle={handleQuickBookingToggle}
                onDuplicate={admin.canCreateEvents ? handleDuplicateEvent : null}
                duplicateDisabled={admin.isQuotaReached}
                publishQuotaDisabled={admin.isPublishedQuotaReached}
                quotaLimit={admin.maxActiveEvents}
                onBulkDelete={admin.canDeleteRecords ? admin.removeEvents : null}
                showOrganizer={admin.isSuperAdmin}
                canPublish={admin.canPublishEvents}
                sortState={overviewEventSort}
                onSort={handleOverviewEventSort}
                busy={admin.busy}
              />
            </section>
            <section className="admin-panel-section recent-registrations">
              <div className="admin-section-heading"><div><span className="admin-kicker">ATTENDEE ACTIVITY</span><h2>Latest registrations</h2></div><button className="admin-link-button" onClick={() => changeSection('registrations')}>View all <Icon name="arrow" /></button></div>
              <RegistrationTable
                registrations={overviewRegistrations}
                allRegistrations={overviewRegistrations}
                onView={admin.viewRegistration}
                onDelete={admin.canDeleteRecords ? admin.removeRegistration : null}
                onBulkDelete={admin.canDeleteRecords ? admin.removeRegistrations : null}
                sortState={overviewRegistrationSort}
                onSort={handleOverviewRegistrationSort}
                busy={admin.busy}
              />
            </section>
          </>}
          {admin.section === 'events' && admin.eventEditorMode ? (
            <EventEditorPage
              key={`${admin.eventEditorMode}:${admin.detailRefreshKey}`}
              mode={admin.eventEditorMode}
              eventId={admin.managedEventId}
              admin={admin}
              onBack={admin.backToEvents}
              onViewRegistrations={viewEventRegistrations}
              onCreated={(newEventId) => admin.openManageEvent(newEventId)}
              onOpenQuotaModal={() => setShowQuotaBreakdown(true)}
              onRequestQuota={() => setShowQuotaRequest(true)}
            />
          ) : admin.section === 'events' && <>
            <div className="admin-page-title">
              <div>
                <span className="admin-kicker">EVENT CATALOG</span>
                <div className="admin-title-with-badge">
                  <h1>Events</h1>
                  {admin.isOrganizer && admin.maxActiveEvents !== null && (
                    <span
                      className={`organizer-quota-pill${admin.isQuotaReached ? ' is-full' : admin.isPublishedQuotaReached ? ' is-warn' : ''}`}
                    >
                      Quota: {admin.activeQuotaUsed}/{admin.maxActiveEvents} published
                      {admin.draftQuotaUsed > 0 ? ` · ${admin.draftQuotaUsed} draft` : ' (+1 draft)'}
                    </span>
                  )}
                </div>
                <p>Create events, control booking windows, and manage passes.</p>
              </div>
              <div className="scan-history-header-actions">
                {admin.isOrganizer && admin.maxActiveEvents !== null && (
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => setShowQuotaBreakdown(true)}
                  >
                    <Icon name="layers" /> Quota breakdown
                  </button>
                )}
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => downloadEventsCsv(filteredEvents, { includeOrganizer: admin.isSuperAdmin })}
                  disabled={filteredEvents.length === 0}
                >
                  <Icon name="download" /> Export CSV
                </button>
                {admin.canCreateEvents && (
                  <button
                    className="admin-primary-button"
                    onClick={createNewEvent}
                    disabled={admin.isQuotaReached}
                    title={admin.isQuotaReached
                      ? `Event quota reached (${admin.maxActiveEvents} published + 1 draft)`
                      : admin.isPublishedQuotaReached
                        ? 'Published quota full — create using your +1 extra Draft slot'
                        : 'Create a new event'}
                  >
                    <Icon name="plus" /> {admin.isPublishedQuotaReached && admin.canCreateExtraDraft ? 'New draft' : 'New event'}
                  </button>
                )}
              </div>
            </div>
            <OrganizerQuotaBanner
              admin={admin}
              context="events"
              onOpenBreakdown={() => setShowQuotaBreakdown(true)}
              onRequestQuota={() => setShowQuotaRequest(true)}
            />
            <div className="admin-toolbar scan-filters-bar">
              <label className="admin-search"><span>⌕</span><input value={eventSearch} onChange={(event) => { setEventSearch(event.target.value); setEventPage(1) }} placeholder={admin.isSuperAdmin ? 'Search events, locations, or organizers' : 'Search events or locations'} /></label>
              <div className="scan-filter-controls">
                {admin.isSuperAdmin && organizerFilterOptions.length > 0 && (
                  <select
                    className="admin-filter-select"
                    aria-label="Filter events by organizer"
                    value={eventOrganizerFilter}
                    onChange={(event) => {
                      setEventOrganizerFilter(event.target.value)
                      setEventPage(1)
                    }}
                  >
                    <option value="all">All organizers</option>
                    {organizerFilterOptions.map((org) => (
                      <option key={org.value} value={org.value}>{org.label}</option>
                    ))}
                  </select>
                )}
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
                onDuplicate={admin.canCreateEvents ? handleDuplicateEvent : null}
                duplicateDisabled={admin.isQuotaReached}
                publishQuotaDisabled={admin.isPublishedQuotaReached}
                quotaLimit={admin.maxActiveEvents}
                onBulkDelete={admin.canDeleteRecords ? admin.removeEvents : null}
                showOrganizer={admin.isSuperAdmin}
                canPublish={admin.canPublishEvents}
                sortState={eventSort}
                onSort={handleEventSort}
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
              key={`${admin.detailRefreshKey}`}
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
                        (event) => String(event.id) === String(admin.eventId)
                          || String(event.publicId || '').toUpperCase() === String(admin.eventId).toUpperCase(),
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
                <div className="scan-history-header-actions">
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => downloadRegistrationsCsv(filteredRegistrations, {
                      includeOrganizer: admin.isSuperAdmin,
                      filenamePrefix: admin.eventId ? `gather-attendees-${admin.eventId}` : 'gather-registrations',
                    })}
                    disabled={filteredRegistrations.length === 0}
                  >
                    <Icon name="download" /> Export CSV
                  </button>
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
              </div>

              {eventRegsAnalytics && (
                <div className="event-regs-analytics-strip" role="region" aria-label="Event registration summary">
                  <div className="event-regs-stat">
                    <span>Confirmed revenue</span>
                    <strong>{formatMoney(eventRegsAnalytics.revenue)}</strong>
                  </div>
                  <div className="event-regs-stat">
                    <span>Confirmed bookings</span>
                    <strong>{eventRegsAnalytics.confirmed}</strong>
                  </div>
                  <div className="event-regs-stat">
                    <span>Pending / Cancelled</span>
                    <strong>{eventRegsAnalytics.pending} / {eventRegsAnalytics.cancelled}</strong>
                  </div>
                  <div className="event-regs-stat">
                    <span>Checked-in attendees</span>
                    <strong>
                      {eventRegsAnalytics.checkedInAttendees} / {eventRegsAnalytics.expectedAttendees}
                    </strong>
                  </div>
                </div>
              )}

              <div className="admin-toolbar scan-filters-bar">
                <label className="admin-search">
                  <span>⌕</span>

                  <input
                    value={registrationSearch}
                    onChange={(event) => {
                      setRegistrationSearch(event.target.value)
                      setRegistrationPage(1)
                    }}
                    placeholder={admin.isSuperAdmin ? 'Search attendee, email, event, organizer, or pass' : 'Search attendee, phone, email, event, or pass'}
                  />
                </label>

                <div className="scan-filter-controls">
                  {admin.isSuperAdmin && !admin.eventId && organizerFilterOptions.length > 0 && (
                    <select
                      className="admin-filter-select"
                      aria-label="Filter registrations by organizer"
                      value={registrationOrganizerFilter}
                      onChange={(event) => {
                        setRegistrationOrganizerFilter(event.target.value)
                        setRegistrationPage(1)
                      }}
                    >
                      <option value="all">All organizers</option>
                      {organizerFilterOptions.map((org) => (
                        <option key={org.value} value={org.value}>{org.label}</option>
                      ))}
                    </select>
                  )}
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
                    aria-label="Filter registrations by check-in status"
                    value={registrationCheckInFilter}
                    onChange={(event) => {
                      setRegistrationCheckInFilter(event.target.value)
                      setRegistrationPage(1)
                    }}
                  >
                    <option value="all">All check-ins</option>
                    <option value="checked_in">Checked in (full)</option>
                    <option value="partial_checked_in">Partially checked in</option>
                    <option value="not_checked_in">Not checked in</option>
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
                  onDelete={admin.canDeleteRecords ? admin.removeRegistration : null}
                  onBulkDelete={admin.canDeleteRecords ? admin.removeRegistrations : null}
                  sortState={registrationSort}
                  onSort={handleRegistrationSort}
                  busy={admin.busy}
                  filteredEmpty={hasRegistrationFilters}
                />
              )}
              {!admin.loading && <Pagination total={filteredRegistrations.length} page={pagedRegistrations.currentPage} onPageChange={setRegistrationPage} />}
            </>
          ) : null}

          {admin.section === 'highlights' && admin.canManageHighlights && (
            <EventHighlightsSection admin={admin} />
          )}

          {admin.section === 'scanner' && admin.canScanQr && (
            <AdminQrScanner admin={admin} />
          )}

          {admin.section === 'scan-history' && admin.canViewScanHistory && (
            <ScanHistorySection admin={admin} />
          )}

          {admin.section === 'gate-staff' && admin.canManageGateStaff && (
            <GateStaffSection
              admin={admin}
              onOwnershipTransferred={(data) => {
                const targetName = data?.newOrganizerName || 'the new organizer'
                visitor.signOut(
                  `Organizership transferred to ${targetName}. Please sign in again to continue with your updated role.`,
                )
              }}
            />
          )}

          {admin.section === 'approvals' && admin.isSuperAdmin && (
            <ApprovalsSection
              admin={admin}
              onManageEvent={editEvent}
              onPublishDraft={handlePublishDraft}
            />
          )}

          {admin.section === 'organizers' && admin.isSuperAdmin && (
            <OrganizersSection admin={admin} />
          )}

          {admin.section === 'users' && admin.isSuperAdmin && (
            <UsersDirectorySection admin={admin} currentUserId={visitor.userId} />
          )}

          {admin.section === 'audit-logs' && admin.isSuperAdmin && (
            <AuditLogsSection admin={admin} />
          )}

          {admin.section === 'support' && (
            <SupportSection
              admin={admin}
              currentUserId={visitor.userId}
              onNavigateSection={changeSection}
              onManageEvent={editEvent}
            />
          )}

          {admin.section === 'settings' && admin.isSuperAdmin && (
            <PlatformSettingsSection admin={admin} />
          )}
        </div>
      </main>
      {showQuotaBreakdown && admin.isOrganizer && admin.maxActiveEvents !== null && (
        <OrganizerQuotaBreakdownModal
          admin={admin}
          onManageEvent={editEvent}
          onRequestQuota={() => setShowQuotaRequest(true)}
          onClose={() => setShowQuotaBreakdown(false)}
        />
      )}
      {showQuotaRequest && admin.isOrganizer && admin.maxActiveEvents !== null && (
        <QuotaRequestModal
          admin={admin}
          onClose={() => setShowQuotaRequest(false)}
        />
      )}
      {admin.notice && <div className="admin-toast" role="status"><span>{admin.notice.message}</span><button onClick={admin.dismissNotice} aria-label="Dismiss notification"><Icon name="close" /></button></div>}
    </div>
    </AdminConfirmProvider>
  )
}

function EventTable({
  events,
  allEvents = events,
  onEdit,
  onView,
  onQuickToggle,
  onDuplicate,
  duplicateDisabled = false,
  publishQuotaDisabled = false,
  quotaLimit = null,
  onBulkDelete,
  showOrganizer = false,
  canPublish = true,
  sortState = EMPTY_SORT,
  onSort,
  busy,
  filteredEmpty = false,
}) {
  const confirmAction = useAdminConfirm()
  const selection = useTableSelection(allEvents, events)
  const allowSelection = Boolean(onBulkDelete)

  async function handleDuplicateRow(event) {
    if (!onDuplicate || duplicateDisabled) return
    const ok = await confirmAction({
      kicker: 'DUPLICATE EVENT',
      title: `Duplicate “${event.name}”?`,
      description: 'Creates a new Draft copy scheduled 7 days ahead with all pass tiers cloned (starting at 0 sold).',
      note: 'Time slots and past registrations are not copied so you can start fresh.',
      confirmLabel: 'Duplicate as Draft',
      tone: 'primary',
    })
    if (!ok) return
    await onDuplicate(event)
  }

  async function handleBulkDelete() {
    if (!onBulkDelete || selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'event and its passes' : 'events and their passes'
    const ok = await confirmAction({
      kicker: 'BULK MOVE TO TRASH',
      title: `Move ${count} selected ${count === 1 ? 'event' : 'events'} to trash?`,
      description: `The selected ${label} will be hidden from the visitor portal and moved to Trash.`,
      note: 'You can restore deleted events and their passes anytime from the Trash tab.',
      confirmLabel: `Move ${count} to trash`,
      tone: 'danger',
    })
    if (!ok) return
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
      {allowSelection && (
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
      )}
      <div className="admin-table-wrap"><table className={`admin-table${allowSelection ? ' has-select-col' : ''}`}><thead><tr>
        {allowSelection && (
          <th className="table-select-col">
            <SelectAllCheckbox
              checked={selection.allPageSelected}
              indeterminate={selection.somePageSelected}
              disabled={busy}
              onChange={selection.togglePage}
              ariaLabel="Select all events on this page"
            />
          </th>
        )}
        {onSort ? (
          <>
            <SortableTh label="EVENT" sortKey="event" sortState={sortState} onSort={onSort} />
            {showOrganizer && <SortableTh label="ORGANIZER" sortKey="organizer" sortState={sortState} onSort={onSort} />}
            <SortableTh label="LOCATION" sortKey="location" sortState={sortState} onSort={onSort} />
            <SortableTh label="DATE" sortKey="date" sortState={sortState} onSort={onSort} />
            <SortableTh label="BOOKING STATE" sortKey="state" sortState={sortState} onSort={onSort} />
          </>
        ) : (
          <>
            <th>EVENT</th>{showOrganizer && <th>ORGANIZER</th>}<th>LOCATION</th><th>DATE</th><th>BOOKING STATE</th>
          </>
        )}
        <th className="table-actions-col">ACTIONS</th>
      </tr></thead><tbody>{events.map((event) => {
        const isSelected = allowSelection && event.id != null && selection.selectedSet.has(event.id)
        const meta = getEventStateMeta(event)
        const secondaryNote = getEventSecondaryStateNote(event, meta, canPublish)
        const rawQuickAction = onQuickToggle ? getQuickBookingAction(event) : null
        const quickAction = rawQuickAction && (rawQuickAction.tone !== 'publish' || canPublish)
          ? rawQuickAction
          : null
        const missingPasses = meta.eventPhase !== 'ended' && event.passesCount === 0
        const missingSlots = meta.eventPhase !== 'ended' && Boolean(event.timeSlotsEnabled) && event.activeTimeSlotsCount === 0
        return <tr key={event.id} className={isSelected ? 'is-selected' : ''}>
          {allowSelection && (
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
          )}
          <td>
            <strong className="table-primary">{event.name}</strong>
            <span className="table-secondary">{event.publicId ? `${event.publicId} · ` : ''}{event.description || 'No description added'}</span>
            {(missingPasses || missingSlots) && (
              <div className="event-setup-warnings">
                {missingPasses && <span className="event-setup-warning-tag">No active passes</span>}
                {missingSlots && <span className="event-setup-warning-tag">No active time slots</span>}
              </div>
            )}
          </td>
          {showOrganizer && (
            <td>
              <strong className="table-primary">{event.organizer?.name || 'Unassigned'}</strong>
              <span className="table-secondary">{event.organizer?.publicId ? `${event.organizer.publicId} · ` : ''}{event.organizer?.email || (event.organizerId ? `User #${event.organizerId}` : 'Platform')}</span>
            </td>
          )}
          <td><span className="table-location"><Icon name="pin" />{event.location || 'Not set'}</span></td>
          <td><span className="table-date">{formatDate(event.startDate)}</span><span className="table-secondary">Ends {formatDate(event.endDate)}</span></td>
          <td>
            <span className={`admin-status is-${meta.eventPhase === 'ongoing' && meta.bookingState === 'active' ? 'ongoing' : meta.tone}`}>{meta.label}</span>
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
                  disabled={busy || (quickAction.tone === 'publish' && publishQuotaDisabled)}
                  title={quickAction.tone === 'publish' && publishQuotaDisabled
                    ? `Active published quota (${quotaLimit ?? 'limit'}) is full`
                    : undefined}
                >
                  {quickAction.label}
                </button>
              )}
              {onDuplicate && (
                <button
                  type="button"
                  className="admin-secondary-button row-edit-button"
                  onClick={() => handleDuplicateRow(event)}
                  disabled={busy || duplicateDisabled}
                  title={duplicateDisabled
                    ? `Active event quota (${quotaLimit ?? 'limit'}) reached`
                    : `Duplicate ${event.name} as a new Draft`}
                >
                  <Icon name="copy" /> Duplicate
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

function RegistrationTable({ registrations, allRegistrations = registrations, onView, onDelete, onBulkDelete, sortState = EMPTY_SORT, onSort, busy, filteredEmpty = false }) {
  const confirmAction = useAdminConfirm()
  const selection = useTableSelection(allRegistrations, registrations)
  const allowSelection = Boolean(onBulkDelete)

  async function handleDelete(registration) {
    if (!onDelete) return
    const attendee = registration.attendeeName || 'this visitor'
    const regRef = formatEntityRef(registration.publicId, registration.id)
    const ok = await confirmAction({
      kicker: 'MOVE TO TRASH',
      title: `Move ${attendee}’s registration to trash?`,
      description: `Registration ${regRef} for “${registrationEventName(registration)}” will be moved to Trash.`,
      note: 'You can restore this registration later from the Trash section.',
      confirmLabel: 'Move to trash',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await onDelete(registration.id)
    if (deleted) selection.removeIds([registration.id])
  }

  async function handleBulkDelete() {
    if (!onBulkDelete || selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'registration' : 'registrations'
    const ok = await confirmAction({
      kicker: 'BULK MOVE TO TRASH',
      title: `Move ${count} selected ${label} to trash?`,
      description: `The selected ${label} will be removed from the active directory and moved to Trash.`,
      note: 'You can restore deleted registrations later from the Trash section.',
      confirmLabel: `Delete ${count} selected`,
      tone: 'danger',
    })
    if (!ok) return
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
      {allowSelection && (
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
      )}
      <div className="admin-table-wrap"><table className={`admin-table registration-table${allowSelection ? ' has-select-col' : ''}`}><thead><tr>
        {allowSelection && (
          <th className="table-select-col">
            <SelectAllCheckbox
              checked={selection.allPageSelected}
              indeterminate={selection.somePageSelected}
              disabled={busy}
              onChange={selection.togglePage}
              ariaLabel="Select all registrations on this page"
            />
          </th>
        )}
        {onSort ? (
          <>
            <SortableTh label="ATTENDEE" sortKey="attendee" sortState={sortState} onSort={onSort} />
            <SortableTh label="EVENT & PASS" sortKey="eventPass" sortState={sortState} onSort={onSort} />
            <SortableTh label="REGISTERED" sortKey="registered" sortState={sortState} onSort={onSort} />
            <SortableTh label="VISIT DATE" sortKey="visitDate" sortState={sortState} onSort={onSort} />
            <SortableTh label="PEOPLE" sortKey="people" sortState={sortState} onSort={onSort} />
            <SortableTh label="AMOUNT" sortKey="amount" sortState={sortState} onSort={onSort} />
            <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={onSort} />
          </>
        ) : (
          <>
            <th>ATTENDEE</th><th>EVENT & PASS</th><th>REGISTERED</th><th>VISIT DATE</th><th>PEOPLE</th><th>AMOUNT</th><th>STATUS</th>
          </>
        )}
        <th className="table-actions-col">ACTIONS</th>
      </tr></thead><tbody>{registrations.map((registration, index) => {
        const isSelected = allowSelection && registration.id != null && selection.selectedSet.has(registration.id)
        return <tr key={registration.id || `${registration.email}-${index}`} className={isSelected ? 'is-selected' : ''}>
          {allowSelection && (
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
          )}
          <td>
            <strong className="table-primary">{registration.attendeeName || 'Visitor'}</strong>
            <span className="table-secondary">
              {[registration.publicId, registration.phone, registration.email].filter(Boolean).join(' · ') || 'No contact provided'}
            </span>
          </td>
          <td><strong className="table-primary">{registrationEventName(registration)}</strong><span className="table-secondary">{registrationPassName(registration)}{registrationPassPrice(registration) != null && ` · ${formatMoney(registrationPassPrice(registration))} per person`}</span></td>
          <td><span className="table-date">{formatDate(registration.createdAt, true)}</span></td>
          <td><span className="table-date">{formatDate(registration.selectedDate)}</span></td>
          <td><span className="people-count">{registration.quantity ?? 1}</span></td>
          <td><strong className="amount-cell">{formatMoney(registration.amount)}</strong></td>
          <td>
            <div className="reg-status-cell">
              <span className={`payment-status ${registration.status}`}>{registration.status}</span>
              {String(registration.status || '').toLowerCase() === 'confirmed' && (() => {
                const regQty = Math.max(1, Number(registration.quantity ?? 1))
                const regCheckedIn = Math.min(
                  regQty,
                  Math.max(0, Number(registration.checkedInCount ?? (registration.isCheckedIn ? regQty : 0))),
                )
                const isFull = regCheckedIn >= regQty
                const isPartial = regCheckedIn > 0 && regCheckedIn < regQty
                return (
                  <span
                    className={`checkin-tag ${
                      isFull ? 'is-checked-in' : isPartial ? 'is-partial' : 'is-pending-checkin'
                    }`}
                  >
                    {isFull
                      ? (regQty > 1 ? `Checked in (${regCheckedIn}/${regQty})` : 'Checked in')
                      : isPartial
                        ? `Partial (${regCheckedIn}/${regQty})`
                        : 'Not checked in'}
                  </span>
                )
              })()}
            </div>
          </td>
          <td className="registration-actions">
            <div className="table-action-group">
              <button type="button" className="admin-secondary-button row-edit-button registration-view-button" onClick={() => onView(registration)} aria-label={`View registration ${formatEntityRef(registration.publicId, registration.id)}`}><Icon name="eye" /> View</button>
              {onDelete && (
                <button type="button" className="admin-secondary-button row-edit-button registration-delete-button" onClick={() => handleDelete(registration)} disabled={busy} aria-label={`Move registration ${registration.id} to trash`}><Icon name="trash" /> Delete</button>
              )}
            </div>
          </td>
        </tr>
      })}</tbody></table></div>
    </>
  )
}

function RegistrationDetail({ registrationId, admin, onBack }) {
  const confirmAction = useAdminConfirm()
  const [registration, setRegistration] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const loadedPublicIdRef = useRef('')
  const { getRegistration, canonicalizeRegistration } = admin

  async function handleDelete() {
    const deleteId = registration?.publicId || registration?.id || registrationId
    if (!deleteId) return
    const ok = await confirmAction({
      kicker: 'MOVE TO TRASH',
      title: `Move registration ${displayRef} to trash?`,
      description: `This moves ${registration?.attendeeName || 'this visitor'}’s booking for “${registrationEventName(registration || {})}” into Trash.`,
      note: 'You can restore this registration later from the Trash section.',
      confirmLabel: 'Move to trash',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await admin.removeRegistration(deleteId)
    if (deleted) onBack()
  }

  useEffect(() => {
    if (loadedPublicIdRef.current && loadedPublicIdRef.current === registrationId) {
      return undefined
    }
    let active = true
    getRegistration(registrationId)
      .then((result) => {
        if (!active) return
        setRegistration(result)
        loadedPublicIdRef.current = result?.publicId || ''
        if (result?.publicId && result.publicId !== registrationId) {
          canonicalizeRegistration(result.publicId)
        }
      })
      .catch((requestError) => {
        if (!active) return
        loadedPublicIdRef.current = ''
        setError(requestError.message || 'Unable to load registration details.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [getRegistration, registrationId, canonicalizeRegistration])

  const displayRef = formatEntityRef(registration?.publicId, registration?.id ?? registrationId)

  return (
    <section className="registration-detail">
      <div className="admin-page-title registration-detail-heading">
        <div><span className="admin-kicker">REGISTRATION DETAILS</span><h1>Registration {displayRef}</h1><p>Complete attendee and reservation information.</p></div>
        <div className="registration-detail-actions">
          {admin.canDeleteRecords && (
            <button className="admin-secondary-button compact-button event-header-delete-btn" onClick={handleDelete} disabled={admin.busy || !registration?.id}><Icon name="trash" /> Move to trash</button>
          )}
          <button className="admin-secondary-button compact-button" onClick={onBack}><Icon name="arrow" className="back-arrow" /> Back to registrations</button>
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
              <div><dt>User ID</dt><dd>{registration.userPublicId || registration.userId || 'Not available'}</dd></div>
            </dl>
          </article>
          <article className="registration-detail-card">
            <span className="admin-kicker">RESERVATION</span>
            <h2>{registrationEventName(registration)}</h2>
            <dl className="registration-detail-list">
              <div><dt>Booking ID</dt><dd>{displayRef}</dd></div>
              <div><dt>Pass</dt><dd>{registrationPassName(registration)}</dd></div>
              {registrationPassPrice(registration) != null && <div><dt>Pass price</dt><dd>{formatMoney(registrationPassPrice(registration))} per person</dd></div>}
              <div><dt>Visit date</dt><dd>{formatDate(registration.selectedDate)}</dd></div>
              {registration.slotStartTime && <div><dt>Visit time</dt><dd>{String(registration.slotStartTime).slice(0, 5)}–{String(registration.slotEndTime).slice(0, 5)}</dd></div>}
              <div><dt>Registered</dt><dd>{formatDate(registration.createdAt, true)}</dd></div>
              <div><dt>Quantity</dt><dd>{registration.quantity ?? 1}</dd></div>
              <div><dt>Amount</dt><dd>{formatMoney(registration.amount)}</dd></div>
              <div><dt>Payment status</dt><dd><span className={`payment-status ${String(registration.status || '').toLowerCase()}`}>{registration.status || 'Unknown'}</span></dd></div>
              {String(registration.status || '').toLowerCase() === 'confirmed' && (() => {
                const regQty = Math.max(1, Number(registration.quantity ?? 1))
                const regCheckedIn = Math.min(
                  regQty,
                  Math.max(0, Number(registration.checkedInCount ?? (registration.isCheckedIn ? regQty : 0))),
                )
                const isFull = regCheckedIn >= regQty
                const isPartial = regCheckedIn > 0 && regCheckedIn < regQty
                return (
                  <div>
                    <dt>Check-in status</dt>
                    <dd>
                      <span
                        className={`checkin-tag ${
                          isFull ? 'is-checked-in' : isPartial ? 'is-partial' : 'is-pending-checkin'
                        }`}
                      >
                        {isFull
                          ? `Checked in${regQty > 1 ? ` (${regCheckedIn}/${regQty})` : ''}${Number(registration.scanCount || 0) > 1 ? ` · ${registration.scanCount} scans` : ''}`
                          : isPartial
                            ? `Partially checked in (${regCheckedIn} of ${regQty} entered · ${regQty - regCheckedIn} remaining)`
                            : 'Not checked in yet'}
                      </span>
                    </dd>
                  </div>
                )
              })()}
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
  const confirmAction = useAdminConfirm()
  const browserTimeZone = getBrowserTimeZone()
  const todayKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [organizerFilter, setOrganizerFilter] = useState('all')
  const [dateFilterMode, setDateFilterMode] = useState('all')
  const [specificDate, setSpecificDate] = useState(todayKey)
  const [eventPage, setEventPage] = useState(1)
  const [passPage, setPassPage] = useState(1)
  const [registrationPage, setRegistrationPage] = useState(1)
  const [scanPage, setScanPage] = useState(1)
  const [eventSort, setEventSort] = useState(EMPTY_SORT)
  const [passSort, setPassSort] = useState(EMPTY_SORT)
  const [registrationSort, setRegistrationSort] = useState(EMPTY_SORT)
  const [scanSort, setScanSort] = useState(EMPTY_SORT)
  const [busyAction, setBusyAction] = useState('')

  const query = search.trim().toLowerCase()

  const trashOrganizerOptions = useMemo(() => {
    if (!admin.isSuperAdmin) return []
    const map = new Map()
    for (const org of admin.organizers || []) {
      if (org?.id != null) map.set(String(org.id), org.name || org.email || `Organizer #${org.id}`)
    }
    for (const item of [...admin.deletedEvents, ...admin.deletedPasses, ...admin.deletedRegistrations]) {
      if (item?.organizerId != null && !map.has(String(item.organizerId))) {
        map.set(String(item.organizerId), item.organizerName || `Account #${item.organizerId}`)
      }
    }
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [admin.isSuperAdmin, admin.organizers, admin.deletedEvents, admin.deletedPasses, admin.deletedRegistrations])

  const filteredDeletedEvents = useMemo(
    () => sortItems(
      admin.deletedEvents.filter((event) => {
        if (admin.isSuperAdmin && organizerFilter !== 'all' && String(event.organizerId ?? '') !== String(organizerFilter)) return false
        if (!matchesDateFilter(event.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
        if (query) {
          const haystack = `${event.publicId || ''} ${event.name || ''} ${event.description || ''} ${event.location || ''} ${event.organizerName || ''}`.toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      }),
      eventSort,
      {
        event: (event) => event.name || '',
        organizer: (event) => event.organizerName || '',
        location: (event) => event.location || '',
        deleted: (event) => toTimestamp(event.deletedAt),
      },
    ),
    [admin.deletedEvents, admin.isSuperAdmin, organizerFilter, query, dateFilterMode, specificDate, todayKey, browserTimeZone, eventSort],
  )

  const filteredDeletedPasses = useMemo(
    () => sortItems(
      admin.deletedPasses.filter((pass) => {
        if (admin.isSuperAdmin && organizerFilter !== 'all' && String(pass.organizerId ?? '') !== String(organizerFilter)) return false
        if (!matchesDateFilter(pass.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
        if (query) {
          const haystack = `${pass.publicId || ''} ${pass.name || ''} ${pass.eventName || ''} ${pass.description || ''} ${pass.organizerName || ''}`.toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      }),
      passSort,
      {
        pass: (pass) => pass.name || '',
        event: (pass) => pass.eventName || '',
        organizer: (pass) => pass.organizerName || '',
        deleted: (pass) => toTimestamp(pass.deletedAt),
      },
    ),
    [admin.deletedPasses, admin.isSuperAdmin, organizerFilter, query, dateFilterMode, specificDate, todayKey, browserTimeZone, passSort],
  )

  const filteredDeletedRegistrations = useMemo(
    () => sortItems(
      admin.deletedRegistrations.filter((registration) => {
        if (admin.isSuperAdmin && organizerFilter !== 'all' && String(registration.organizerId ?? '') !== String(organizerFilter)) return false
        if (!matchesDateFilter(registration.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
        if (query) {
          const haystack = `${registration.publicId || ''} ${registration.attendeeName || ''} ${registration.email || ''} ${registration.phone || ''} ${registration.eventName || registration.eventNameSnapshot || ''} ${registration.passName || registration.passNameSnapshot || ''} ${registration.organizerName || ''} ${registration.id || ''}`.toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      }),
      registrationSort,
      {
        attendee: (registration) => registration.attendeeName || '',
        eventPass: (registration) => `${registration.eventName || registration.eventNameSnapshot || ''} ${registration.passName || registration.passNameSnapshot || ''}`,
        organizer: (registration) => registration.organizerName || '',
        deleted: (registration) => toTimestamp(registration.deletedAt),
      },
    ),
    [admin.deletedRegistrations, admin.isSuperAdmin, organizerFilter, query, dateFilterMode, specificDate, todayKey, browserTimeZone, registrationSort],
  )

  const filteredDeletedScans = useMemo(
    () => sortItems(
      admin.deletedScanHistory.filter((scan) => {
        if (!matchesDateFilter(scan.deletedAt, dateFilterMode, specificDate, todayKey, browserTimeZone)) return false
        if (query) {
          const haystack = `${scan.publicId || ''} ${scan.registrationPublicId || ''} ${scan.attendeeName || ''} ${scan.email || ''} ${scan.phone || ''} ${scan.eventName || ''} ${scan.passName || ''} ${scan.registrationId || ''} ${scan.scanResult || ''}`.toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      }),
      scanSort,
      {
        attendee: (scan) => scan.attendeeName || '',
        eventPass: (scan) => `${scan.eventName || ''} ${scan.passName || ''}`,
        scannedAt: (scan) => toTimestamp(scan.scannedAt),
        deleted: (scan) => toTimestamp(scan.deletedAt),
      },
    ),
    [admin.deletedScanHistory, query, dateFilterMode, specificDate, todayKey, browserTimeZone, scanSort],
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

  const hasTrashFilters = Boolean(
    search.trim()
    || typeFilter !== 'all'
    || (admin.isSuperAdmin && organizerFilter !== 'all')
    || dateFilterMode !== 'all',
  )
  const showEvents = typeFilter === 'all' || typeFilter === 'events'
  const showPasses = typeFilter === 'all' || typeFilter === 'passes'
  const showRegistrations = typeFilter === 'all' || typeFilter === 'registrations'
  const showScans = admin.canDeleteScanHistory
    && (typeFilter === 'all' || typeFilter === 'scan-history')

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
    setOrganizerFilter('all')
    setDateFilterMode('all')
    setSpecificDate(todayKey)
    resetTrashPages()
  }

  async function restoreEvent(event) {
    const ok = await confirmAction({
      kicker: 'RESTORE EVENT',
      title: `Restore “${event.name}”?`,
      description: 'This event and any passes deleted along with it will be restored to your active catalog.',
      confirmLabel: 'Restore event',
      tone: 'primary',
    })
    if (ok) {
      const restored = await admin.restoreEvent(event.id)
      if (restored) eventSelection.removeIds([event.id])
    }
  }

  async function restoreSelectedEvents() {
    const count = eventSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'event' : 'events'
    const ok = await confirmAction({
      kicker: 'BULK RESTORE',
      title: `Restore ${count} selected ${label}?`,
      description: `Passes deleted with ${count === 1 ? 'this event' : 'these events'} will also be restored automatically.`,
      confirmLabel: `Restore ${count} ${label}`,
      tone: 'primary',
    })
    if (!ok) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreEvents(eventSelection.selectedIds)
      if (succeededIds.length > 0) eventSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteEvent(event) {
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete “${event.name}”?`,
      description: 'This event and all of its passes will be permanently erased from the database.',
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: 'Delete forever',
      tone: 'danger',
    })
    if (ok) {
      const deleted = await admin.permanentlyDeleteEvent(event.id)
      if (deleted) eventSelection.removeIds([event.id])
    }
  }

  async function permanentlyDeleteSelectedEvents() {
    const count = eventSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'event and its passes' : 'events and their passes'
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete ${count} selected ${count === 1 ? 'event' : 'events'}?`,
      description: `The selected ${label} will be permanently erased from the database.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: `Delete ${count} forever`,
      tone: 'danger',
    })
    if (!ok) return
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
    const ok = await confirmAction({
      kicker: 'RESTORE PASS',
      title: `Restore pass “${pass.name}”?`,
      description: `This pass will be restored to “${pass.eventName || 'its event'}”.`,
      confirmLabel: 'Restore pass',
      tone: 'primary',
    })
    if (ok) {
      const restored = await admin.restorePass(pass.eventId, pass.id)
      if (restored) passSelection.removeIds([pass.id])
    }
  }

  async function restoreSelectedPasses() {
    const count = restorableSelectedPasses.length
    if (count === 0) return
    const skippedCount = passSelection.selectedCount - count
    const label = count === 1 ? 'pass' : 'passes'
    const ok = await confirmAction({
      kicker: 'BULK RESTORE',
      title: `Restore ${count} selected ${label}?`,
      description: `The selected ${label} will be restored to their parent events.`,
      note: skippedCount > 0
        ? `${skippedCount} ${skippedCount === 1 ? 'pass' : 'passes'} deleted with ${skippedCount === 1 ? 'its' : 'their'} event will be skipped — restore the event to recover them.`
        : '',
      confirmLabel: `Restore ${count} ${label}`,
      tone: 'primary',
    })
    if (!ok) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restorePasses(restorableSelectedPasses)
      if (succeededIds.length > 0) passSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeletePass(pass) {
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete pass “${pass.name}”?`,
      description: 'This pass will be permanently erased from the database.',
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: 'Delete forever',
      tone: 'danger',
    })
    if (ok) {
      const deleted = await admin.permanentlyDeletePass(pass.eventId, pass.id)
      if (deleted) passSelection.removeIds([pass.id])
    }
  }

  async function permanentlyDeleteSelectedPasses() {
    const count = passSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'pass' : 'passes'
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete ${count} selected ${label}?`,
      description: `The selected ${label} will be permanently erased from the database.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: `Delete ${count} forever`,
      tone: 'danger',
    })
    if (!ok) return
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
    const regRef = formatEntityRef(registration.publicId, registration.id)
    const ok = await confirmAction({
      kicker: 'RESTORE REGISTRATION',
      title: `Restore registration ${regRef}?`,
      description: `This restores the registration for ${registration.attendeeName || 'this visitor'} back to your active registrations table.`,
      confirmLabel: 'Restore registration',
      tone: 'primary',
    })
    if (ok) {
      const restored = await admin.restoreRegistration(registration.id)
      if (restored) registrationSelection.removeIds([registration.id])
    }
  }

  async function restoreSelectedRegistrations() {
    const count = registrationSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'registration' : 'registrations'
    const ok = await confirmAction({
      kicker: 'BULK RESTORE',
      title: `Restore ${count} selected ${label}?`,
      description: `The selected ${label} will be restored to your active registrations table.`,
      confirmLabel: `Restore ${count} ${label}`,
      tone: 'primary',
    })
    if (!ok) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreRegistrations(registrationSelection.selectedIds)
      if (succeededIds.length > 0) registrationSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteRegistration(registration) {
    const regRef = formatEntityRef(registration.publicId, registration.id)
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete registration ${regRef}?`,
      description: `This permanently deletes ${registration.attendeeName || 'this visitor'}’s registration record from the database.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: 'Delete forever',
      tone: 'danger',
    })
    if (ok) {
      const deleted = await admin.permanentlyDeleteRegistration(registration.id)
      if (deleted) registrationSelection.removeIds([registration.id])
    }
  }

  async function permanentlyDeleteSelectedRegistrations() {
    const count = registrationSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'registration' : 'registrations'
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete ${count} selected ${label}?`,
      description: `The selected ${label} will be permanently erased from the database.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: `Delete ${count} forever`,
      tone: 'danger',
    })
    if (!ok) return
    setBusyAction('delete')
    try {
      const { deletedIds } = await admin.permanentlyDeleteRegistrations(registrationSelection.selectedIds)
      if (deletedIds.length > 0) registrationSelection.removeIds(deletedIds)
    } finally {
      setBusyAction('')
    }
  }

  async function restoreScanRecord(scan) {
    const scanRef = formatEntityRef(scan.publicId, scan.id)
    const ok = await confirmAction({
      kicker: 'RESTORE SCAN RECORD',
      title: `Restore scan record ${scanRef}?`,
      description: `This restores the check-in audit record for ${scan.attendeeName || 'this visitor'} back to Scan History.`,
      confirmLabel: 'Restore record',
      tone: 'primary',
    })
    if (ok) {
      const restored = await admin.restoreScanRecord(scan.id)
      if (restored) scanSelection.removeIds([scan.id])
    }
  }

  async function restoreSelectedScanRecords() {
    const count = scanSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'scan record' : 'scan records'
    const ok = await confirmAction({
      kicker: 'BULK RESTORE',
      title: `Restore ${count} selected ${label}?`,
      description: `The selected ${label} will be restored to Scan History.`,
      confirmLabel: `Restore ${count} selected`,
      tone: 'primary',
    })
    if (!ok) return
    setBusyAction('restore')
    try {
      const { succeededIds } = await admin.restoreScanRecords(scanSelection.selectedIds)
      if (succeededIds.length > 0) scanSelection.removeIds(succeededIds)
    } finally {
      setBusyAction('')
    }
  }

  async function permanentlyDeleteScanRecord(scan) {
    const scanRef = formatEntityRef(scan.publicId, scan.id)
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete scan record ${scanRef}?`,
      description: `This permanently deletes the scan history entry for ${scan.attendeeName || 'this visitor'}.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: 'Delete forever',
      tone: 'danger',
    })
    if (ok) {
      const deleted = await admin.permanentlyDeleteScanRecord(scan.id)
      if (deleted) scanSelection.removeIds([scan.id])
    }
  }

  async function permanentlyDeleteSelectedScanRecords() {
    const count = scanSelection.selectedCount
    if (count === 0) return
    const label = count === 1 ? 'scan record' : 'scan records'
    const ok = await confirmAction({
      kicker: 'PERMANENT DELETION',
      title: `Permanently delete ${count} selected ${label}?`,
      description: `The selected ${label} will be permanently erased from the database.`,
      note: 'This action is irreversible and cannot be undone.',
      confirmLabel: `Delete ${count} forever`,
      tone: 'danger',
    })
    if (!ok) return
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
            placeholder={admin.canDeleteScanHistory
              ? 'Search deleted events, passes, registrations, or scans'
              : 'Search deleted events, passes, or registrations'}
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
            {admin.canDeleteScanHistory && (
              <option value="scan-history">Deleted scan history</option>
            )}
          </select>

          {admin.isSuperAdmin && trashOrganizerOptions.length > 0 && (
            <select
              className="admin-filter-select"
              aria-label="Filter trash by organizer"
              value={organizerFilter}
              onChange={(event) => {
                setOrganizerFilter(event.target.value)
                resetTrashPages()
              }}
            >
              <option value="all">All organizers</option>
              {trashOrganizerOptions.map((org) => (
                <option key={org.value} value={org.value}>{org.label}</option>
              ))}
            </select>
          )}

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
                  onDelete={admin.canPermanentlyDelete ? permanentlyDeleteSelectedEvents : undefined}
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
                  <SortableTh label="EVENT" sortKey="event" sortState={eventSort} onSort={(key) => { setEventSort((prev) => nextSortState(prev, key)); setEventPage(1) }} />
                  {admin.isSuperAdmin && (
                    <SortableTh label="ORGANIZER" sortKey="organizer" sortState={eventSort} onSort={(key) => { setEventSort((prev) => nextSortState(prev, key)); setEventPage(1) }} />
                  )}
                  <SortableTh label="LOCATION" sortKey="location" sortState={eventSort} onSort={(key) => { setEventSort((prev) => nextSortState(prev, key)); setEventPage(1) }} />
                  <SortableTh label="DELETED" sortKey="deleted" sortState={eventSort} onSort={(key) => { setEventSort((prev) => nextSortState(prev, key)); setEventPage(1) }} />
                  <th className="table-actions-col">ACTIONS</th>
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
                    <td><strong className="table-primary">{event.name}</strong><span className="table-secondary">{event.publicId ? `${event.publicId} · ` : ''}{event.description || 'No description added'}</span></td>
                    {admin.isSuperAdmin && (
                      <td><strong className="table-primary">{event.organizerName || 'Platform'}</strong>{event.organizerPublicId && <span className="table-secondary">{event.organizerPublicId}</span>}</td>
                    )}
                    <td>{event.location || 'Not set'}</td><td>{formatDate(event.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreEvent(event))}{admin.canPermanentlyDelete && actionButton('Delete forever', () => permanentlyDeleteEvent(event))}</div></td>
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
                  onDelete={admin.canPermanentlyDelete ? permanentlyDeleteSelectedPasses : undefined}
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
                  <SortableTh label="PASS" sortKey="pass" sortState={passSort} onSort={(key) => { setPassSort((prev) => nextSortState(prev, key)); setPassPage(1) }} />
                  <SortableTh label="EVENT" sortKey="event" sortState={passSort} onSort={(key) => { setPassSort((prev) => nextSortState(prev, key)); setPassPage(1) }} />
                  {admin.isSuperAdmin && (
                    <SortableTh label="ORGANIZER" sortKey="organizer" sortState={passSort} onSort={(key) => { setPassSort((prev) => nextSortState(prev, key)); setPassPage(1) }} />
                  )}
                  <SortableTh label="DELETED" sortKey="deleted" sortState={passSort} onSort={(key) => { setPassSort((prev) => nextSortState(prev, key)); setPassPage(1) }} />
                  <th className="table-actions-col">ACTIONS</th>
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
                    <td><strong className="table-primary">{pass.name}</strong><span className="table-secondary">{pass.publicId ? `${pass.publicId} · ` : ''}{formatMoney(pass.price)} · {pass.totalSlots} slots</span></td>
                    <td>{pass.eventName}{pass.deletedWithEvent && <span className="table-secondary">Deleted with event</span>}</td>
                    {admin.isSuperAdmin && (
                      <td><strong className="table-primary">{pass.organizerName || 'Platform'}</strong>{pass.organizerPublicId && <span className="table-secondary">{pass.organizerPublicId}</span>}</td>
                    )}
                    <td>{formatDate(pass.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restorePass(pass), pass.deletedWithEvent)}{admin.canPermanentlyDelete && actionButton('Delete forever', () => permanentlyDeletePass(pass))}</div></td>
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
                  onDelete={admin.canPermanentlyDelete ? permanentlyDeleteSelectedRegistrations : undefined}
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
                  <SortableTh label="ATTENDEE" sortKey="attendee" sortState={registrationSort} onSort={(key) => { setRegistrationSort((prev) => nextSortState(prev, key)); setRegistrationPage(1) }} />
                  <SortableTh label="EVENT & PASS" sortKey="eventPass" sortState={registrationSort} onSort={(key) => { setRegistrationSort((prev) => nextSortState(prev, key)); setRegistrationPage(1) }} />
                  {admin.isSuperAdmin && (
                    <SortableTh label="ORGANIZER" sortKey="organizer" sortState={registrationSort} onSort={(key) => { setRegistrationSort((prev) => nextSortState(prev, key)); setRegistrationPage(1) }} />
                  )}
                  <SortableTh label="DELETED" sortKey="deleted" sortState={registrationSort} onSort={(key) => { setRegistrationSort((prev) => nextSortState(prev, key)); setRegistrationPage(1) }} />
                  <th className="table-actions-col">ACTIONS</th>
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
                    <td><strong className="table-primary">{registration.attendeeName || 'Visitor'}</strong><span className="table-secondary">{registration.publicId || `Registration #${registration.id}`}</span></td>
                    <td><strong className="table-primary">{registration.eventName || registration.eventNameSnapshot || 'Deleted event'}</strong><span className="table-secondary">{registration.passName || registration.passNameSnapshot || 'Deleted pass'}{registration.passPrice != null && ` · ${formatMoney(registration.passPrice)} per person`} · {registration.quantity} {Number(registration.quantity) === 1 ? 'person' : 'people'} · {formatMoney(registration.amount)} total</span></td>
                    {admin.isSuperAdmin && (
                      <td><strong className="table-primary">{registration.organizerName || 'Platform'}</strong>{registration.organizerPublicId && <span className="table-secondary">{registration.organizerPublicId}</span>}</td>
                    )}
                    <td>{formatDate(registration.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreRegistration(registration))}{admin.canPermanentlyDelete && actionButton('Delete forever', () => permanentlyDeleteRegistration(registration))}</div></td>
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
                  onDelete={admin.canPermanentlyDelete ? permanentlyDeleteSelectedScanRecords : undefined}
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
                  <SortableTh label="ATTENDEE" sortKey="attendee" sortState={scanSort} onSort={(key) => { setScanSort((prev) => nextSortState(prev, key)); setScanPage(1) }} />
                  <SortableTh label="EVENT & PASS" sortKey="eventPass" sortState={scanSort} onSort={(key) => { setScanSort((prev) => nextSortState(prev, key)); setScanPage(1) }} />
                  <SortableTh label="SCANNED AT" sortKey="scannedAt" sortState={scanSort} onSort={(key) => { setScanSort((prev) => nextSortState(prev, key)); setScanPage(1) }} />
                  <SortableTh label="DELETED" sortKey="deleted" sortState={scanSort} onSort={(key) => { setScanSort((prev) => nextSortState(prev, key)); setScanPage(1) }} />
                  <th className="table-actions-col">ACTIONS</th>
                </tr></thead><tbody>{pagedScans.items.map((scan) => {
                  const isSelected = scanSelection.selectedSet.has(scan.id)
                  const contact = [scan.publicId, scan.phone, scan.email].filter(Boolean).join(' · ') || `Scan #${scan.id}`
                  return <tr key={scan.id} className={isSelected ? 'is-selected' : ''}>
                    <td className="table-select-col">
                      <input
                        type="checkbox"
                        className="admin-table-checkbox"
                        checked={isSelected}
                        disabled={admin.busy}
                        onChange={() => scanSelection.toggleOne(scan.id)}
                        aria-label={`Select deleted scan record ${scan.publicId || scan.id}`}
                      />
                    </td>
                    <td><strong className="table-primary">{scan.attendeeName || 'Visitor'}</strong><span className="table-secondary">{contact}</span></td>
                    <td><strong className="table-primary">{scan.eventName || 'Deleted event'}</strong><span className="table-secondary">{scan.passName || 'Deleted pass'}{scan.registrationPublicId ? ` · ${scan.registrationPublicId}` : ''} · Scan #{scan.scanNumber ?? 1} · {scan.scanResult === 'repeated' ? 'Repeated' : 'Allowed'}</span></td>
                    <td>{formatDate(scan.scannedAt, true)}</td>
                    <td>{formatDate(scan.deletedAt, true)}</td>
                    <td className="trash-actions"><div className="table-action-group">{actionButton('Restore', () => restoreScanRecord(scan))}{admin.canPermanentlyDelete && actionButton('Delete forever', () => permanentlyDeleteScanRecord(scan))}</div></td>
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

const SCAN_FAILURE_LABELS = {
  wrong_event: 'Wrong Event',
  future_date: 'Future Date',
  too_early: 'Too Early',
  expired: 'Expired',
  event_ended: 'Event Ended',
  unconfirmed: 'Unconfirmed',
  cancelled: 'Cancelled',
  invalid_token: 'Invalid Code',
  unauthorized_event: 'Unauthorized',
}

const SCAN_METHOD_LABELS = {
  camera: 'Camera',
  manual_token: 'Token',
  booking_code: 'Booking ID',
}

function ScanHistorySection({ admin }) {
  const confirmAction = useAdminConfirm()
  const browserTimeZone = getBrowserTimeZone()
  const todayKey = getDateTimeParts(new Date(), browserTimeZone).date
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [eventFilter, setEventFilter] = useState('all')
  const [scannerFilter, setScannerFilter] = useState('all')
  const [resultFilter, setResultFilter] = useState('all')
  const [methodFilter, setMethodFilter] = useState('all')
  const [dateFilterMode, setDateFilterMode] = useState('all')
  const [specificDate, setSpecificDate] = useState(todayKey)
  const [fromDate, setFromDate] = useState(todayKey)
  const [toDate, setToDate] = useState(todayKey)
  const [page, setPage] = useState(1)
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [loadedQueryKey, setLoadedQueryKey] = useState('')
  const [exporting, setExporting] = useState(false)
  const PAGE_LIMIT = 20

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
    }, 260)
    return () => window.clearTimeout(timer)
  }, [search])

  const buildQueryFilters = useMemo(() => {
    const filters = {
      timeZone: browserTimeZone,
      page,
      limit: PAGE_LIMIT,
    }
    if (debouncedSearch) filters.search = debouncedSearch
    if (eventFilter !== 'all') filters.eventId = eventFilter
    if (scannerFilter !== 'all') filters.scannedByAdminId = scannerFilter
    if (resultFilter !== 'all') filters.result = resultFilter
    if (methodFilter !== 'all') filters.method = methodFilter
    if (dateFilterMode === 'today') {
      filters.date = todayKey
    } else if (dateFilterMode === 'date' && specificDate) {
      filters.date = specificDate
    } else if (dateFilterMode === 'range') {
      if (fromDate) filters.fromDate = fromDate
      if (toDate) filters.toDate = toDate
    }
    if (sortState.key && sortState.direction) {
      filters.sortBy = sortState.key
      filters.sortDir = sortState.direction.toUpperCase()
    }
    return filters
  }, [
    browserTimeZone,
    page,
    debouncedSearch,
    eventFilter,
    scannerFilter,
    resultFilter,
    methodFilter,
    dateFilterMode,
    todayKey,
    specificDate,
    fromDate,
    toDate,
    sortState.key,
    sortState.direction,
  ])

  const { loadScanHistory, loadCheckInProgress } = admin
  const currentQueryKey = `${JSON.stringify(buildQueryFilters)}:${admin.detailRefreshKey}`
  const tableLoading = loadedQueryKey !== currentQueryKey

  useEffect(() => {
    let active = true
    loadScanHistory(buildQueryFilters)
      .catch(() => {})
      .finally(() => {
        if (active) setLoadedQueryKey(currentQueryKey)
      })
    return () => { active = false }
  }, [buildQueryFilters, currentQueryKey, loadScanHistory])

  useEffect(() => {
    void loadCheckInProgress({
      ...(eventFilter !== 'all' ? { eventId: eventFilter } : {}),
      ...(dateFilterMode === 'today' ? { date: todayKey } : dateFilterMode === 'date' && specificDate ? { date: specificDate } : {}),
    })
  }, [eventFilter, dateFilterMode, todayKey, specificDate, loadCheckInProgress, admin.detailRefreshKey])

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
    setPage(1)
  }

  const rows = admin.scanHistory
  const meta = admin.scanHistoryMeta || {}
  const pagination = meta.pagination || { page: 1, limit: PAGE_LIMIT, total: rows.length, pageCount: 1 }
  const facets = meta.facets || { scanners: [] }
  const stats = admin.totalScanCount || {}
  const progress = admin.checkInProgress

  const scannerOptions = useMemo(() => {
    const map = new Map()
    for (const sc of facets.scanners || []) {
      const key = String(sc.publicId || sc.id)
      map.set(key, {
        value: key,
        label: `${sc.name}${sc.role ? ` (${getRoleLabel(sc.role)})` : ''}`,
      })
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label))
  }, [facets.scanners])

  const selection = useTableSelection(rows, rows)
  const hasActiveFilters = Boolean(
    search.trim()
    || eventFilter !== 'all'
    || scannerFilter !== 'all'
    || resultFilter !== 'all'
    || methodFilter !== 'all'
    || dateFilterMode !== 'all',
  )

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setEventFilter('all')
    setScannerFilter('all')
    setResultFilter('all')
    setMethodFilter('all')
    setDateFilterMode('all')
    setSpecificDate(todayKey)
    setFromDate(todayKey)
    setToDate(todayKey)
    setPage(1)
  }

  async function handleExportCsv() {
    if (exporting) return
    setExporting(true)
    try {
      const exportRows = await admin.fetchScanHistoryExport(buildQueryFilters)
      downloadScanHistoryCsv(exportRows, { includeOrganizer: false })
    } finally {
      setExporting(false)
    }
  }

  async function handleDeleteOne(scan) {
    const attendee = scan.attendeeName || 'this visitor'
    const scanRef = formatEntityRef(scan.publicId, scan.id)
    const ok = await confirmAction({
      kicker: 'MOVE TO TRASH',
      title: `Move scan record ${scanRef} to trash?`,
      description: `This moves ${attendee}’s check-in record for “${scan.eventName || 'this event'}” into Trash.`,
      note: 'You can restore this scan record later from the Trash section.',
      confirmLabel: 'Move to trash',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await admin.removeScanRecord(scan.publicId || scan.id)
    if (deleted) {
      selection.removeIds([scan.id])
      await loadScanHistory(buildQueryFilters)
    }
  }

  async function handleBulkDelete() {
    if (selection.selectedCount === 0) return
    const count = selection.selectedCount
    const label = count === 1 ? 'scan record' : 'scan records'
    const ok = await confirmAction({
      kicker: 'BULK MOVE TO TRASH',
      title: `Move ${count} selected ${label} to trash?`,
      description: `The selected ${label} will be moved from Scan History into Trash.`,
      note: 'You can restore deleted scan records later from the Trash section.',
      confirmLabel: `Delete ${count} selected`,
      tone: 'danger',
    })
    if (!ok) return
    const { deletedIds } = await admin.removeScanRecords(selection.selectedIds)
    if (deletedIds.length > 0) {
      selection.removeIds(deletedIds)
      await loadScanHistory(buildQueryFilters)
    }
  }

  const checkInPct = Number(progress?.checkInPercent ?? 0)
  const showDeleteControls = admin.canDeleteScanHistory
  const selectedEventObj = admin.events.find(
    (item) => String(item.publicId || item.id) === String(eventFilter),
  )

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">
            {admin.isGateStaff ? 'GATE CHECK-IN LOG' : 'ENTRY TRACKING'}
          </span>
          <h1>Scan History</h1>
          <p>Monitor live check-in progress and verify entry attempts across your events.</p>
        </div>
        <div className="scan-history-header-actions">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={handleExportCsv}
            disabled={exporting || pagination.total === 0}
          >
            <Icon name="download" /> {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          {admin.canScanQr && (
            <button type="button" className="admin-primary-button" onClick={() => admin.selectSection('scanner')}>
              <Icon name="qr" /> Scan QR
            </button>
          )}
        </div>
      </div>

      <div className="admin-metrics scan-metrics-5">
        <Metric label="Total scans" value={stats.totalScanCount ?? 0} note="All recorded attempts" icon="history" accent="blue" />
        <Metric label="Today's scans" value={stats.todayScanCount ?? 0} note={`Today (${browserTimeZone})`} icon="events" accent="teal" />
        <Metric label="Allowed entries" value={stats.allowedScanCount ?? 0} note="First-time verified check-ins" icon="registrations" accent="green" />
        <Metric label="Repeat scans" value={stats.repeatedScanCount ?? 0} note="Already checked-in scans" icon="overview" accent="amber" />
        <Metric label="Rejected scans" value={stats.rejectedScanCount ?? 0} note="Blocked / expired attempts" icon="shield" accent="red" />
      </div>

      {progress && (
        <div className="scan-progress-banner" role="region" aria-label="Check-in attendance progress">
          <div className="scan-progress-banner-copy">
            <div>
              <span className="admin-kicker">CHECK-IN PROGRESS</span>
              <strong>
                {selectedEventObj ? selectedEventObj.name : 'All scoped events'}
                {': '}
                {progress.checkedInAttendees} / {progress.totalExpectedAttendees} attendees ({checkInPct}%)
              </strong>
              <small>
                {progress.checkedInRegistrations} of {progress.totalConfirmedRegistrations} confirmed bookings checked in
              </small>
            </div>
            {!showDeleteControls && !admin.isGateStaff && (
              <span className="scan-audit-protected-badge" title="Scan logs are protected from deletion by platform audit policy">
                🔒 Audit log protected
              </span>
            )}
          </div>
          <div className="scan-progress-banner-track" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(0, checkInPct))}%` }} />
          </div>
        </div>
      )}

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            placeholder="Search attendee, booking/scan ID, phone, event, reason, or scanner"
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
            {admin.events.map((evt) => (
              <option key={evt.id} value={evt.publicId || String(evt.id)}>
                {evt.name}
              </option>
            ))}
          </select>

          {scannerOptions.length > 0 && (
            <select
              className="admin-filter-select"
              aria-label="Filter by staff scanner"
              value={scannerFilter}
              onChange={(event) => {
                setScannerFilter(event.target.value)
                setPage(1)
              }}
            >
              <option value="all">All scanners</option>
              {scannerOptions.map((sc) => (
                <option key={sc.value} value={sc.value}>{sc.label}</option>
              ))}
            </select>
          )}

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
            <option value="rejected">Rejected / blocked</option>
          </select>

          <select
            className="admin-filter-select"
            aria-label="Filter by verification method"
            value={methodFilter}
            onChange={(event) => {
              setMethodFilter(event.target.value)
              setPage(1)
            }}
          >
            <option value="all">All methods</option>
            <option value="camera">Camera QR</option>
            <option value="manual_token">Manual Token</option>
            <option value="booking_code">Booking ID</option>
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
            <option value="range">Date range</option>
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

          {dateFilterMode === 'range' && (
            <div className="scan-date-range-group">
              <div className="scan-date-filter-picker">
                <DateTimePicker
                  type="date"
                  label="From date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(nextDate) => {
                    setFromDate(nextDate)
                    setPage(1)
                  }}
                  placeholder="From"
                />
              </div>
              <span className="scan-date-range-sep">to</span>
              <div className="scan-date-filter-picker">
                <DateTimePicker
                  type="date"
                  label="To date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(nextDate) => {
                    setToDate(nextDate)
                    setPage(1)
                  }}
                  placeholder="To"
                />
              </div>
            </div>
          )}

          {hasActiveFilters && (
            <button type="button" className="admin-secondary-button compact-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>

        <span className="admin-results-count">
          {pagination.total} {pagination.total === 1 ? 'scan' : 'scans'}
        </span>
      </div>

      {admin.loading || tableLoading ? (
        <AdminLoading />
      ) : rows.length ? (
        <>
          {showDeleteControls && (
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
          )}
          <div className="admin-table-wrap">
            <table className={`admin-table registration-table scan-history-table${showDeleteControls ? ' has-select-col' : ''}`}>
              <thead>
                <tr>
                  {showDeleteControls && (
                    <th className="table-select-col">
                      <SelectAllCheckbox
                        checked={selection.allPageSelected}
                        indeterminate={selection.somePageSelected}
                        disabled={admin.busy}
                        onChange={selection.togglePage}
                        ariaLabel="Select all scan records on this page"
                      />
                    </th>
                  )}
                  <SortableTh label="ATTENDEE" sortKey="attendee" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="EVENT & PASS" sortKey="eventPass" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="SCANNED BY" sortKey="scanner" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="SCANNED AT" sortKey="scannedAt" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="VISIT DATE" sortKey="visitDate" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="PEOPLE" sortKey="people" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="RESULT" sortKey="result" sortState={sortState} onSort={handleSort} />
                  {(!admin.isGateStaff || showDeleteControls) && (
                    <th className="table-actions-col">ACTIONS</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((scan) => {
                  const isSelected = showDeleteControls && selection.selectedSet.has(scan.id)
                  const contact = [scan.phone, scan.email].filter(Boolean).join(' · ')
                    || (scan.inputTokenPreview ? `Input: ${scan.inputTokenPreview}` : 'No contact provided')
                  const methodLabel = SCAN_METHOD_LABELS[scan.verificationMethod] || 'Camera'
                  const failureLabel = scan.failureReason
                    ? SCAN_FAILURE_LABELS[scan.failureReason] || scan.failureReason
                    : null
                  const isExpiredRejection =
                    scan.scanResult === 'rejected'
                    && (scan.failureReason === 'expired' || scan.failureReason === 'event_ended')
                  const scanQty = Math.max(1, Number(scan.quantity ?? 1))
                  const admittedCount = Number(scan.admittedCount ?? 0)
                  const checkedInAfter = scan.checkedInAfter != null ? Number(scan.checkedInAfter) : null
                  const isPartialAllowed =
                    scan.scanResult === 'allowed'
                    && scanQty > 1
                    && checkedInAfter !== null
                    && checkedInAfter < scanQty
                  const resultClass = isPartialAllowed
                    ? 'is-partial'
                    : scan.scanResult === 'allowed'
                      ? 'is-allowed'
                      : scan.scanResult === 'repeated'
                        ? 'is-repeated'
                        : isExpiredRejection
                          ? 'is-expired'
                          : 'is-rejected'
                  const resultLabel = isPartialAllowed
                    ? `Partial (+${admittedCount || 1})`
                    : scan.scanResult === 'allowed'
                      ? (scanQty > 1 && admittedCount > 0 ? `Allowed (+${admittedCount})` : 'Allowed')
                      : scan.scanResult === 'repeated'
                        ? `Repeated (#${scan.scanNumber ?? 2})`
                        : isExpiredRejection
                          ? 'Expired'
                          : 'Rejected'
                  const groupProgressNote =
                    scan.scanResult === 'allowed' && scanQty > 1 && checkedInAfter !== null
                      ? `${checkedInAfter}/${scanQty} entered`
                      : null

                  return (
                    <tr key={scan.id} className={isSelected ? 'is-selected' : ''}>
                      {showDeleteControls && (
                        <td className="table-select-col">
                          <input
                            type="checkbox"
                            className="admin-table-checkbox"
                            checked={isSelected}
                            disabled={admin.busy}
                            onChange={() => selection.toggleOne(scan.id)}
                            aria-label={`Select scan record ${scan.publicId || scan.id}`}
                          />
                        </td>
                      )}
                      <td>
                        <strong className="table-primary">{scan.attendeeName || 'Unknown'}</strong>
                        <span className="table-secondary">{contact}</span>
                      </td>
                      <td>
                        <strong className="table-primary">{scan.eventName || 'Unknown event'}</strong>
                        <span className="table-secondary">
                          {scan.passName || 'Unknown pass'}
                          {scan.publicId ? ` · ${scan.publicId}` : ''}
                          {scan.registrationPublicId
                            ? ` · ${scan.registrationPublicId}`
                            : scan.registrationId
                              ? ` · Reg #${scan.registrationId}`
                              : ''}
                        </span>
                      </td>
                      <td>
                        <strong className="table-primary">{scan.scannedByName || 'Staff'}</strong>
                        <span className="table-secondary">
                          {scan.scannedByRole ? getRoleLabel(scan.scannedByRole) : 'Admin'}
                          {scan.scannedByPublicId ? ` · ${scan.scannedByPublicId}` : ''}
                        </span>
                      </td>
                      <td>
                        <span className="table-date">{formatDate(scan.scannedAt, true)}</span>
                        <span className="table-secondary">
                          <span className="scan-method-tag">{methodLabel}</span>
                        </span>
                      </td>
                      <td>
                        <span className="table-date">{scan.selectedDate ? formatDate(scan.selectedDate) : '—'}</span>
                        {scan.slotStartTime && (
                          <span className="table-secondary">
                            {String(scan.slotStartTime).slice(0, 5)}–{String(scan.slotEndTime || '').slice(0, 5)}
                          </span>
                        )}
                      </td>
                      <td><span className="people-count">{scan.quantity ?? 0}</span></td>
                      <td className="scan-result-col">
                        <div className="scan-result-cell">
                          <span className={`payment-status ${resultClass}`}>
                            {resultLabel}
                          </span>
                          {groupProgressNote && (
                            <span className="table-secondary scan-failure-note">{groupProgressNote}</span>
                          )}
                          {failureLabel && !isExpiredRejection && (
                            <span className="table-secondary scan-failure-note">{failureLabel}</span>
                          )}
                          {isExpiredRejection && scan.failureReason === 'event_ended' && (
                            <span className="table-secondary scan-failure-note is-expired">Event ended</span>
                          )}
                        </div>
                      </td>
                      {(!admin.isGateStaff || showDeleteControls) && (
                        <td className="registration-actions">
                          <div className="table-action-group">
                            {!admin.isGateStaff && (
                              <button
                                type="button"
                                className="admin-secondary-button row-edit-button registration-view-button"
                                onClick={() => admin.viewRegistration(scan.registrationPublicId || scan.registrationId)}
                                disabled={!scan.registrationActive || (!scan.registrationPublicId && !scan.registrationId)}
                                title={!scan.registrationActive || (!scan.registrationPublicId && !scan.registrationId) ? 'No active registration linked to this scan' : `View registration ${formatEntityRef(scan.registrationPublicId, scan.registrationId)}`}
                                aria-label={`View registration ${formatEntityRef(scan.registrationPublicId, scan.registrationId || scan.id)}`}
                              >
                                <Icon name="eye" /> View
                              </button>
                            )}
                            {showDeleteControls && (
                              <button
                                type="button"
                                className="admin-secondary-button row-edit-button registration-delete-button"
                                onClick={() => handleDeleteOne(scan)}
                                disabled={admin.busy}
                                aria-label={`Delete scan record ${scan.publicId || scan.id}`}
                              >
                                <Icon name="trash" /> Delete
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {pagination.pageCount > 1 && (
            <nav className="admin-pagination" aria-label="Scan history pagination">
              <span>
                Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}
              </span>
              <div>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={pagination.page <= 1}
                >
                  Previous
                </button>
                <span className="admin-pagination-page">
                  Page {pagination.page} of {pagination.pageCount}
                </span>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => setPage((p) => Math.min(pagination.pageCount, p + 1))}
                  disabled={pagination.page >= pagination.pageCount}
                >
                  Next
                </button>
              </div>
            </nav>
          )}
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <span className="empty-calendar"><Icon name="history" /></span>
          <h3>{hasActiveFilters ? 'No matching scan records' : 'No QR scans recorded yet'}</h3>
          <p>{hasActiveFilters ? 'Try adjusting or clearing your filters.' : 'Verified and rejected QR scans will appear here automatically.'}</p>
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