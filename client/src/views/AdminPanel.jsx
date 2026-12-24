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
import {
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
    () => (event ? event.isPublished !== false : admin.canPublishEvents),
  )
  const [timeSlotsEnabled, setTimeSlotsEnabled] = useState(() => event?.timeSlotsEnabled === true)
  const [dynamicPricingEnabled, setDynamicPricingEnabled] = useState(() => event?.dynamicPricingEnabled === true)
  const [highlightsEnabled, setHighlightsEnabled] = useState(() => event?.highlightsEnabled === true)
  const [verifiedHighlightsPassword, setVerifiedHighlightsPassword] = useState('')
  const [showHighlightsVerifyModal, setShowHighlightsVerifyModal] = useState(false)
  const [highlightsToggleBusy, setHighlightsToggleBusy] = useState(false)
  const [assignedOrganizerId, setAssignedOrganizerId] = useState(() => (
    event?.organizerId != null ? String(event.organizerId) : ''
  ))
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
      await onReload()
    } else {
      setFormError(admin.getLastError() || admin.error || 'Unable to update booking state.')
    }
  }

  const isPersistedEventEnded = isEditing && getEventStateMeta(event).bookingState === 'ended'
  const isHighlightsPermissionLocked = admin.isOrganizer && !admin.canEnableHighlights && !highlightsEnabled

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

  const passes = Array.isArray(event?.passes) ? event.passes : []
  const timeSlots = Array.isArray(event?.timeSlots) ? event.timeSlots : []
  const totalSold = passes.reduce((sum, pass) => sum + Number(pass.soldSlots || 0), 0)
  const totalCapacity = passes.reduce((sum, pass) => sum + Number(pass.totalSlots || 0), 0)
  const quickAction = isEditing ? getQuickBookingAction(event) : null
  const showQuickAction = Boolean(
    quickAction && (quickAction.tone !== 'publish' || admin.canPublishEvents),
  )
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
            {isEditing ? `${formatEntityRef(event.publicId, event.id, 'EVENT #')} · ${eventTimeZone}` : `NEW EVENT · ${eventTimeZone}`}
          </span>
          <div className="event-editor-title-row">
            <h1>{isEditing ? (name || event.name) : 'Create new event'}</h1>
            <span className={`admin-status is-${livePreview.meta.tone}`}>
              {livePreview.meta.label}
            </span>
            <span className={`admin-phase-pill phase-${livePreview.meta.eventPhase}`}>
              <i aria-hidden="true" />
              {livePreview.meta.eventPhaseLabel}
            </span>
          </div>
          <p className="event-editor-subtitle">
            {isEditing
              ? 'Update schedule, booking window, visibility, passes, and time slots.'
              : 'Configure event details and booking controls. You can add passes and time slots immediately after creating.'}
          </p>
        </div>
        {isEditing && (
          <div className="event-editor-header-actions">
            {showQuickAction && (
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
                        {admin.organizers.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.name} ({account.email}) · {getRoleLabel(account.role)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                <div className="event-editor-toggles">
                  <label className={`admin-feature-toggle${!admin.canUseTimeSlots && !timeSlotsEnabled ? ' is-locked' : ''}`}>
                    <input
                      name="timeSlotsEnabled"
                      type="checkbox"
                      checked={timeSlotsEnabled}
                      disabled={!admin.canUseTimeSlots && !timeSlotsEnabled}
                      onChange={(e) => setTimeSlotsEnabled(e.target.checked)}
                    />
                    <span>
                      <strong>Enable time-slot booking</strong>
                      <small>
                        {admin.canUseTimeSlots
                          ? 'Visitors pick a specific visit time slot for this event.'
                          : 'Restricted by Super Admin permissions for your organizer account.'}
                      </small>
                    </span>
                  </label>
                  <label className={`admin-feature-toggle${!admin.canUseDynamicPricing && !dynamicPricingEnabled ? ' is-locked' : ''}`}>
                    <input
                      name="dynamicPricingEnabled"
                      type="checkbox"
                      checked={dynamicPricingEnabled}
                      disabled={!admin.canUseDynamicPricing && !dynamicPricingEnabled}
                      onChange={(e) => setDynamicPricingEnabled(e.target.checked)}
                    />
                    <span>
                      <strong>Enable capacity-based dynamic pricing</strong>
                      <small>
                        {admin.canUseDynamicPricing
                          ? 'Under 50% remaining: +5%; under 25%: +10%; under 10%: +15%. Uses pass or slot capacity.'
                          : 'Restricted by Super Admin permissions for your organizer account.'}
                      </small>
                    </span>
                  </label>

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
                      <label className={`admin-secondary-button compact-button event-media-upload-btn${admin.busy || Boolean(mediaBusySlot) ? ' is-disabled' : ''}`}>
                        <Icon name={cardImagePreview ? 'replace' : 'upload'} />
                        <span>{cardImagePreview ? 'Replace' : 'Upload card'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          disabled={admin.busy || Boolean(mediaBusySlot)}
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
                          disabled={admin.busy || Boolean(mediaBusySlot)}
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
                      <label className={`admin-secondary-button compact-button event-media-upload-btn${admin.busy || Boolean(mediaBusySlot) ? ' is-disabled' : ''}`}>
                        <Icon name={bannerImagePreview ? 'replace' : 'upload'} />
                        <span>{bannerImagePreview ? 'Replace' : 'Upload banner'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          disabled={admin.busy || Boolean(mediaBusySlot)}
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
                          disabled={admin.busy || Boolean(mediaBusySlot)}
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
                      disabled={!admin.canPublishEvents && !isPublished}
                      className={`booking-segment-card${isPublished ? ' is-selected' : ''}${!admin.canPublishEvents && !isPublished ? ' is-locked' : ''}`}
                      onClick={() => setIsPublished(true)}
                    >
                      <strong>Published</strong>
                      <small>
                        {admin.canPublishEvents
                          ? 'Visible on the visitor portal according to booking state.'
                          : 'Publishing requires Super Admin approval on your account.'}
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
                          {pass.publicId ? `${pass.publicId} · ` : ''}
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
                        {admin.canDeleteRecords && (
                          <button
                            type="button"
                            className="icon-button small-icon-button danger-icon"
                            onClick={async () => {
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
                            aria-label={`Move ${pass.name} to trash`}
                          >
                            <Icon name="trash" />
                          </button>
                        )}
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
          eventId={event.publicId || event.id}
          pass={passDialog.id ? passDialog : null}
          admin={admin}
          onClose={() => setPassDialog(null)}
          onSaved={async () => {
            setPassDialog(null)
            await onReload()
          }}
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

function EventEditorPage({ mode, eventId, admin, onBack, onViewRegistrations, onCreated }) {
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
              <button className="admin-primary-button" disabled={busy || admin.busy}>{busy || admin.busy ? 'Saving…' : 'Save time slot'} <Icon name="arrow" /></button>
            </div>
          </form>
        </section>
    </div>,
    document.body,
  )
}

function TimeSlotManagement({ event, admin, onChange }) {
  const confirmAction = useAdminConfirm()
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
    const startLabel = String(slot.startTime).slice(0, 5)
    const endLabel = String(slot.endTime).slice(0, 5)
    const ok = await confirmAction({
      kicker: 'REMOVE TIME SLOT',
      title: `Remove time slot ${startLabel}–${endLabel}?`,
      description: `This permanently removes the schedule slot on ${slot.slotDate} (${startLabel}–${endLabel}) from this event.`,
      note: 'Only unused time slots without active bookings can be removed.',
      confirmLabel: 'Remove slot',
      tone: 'danger',
    })
    if (!ok) return
    setError('')
    setBusy(true)
    try {
      const removed = await admin.removeTimeSlot(event.publicId || event.id, slot.id)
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
          {admin.canUseTimeSlots && (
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
              ><Icon name="trash" /></button>
            </div>
          )}
        </div>)}
      </div> : <p className="admin-muted">No time slots configured yet.</p>}
      {admin.canUseTimeSlots ? (
        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="admin-form-grid">
            <label>Date<DateTimePicker type="date" name="slotDate" label="Time slot date" min={minSlotDate} max={eventEndDate} today={nowParts.date} value={slotDate} onChange={handleSlotDateChange} placeholder="Select date" required /></label>
            <label>Starts<DateTimePicker type="time" name="startTime" label="Time slot starts" min={slotDate === eventStartDate ? eventStartTime : undefined} max={slotDate === eventEndDate ? eventEndTime : undefined} value={startTime} onChange={handleSlotStartChange} placeholder="Select start time" required /></label>
            <label>Ends<DateTimePicker type="time" name="endTime" label="Time slot ends" min={minEndTime} max={slotDate === eventEndDate ? eventEndTime : undefined} value={endTime} onChange={handleSlotEndChange} initialFocusValue={startTime || undefined} placeholder="Select end time" required /></label>
          </div>
          <p className="admin-muted">Each time slot uses the capacity configured on each pass. Availability is tracked separately for every pass, date, and time.</p>
          {error && <p className="admin-form-error" role="alert">{error}</p>}
          <button className="admin-primary-button" disabled={busy || admin.busy}>{busy || admin.busy ? 'Saving…' : 'Add time slot'} <Icon name="arrow" /></button>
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
    </section>
  )
}

function PassDialog({ eventId, pass, admin, onClose, onSaved }) {
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const result = await admin.savePass(eventId, pass?.publicId || pass?.id, {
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
  const [registrationDateMode, setRegistrationDateMode] = useState('all')
  const [registrationSpecificDate, setRegistrationSpecificDate] = useState(todayDateKey)
  const [eventPage, setEventPage] = useState(1)
  const [registrationPage, setRegistrationPage] = useState(1)
  const [eventSort, setEventSort] = useState(EMPTY_SORT)
  const [overviewEventSort, setOverviewEventSort] = useState(EMPTY_SORT)
  const [registrationSort, setRegistrationSort] = useState(EMPTY_SORT)
  const [overviewRegistrationSort, setOverviewRegistrationSort] = useState(EMPTY_SORT)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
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
    || registrationDateMode !== 'all',
  )
  function clearRegistrationFilters() {
    setRegistrationSearch('')
    setRegistrationOrganizerFilter('all')
    setRegistrationEventFilter('all')
    setRegistrationStatusFilter('all')
    setRegistrationDateMode('all')
    setRegistrationSpecificDate(todayDateKey)
    setRegistrationPage(1)
  }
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
          <div className="sidebar-section-label">{admin.isGateStaff ? 'GATE CHECK-IN' : 'WORKSPACE'}</div>
          <nav className="admin-nav" aria-label="Admin navigation">
            {[
              ['overview', 'Overview', 'overview', !admin.isGateStaff],
              ['events', 'Events', 'events', !admin.isGateStaff],
              ['highlights', 'Sponsors & Guests', 'sparkles', admin.canManageHighlights],
              ['registrations', 'Registrations', 'registrations', !admin.isGateStaff],
              ['trash', 'Trash', 'trash', !admin.isGateStaff],
              ['scanner', 'Scan QR', 'qr', admin.canScanQr],
              ['scan-history', 'Scan History', 'history', admin.canViewScanHistory],
              ['gate-staff', 'Gate Staff', 'badge', admin.canManageGateStaff],
            ].filter(([, , , visible]) => visible).map(([section, label, icon]) => (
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
                {section === 'highlights' && (
                  <b>{admin.highlightsEnabledEvents.length}</b>
                )}
                {section === 'scan-history' && admin.totalScanCount?.totalScanCount != null && (
                  <b>{admin.totalScanCount.totalScanCount}</b>
                )}
                {section === 'gate-staff' && admin.gateStaff.length > 0 && (
                  <b>{admin.gateStaff.length}</b>
                )}
              </button>
            ))}
          </nav>
          {admin.isSuperAdmin && (
            <>
              <div className="sidebar-section-label sidebar-section-divider">SUPER ADMIN</div>
              <nav className="admin-nav" aria-label="Super Admin navigation">
                {[
                  ['organizers', 'Organizers', 'shield'],
                  ['users', 'Users', 'users'],
                  ['audit-logs', 'Audit Log', 'audit'],
                  ['settings', 'Settings', 'settings'],
                ].map(([section, label, icon]) => {
                  const organizersBadge = admin.organizers.length || admin.platformOverview?.accounts?.organizers || 0
                  const usersBadge = admin.users.length || admin.platformOverview?.accounts?.total || 0
                  const auditBadge = admin.platformOverview?.auditLogCount ?? admin.auditLogsMeta?.total ?? 0
                  return (
                    <button
                      key={section}
                      className={admin.section === section ? 'admin-nav-active' : ''}
                      onClick={() => changeSection(section)}
                    >
                      <Icon name={icon} />
                      <span>{label}</span>
                      {section === 'organizers' && organizersBadge > 0 && (
                        <b>{organizersBadge}</b>
                      )}
                      {section === 'users' && usersBadge > 0 && (
                        <b>{usersBadge}</b>
                      )}
                      {section === 'audit-logs' && auditBadge > 0 && (
                        <b>{auditBadge}</b>
                      )}
                    </button>
                  )
                })}
              </nav>
            </>
          )}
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
        )}        <div><span className="admin-breadcrumb">{['organizers', 'users', 'audit-logs', 'settings'].includes(admin.section) ? 'Super Admin' : admin.isGateStaff ? 'Gate Check-In' : 'Workspace'}</span><span className="breadcrumb-divider">/</span><strong>{admin.registrationId ? `Registration ${formatEntityRef(null, admin.registrationId)}` : admin.eventEditorMode === 'new' ? 'New event' : admin.eventEditorMode === 'manage' ? `Manage ${formatEntityRef(null, admin.managedEventId, 'event #')}` : admin.section === 'overview' ? 'Overview' : admin.section === 'events' ? 'Events' : admin.section === 'highlights' ? 'Sponsors & Guests' : admin.section === 'trash' ? 'Trash' : admin.section === 'scanner' ? 'Scan QR' : admin.section === 'scan-history' ? 'Scan History' : admin.section === 'gate-staff' ? 'Gate Staff' : admin.section === 'organizers' ? 'Organizers' : admin.section === 'users' ? 'Users' : admin.section === 'audit-logs' ? 'Audit Log' : admin.section === 'settings' ? 'Platform Settings' : 'Registrations'}</strong></div><button className="admin-refresh" onClick={() => admin.refresh()} disabled={admin.loading}><Icon name="refresh" /> <span>{admin.loading ? 'Refreshing' : 'Refresh data'}</span></button></header>
        <div className="admin-content">
          {admin.error && <div className="admin-alert" role="alert"><span>{admin.error}</span><button onClick={() => admin.refresh()}>Retry</button></div>}
          {admin.section === 'overview' && <>
            <div className="admin-page-title"><div><span className="admin-kicker">{admin.isSuperAdmin ? 'SUPER ADMIN · PLATFORM CONTROL' : 'ORGANIZER OPERATIONS'}</span><h1>Overview</h1><p>{admin.isSuperAdmin ? 'Unified view of platform accounts, approvals, database health, events, and revenue.' : 'A clear view of your events and attendance.'}</p></div>{admin.canCreateEvents && <button className="admin-primary-button" onClick={createNewEvent}><Icon name="plus" /> New event</button>}</div>
            {admin.isSuperAdmin ? (
              <SuperAdminDashboardBlock
                admin={admin}
                summary={summary}
                onNavigate={changeSection}
                onManageEvent={editEvent}
                onPublishDraft={handlePublishDraft}
              />
            ) : (
              <div className="admin-metrics">
                <Metric label="Total revenue" value={formatMoney(summary.totalRevenue)} note="Across all registrations" icon="overview" accent="green" />
                <Metric label="Registrations" value={summary.totalRegistrations ?? '—'} note={`${summary.totalSoldSlots ?? 0} tickets reserved`} icon="registrations" accent="coral" />
                <Metric label="Booking open" value={summary.activeEvents ?? '—'} note={`${summary.upcomingEvents ?? 0} upcoming · ${(summary.closedEvents ?? 0) + (summary.draftEvents ?? 0)} closed/draft`} icon="events" accent="gold" />
                <Metric label="Pass types" value={summary.totalPasses ?? '—'} note="Across all events" icon="overview" accent="blue" />
              </div>
            )}
            <section className="admin-panel-section">
              <div className="admin-section-heading"><div><span className="admin-kicker">YOUR CALENDAR</span><h2>Recent events</h2></div><button className="admin-link-button" onClick={() => changeSection('events')}>View all <Icon name="arrow" /></button></div>
              <EventTable
                events={overviewEvents}
                allEvents={overviewEvents}
                onEdit={editEvent}
                onView={viewEventRegistrations}
                onQuickToggle={handleQuickBookingToggle}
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
            />
          ) : admin.section === 'events' && <>
            <div className="admin-page-title">
              <div><span className="admin-kicker">EVENT CATALOG</span><h1>Events</h1><p>Create events, control booking windows, and manage passes.</p></div>
              <div className="scan-history-header-actions">
                {admin.isSuperAdmin && (
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => downloadEventsCsv(filteredEvents, { includeOrganizer: true })}
                    disabled={filteredEvents.length === 0}
                  >
                    <Icon name="download" /> Export CSV
                  </button>
                )}
                {admin.canCreateEvents && <button className="admin-primary-button" onClick={createNewEvent}><Icon name="plus" /> New event</button>}
              </div>
            </div>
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
                  {admin.isSuperAdmin && (
                    <button
                      type="button"
                      className="admin-secondary-button"
                      onClick={() => downloadRegistrationsCsv(filteredRegistrations, { includeOrganizer: true })}
                      disabled={filteredRegistrations.length === 0}
                    >
                      <Icon name="download" /> Export CSV
                    </button>
                  )}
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

          {admin.section === 'organizers' && admin.isSuperAdmin && (
            <OrganizersSection admin={admin} />
          )}

          {admin.section === 'users' && admin.isSuperAdmin && (
            <UsersDirectorySection admin={admin} currentUserId={visitor.userId} />
          )}

          {admin.section === 'audit-logs' && admin.isSuperAdmin && (
            <AuditLogsSection admin={admin} />
          )}

          {admin.section === 'settings' && admin.isSuperAdmin && (
            <PlatformSettingsSection admin={admin} />
          )}
        </div>
      </main>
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
        const secondaryNote = getEventSecondaryStateNote(event, meta)
        const rawQuickAction = onQuickToggle ? getQuickBookingAction(event) : null
        const quickAction = rawQuickAction && (rawQuickAction.tone !== 'publish' || canPublish)
          ? rawQuickAction
          : null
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
          <td><strong className="table-primary">{event.name}</strong><span className="table-secondary">{event.publicId ? `${event.publicId} · ` : ''}{event.description || 'No description added'}</span></td>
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
          <td><strong className="table-primary">{registration.attendeeName || 'Visitor'}</strong><span className="table-secondary">{registration.publicId ? `${registration.publicId} · ` : ''}{registration.email || 'No email provided'}</span></td>
          <td><strong className="table-primary">{registrationEventName(registration)}</strong><span className="table-secondary">{registrationPassName(registration)}{registrationPassPrice(registration) != null && ` · ${formatMoney(registrationPassPrice(registration))} per person`}</span></td>
          <td><span className="table-date">{formatDate(registration.createdAt, true)}</span></td>
          <td><span className="table-date">{formatDate(registration.selectedDate)}</span></td>
          <td><span className="people-count">{registration.quantity ?? 1}</span></td>
          <td><strong className="amount-cell">{formatMoney(registration.amount)}</strong></td>
          <td><span className={`payment-status ${registration.status}`}>{registration.status}</span></td>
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
  const [organizerFilter, setOrganizerFilter] = useState('all')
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
    if (admin.isSuperAdmin && organizerFilter !== 'all') filters.organizerId = organizerFilter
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
    admin.isSuperAdmin,
    organizerFilter,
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
  const facets = meta.facets || { scanners: [], organizers: [] }
  const stats = admin.totalScanCount || {}
  const progress = admin.checkInProgress

  const organizerOptions = useMemo(() => {
    const map = new Map()
    for (const org of admin.organizers || []) {
      map.set(String(org.publicId || org.id), {
        value: org.publicId || String(org.id),
        label: org.name || org.email,
      })
    }
    for (const org of facets.organizers || []) {
      const key = String(org.publicId || org.id)
      if (!map.has(key)) {
        map.set(key, { value: key, label: org.name })
      }
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label))
  }, [admin.organizers, facets.organizers])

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
    || (admin.isSuperAdmin && organizerFilter !== 'all')
    || scannerFilter !== 'all'
    || resultFilter !== 'all'
    || methodFilter !== 'all'
    || dateFilterMode !== 'all',
  )

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setEventFilter('all')
    setOrganizerFilter('all')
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
      downloadScanHistoryCsv(exportRows, { includeOrganizer: admin.isSuperAdmin })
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
            {admin.isSuperAdmin
              ? 'PLATFORM ENTRY AUDIT'
              : admin.isGateStaff
                ? 'GATE CHECK-IN LOG'
                : 'ENTRY TRACKING'}
          </span>
          <h1>Scan History</h1>
          <p>
            {admin.isSuperAdmin
              ? 'Audit every allowed, repeated, and rejected check-in across all organizers and gate staff.'
              : 'Monitor live check-in progress and verify entry attempts across your events.'}
          </p>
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

          {admin.isSuperAdmin && organizerOptions.length > 0 && (
            <select
              className="admin-filter-select"
              aria-label="Filter by organizer"
              value={organizerFilter}
              onChange={(event) => {
                setOrganizerFilter(event.target.value)
                setPage(1)
              }}
            >
              <option value="all">All organizers</option>
              {organizerOptions.map((org) => (
                <option key={org.value} value={org.value}>{org.label}</option>
              ))}
            </select>
          )}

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
                  {admin.isSuperAdmin && (
                    <SortableTh label="ORGANIZER" sortKey="organizer" sortState={sortState} onSort={handleSort} />
                  )}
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
                  const resultClass = scan.scanResult === 'allowed'
                    ? 'is-allowed'
                    : scan.scanResult === 'repeated'
                      ? 'is-repeated'
                      : isExpiredRejection
                        ? 'is-expired'
                        : 'is-rejected'
                  const resultLabel = scan.scanResult === 'allowed'
                    ? 'Allowed'
                    : scan.scanResult === 'repeated'
                      ? `Repeated (#${scan.scanNumber ?? 2})`
                      : isExpiredRejection
                        ? 'Expired'
                        : 'Rejected'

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
                      {admin.isSuperAdmin && (
                        <td>
                          <strong className="table-primary">{scan.organizerName || 'Platform'}</strong>
                          <span className="table-secondary">{scan.organizerPublicId || '—'}</span>
                        </td>
                      )}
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