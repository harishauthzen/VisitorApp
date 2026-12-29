import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAdminConfirm } from '../controllers/useAdminConfirm.js'
import { resolveMediaUrl } from '../models/visitorModel.js'
import {
  getHighlightCategoryMeta,
  getHighlightInitials,
  HIGHLIGHT_CATEGORIES,
} from '../utils/highlights.js'
import { formatEntityRef } from '../utils/publicId.js'
import { getEventStateMeta } from '../utils/eventState.js'

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export function HighlightsPasswordModal({
  eventName,
  busy = false,
  onVerify,
  onClose,
}) {
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape' && !submitting && !busy) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, submitting, busy])

  async function handleSubmit(event) {
    event.preventDefault()
    if (!password.trim()) {
      setError('Please enter your organizer account password to continue.')
      inputRef.current?.focus()
      return
    }
    setError('')
    setSubmitting(true)
    try {
      const result = await onVerify(password)
      if (!result?.ok) {
        setError(result?.message || 'Incorrect account password. Verification failed.')
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !submitting && !busy) onClose()
      }}
    >
      <section
        className="admin-dialog highlights-password-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="highlights-verify-title"
      >
        <div className="admin-dialog-heading">
          <div className="highlights-verify-head-copy">
            <span className="admin-kicker">SECURITY VERIFICATION</span>
            <h2 id="highlights-verify-title">Verify password to enable</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={submitting || busy}
            aria-label="Close password verification"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="highlights-verify-banner">
            <span className="highlights-verify-shield" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" />
                <rect x="9.5" y="10.5" width="5" height="4.5" rx="1" />
                <path d="M10.5 10.5V9a1.5 1.5 0 0 1 3 0v1.5" />
              </svg>
            </span>
            <div>
              <strong>Unlock Sponsors, Chief Guests &amp; Celebrities</strong>
              <p>
                Confirm your organizer password to enable this showcase for{' '}
                <b>{eventName || 'this event'}</b>. Once enabled, the{' '}
                <b>Sponsors &amp; Guests</b> tab will appear in your sidebar below Events.
              </p>
            </div>
          </div>

          <label className="highlights-password-label">
            Account password
            <div className="highlights-password-input-wrap">
              <input
                ref={inputRef}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (error) setError('')
                }}
                autoComplete="current-password"
                placeholder="Enter your organizer account password"
                disabled={submitting || busy}
                required
              />
              <button
                type="button"
                className="highlights-password-eye"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={submitting || busy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-primary-button"
              disabled={submitting || busy}
            >
              {submitting || busy ? 'Verifying…' : 'Verify & Enable'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function HighlightEditorDialog({
  eventId,
  item,
  defaultCategory = 'sponsor',
  defaultSortOrder = 0,
  admin,
  onSaved,
  onClose,
}) {
  const confirmAction = useAdminConfirm()
  const isEditing = Boolean(item?.id)
  const initialCategory = item?.category || defaultCategory
  const initialName = item?.name || ''
  const initialRoleTitle = item?.roleTitle || ''
  const initialDescription = item?.description || ''
  const initialSortOrder = item?.sortOrder != null ? String(item.sortOrder) : String(defaultSortOrder)
  const initialIsActive = item ? item.isActive !== false : true

  const [category, setCategory] = useState(initialCategory)
  const [name, setName] = useState(initialName)
  const [roleTitle, setRoleTitle] = useState(initialRoleTitle)
  const [description, setDescription] = useState(initialDescription)
  const [sortOrder, setSortOrder] = useState(initialSortOrder)
  const [isActive, setIsActive] = useState(initialIsActive)
  const [currentImageUrl, setCurrentImageUrl] = useState(item?.imageUrl || '')
  const [pendingFile, setPendingFile] = useState(null)
  const [mediaBusyAction, setMediaBusyAction] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const parsedSortOrder = Number(sortOrder)
  const isFormValid = Boolean(
    name.trim()
    && sortOrder !== ''
    && Number.isInteger(parsedSortOrder)
    && parsedSortOrder >= 0
    && parsedSortOrder <= 9999,
  )
  const hasChanges = !isEditing || (
    category !== initialCategory
    || name.trim() !== initialName.trim()
    || roleTitle.trim() !== initialRoleTitle.trim()
    || description.trim() !== initialDescription.trim()
    || Number(sortOrder) !== Number(initialSortOrder)
    || isActive !== initialIsActive
  )

  const pendingPreviewUrl = useMemo(
    () => (pendingFile ? URL.createObjectURL(pendingFile) : ''),
    [pendingFile],
  )

  useEffect(() => () => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl)
  }, [pendingPreviewUrl])

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape' && !saving && !mediaBusyAction) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, saving, mediaBusyAction])

  const categoryMeta = getHighlightCategoryMeta(category)
  const previewSrc = pendingPreviewUrl || resolveMediaUrl(currentImageUrl)

  async function handleFilePick(fileList) {
    const file = fileList?.[0]
    if (!file) return
    setError('')
    if (!ALLOWED_IMAGE_TYPES.includes(String(file.type || '').toLowerCase())) {
      setError('Only JPG, PNG, WebP, and GIF images are supported.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Image size must be 5 MB or smaller.')
      return
    }

    if (!isEditing) {
      setPendingFile(file)
      return
    }

    setMediaBusyAction('upload')
    try {
      const updated = await admin.uploadEventHighlightImage(
        eventId,
        item.publicId || item.id,
        file,
      )
      if (updated) {
        setCurrentImageUrl(updated.imageUrl || '')
        await onSaved(false)
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to upload image.')
      }
    } finally {
      setMediaBusyAction('')
    }
  }

  async function handleImageRemove() {
    setError('')
    if (!isEditing) {
      setPendingFile(null)
      return
    }
    const ok = await confirmAction({
      kicker: 'REMOVE PHOTO',
      title: `Remove image for ${item?.name || 'this entry'}?`,
      description: 'The uploaded portrait photo will be removed. The entry will remain saved and display initials instead.',
      confirmLabel: 'Remove image',
      tone: 'warning',
    })
    if (!ok) return
    setMediaBusyAction('remove')
    try {
      const updated = await admin.removeEventHighlightImage(
        eventId,
        item.publicId || item.id,
      )
      if (updated) {
        setCurrentImageUrl('')
        await onSaved(false)
      } else {
        setError(admin.getLastError() || admin.error || 'Unable to remove image.')
      }
    } finally {
      setMediaBusyAction('')
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Please enter a name for this sponsor or guest.')
      return
    }
    const parsedOrder = Number(sortOrder)
    if (!Number.isInteger(parsedOrder) || parsedOrder < 0 || parsedOrder > 9999) {
      setError('Display order must be a whole number between 0 and 9999.')
      return
    }

    setError('')
    setSaving(true)
    try {
      const payload = {
        category,
        name: trimmedName,
        roleTitle: roleTitle.trim(),
        description: description.trim(),
        sortOrder: parsedOrder,
        isActive,
      }

      if (isEditing) {
        const updated = await admin.updateEventHighlight(
          eventId,
          item.publicId || item.id,
          payload,
        )
        if (!updated) {
          setError(admin.getLastError() || admin.error || 'Unable to update entry.')
          return
        }
        await onSaved(true)
      } else {
        const created = await admin.createEventHighlight(eventId, payload)
        if (!created) {
          setError(admin.getLastError() || admin.error || 'Unable to create entry.')
          return
        }
        if (pendingFile) {
          setMediaBusyAction('upload')
          try {
            const withImg = await admin.uploadEventHighlightImage(
              eventId,
              created.publicId || created.id,
              pendingFile,
            )
            if (!withImg) {
              setError(
                admin.getLastError()
                || 'Entry created, but image upload failed. You can edit it to retry uploading.',
              )
              await onSaved(false)
              return
            }
          } finally {
            setMediaBusyAction('')
          }
        }
        await onSaved(true)
      }
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !saving && !mediaBusyAction) onClose()
      }}
    >
      <section
        className="admin-dialog highlight-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="highlight-editor-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">
              {isEditing
                ? formatEntityRef(item.publicId, item.id, 'ENTRY #')
                : 'NEW LINEUP ENTRY'}
            </span>
            <h2 id="highlight-editor-title">
              {isEditing ? `Edit ${item.name}` : 'Add Sponsor or Guest'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={saving || Boolean(mediaBusyAction)}
            aria-label="Close sponsor or guest editor"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="highlight-category-picker">
            <span className="booking-control-label">Category</span>
            <div className="highlight-category-grid" role="radiogroup" aria-label="Entry category">
              {HIGHLIGHT_CATEGORIES.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  role="radio"
                  aria-checked={category === cat.key}
                  className={`highlight-cat-option tone-${cat.tone}${category === cat.key ? ' is-selected' : ''}`}
                  onClick={() => setCategory(cat.key)}
                  disabled={saving}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="highlight-editor-media-row">
            <div className={`highlight-upload-preview${previewSrc ? ' has-image' : ''}${mediaBusyAction ? ' is-loading' : ''}`}>
              {previewSrc ? (
                <img src={previewSrc} alt={name || categoryMeta.label} />
              ) : (
                <span className={`highlight-avatar-fallback tone-${categoryMeta.tone}`}>
                  {getHighlightInitials(name || categoryMeta.label)}
                </span>
              )}
              {mediaBusyAction && (
                <div
                  className={`event-media-skeleton${mediaBusyAction === 'remove' ? ' is-removing' : ''}`}
                  role="status"
                  aria-live="polite"
                  aria-label={mediaBusyAction === 'remove' ? 'Removing image' : 'Uploading image'}
                >
                  <span className="event-media-skeleton-shimmer" aria-hidden="true" />
                  <span className="event-media-drive-track" aria-hidden="true">
                    <span className="event-media-drive-bar" />
                  </span>
                </div>
              )}
            </div>

            <div className="highlight-upload-copy">
              <strong>{category === 'sponsor' ? 'Brand Logo / Photo' : 'Portrait / Photo'}</strong>
              <small>
                {category === 'sponsor'
                  ? 'Upload a crisp sponsor logo or brand visual (JPG, PNG, WebP · Max 5 MB).'
                  : 'Upload a clear portrait photo for the event details page (JPG, PNG, WebP · Max 5 MB).'}
              </small>
              <div className="highlight-upload-btns">
                <label className={`admin-secondary-button compact-button event-media-upload-btn${saving || Boolean(mediaBusyAction) ? ' is-disabled' : ''}`}>
                  <span>{previewSrc ? 'Replace image' : 'Upload image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={saving || Boolean(mediaBusyAction)}
                    onChange={(e) => {
                      handleFilePick(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </label>
                {previewSrc && (
                  <button
                    type="button"
                    className="admin-secondary-button compact-button event-media-remove-btn"
                    disabled={saving || Boolean(mediaBusyAction)}
                    onClick={handleImageRemove}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="admin-form-grid">
            <label>
              Full Name / Brand Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                placeholder={category === 'sponsor' ? 'e.g. Horizon Tech Labs' : 'e.g. Dr. Meera Kapoor'}
                required
              />
            </label>
            <label>
              Role / Title / Tier (optional)
              <input
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                maxLength={120}
                placeholder={categoryMeta.placeholderRole}
              />
            </label>
          </div>

          <label>
            <span className="optional-field-head">
              <span>Description / Bio (optional)</span>
              <small className="highlight-char-count">{description.length} / 1000</small>
            </span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder={categoryMeta.placeholderDesc}
            />
          </label>

          <div className="admin-form-grid highlight-bottom-grid">
            <label>
              Display order
              <input
                type="number"
                min="0"
                max="9999"
                step="1"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
              />
            </label>
            <label
              className="admin-feature-toggle highlight-active-toggle"
              title="Uncheck to keep this entry hidden as a draft"
            >
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <span>
                <strong>Visible on event page</strong>
              </span>
            </label>
          </div>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={saving || Boolean(mediaBusyAction)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-primary-button"
              disabled={saving || Boolean(mediaBusyAction) || !isFormValid || (isEditing && !hasChanges)}
              title={isEditing && !hasChanges ? 'Make a change before saving' : undefined}
            >
              {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Add to event'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

export default function EventHighlightsSection({ admin }) {
  const confirmAction = useAdminConfirm()
  const location = useLocation()
  const navigate = useNavigate()
  const enabledEvents = useMemo(
    () => admin.highlightsEnabledEvents || [],
    [admin.highlightsEnabledEvents],
  )
  const queryEventParam = new URLSearchParams(location.search).get('event') || ''

  const selectedEvent = useMemo(() => {
    if (!enabledEvents.length) return null
    if (queryEventParam) {
      const matched = enabledEvents.find(
        (evt) =>
          String(evt.publicId || '').toUpperCase() === queryEventParam.toUpperCase()
          || String(evt.id) === queryEventParam,
      )
      if (matched) return matched
    }
    return enabledEvents[0]
  }, [enabledEvents, queryEventParam])

  const selectedEventId = selectedEvent ? (selectedEvent.publicId || String(selectedEvent.id)) : ''
  const isSelectedEventEnded = Boolean(
    selectedEvent && getEventStateMeta(selectedEvent).bookingState === 'ended',
  )
  const isPermissionRestricted = !admin.canEnableHighlights
  const isReadOnly = isSelectedEventEnded || isPermissionRestricted
  const { getEventHighlights } = admin

  const [items, setItems] = useState([])
  const [loadedKey, setLoadedKey] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [editorState, setEditorState] = useState(null)

  const currentFetchKey = selectedEventId
    ? `${selectedEventId}:${admin.detailRefreshKey}:${reloadTick}`
    : ''
  const loadingItems = Boolean(selectedEventId) && loadedKey !== currentFetchKey

  const reloadItems = useCallback(() => {
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    if (!selectedEventId) return undefined
    let active = true
    getEventHighlights(selectedEventId)
      .then((result) => {
        if (!active) return
        setLoadError('')
        setItems(Array.isArray(result?.items) ? result.items : [])
      })
      .catch((error) => {
        if (!active) return
        setLoadError(error.message || 'Unable to load sponsors and guests.')
        setItems([])
      })
      .finally(() => {
        if (active) setLoadedKey(currentFetchKey)
      })
    return () => {
      active = false
    }
  }, [selectedEventId, currentFetchKey, getEventHighlights])

  function handleSelectEvent(nextEventId) {
    setCategoryFilter('all')
    setSearch('')
    navigate(`/admin/highlights?event=${encodeURIComponent(nextEventId)}`, { replace: true })
  }

  const categoryCounts = useMemo(() => {
    const counts = { all: items.length }
    for (const cat of HIGHLIGHT_CATEGORIES) counts[cat.key] = 0
    for (const item of items) {
      counts[item.category] = (counts[item.category] || 0) + 1
    }
    return counts
  }, [items])

  const sortedItems = useMemo(
    () => [...items].sort(
      (a, b) => (Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)) || (Number(a.id ?? 0) - Number(b.id ?? 0)),
    ),
    [items],
  )

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return sortedItems.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
      if (!q) return true
      const catLabel = getHighlightCategoryMeta(item.category).label
      const haystack = `${item.publicId || ''} ${item.name || ''} ${item.roleTitle || ''} ${item.description || ''} ${catLabel}`.toLowerCase()
      return haystack.includes(q)
    })
  }, [sortedItems, categoryFilter, search])

  const isSearchActive = Boolean(search.trim())

  const reorderScope = useMemo(
    () => (categoryFilter === 'all'
      ? sortedItems
      : sortedItems.filter((entry) => entry.category === categoryFilter)),
    [sortedItems, categoryFilter],
  )

  async function handleMoveOrder(item, direction) {
    if (isSearchActive || isReadOnly) return
    const idx = reorderScope.findIndex((entry) => entry.id === item.id)
    const swapIdx = idx + direction
    if (idx < 0 || swapIdx < 0 || swapIdx >= reorderScope.length) return

    const neighbor = reorderScope[swapIdx]
    const globalIdxA = sortedItems.findIndex((entry) => entry.id === item.id)
    const globalIdxB = sortedItems.findIndex((entry) => entry.id === neighbor.id)
    if (globalIdxA < 0 || globalIdxB < 0) return

    const reordered = [...sortedItems]
    ;[reordered[globalIdxA], reordered[globalIdxB]] = [reordered[globalIdxB], reordered[globalIdxA]]

    const updates = reordered
      .map((entry, nextOrder) => ({ entry, nextOrder }))
      .filter(({ entry, nextOrder }) => Number(entry.sortOrder ?? -1) !== nextOrder)

    if (!updates.length) return
    await Promise.all(
      updates.map(({ entry, nextOrder }) =>
        admin.updateEventHighlight(selectedEventId, entry.publicId || entry.id, {
          sortOrder: nextOrder,
        }),
      ),
    )
    reloadItems()
  }

  async function handleToggleActive(item) {
    if (isReadOnly) return
    const updated = await admin.updateEventHighlight(
      selectedEventId,
      item.publicId || item.id,
      { isActive: !item.isActive },
    )
    if (updated) {
      reloadItems()
    }
  }

  async function handleDelete(item) {
    if (isReadOnly) return
    const ok = await confirmAction({
      kicker: 'DELETE ENTRY',
      title: `Delete “${item.name}”?`,
      description: `This removes “${item.name}” from ${selectedEvent?.name || 'this event'}’s Sponsors & Guests showcase.`,
      note: 'This entry and its uploaded portrait will be permanently removed.',
      confirmLabel: 'Delete entry',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await admin.deleteEventHighlight(selectedEventId, item.publicId || item.id)
    if (deleted) {
      reloadItems()
    }
  }

  if (!enabledEvents.length) {
    return (
      <section className="highlights-manager-page">
        <div className="admin-page-title">
          <div>
            <span className="admin-kicker">EVENT LINEUP &amp; PARTNERS</span>
            <h1>Sponsors &amp; Guests</h1>
            <p>Enable Sponsors &amp; Guests on an event from Event Management to add entries here.</p>
          </div>
        </div>
        <div className="admin-empty">
          <h3>No events have Sponsors &amp; Guests enabled</h3>
          <p>Open any event in Events → Manage, verify your password, and turn on Sponsors &amp; Guests.</p>
        </div>
      </section>
    )
  }

  const activeCount = items.filter((i) => i.isActive !== false).length
  const sponsorCount = categoryCounts.sponsor || 0
  const guestCount = items.length - sponsorCount

  return (
    <section className="highlights-manager-page">
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">EVENT LINEUP &amp; PARTNERS</span>
          <h1>Sponsors &amp; Guests</h1>
          <p>
            Manage sponsors, chief guests, anchors, celebrities, and special speakers showcased on your event details page.
          </p>
        </div>
        <div className="scan-history-header-actions">
          {selectedEvent && (
            <button
              type="button"
              className="admin-secondary-button"
              onClick={() => admin.openManageEvent(selectedEvent)}
            >
              Manage event
            </button>
          )}
          <button
            type="button"
            className="admin-primary-button"
            onClick={() => setEditorState({
              item: null,
              defaultCategory: categoryFilter !== 'all' ? categoryFilter : 'sponsor',
              defaultSortOrder: items.length,
            })}
            disabled={!selectedEventId || isReadOnly}
            title={isSelectedEventEnded
              ? 'Ended events are archived and cannot add new sponsors or guests'
              : isPermissionRestricted
                ? 'Sponsors & Guests editing is restricted by your Super Admin permissions'
                : undefined}
          >
            + Add Sponsor / Guest
          </button>
        </div>
      </div>

      {/* Active Event Switcher */}
      <div className="highlights-event-bar">
        <label className="highlights-event-select-group">
          <span className="qr-gate-label">MANAGING EVENT</span>
          <select
            className="admin-filter-select"
            value={selectedEventId}
            onChange={(e) => handleSelectEvent(e.target.value)}
            aria-label="Select event to manage sponsors and guests"
          >
            {enabledEvents.map((evt) => {
              const evtEnded = getEventStateMeta(evt).bookingState === 'ended'
              return (
                <option key={evt.id} value={evt.publicId || String(evt.id)}>
                  {evt.name}{evt.publicId ? ` (${evt.publicId})` : ''}{evtEnded ? ' · Ended' : ''}
                </option>
              )
            })}
          </select>
        </label>

        <div className="highlights-event-stats">
          <span><strong>{activeCount}</strong> visible</span>
          <span><strong>{sponsorCount}</strong> {sponsorCount === 1 ? 'sponsor' : 'sponsors'}</span>
          <span><strong>{guestCount}</strong> {guestCount === 1 ? 'guest / talent' : 'guests & talent'}</span>
        </div>
      </div>

      {isSelectedEventEnded && (
        <div className="highlights-ended-banner" role="status">
          <span className="admin-status is-ended">Event Ended</span>
          <p>
            This event has already ended. Saved sponsors and guests are shown in read-only archive mode and can no longer be added, edited, reordered, or deleted.
          </p>
        </div>
      )}

      {!isSelectedEventEnded && isPermissionRestricted && (
        <div className="highlights-ended-banner" role="status">
          <span className="admin-status is-closed">Read-Only</span>
          <p>
            Sponsors &amp; Guests editing has been restricted for your account by the Super Admin. Existing entries remain visible here in read-only mode.
          </p>
        </div>
      )}

      {/* Category Filter Chips + Search */}
      <div className="highlights-filter-bar">
        <div className="highlights-cat-chips" role="tablist" aria-label="Filter by category">
          <button
            type="button"
            role="tab"
            aria-selected={categoryFilter === 'all'}
            className={`highlights-cat-chip${categoryFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setCategoryFilter('all')}
          >
            <span>All</span>
            <b>{categoryCounts.all}</b>
          </button>
          {HIGHLIGHT_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              role="tab"
              aria-selected={categoryFilter === cat.key}
              className={`highlights-cat-chip tone-${cat.tone}${categoryFilter === cat.key ? ' is-active' : ''}`}
              onClick={() => setCategoryFilter(cat.key)}
            >
              <span>{cat.pluralLabel}</span>
              <b>{categoryCounts[cat.key] || 0}</b>
            </button>
          ))}
        </div>

        <label className="admin-search highlights-search-box">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, role, or description"
          />
        </label>
      </div>

      {loadError && (
        <div className="admin-alert" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={reloadItems}>Retry</button>
        </div>
      )}

      {loadingItems ? (
        <div className="admin-loading" aria-label="Loading sponsors and guests">
          <span /><span /><span />
        </div>
      ) : filteredItems.length ? (
        <div className="highlights-admin-grid">
          {filteredItems.map((item) => {
            const catMeta = getHighlightCategoryMeta(item.category)
            const imgSrc = resolveMediaUrl(item.imageUrl)
            const isSponsor = item.category === 'sponsor'
            const scopeIndex = reorderScope.findIndex((entry) => entry.id === item.id)
            const canMoveUp = !isSearchActive && !isReadOnly && scopeIndex > 0
            const canMoveDown = !isSearchActive && !isReadOnly && scopeIndex >= 0 && scopeIndex < reorderScope.length - 1
            const displayPosition = scopeIndex >= 0 ? scopeIndex + 1 : Number(item.sortOrder ?? 0) + 1
            return (
              <article
                key={item.id}
                className={`highlight-admin-card${item.isActive === false ? ' is-hidden-entry' : ''}`}
              >
                <div className={`highlight-admin-media${isSponsor ? ' is-sponsor' : ' is-guest'}${imgSrc ? ' has-image' : ''}`}>
                  {imgSrc ? (
                    <img src={imgSrc} alt={item.name} loading="lazy" />
                  ) : (
                    <div className={`highlight-avatar-fallback tone-${catMeta.tone}`}>
                      <span>{getHighlightInitials(item.name)}</span>
                    </div>
                  )}
                  {!isReadOnly && (
                    <div className="highlight-admin-order-controls" aria-label="Change display order">
                      <button
                        type="button"
                        className="highlight-order-btn"
                        onClick={() => handleMoveOrder(item, -1)}
                        disabled={!canMoveUp || admin.busy}
                        title={isSearchActive ? 'Clear search to reorder' : 'Move earlier'}
                        aria-label={`Move ${item.name} earlier`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="highlight-order-btn"
                        onClick={() => handleMoveOrder(item, 1)}
                        disabled={!canMoveDown || admin.busy}
                        title={isSearchActive ? 'Clear search to reorder' : 'Move later'}
                        aria-label={`Move ${item.name} later`}
                      >
                        ↓
                      </button>
                    </div>
                  )}
                </div>

                <div className="highlight-admin-body">
                  <div className="highlight-admin-badges">
                    <span className={`highlight-cat-badge tone-${catMeta.tone}`}>
                      {catMeta.label}
                    </span>
                    <span className={`payment-status ${item.isActive !== false ? 'confirmed' : 'cancelled'}`}>
                      {item.isActive !== false ? 'Visible' : 'Hidden'}
                    </span>
                  </div>
                  <h3>{item.name}</h3>
                  {item.roleTitle && <p className="highlight-admin-role">{item.roleTitle}</p>}
                  <p className={`highlight-admin-desc${!item.description ? ' is-empty' : ''}`}>
                    {item.description || 'No description added yet.'}
                  </p>
                  <small className="highlight-admin-ref">
                    {item.publicId || `#${item.id}`} · Order #{displayPosition}
                  </small>
                </div>

                {!isReadOnly && (
                  <div className="highlight-admin-actions">
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => setEditorState({ item })}
                      disabled={admin.busy}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => handleToggleActive(item)}
                      disabled={admin.busy}
                    >
                      {item.isActive !== false ? 'Hide' : 'Show'}
                    </button>
                    <button
                      type="button"
                      className="admin-secondary-button compact-button registration-delete-button"
                      onClick={() => handleDelete(item)}
                      disabled={admin.busy}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      ) : (
        <div className="admin-empty compact-empty">
          <h3>
            {items.length ? 'No matching sponsors or guests' : `No sponsors or guests added to ${selectedEvent?.name || 'this event'} yet`}
          </h3>
          <p>
            {items.length
              ? 'Try clearing your search or selecting another category.'
              : 'Add sponsors, chief guests, anchors, celebrities, or speakers to feature them on your event details page.'}
          </p>
          {items.length === 0 ? (
            !isReadOnly && (
              <button
                type="button"
                className="admin-primary-button"
                onClick={() => setEditorState({ item: null, defaultCategory: 'sponsor', defaultSortOrder: 0 })}
              >
                + Add first Sponsor or Guest
              </button>
            )
          ) : (
            <button
              type="button"
              className="admin-secondary-button"
              onClick={() => { setCategoryFilter('all'); setSearch('') }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {editorState && (
        <HighlightEditorDialog
          eventId={selectedEventId}
          item={editorState.item}
          defaultCategory={editorState.defaultCategory}
          defaultSortOrder={editorState.defaultSortOrder}
          admin={admin}
          onClose={() => setEditorState(null)}
          onSaved={async (shouldClose) => {
            reloadItems()
            if (shouldClose) setEditorState(null)
          }}
        />
      )}
    </section>
  )
}
