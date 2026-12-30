import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAdminConfirm } from '../controllers/useAdminConfirm.js'
import { formatEntityRef } from '../utils/publicId.js'
import './SupportSection.css'

const INQUIRY_CATEGORY_LABELS = {
  general: 'General Question',
  booking: 'Booking / Ticket Help',
  organizer: 'Host on Gather',
  technical: 'Bug / Issue',
  privacy: 'Privacy & Data',
}

const INQUIRY_STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'resolved', label: 'Resolved' },
]

function getInquiryCategoryLabel(category) {
  return INQUIRY_CATEGORY_LABELS[category] || category || 'General'
}

function getInquiryStatusLabel(status) {
  return INQUIRY_STATUS_OPTIONS.find((item) => item.value === status)?.label || status || 'Open'
}

const CATEGORY_OPTIONS = [
  { value: 'bug', label: 'Application Bug / Glitch', shortLabel: 'App Bug' },
  { value: 'permission', label: 'Permission & Access Request', shortLabel: 'Permission' },
  { value: 'event_change', label: 'Event / Data Change Request', shortLabel: 'Event Change' },
  { value: 'scanner', label: 'QR / Gate Scanner Issue', shortLabel: 'QR Scanner' },
  { value: 'account_other', label: 'Account & Other Enquiry', shortLabel: 'General' },
]

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low', hint: 'Minor question or feedback' },
  { value: 'normal', label: 'Normal', hint: 'Standard issue or request' },
  { value: 'high', label: 'High', hint: 'Blocking upcoming setup' },
  { value: 'urgent', label: 'Urgent', hint: 'Live event emergency' },
]

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'waiting_on_requester', label: 'Waiting Reply' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
]

const PERMISSION_OPTIONS = [
  { value: 'canPublishEvents', label: 'Publish Events Directly' },
  { value: 'canCreateEvents', label: 'Create New Events' },
  { value: 'maxActiveEvents', label: 'Increase Active Event Quota' },
  { value: 'canUseTimeSlots', label: 'Enable Time-Slot Booking' },
  { value: 'canUseDynamicPricing', label: 'Enable Dynamic Pricing' },
  { value: 'canManageHighlights', label: 'Manage Sponsors & Guests Showcase' },
  { value: 'canScanQr', label: 'QR Check-In Scanner Access' },
  { value: 'canViewScanHistory', label: 'View QR Scan History' },
  { value: 'canDeleteRecords', label: 'Delete Event / Registration Records' },
  { value: 'canDeleteScanHistory', label: 'Delete QR Scan History Records' },
  { value: 'canPermanentlyDelete', label: 'Permanently Delete From Trash' },
  { value: 'other', label: 'Other Account / Role Access' },
]

const QUICK_REPLY_TEMPLATES_ADMIN = [
  {
    label: 'Permissions updated',
    body: 'Your account permissions have been updated. Please refresh your page for the changes to take effect.',
  },
  {
    label: 'Need screenshot',
    body: 'Could you share a screenshot or exact steps so we can look into this right away?',
  },
  {
    label: 'Investigating',
    body: 'We are looking into this right now and will update you here shortly.',
  },
  {
    label: 'Fixed & verified',
    body: 'This has been fixed and verified. Please test again and let us know if anything still looks off.',
  },
]

const QUICK_REPLY_TEMPLATES_ORG = [
  {
    label: 'On it now',
    body: 'Got it — checking this right now and will update you shortly.',
  },
  {
    label: 'Need photo / ref',
    body: 'Please share a screenshot or the REG/SCN reference ID so I can check immediately.',
  },
  {
    label: 'Issue resolved',
    body: 'This has been fixed on our end. Please refresh the scanner and continue check-in.',
  },
]

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']

function getCategoryLabel(value, short = false) {
  const found = CATEGORY_OPTIONS.find((item) => item.value === value)
  if (!found) return value || 'General'
  return short ? found.shortLabel : found.label
}

function getPriorityLabel(value) {
  return PRIORITY_OPTIONS.find((item) => item.value === value)?.label || value || 'Normal'
}

function getStatusLabel(value) {
  return STATUS_OPTIONS.find((item) => item.value === value)?.label || value || 'Open'
}

function getPermissionLabel(value) {
  return PERMISSION_OPTIONS.find((item) => item.value === value)?.label || value || ''
}

function getRoleBadgeLabel(role) {
  if (role === 'super_admin') return 'Super Admin'
  if (role === 'gate_staff') return 'Gate Staff'
  if (role === 'organizer') return 'Organizer'
  return 'User'
}

function getShortDisplayName(name, role) {
  const raw = String(name || '').trim()
  if (raw && !raw.includes('@')) return raw
  if (role === 'super_admin') return 'Super Admin'
  if (raw.includes('@')) return raw.split('@')[0]
  return getRoleBadgeLabel(role)
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatClockTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatChatDayLabel(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const msgKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
  if (msgKey === todayKey) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`
  if (msgKey === yKey) return 'Yesterday'
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function formatRelativeTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000)
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function formatBytes(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function SupportSvg({ name, className = '' }) {
  const paths = {
    plus: <path d="M12 5v14M5 12h14" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
    back: <path d="M19 12H5m6-6-6 6 6 6" />,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
    reply: <><polyline points="9 14 4 9 9 4" /><path d="M20 20v-7a4 4 0 0 0-4-4H4" /></>,
    paperclip: <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />,
    lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6m4 4v7m6-7v7" /></>,
    check: <path d="M20 6 9 17l-5-5" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-5-5L5 20" /></>,
    copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    external: <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6" /><path d="M10 14 21 3" /></>,
    shield: <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" />,
    calendar: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
    chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />,
    spark: <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />,
    sort: <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />,
    lifebuoy: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /><path d="m5.64 5.64 3.89 3.89M14.47 14.47l3.89 3.89M18.36 5.64l-3.89 3.89M9.53 14.47l-3.89 3.89" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z" />,
    badge: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2.2" /><path d="M6 17c.6-1.8 2-2.8 3-2.8s2.4 1 3 2.8M14.5 10h3.5M14.5 14h2.5" /></>,
  }
  return (
    <svg
      className={`sup-icon ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  )
}

function ImageLightbox({ url, onClose }) {
  useEffect(() => {
    if (!url) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [url, onClose])

  if (!url) return null
  return createPortal(
    <div
      className="sup-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Attachment preview"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="sup-lightbox-card">
        <button
          type="button"
          className="sup-lightbox-close"
          onClick={onClose}
          aria-label="Close image preview"
        >
          <SupportSvg name="close" />
        </button>
        <img src={url} alt="Support ticket attachment" />
        <div className="sup-lightbox-footer">
          <a href={url} target="_blank" rel="noopener noreferrer" className="admin-secondary-button compact-button">
            <SupportSvg name="external" /> Open original
          </a>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function NewSupportTicketModal({
  open,
  onClose,
  onSubmit,
  contextEvents = [],
  isGateStaff = false,
  busy = false,
}) {
  const [category, setCategory] = useState(isGateStaff ? 'scanner' : 'bug')
  const [priority, setPriority] = useState('normal')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [relatedEventId, setRelatedEventId] = useState('')
  const [relatedRef, setRelatedRef] = useState('')
  const [requestedPermission, setRequestedPermission] = useState('')
  const [attachmentFile, setAttachmentFile] = useState(null)
  const [attachmentPreview, setAttachmentPreview] = useState('')
  const [formError, setFormError] = useState('')
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKey)
    }
  }, [open, busy, onClose])

  useEffect(() => {
    return () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview)
    }
  }, [attachmentPreview])

  if (!open) return null

  const trimmedSubject = subject.trim()
  const trimmedDescription = description.trim()
  const canSubmit = !busy && trimmedSubject.length >= 4 && trimmedDescription.length >= 10
  const selectedPriorityMeta = PRIORITY_OPTIONS.find((p) => p.value === priority)

  function handleFileChange(file) {
    setFormError('')
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(String(file.type || '').toLowerCase())) {
      setFormError('Only JPG, PNG, WebP, or GIF screenshots are supported.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFormError('Screenshot must be 5 MB or smaller.')
      return
    }
    if (attachmentPreview) URL.revokeObjectURL(attachmentPreview)
    setAttachmentFile(file)
    setAttachmentPreview(URL.createObjectURL(file))
  }

  function clearAttachment() {
    if (attachmentPreview) URL.revokeObjectURL(attachmentPreview)
    setAttachmentFile(null)
    setAttachmentPreview('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function handleFormSubmit(e) {
    e.preventDefault()
    setFormError('')
    if (trimmedSubject.length < 4) {
      setFormError('Please enter a subject of at least 4 characters.')
      return
    }
    if (trimmedDescription.length < 10) {
      setFormError('Please describe the issue in at least 10 characters.')
      return
    }
    try {
      await onSubmit(
        {
          category,
          priority,
          subject: trimmedSubject,
          description: trimmedDescription,
          relatedEventId: relatedEventId || undefined,
          relatedRef: relatedRef.trim() || undefined,
          requestedPermission: !isGateStaff && category === 'permission' && requestedPermission ? requestedPermission : undefined,
        },
        attachmentFile,
      )
    } catch (err) {
      setFormError(err?.message || 'Unable to submit support ticket.')
    }
  }

  return createPortal(
    <div
      className="sup-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <section className="sup-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="sup-new-title">
        <header className="sup-modal-header">
          <div className="sup-modal-header-lead">
            <span className="sup-modal-icon-badge" aria-hidden="true">
              <SupportSvg name="lifebuoy" />
            </span>
            <div>
              <span className="admin-kicker">{isGateStaff ? 'GATE STAFF → ORGANIZER' : 'ORGANIZER → SUPER ADMIN'}</span>
              <h2 id="sup-new-title">Create Support Ticket</h2>
              <p className="sup-modal-subtitle">
                {isGateStaff
                  ? 'Sent directly to your Event Organizer for quick gate-day support.'
                  : 'Sent directly to the Super Admin Support Desk for review and resolution.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="sup-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close new ticket modal"
          >
            <SupportSvg name="close" />
          </button>
        </header>

        <form className="sup-modal-form" onSubmit={handleFormSubmit}>
          <div className="sup-modal-body">
            <div className="sup-field">
              <span>Priority</span>
              <div className="sup-priority-pills" role="radiogroup" aria-label="Ticket priority">
                {PRIORITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={priority === opt.value}
                    className={`sup-priority-pill is-${opt.value}${priority === opt.value ? ' is-selected' : ''}`}
                    onClick={() => setPriority(opt.value)}
                    disabled={busy}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {selectedPriorityMeta && (
                <small className="sup-field-hint">{selectedPriorityMeta.hint}</small>
              )}
            </div>

            <div className="sup-form-grid-2">
              <label className="sup-field">
                <span>Category</span>
                <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}>
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>

              <label className="sup-field">
                <span>Related Event (optional)</span>
                <select
                  value={relatedEventId}
                  onChange={(e) => setRelatedEventId(e.target.value)}
                  disabled={busy}
                >
                  <option value="">General / No specific event</option>
                  {contextEvents.map((ev) => (
                    <option key={ev.id} value={ev.publicId || ev.id}>
                      {ev.publicId ? `${ev.publicId} · ` : ''}{ev.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {!isGateStaff && category === 'permission' && (
              <label className="sup-field sup-field-highlight">
                <span>Permission / Access Needed</span>
                <select
                  value={requestedPermission}
                  onChange={(e) => setRequestedPermission(e.target.value)}
                  disabled={busy}
                >
                  <option value="">Select specific permission (optional)</option>
                  {PERMISSION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
            )}

            <div className="sup-form-grid-subject">
              <label className="sup-field">
                <div className="sup-field-label-row">
                  <span>Subject *</span>
                  <small>{subject.length} / 160</small>
                </div>
                <input
                  type="text"
                  maxLength={160}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Short, clear title for your issue"
                  required
                  disabled={busy}
                />
              </label>

              <label className="sup-field">
                <span>Reference ID (optional)</span>
                <input
                  type="text"
                  maxLength={64}
                  value={relatedRef}
                  onChange={(e) => setRelatedRef(e.target.value)}
                  placeholder="REG-… or SCN-…"
                  disabled={busy}
                />
              </label>
            </div>

            <label className="sup-field">
              <div className="sup-field-label-row">
                <span>Message / Details *</span>
                <small>{description.length} / 4000</small>
              </div>
              <textarea
                rows={4}
                maxLength={4000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what happened, steps to reproduce, or what help you need..."
                required
                disabled={busy}
              />
            </label>

            <div className="sup-field">
              <span>Screenshot (optional · max 5 MB)</span>
              {attachmentPreview ? (
                <div className="sup-upload-preview">
                  <img src={attachmentPreview} alt="Selected screenshot" />
                  <div className="sup-upload-preview-meta">
                    <strong>{attachmentFile?.name}</strong>
                    <small>{formatBytes(attachmentFile?.size)}</small>
                  </div>
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={clearAttachment}
                    disabled={busy}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <label className="sup-upload-dropzone">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => handleFileChange(e.target.files?.[0])}
                    disabled={busy}
                  />
                  <SupportSvg name="image" className="sup-upload-icon" />
                  <div>
                    <strong>Attach a screenshot</strong>
                    <small>JPG, PNG, WebP, or GIF · up to 5 MB</small>
                  </div>
                </label>
              )}
            </div>

            {formError && <p className="sup-form-error" role="alert">{formError}</p>}
          </div>

          <footer className="sup-modal-footer">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-primary-button"
              disabled={!canSubmit}
            >
              <SupportSvg name="send" />
              {busy ? 'Submitting…' : 'Submit Ticket'}
            </button>
          </footer>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function PurgeClosedModal({ open, closedCount, onClose, onConfirm, busy }) {
  const [olderThanDays, setOlderThanDays] = useState('0')

  useEffect(() => {
    if (!open) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKey)
    }
  }, [open, busy, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="sup-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <section className="sup-modal-dialog sup-modal-compact" role="dialog" aria-modal="true" aria-labelledby="sup-purge-title">
        <header className="sup-modal-header">
          <div>
            <span className="admin-kicker">SUPER ADMIN · CLEANUP</span>
            <h2 id="sup-purge-title">Purge Closed Tickets</h2>
            <p className="sup-modal-subtitle">
              Permanently remove closed Organizer tickets and their screenshots. Logged in the Audit Log.
            </p>
          </div>
          <button
            type="button"
            className="sup-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close purge modal"
          >
            <SupportSvg name="close" />
          </button>
        </header>

        <div className="sup-modal-body">
          <div className="sup-purge-summary">
            <span>Currently closed tickets</span>
            <strong>{closedCount}</strong>
          </div>
          <label className="sup-field">
            <span>Purge scope</span>
            <select
              value={olderThanDays}
              onChange={(e) => setOlderThanDays(e.target.value)}
              disabled={busy}
            >
              <option value="0">All closed tickets ({closedCount})</option>
              <option value="30">Closed more than 30 days ago</option>
              <option value="90">Closed more than 90 days ago</option>
            </select>
          </label>
        </div>

        <footer className="sup-modal-footer">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="admin-danger-button"
            disabled={busy || closedCount === 0}
            onClick={() => onConfirm(Number(olderThanDays))}
          >
            <SupportSvg name="trash" />
            {busy ? 'Purging…' : 'Purge Closed'}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}

function SupportTicketDetail({
  ticketId,
  admin,
  currentUserId,
  onBack,
  onNavigateSection,
  onManageEvent,
}) {
  const confirmAction = useAdminConfirm()
  const [ticket, setTicket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [replyBody, setReplyBody] = useState('')
  const [replyMode, setReplyMode] = useState('public')
  const [replyTo, setReplyTo] = useState(null)
  const [highlightedMsgId, setHighlightedMsgId] = useState(null)
  const [replyFile, setReplyFile] = useState(null)
  const [replyPreview, setReplyPreview] = useState('')
  const [replyError, setReplyError] = useState('')
  const [statusDraft, setStatusDraft] = useState('')
  const [priorityDraft, setPriorityDraft] = useState('')
  const [statusNote, setStatusNote] = useState('')
  const [lightboxUrl, setLightboxUrl] = useState('')
  const [copiedId, setCopiedId] = useState(false)
  const replyFileRef = useRef(null)
  const replyInputRef = useRef(null)
  const chatScrollRef = useRef(null)
  const messageRefs = useRef(new Map())
  const highlightTimerRef = useRef(0)

  const getSupportTicket = admin.getSupportTicket
  const detailRefreshKey = admin.detailRefreshKey

  useEffect(() => {
    let active = true
    getSupportTicket(ticketId)
      .then((data) => {
        if (!active) return
        setTicket(data)
        setStatusDraft(data.status)
        setPriorityDraft(data.priority)
        setStatusNote('')
        setLoadError('')
      })
      .catch((err) => {
        if (!active) return
        setLoadError(err?.message || 'Unable to load support ticket.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [ticketId, getSupportTicket, detailRefreshKey])

  useEffect(() => {
    return () => {
      if (replyPreview) URL.revokeObjectURL(replyPreview)
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
    }
  }, [replyPreview])

  useEffect(() => {
    if (!ticket?.messages?.length || !chatScrollRef.current) return
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
  }, [ticket?.id, ticket?.messages?.length])

  function handleReplyFile(file) {
    setReplyError('')
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(String(file.type || '').toLowerCase())) {
      setReplyError('Only JPG, PNG, WebP, or GIF screenshots are supported.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setReplyError('Screenshot must be 5 MB or smaller.')
      return
    }
    if (replyPreview) URL.revokeObjectURL(replyPreview)
    setReplyFile(file)
    setReplyPreview(URL.createObjectURL(file))
  }

  function clearReplyFile() {
    if (replyPreview) URL.revokeObjectURL(replyPreview)
    setReplyFile(null)
    setReplyPreview('')
    if (replyFileRef.current) replyFileRef.current.value = ''
  }

  function startQuoteReply(msg) {
    setReplyTo({
      id: msg.id,
      senderName: getShortDisplayName(msg.senderName, msg.senderRole),
      body: msg.body,
      hasAttachment: Boolean(msg.attachmentUrl),
    })
    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus()
    })
  }

  function jumpToMessage(targetId) {
    const el = messageRefs.current.get(targetId)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightedMsgId(targetId)
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null)
    }, 1500)
  }

  async function handleCopyId() {
    if (!ticket?.publicId) return
    try {
      await navigator.clipboard?.writeText(ticket.publicId)
      setCopiedId(true)
      window.setTimeout(() => setCopiedId(false), 1800)
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleSendReply(e) {
    if (e) e.preventDefault()
    setReplyError('')
    const trimmed = replyBody.trim()
    if (!trimmed && !replyFile) {
      setReplyError('Write a message or attach a screenshot first.')
      return
    }
    try {
      const updated = await admin.replySupportTicket(
        ticket.publicId || ticket.id,
        {
          body: trimmed,
          isInternal: admin.isSuperAdmin && replyMode === 'internal',
          replyToMessageId: replyTo?.id,
        },
        replyFile,
      )
      setTicket(updated)
      setStatusDraft(updated.status)
      setPriorityDraft(updated.priority)
      setReplyBody('')
      setReplyTo(null)
      clearReplyFile()
    } catch (err) {
      setReplyError(err?.message || 'Unable to send reply.')
    }
  }

  function handleComposerKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (canSendReply) {
        void handleSendReply()
      }
    }
  }

  async function handleSaveManagerControls(e) {
    e.preventDefault()
    if (!ticket) return
    try {
      const updated = await admin.updateSupportTicket(ticket.publicId || ticket.id, {
        status: statusDraft,
        priority: priorityDraft,
        note: statusNote.trim() || undefined,
      })
      setTicket(updated)
      setStatusDraft(updated.status)
      setPriorityDraft(updated.priority)
      setStatusNote('')
    } catch {
      // Handled by controller notice
    }
  }

  async function handleQuickStatus(nextStatus, title, message, confirmLabel, tone = 'primary') {
    if (!ticket) return
    const approved = await confirmAction({
      title,
      message,
      confirmLabel,
      tone,
    })
    if (!approved) return
    try {
      const updated = await admin.updateSupportTicket(ticket.publicId || ticket.id, {
        status: nextStatus,
      })
      setTicket(updated)
      setStatusDraft(updated.status)
      setPriorityDraft(updated.priority)
    } catch {
      // Handled by controller notice
    }
  }

  async function handleDeleteTicket() {
    if (!ticket || !ticket.canManageTicket) return
    const approved = await confirmAction({
      title: `Delete ticket ${ticket.publicId || `#${ticket.id}`}?`,
      message: 'This permanently deletes the ticket, conversation thread, and uploaded screenshots.',
      confirmLabel: 'Delete permanently',
      tone: 'danger',
    })
    if (!approved) return
    await admin.deleteSupportTicket(ticket.publicId || ticket.id)
    onBack()
  }

  if (loading) {
    return (
      <section className="sup-detail-page">
        <div className="sup-skeleton-wrap" aria-label="Loading ticket">
          <div className="sup-skeleton-bar" />
          <div className="sup-skeleton-grid">
            <div className="sup-skeleton-card" />
            <div className="sup-skeleton-card is-side" />
          </div>
        </div>
      </section>
    )
  }

  if (loadError || !ticket) {
    return (
      <section className="sup-detail-page">
        <div className="sup-empty-state">
          <h3>Unable to open support ticket</h3>
          <p>{loadError || 'This support ticket could not be found or you do not have access.'}</p>
          <button type="button" className="admin-secondary-button" onClick={onBack}>
            <SupportSvg name="back" /> Back to Support
          </button>
        </div>
      </section>
    )
  }

  const canManage = Boolean(ticket.canManageTicket)
  const controlsDirty =
    canManage &&
    (statusDraft !== ticket.status || priorityDraft !== ticket.priority || Boolean(statusNote.trim()))
  const canReply = ticket.status !== 'closed' || (admin.isSuperAdmin && replyMode === 'internal')
  const canSendReply = !admin.busy && canReply && (Boolean(replyBody.trim()) || Boolean(replyFile))
  const quickTemplates = admin.isSuperAdmin ? QUICK_REPLY_TEMPLATES_ADMIN : QUICK_REPLY_TEMPLATES_ORG

  const myRole = admin.isSuperAdmin ? 'super_admin' : admin.isGateStaff ? 'gate_staff' : 'organizer'
  const isMessageMine = (msg) => {
    if (currentUserId != null && msg.senderId != null) {
      return Number(msg.senderId) === Number(currentUserId)
    }
    return msg.senderRole === myRole
  }

  const chatPartnerName = canManage
    ? getShortDisplayName(ticket.requester?.name || ticket.requester?.email, ticket.requesterRole)
    : ticket.requesterRole === 'gate_staff'
      ? getShortDisplayName(ticket.parentOrganizer?.name || ticket.parentOrganizer?.email, 'organizer')
      : 'Super Admin Support'

  const messages = ticket.messages || []

  return (
    <section className="sup-detail-page">
      <div className="sup-detail-topbar">
        <button type="button" className="admin-secondary-button compact-button" onClick={onBack}>
          <SupportSvg name="back" /> Back
        </button>

        <div className="sup-detail-topbar-right">
          {ticket.publicId && (
            <button
              type="button"
              className="sup-ref-copy-btn"
              onClick={handleCopyId}
              title="Copy ticket ID"
            >
              <span>{ticket.publicId}</span>
              <SupportSvg name={copiedId ? 'check' : 'copy'} />
            </button>
          )}
          <span className={`sup-badge sup-status-${ticket.status}`}>
            {getStatusLabel(ticket.status)}
          </span>
          <span className={`sup-badge sup-priority-${ticket.priority}`}>
            {getPriorityLabel(ticket.priority)}
          </span>
        </div>
      </div>

      <div className="sup-detail-grid">
        {/* Main WhatsApp-style Chat Workspace */}
        <div className="sup-chat-shell">
          <header className="sup-chat-header">
            <div className="sup-chat-header-info">
              <span className={`sup-avatar is-${canManage ? ticket.requesterRole : (ticket.requesterRole === 'gate_staff' ? 'organizer' : 'super_admin')}`}>
                {chatPartnerName[0]?.toUpperCase() || 'S'}
              </span>
              <div className="sup-chat-header-copy">
                <h1>{ticket.subject}</h1>
                <p>
                  <span>{chatPartnerName}</span>
                  <span>·</span>
                  <span>{getCategoryLabel(ticket.category, true)}</span>
                  {ticket.relatedEvent && (
                    <>
                      <span>·</span>
                      <span>{ticket.relatedEvent.name}</span>
                    </>
                  )}
                  {ticket.relatedRef && (
                    <>
                      <span>·</span>
                      <span>{ticket.relatedRef}</span>
                    </>
                  )}
                </p>
              </div>
            </div>
            {ticket.requestedPermission && (
              <span className="sup-perm-tag">
                <SupportSvg name="shield" /> {getPermissionLabel(ticket.requestedPermission)}
              </span>
            )}
          </header>

          {/* Messages Scroll Canvas */}
          <div className="sup-chat-canvas" ref={chatScrollRef}>
            {messages.map((msg, index) => {
              const dayLabel = formatChatDayLabel(msg.createdAt)
              const prevDayLabel = index > 0 ? formatChatDayLabel(messages[index - 1].createdAt) : ''
              const showDayDivider = Boolean(dayLabel && dayLabel !== prevDayLabel)

              if (msg.isSystemEvent) {
                return (
                  <div key={msg.id} className="sup-chat-block">
                    {showDayDivider && <div className="sup-day-divider"><span>{dayLabel}</span></div>}
                    <div className="sup-system-pill">
                      <span>{msg.body}</span>
                      <time>{formatClockTime(msg.createdAt)}</time>
                    </div>
                  </div>
                )
              }

              if (msg.isInternal) {
                return (
                  <div key={msg.id} className="sup-chat-block">
                    {showDayDivider && <div className="sup-day-divider"><span>{dayLabel}</span></div>}
                    <article
                      ref={(node) => {
                        if (node) messageRefs.current.set(msg.id, node)
                        else messageRefs.current.delete(msg.id)
                      }}
                      className={`sup-internal-banner${highlightedMsgId === msg.id ? ' is-highlighted' : ''}`}
                    >
                      <div className="sup-internal-banner-head">
                        <span className="sup-internal-chip">
                          <SupportSvg name="lock" /> Internal Note
                        </span>
                        <time>{formatClockTime(msg.createdAt)}</time>
                      </div>
                      <p>{msg.body}</p>
                      {msg.attachmentUrl && (
                        <button
                          type="button"
                          className="sup-bubble-img-btn"
                          onClick={() => setLightboxUrl(msg.attachmentUrl)}
                        >
                          <img src={msg.attachmentUrl} alt="Internal attachment" loading="lazy" />
                        </button>
                      )}
                    </article>
                  </div>
                )
              }

              const mine = isMessageMine(msg)
              const senderDisplay = getShortDisplayName(msg.senderName, msg.senderRole)

              return (
                <div key={msg.id} className="sup-chat-block">
                  {showDayDivider && <div className="sup-day-divider"><span>{dayLabel}</span></div>}
                  <div
                    ref={(node) => {
                      if (node) messageRefs.current.set(msg.id, node)
                      else messageRefs.current.delete(msg.id)
                    }}
                    className={`sup-bubble-row ${mine ? 'is-mine' : 'is-other'}${highlightedMsgId === msg.id ? ' is-highlighted' : ''}`}
                  >
                    {mine && canReply && (
                      <button
                        type="button"
                        className="sup-bubble-reply-trigger"
                        onClick={() => startQuoteReply(msg)}
                        title="Reply to this message"
                        aria-label="Reply to this message"
                      >
                        <SupportSvg name="reply" />
                      </button>
                    )}

                    <article className={`sup-bubble ${mine ? 'is-mine' : 'is-other'}`}>
                      {!mine && (
                        <div className="sup-bubble-sender">{senderDisplay}</div>
                      )}

                      {msg.replyTo && (
                        <button
                          type="button"
                          className="sup-quoted-box"
                          onClick={() => jumpToMessage(msg.replyTo.id)}
                          title="Jump to referenced message"
                        >
                          <strong>{getShortDisplayName(msg.replyTo.senderName, msg.replyTo.senderRole)}</strong>
                          <span>
                            {msg.replyTo.body || (msg.replyTo.hasAttachment ? 'Screenshot' : 'Message')}
                          </span>
                        </button>
                      )}

                      {msg.attachmentUrl && (
                        <button
                          type="button"
                          className="sup-bubble-img-btn"
                          onClick={() => setLightboxUrl(msg.attachmentUrl)}
                        >
                          <img src={msg.attachmentUrl} alt="Attached screenshot" loading="lazy" />
                        </button>
                      )}

                      <div className="sup-bubble-text-wrap">
                        <span className="sup-bubble-text">{msg.body}</span>
                        <time className="sup-bubble-time" title={formatDateTime(msg.createdAt)}>
                          {formatClockTime(msg.createdAt)}
                        </time>
                      </div>
                    </article>

                    {!mine && canReply && (
                      <button
                        type="button"
                        className="sup-bubble-reply-trigger"
                        onClick={() => startQuoteReply(msg)}
                        title="Reply to this message"
                        aria-label="Reply to this message"
                      >
                        <SupportSvg name="reply" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Chat Composer Footer */}
          <div className={`sup-chat-composer${admin.isSuperAdmin && replyMode === 'internal' ? ' is-internal-mode' : ''}`}>
            {canManage && ticket.status !== 'closed' && (
              <div className="sup-composer-tools">
                {admin.isSuperAdmin && (
                  <div className="sup-mode-pills" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={replyMode === 'public'}
                      className={replyMode === 'public' ? 'is-active' : ''}
                      onClick={() => setReplyMode('public')}
                    >
                      Reply
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={replyMode === 'internal'}
                      className={replyMode === 'internal' ? 'is-active is-internal' : ''}
                      onClick={() => setReplyMode('internal')}
                    >
                      <SupportSvg name="lock" /> Internal
                    </button>
                  </div>
                )}

                {replyMode === 'public' && (
                  <div className="sup-quick-templates" aria-label="Quick replies">
                    {quickTemplates.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        className="sup-template-btn"
                        onClick={() => {
                          setReplyBody((prev) => (prev ? `${prev}\n${tpl.body}` : tpl.body))
                          replyInputRef.current?.focus()
                        }}
                      >
                        <SupportSvg name="spark" /> {tpl.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {ticket.status === 'closed' && !(admin.isSuperAdmin && replyMode === 'internal') ? (
              <div className="sup-closed-notice">
                <strong>Ticket closed.</strong>{' '}
                <span>
                  {canManage
                    ? 'Change status in the sidebar to reopen the conversation.'
                    : 'Open a new support ticket if you need further assistance.'}
                </span>
              </div>
            ) : (
              <form className="sup-chat-input-area" onSubmit={handleSendReply}>
                {replyTo && (
                  <div className="sup-reply-preview-bar">
                    <div className="sup-reply-preview-copy">
                      <span>Replying to <strong>{replyTo.senderName}</strong></span>
                      <p>{replyTo.body || (replyTo.hasAttachment ? 'Screenshot' : 'Message')}</p>
                    </div>
                    <button
                      type="button"
                      className="sup-reply-preview-close"
                      onClick={() => setReplyTo(null)}
                      aria-label="Cancel reply reference"
                    >
                      <SupportSvg name="close" />
                    </button>
                  </div>
                )}

                {replyPreview && (
                  <div className="sup-upload-preview is-compact">
                    <img src={replyPreview} alt="Reply screenshot" />
                    <div className="sup-upload-preview-meta">
                      <strong>{replyFile?.name}</strong>
                      <small>{formatBytes(replyFile?.size)}</small>
                    </div>
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={clearReplyFile}
                      disabled={admin.busy}
                    >
                      Remove
                    </button>
                  </div>
                )}

                {replyError && <p className="sup-form-error" role="alert">{replyError}</p>}

                <div className="sup-chat-bar">
                  <label className="sup-chat-icon-btn" title="Attach screenshot">
                    <input
                      ref={replyFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) => handleReplyFile(e.target.files?.[0])}
                      disabled={admin.busy}
                    />
                    <SupportSvg name="paperclip" />
                  </label>

                  <textarea
                    ref={replyInputRef}
                    rows={1}
                    maxLength={4000}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder={
                      admin.isSuperAdmin && replyMode === 'internal'
                        ? 'Private internal note (Enter to save)...'
                        : 'Type a message… (Enter to send, Shift+Enter for new line)'
                    }
                    disabled={admin.busy}
                  />

                  <button
                    type="submit"
                    className={`sup-chat-send-btn${admin.isSuperAdmin && replyMode === 'internal' ? ' is-internal' : ''}`}
                    disabled={!canSendReply}
                    aria-label="Send message"
                  >
                    <SupportSvg name={admin.isSuperAdmin && replyMode === 'internal' ? 'lock' : 'send'} />
                    <span>{admin.busy ? '…' : 'Send'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Clean Right Sidebar */}
        <aside className="sup-detail-sidebar">
          {canManage ? (
            <form className="sup-side-card" onSubmit={handleSaveManagerControls}>
              <h3>Manage Ticket</h3>
              <div className="sup-manage-selects-row">
                <label className="sup-field">
                  <span>Status</span>
                  <select
                    value={statusDraft}
                    onChange={(e) => setStatusDraft(e.target.value)}
                    disabled={admin.busy}
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>

                <label className="sup-field">
                  <span>Priority</span>
                  <select
                    value={priorityDraft}
                    onChange={(e) => setPriorityDraft(e.target.value)}
                    disabled={admin.busy}
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="sup-field">
                <span>Status note (optional)</span>
                <input
                  type="text"
                  maxLength={240}
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Short note for timeline"
                  disabled={admin.busy}
                />
              </label>

              <div className="sup-side-btn-row">
                <button
                  type="submit"
                  className="admin-primary-button"
                  disabled={!controlsDirty || admin.busy}
                >
                  Save
                </button>
                {ticket.status !== 'resolved' && ticket.status !== 'closed' && (
                  <button
                    type="button"
                    className="admin-secondary-button"
                    disabled={admin.busy}
                    onClick={() =>
                      handleQuickStatus(
                        'resolved',
                        'Mark ticket as Resolved?',
                        `Mark ${ticket.publicId || `#${ticket.id}`} as resolved?`,
                        'Mark Resolved',
                      )
                    }
                  >
                    <SupportSvg name="check" /> Resolve
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="sup-side-card">
              <h3>Ticket Actions</h3>
              <p className="sup-side-hint">
                {ticket.status === 'resolved'
                  ? 'Marked resolved. Close this ticket if everything works, or reopen if you still need help.'
                  : ticket.status === 'closed'
                    ? 'This ticket is closed.'
                    : ticket.requesterRole === 'gate_staff'
                      ? 'Your Organizer has been notified and can reply directly here.'
                      : 'Super Admin reviews active tickets in priority order.'}
              </p>
              <div className="sup-side-btn-stack">
                {ticket.status === 'resolved' && (
                  <>
                    <button
                      type="button"
                      className="admin-primary-button"
                      disabled={admin.busy}
                      onClick={() =>
                        handleQuickStatus(
                          'closed',
                          'Close this support ticket?',
                          'Confirm that your issue is resolved and close this ticket.',
                          'Confirm & Close',
                        )
                      }
                    >
                      <SupportSvg name="check" /> Confirm &amp; Close
                    </button>
                    <button
                      type="button"
                      className="admin-secondary-button"
                      disabled={admin.busy}
                      onClick={() =>
                        handleQuickStatus(
                          'open',
                          'Reopen support ticket?',
                          'Reopen this ticket so your support manager knows you still need help.',
                          'Reopen',
                        )
                      }
                    >
                      Reopen Ticket
                    </button>
                  </>
                )}
                {['open', 'in_progress', 'waiting_on_requester'].includes(ticket.status) && (
                  <button
                    type="button"
                    className="admin-secondary-button"
                    disabled={admin.busy}
                    onClick={() =>
                      handleQuickStatus(
                        'closed',
                        'Close this ticket?',
                        'Close this ticket if you no longer need help.',
                        'Close Ticket',
                        'danger',
                      )
                    }
                  >
                    Close Ticket
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Context / Management / Contact Card */}
          {admin.isSuperAdmin && canManage ? (
            <div className="sup-side-card sup-manage-person-card">
              <div className="sup-side-card-head">
                <h3>Manage Organizer</h3>
                <span className={`sup-account-pill ${ticket.requester?.isActive !== false ? 'is-active' : 'is-inactive'}`}>
                  {ticket.requester?.isActive !== false ? 'Active' : 'Suspended'}
                </span>
              </div>

              <div className="sup-person-header">
                <span className="sup-avatar is-organizer">
                  {getShortDisplayName(ticket.requester?.name || ticket.requester?.email, 'organizer')[0]?.toUpperCase() || 'O'}
                </span>
                <div className="sup-person-identity">
                  <strong>{getShortDisplayName(ticket.requester?.name || ticket.requester?.email, 'organizer')}</strong>
                  {ticket.requester?.company && <span>{ticket.requester.company}</span>}
                  {ticket.requester?.publicId && <small>{ticket.requester.publicId}</small>}
                </div>
              </div>

              <div className="sup-contact-chips">
                {ticket.requester?.email && (
                  <a className="sup-contact-chip" href={`mailto:${ticket.requester.email}`}>
                    <SupportSvg name="mail" />
                    <span>{ticket.requester.email}</span>
                  </a>
                )}
                {ticket.requester?.phone && (
                  <a className="sup-contact-chip" href={`tel:${ticket.requester.phone}`}>
                    <SupportSvg name="phone" />
                    <span>{ticket.requester.phone}</span>
                  </a>
                )}
              </div>

              {ticket.requester?.permissions && (
                <div className="sup-perm-summary">
                  <span className={ticket.requester.permissions.canPublishEvents ? 'is-on' : 'is-off'}>
                    {ticket.requester.permissions.canPublishEvents ? 'Direct Publish' : 'Approval Required'}
                  </span>
                  <span className={ticket.requester.permissions.canUseTimeSlots ? 'is-on' : 'is-off'}>
                    Time Slots
                  </span>
                  <span className={ticket.requester.permissions.canUseDynamicPricing ? 'is-on' : 'is-off'}>
                    Dynamic Pricing
                  </span>
                  <span className="is-neutral">
                    Quota: {ticket.requester.permissions.maxActiveEvents ?? 'Unlimited'}
                  </span>
                </div>
              )}

              {ticket.relatedEvent && (
                <div className="sup-linked-event-box">
                  <div>
                    <span>LINKED EVENT</span>
                    <strong>{ticket.relatedEvent.name}</strong>
                    <small>{ticket.relatedEvent.publicId || `#${ticket.relatedEvent.id}`}</small>
                  </div>
                  {onManageEvent && (
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => onManageEvent(ticket.relatedEvent)}
                    >
                      <SupportSvg name="calendar" /> Open
                    </button>
                  )}
                </div>
              )}

              {onNavigateSection && (
                <div className="sup-quick-jumps">
                  <button
                    type="button"
                    className="admin-primary-button compact-button"
                    onClick={() => onNavigateSection('organizers')}
                  >
                    <SupportSvg name="shield" /> Manage Organizer
                  </button>
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={() => onNavigateSection('users')}
                  >
                    <SupportSvg name="external" /> Users
                  </button>
                </div>
              )}
            </div>
          ) : admin.isOrganizer && canManage ? (
            <div className="sup-side-card sup-manage-person-card">
              <div className="sup-side-card-head">
                <h3>Manage Gate Staff</h3>
                <span className={`sup-account-pill ${ticket.requester?.isActive !== false ? 'is-active' : 'is-inactive'}`}>
                  {ticket.requester?.isActive !== false ? 'Active' : 'Inactive'}
                </span>
              </div>

              <div className="sup-person-header">
                <span className="sup-avatar is-gate_staff">
                  {getShortDisplayName(ticket.requester?.name || ticket.requester?.email, 'gate_staff')[0]?.toUpperCase() || 'G'}
                </span>
                <div className="sup-person-identity">
                  <strong>{getShortDisplayName(ticket.requester?.name || ticket.requester?.email, 'gate_staff')}</strong>
                  <span>Gate Staff</span>
                  {ticket.requester?.publicId && <small>{ticket.requester.publicId}</small>}
                </div>
              </div>

              <div className="sup-contact-chips">
                {ticket.requester?.email && (
                  <a className="sup-contact-chip" href={`mailto:${ticket.requester.email}`}>
                    <SupportSvg name="mail" />
                    <span>{ticket.requester.email}</span>
                  </a>
                )}
                {ticket.requester?.phone && (
                  <a className="sup-contact-chip" href={`tel:${ticket.requester.phone}`}>
                    <SupportSvg name="phone" />
                    <span>{ticket.requester.phone}</span>
                  </a>
                )}
              </div>

              {ticket.requester?.permissions && (
                <div className="sup-perm-summary">
                  <span className={ticket.requester.permissions.canScanQr ? 'is-on' : 'is-off'}>
                    Scan QR
                  </span>
                  <span className={ticket.requester.permissions.canViewScanHistory ? 'is-on' : 'is-off'}>
                    Scan History
                  </span>
                </div>
              )}

              {ticket.relatedEvent && (
                <div className="sup-linked-event-box">
                  <div>
                    <span>LINKED EVENT</span>
                    <strong>{ticket.relatedEvent.name}</strong>
                    <small>{ticket.relatedEvent.publicId || `#${ticket.relatedEvent.id}`}</small>
                  </div>
                  {onManageEvent && (
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => onManageEvent(ticket.relatedEvent)}
                    >
                      <SupportSvg name="calendar" /> Open
                    </button>
                  )}
                </div>
              )}

              {onNavigateSection && admin.canManageGateStaff && (
                <div className="sup-quick-jumps">
                  <button
                    type="button"
                    className="admin-primary-button compact-button"
                    onClick={() => onNavigateSection('gate-staff')}
                  >
                    <SupportSvg name="badge" /> Manage Gate Staff
                  </button>
                </div>
              )}
            </div>
          ) : admin.isGateStaff ? (
            <div className="sup-side-card sup-manage-person-card">
              <div className="sup-side-card-head">
                <h3>Your Organizer</h3>
                <span className="sup-account-pill is-active">Support Contact</span>
              </div>

              {ticket.parentOrganizer ? (
                <>
                  <div className="sup-person-header">
                    <span className="sup-avatar is-organizer">
                      {getShortDisplayName(ticket.parentOrganizer.name || ticket.parentOrganizer.email, 'organizer')[0]?.toUpperCase() || 'O'}
                    </span>
                    <div className="sup-person-identity">
                      <strong>{getShortDisplayName(ticket.parentOrganizer.name || ticket.parentOrganizer.email, 'organizer')}</strong>
                      {ticket.parentOrganizer.company && <span>{ticket.parentOrganizer.company}</span>}
                      <span>Event Organizer</span>
                    </div>
                  </div>

                  <div className="sup-contact-chips">
                    {ticket.parentOrganizer.email && (
                      <a
                        className="sup-contact-chip"
                        href={`mailto:${ticket.parentOrganizer.email}?subject=${encodeURIComponent(`Support ${ticket.publicId || ''}: ${ticket.subject}`)}`}
                      >
                        <SupportSvg name="mail" />
                        <span>{ticket.parentOrganizer.email}</span>
                      </a>
                    )}
                    {ticket.parentOrganizer.phone && (
                      <a className="sup-contact-chip" href={`tel:${ticket.parentOrganizer.phone}`}>
                        <SupportSvg name="phone" />
                        <span>{ticket.parentOrganizer.phone}</span>
                      </a>
                    )}
                  </div>
                </>
              ) : (
                <p className="sup-side-hint">Your assigned Event Organizer manages this ticket.</p>
              )}

              {ticket.relatedEvent && (
                <div className="sup-linked-event-box">
                  <div>
                    <span>LINKED EVENT</span>
                    <strong>{ticket.relatedEvent.name}</strong>
                    <small>{ticket.relatedEvent.publicId || `#${ticket.relatedEvent.id}`}</small>
                  </div>
                </div>
              )}

              <dl className="sup-meta-dl">
                <div>
                  <dt>Opened</dt>
                  <dd>{formatRelativeTime(ticket.createdAt)}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>{formatRelativeTime(ticket.lastActivityAt)}</dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="sup-side-card">
              <h3>Support Info</h3>
              <dl className="sup-meta-dl">
                <div>
                  <dt>Handled by</dt>
                  <dd>Super Admin</dd>
                </div>
                <div>
                  <dt>Opened</dt>
                  <dd>{formatRelativeTime(ticket.createdAt)}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>{formatRelativeTime(ticket.lastActivityAt)}</dd>
                </div>
                {ticket.resolvedAt && (
                  <div>
                    <dt>Resolved</dt>
                    <dd>{formatRelativeTime(ticket.resolvedAt)}</dd>
                  </div>
                )}
              </dl>

              {ticket.relatedEvent && (
                <div className="sup-linked-event-box">
                  <div>
                    <span>LINKED EVENT</span>
                    <strong>{ticket.relatedEvent.name}</strong>
                    <small>{ticket.relatedEvent.publicId || `#${ticket.relatedEvent.id}`}</small>
                  </div>
                  {onManageEvent && (
                    <button
                      type="button"
                      className="admin-secondary-button compact-button"
                      onClick={() => onManageEvent(ticket.relatedEvent)}
                    >
                      <SupportSvg name="calendar" /> Open
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {canManage && (
            <div className="sup-side-card sup-danger-card">
              <div className="sup-danger-copy">
                <h3>Delete Ticket</h3>
                <p className="sup-side-hint">
                  Permanently remove this ticket and its uploaded screenshots.
                </p>
              </div>
              <button
                type="button"
                className="admin-danger-button"
                onClick={handleDeleteTicket}
                disabled={admin.busy}
              >
                <SupportSvg name="trash" /> Delete Permanently
              </button>
            </div>
          )}
        </aside>
      </div>

      <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl('')} />
    </section>
  )
}

function VisitorInquiryDetailModal({ inquiry, onClose, onUpdateStatus, onDelete, busy }) {
  useEffect(() => {
    if (!inquiry) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [inquiry, busy, onClose])

  if (!inquiry) return null

  const refLabel = inquiry.publicId || `#${inquiry.id}`
  const replyHref = `mailto:${encodeURIComponent(inquiry.email)}?subject=${encodeURIComponent(`Re: [${refLabel}] ${inquiry.subject}`)}`

  return createPortal(
    <div
      className="sup-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <section className="sup-modal-dialog sup-inquiry-modal" role="dialog" aria-modal="true" aria-labelledby="sup-inq-title">
        <header className="sup-modal-header">
          <div className="sup-modal-header-lead">
            <span className="sup-modal-icon-badge" aria-hidden="true">
              <SupportSvg name="mail" />
            </span>
            <div>
              <div className="sup-ticket-id-line">
                <span className="sup-ticket-ref">{refLabel}</span>
                <span className="sup-ticket-cat-inline">{getInquiryCategoryLabel(inquiry.category)}</span>
                <span className={`sup-badge sup-status-${inquiry.status}`}>
                  {getInquiryStatusLabel(inquiry.status)}
                </span>
              </div>
              <h2 id="sup-inq-title">{inquiry.subject}</h2>
              <p className="sup-modal-subtitle">
                Submitted {formatDateTime(inquiry.createdAt)}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="sup-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close inquiry details"
          >
            <SupportSvg name="close" />
          </button>
        </header>

        <div className="sup-modal-body sup-inquiry-modal-body">
          <div className="sup-inquiry-meta-grid">
            <div className="sup-inquiry-meta-item">
              <span>VISITOR NAME</span>
              <strong>{inquiry.name}</strong>
            </div>
            <div className="sup-inquiry-meta-item">
              <span>EMAIL ADDRESS</span>
              <a href={replyHref}>{inquiry.email}</a>
            </div>
            <div className="sup-inquiry-meta-item">
              <span>PHONE</span>
              {inquiry.phone ? (
                <a href={`tel:${inquiry.phone}`}>{inquiry.phone}</a>
              ) : (
                <strong>Not provided</strong>
              )}
            </div>
            <div className="sup-inquiry-meta-item">
              <span>LINKED REFERENCE</span>
              <strong>{inquiry.referenceCode || 'None'}</strong>
            </div>
          </div>

          <div className="sup-inquiry-message-box">
            <span>MESSAGE</span>
            <p>{inquiry.message}</p>
          </div>

          <div className="sup-inquiry-status-bar">
            <span>UPDATE STATUS</span>
            <div className="sup-inquiry-status-pills">
              {INQUIRY_STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={busy || inquiry.status === opt.value}
                  className={`sup-inquiry-status-btn is-${opt.value}${inquiry.status === opt.value ? ' is-selected' : ''}`}
                  onClick={() => onUpdateStatus(inquiry, opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <footer className="sup-modal-footer sup-inquiry-modal-footer">
          <button
            type="button"
            className="admin-danger-button compact-button"
            disabled={busy}
            onClick={() => onDelete(inquiry)}
          >
            <SupportSvg name="trash" /> Delete
          </button>
          <div className="sup-inquiry-footer-right">
            <a className="admin-secondary-button compact-button" href={replyHref}>
              <SupportSvg name="mail" /> Reply via Email
            </a>
            <button
              type="button"
              className="admin-primary-button compact-button"
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  )
}

export function SupportSection({ admin, currentUserId, onNavigateSection, onManageEvent }) {
  const confirmAction = useAdminConfirm()
  const routerLocation = useLocation()
  const navigate = useNavigate()
  const searchParams = new URLSearchParams(routerLocation.search)
  const urlTab = searchParams.get('tab')
  const urlInquiryRef = searchParams.get('inquiry') || ''
  const activeDeskTab = admin.isSuperAdmin && urlTab === 'inquiries' ? 'inquiries' : 'tickets'
  const loadContactInquiries = admin.loadContactInquiries

  useEffect(() => {
    if (admin.isSuperAdmin && activeDeskTab === 'inquiries' && loadContactInquiries) {
      void loadContactInquiries()
    }
  }, [admin.isSuperAdmin, activeDeskTab, urlInquiryRef, loadContactInquiries])

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [scopeFilter, setScopeFilter] = useState('all') // Organizer: 'all' | 'mine' | 'team'
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [sortBy, setSortBy] = useState('lastActivityAt')
  const [sortDir, setSortDir] = useState('desc')
  const [selectedIds, setSelectedIds] = useState([])
  const [newModalOpen, setNewModalOpen] = useState(false)
  const [purgeModalOpen, setPurgeModalOpen] = useState(false)
  const [inquirySearch, setInquirySearch] = useState('')
  const [inquiryStatusFilter, setInquiryStatusFilter] = useState('all')
  const [inquiryCategoryFilter, setInquiryCategoryFilter] = useState('all')
  const [selectedInquiryRef, setSelectedInquiryRef] = useState('')

  const contactInquiries = useMemo(
    () => (Array.isArray(admin.contactInquiries) ? admin.contactInquiries : []),
    [admin.contactInquiries],
  )

  const inquiryCounts = useMemo(() => {
    return contactInquiries.reduce(
      (acc, item) => {
        acc.total += 1
        if (item.status === 'open') acc.open += 1
        else if (item.status === 'in_progress') acc.inProgress += 1
        else if (item.status === 'resolved') acc.resolved += 1
        return acc
      },
      { total: 0, open: 0, inProgress: 0, resolved: 0 },
    )
  }, [contactInquiries])

  const filteredInquiries = useMemo(() => {
    const q = inquirySearch.trim().toLowerCase()
    return contactInquiries.filter((item) => {
      if (inquiryStatusFilter !== 'all' && item.status !== inquiryStatusFilter) return false
      if (inquiryCategoryFilter !== 'all' && item.category !== inquiryCategoryFilter) return false
      if (q) {
        const hay = [
          item.publicId,
          item.name,
          item.email,
          item.phone,
          item.subject,
          item.message,
          item.referenceCode,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [contactInquiries, inquirySearch, inquiryStatusFilter, inquiryCategoryFilter])

  const activeInquiryKey = selectedInquiryRef || urlInquiryRef
  const activeInquiry = useMemo(() => {
    if (!activeInquiryKey) return null
    return (
      contactInquiries.find(
        (item) =>
          item.publicId?.toUpperCase() === activeInquiryKey.toUpperCase()
          || String(item.id) === String(activeInquiryKey),
      ) || null
    )
  }, [contactInquiries, activeInquiryKey])

  function switchDeskTab(nextTab) {
    setSelectedInquiryRef('')
    if (nextTab === 'inquiries') {
      navigate('/admin/support?tab=inquiries', { replace: true })
    } else {
      navigate('/admin/support', { replace: true })
    }
  }

  function openInquiryModal(inquiry) {
    const ref = inquiry.publicId || String(inquiry.id)
    setSelectedInquiryRef(ref)
    navigate(`/admin/support?tab=inquiries&inquiry=${encodeURIComponent(ref)}`, { replace: true })
  }

  function closeInquiryModal() {
    setSelectedInquiryRef('')
    if (urlInquiryRef) {
      navigate('/admin/support?tab=inquiries', { replace: true })
    }
  }

  async function handleUpdateInquiryStatus(inquiry, nextStatus) {
    await admin.updateContactInquiryStatus(inquiry.publicId || inquiry.id, nextStatus)
  }

  async function handleDeleteInquiry(inquiry) {
    const ref = inquiry.publicId || `#${inquiry.id}`
    const approved = await confirmAction({
      title: `Delete visitor inquiry ${ref}?`,
      message: `Permanently delete the message from ${inquiry.name} (“${inquiry.subject}”)?`,
      confirmLabel: 'Delete permanently',
      tone: 'danger',
    })
    if (!approved) return
    await admin.deleteContactInquiry(inquiry.publicId || inquiry.id)
    closeInquiryModal()
  }

  const summary = admin.supportSummary || {
    total: 0,
    open: 0,
    inProgress: 0,
    waitingOnRequester: 0,
    resolved: 0,
    closed: 0,
    urgentOpen: 0,
    unreadCount: 0,
    teamCount: 0,
    needsAttentionCount: 0,
  }

  const filteredTickets = useMemo(() => {
    const query = search.trim().toLowerCase()
    const priorityRank = { urgent: 4, high: 3, normal: 2, low: 1 }

    const list = (admin.supportTickets || []).filter((t) => {
      if (unreadOnly && !t.hasUnread) return false
      if (statusFilter !== 'all') {
        if (statusFilter === 'active') {
          if (!['open', 'in_progress', 'waiting_on_requester'].includes(t.status)) return false
        } else if (statusFilter === 'resolved_closed') {
          if (!['resolved', 'closed'].includes(t.status)) return false
        } else if (t.status !== statusFilter) {
          return false
        }
      }
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false
      if (admin.isOrganizer && scopeFilter !== 'all') {
        if (scopeFilter === 'mine' && t.isTeamTicket) return false
        if (scopeFilter === 'team' && !t.isTeamTicket) return false
      }
      if (query) {
        const hay = [
          t.publicId,
          t.subject,
          t.description,
          t.relatedRef,
          t.requester?.name,
          t.requester?.email,
          t.relatedEvent?.name,
          t.relatedEvent?.publicId,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })

    const dir = sortDir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => {
      if (sortBy === 'priority') {
        const diff = (priorityRank[a.priority] || 0) - (priorityRank[b.priority] || 0)
        if (diff !== 0) return diff * dir
      } else if (sortBy === 'status') {
        const diff = String(a.status).localeCompare(String(b.status))
        if (diff !== 0) return diff * dir
      } else if (sortBy === 'subject') {
        const diff = String(a.subject).localeCompare(String(b.subject))
        if (diff !== 0) return diff * dir
      } else if (sortBy === 'createdAt') {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        if (diff !== 0) return diff * dir
      }
      return (new Date(a.lastActivityAt || a.createdAt).getTime() - new Date(b.lastActivityAt || b.createdAt).getTime()) * dir
    })
  }, [
    admin.supportTickets,
    admin.isOrganizer,
    search,
    statusFilter,
    priorityFilter,
    categoryFilter,
    scopeFilter,
    unreadOnly,
    sortBy,
    sortDir,
  ])

  const validSelectedIds = useMemo(() => {
    const visibleSet = new Set(filteredTickets.map((t) => t.id))
    return selectedIds.filter((id) => visibleSet.has(id))
  }, [selectedIds, filteredTickets])

  if (admin.supportTicketId) {
    return (
      <SupportTicketDetail
        key={admin.supportTicketId}
        ticketId={admin.supportTicketId}
        admin={admin}
        currentUserId={currentUserId}
        onBack={admin.backToSupport}
        onNavigateSection={onNavigateSection}
        onManageEvent={onManageEvent}
      />
    )
  }

  function handleSort(column) {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(column)
      setSortDir('desc')
    }
  }

  function toggleSelectAll() {
    if (validSelectedIds.length === filteredTickets.length && filteredTickets.length > 0) {
      setSelectedIds([])
    } else {
      setSelectedIds(filteredTickets.map((t) => t.id))
    }
  }

  function toggleSelectOne(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  async function handleCreateTicket(payload, file) {
    const created = await admin.createSupportTicket(payload, file)
    setNewModalOpen(false)
    if (created?.publicId || created?.id) {
      admin.openSupportTicket(created)
    }
  }

  async function handleDeleteSingle(e, ticket) {
    e.stopPropagation()
    const approved = await confirmAction({
      title: `Delete ticket ${ticket.publicId || `#${ticket.id}`}?`,
      message: `Permanently delete “${ticket.subject}” and any uploaded screenshots?`,
      confirmLabel: 'Delete permanently',
      tone: 'danger',
    })
    if (!approved) return
    await admin.deleteSupportTicket(ticket.publicId || ticket.id)
    setSelectedIds((prev) => prev.filter((id) => id !== ticket.id))
  }

  async function handleBulkDelete() {
    if (!validSelectedIds.length) return
    const approved = await confirmAction({
      title: `Delete ${validSelectedIds.length} support ticket${validSelectedIds.length === 1 ? '' : 's'}?`,
      message: 'Selected Organizer tickets, threads, and screenshots will be permanently removed.',
      confirmLabel: `Delete ${validSelectedIds.length} ticket${validSelectedIds.length === 1 ? '' : 's'}`,
      tone: 'danger',
    })
    if (!approved) return
    await admin.bulkDeleteSupportTickets(validSelectedIds)
    setSelectedIds([])
  }

  async function handlePurgeClosed(olderThanDays) {
    await admin.purgeClosedSupportTickets(olderThanDays)
    setPurgeModalOpen(false)
    setSelectedIds([])
  }

  const hasFilters =
    Boolean(search.trim()) ||
    statusFilter !== 'all' ||
    priorityFilter !== 'all' ||
    categoryFilter !== 'all' ||
    scopeFilter !== 'all' ||
    unreadOnly

  function toggleStatusKpi(nextStatus) {
    setUnreadOnly(false)
    setPriorityFilter('all')
    setCategoryFilter('all')
    setScopeFilter('all')
    setStatusFilter((prev) => (prev === nextStatus ? 'all' : nextStatus))
  }

  function toggleUrgentKpi() {
    const isUrgentActive = priorityFilter === 'urgent' && statusFilter === 'active'
    setUnreadOnly(false)
    setCategoryFilter('all')
    setScopeFilter('all')
    if (isUrgentActive) {
      setPriorityFilter('all')
      setStatusFilter('all')
    } else {
      setPriorityFilter('urgent')
      setStatusFilter('active')
    }
  }

  function toggleUnreadKpi() {
    setUnreadOnly((prev) => {
      const next = !prev
      if (next) {
        setStatusFilter('all')
        setPriorityFilter('all')
        setCategoryFilter('all')
        setScopeFilter('all')
      }
      return next
    })
  }

  function toggleTeamKpi() {
    setUnreadOnly(false)
    setStatusFilter('all')
    setPriorityFilter('all')
    setCategoryFilter('all')
    setScopeFilter((prev) => (prev === 'team' ? 'all' : 'team'))
  }

  function resetAllFilters() {
    setSearch('')
    setStatusFilter('all')
    setPriorityFilter('all')
    setCategoryFilter('all')
    setScopeFilter('all')
    setUnreadOnly(false)
  }

  return (
    <section className="sup-section">
      <div className="admin-page-title sup-page-title">
        <div>
          <span className="admin-kicker">
            {admin.isSuperAdmin
              ? 'SUPER ADMIN · SUPPORT DESK'
              : admin.isGateStaff
                ? 'GATE CHECK-IN · ORGANIZER SUPPORT'
                : 'ORGANIZER · SUPPORT HUB'}
          </span>
          <h1>{admin.isSuperAdmin ? 'Support Desk' : 'Support'}</h1>
          <p>
            {admin.isSuperAdmin
              ? 'Review Organizer support tickets and public Contact Us inquiries submitted by visitors.'
              : admin.isGateStaff
                ? 'Report QR scanner issues or gate-day problems directly to your Event Organizer.'
                : 'Chat with Super Admin on your tickets and manage support tickets submitted by your Gate Staff.'}
          </p>
        </div>

        <div className="sup-header-actions">
          {admin.isSuperAdmin ? (
            activeDeskTab === 'tickets' ? (
              <>
                {validSelectedIds.length > 0 && (
                  <button
                    type="button"
                    className="admin-danger-button"
                    onClick={handleBulkDelete}
                    disabled={admin.busy}
                  >
                    <SupportSvg name="trash" /> Delete Selected ({validSelectedIds.length})
                  </button>
                )}
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => setPurgeModalOpen(true)}
                  disabled={admin.busy || summary.closed === 0}
                  title={summary.closed === 0 ? 'No closed tickets available to purge' : 'Purge closed tickets'}
                >
                  <SupportSvg name="trash" /> Purge Closed ({summary.closed})
                </button>
              </>
            ) : null
          ) : (
            <button
              type="button"
              className="admin-primary-button"
              onClick={() => setNewModalOpen(true)}
              disabled={admin.busy}
            >
              <SupportSvg name="plus" /> New Ticket
            </button>
          )}
        </div>
      </div>

      {/* Super Admin Desk Switch: Organizer Tickets vs Visitor Contact Inquiries */}
      {admin.isSuperAdmin && (
        <div className="sup-scope-tabs sup-sa-desk-tabs" role="tablist" aria-label="Support Desk queues">
          <button
            type="button"
            role="tab"
            aria-selected={activeDeskTab === 'tickets'}
            className={`sup-scope-tab${activeDeskTab === 'tickets' ? ' is-active' : ''}`}
            onClick={() => switchDeskTab('tickets')}
          >
            <span>Organizer Tickets</span>
            <b>{summary.total}</b>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeDeskTab === 'inquiries'}
            className={`sup-scope-tab${activeDeskTab === 'inquiries' ? ' is-active' : ''}`}
            onClick={() => switchDeskTab('inquiries')}
          >
            <span>Visitor Inquiries</span>
            <b>{inquiryCounts.open > 0 ? `${inquiryCounts.open} open` : inquiryCounts.total}</b>
          </button>
        </div>
      )}

      {admin.isSuperAdmin && activeDeskTab === 'inquiries' ? (
        <>
          <div className="sup-kpi-grid">
            <button
              type="button"
              aria-pressed={inquiryStatusFilter === 'open'}
              className={`sup-kpi-card${inquiryCounts.open > 0 ? ' is-attention' : ''}${inquiryStatusFilter === 'open' ? ' is-active' : ''}`}
              onClick={() => setInquiryStatusFilter((prev) => (prev === 'open' ? 'all' : 'open'))}
            >
              <span>Open</span>
              <strong>{inquiryCounts.open}</strong>
              <small>Needs review</small>
            </button>
            <button
              type="button"
              aria-pressed={inquiryStatusFilter === 'in_progress'}
              className={`sup-kpi-card${inquiryStatusFilter === 'in_progress' ? ' is-active' : ''}`}
              onClick={() => setInquiryStatusFilter((prev) => (prev === 'in_progress' ? 'all' : 'in_progress'))}
            >
              <span>In Progress</span>
              <strong>{inquiryCounts.inProgress}</strong>
              <small>Being handled</small>
            </button>
            <button
              type="button"
              aria-pressed={inquiryStatusFilter === 'resolved'}
              className={`sup-kpi-card${inquiryStatusFilter === 'resolved' ? ' is-active' : ''}`}
              onClick={() => setInquiryStatusFilter((prev) => (prev === 'resolved' ? 'all' : 'resolved'))}
            >
              <span>Resolved</span>
              <strong>{inquiryCounts.resolved}</strong>
              <small>Completed</small>
            </button>
            <button
              type="button"
              aria-pressed={inquiryStatusFilter === 'all' && inquiryCategoryFilter === 'all' && !inquirySearch.trim()}
              className={`sup-kpi-card${inquiryStatusFilter === 'all' && inquiryCategoryFilter === 'all' && !inquirySearch.trim() ? ' is-active' : ''}`}
              onClick={() => {
                setInquirySearch('')
                setInquiryStatusFilter('all')
                setInquiryCategoryFilter('all')
              }}
            >
              <span>Total</span>
              <strong>{inquiryCounts.total}</strong>
              <small>From Contact Us page</small>
            </button>
          </div>

          <div className="sup-filter-bar">
            <label className="sup-search-box">
              <SupportSvg name="search" />
              <input
                type="search"
                value={inquirySearch}
                onChange={(e) => setInquirySearch(e.target.value)}
                placeholder="Search ENQ-ID, visitor name, email, subject, REG/EVT ref..."
              />
            </label>

            <div className="sup-filter-selects">
              <select
                aria-label="Filter inquiries by status"
                value={inquiryStatusFilter}
                onChange={(e) => setInquiryStatusFilter(e.target.value)}
              >
                <option value="all">All statuses</option>
                {INQUIRY_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>

              <select
                aria-label="Filter inquiries by topic"
                value={inquiryCategoryFilter}
                onChange={(e) => setInquiryCategoryFilter(e.target.value)}
              >
                <option value="all">All topics</option>
                {Object.entries(INQUIRY_CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>

              {(inquirySearch.trim() || inquiryStatusFilter !== 'all' || inquiryCategoryFilter !== 'all') && (
                <button
                  type="button"
                  className="admin-secondary-button compact-button"
                  onClick={() => {
                    setInquirySearch('')
                    setInquiryStatusFilter('all')
                    setInquiryCategoryFilter('all')
                  }}
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {filteredInquiries.length === 0 ? (
            <div className="sup-empty-state">
              <div className="sup-empty-icon">
                <SupportSvg name="mail" />
              </div>
              <h3>{contactInquiries.length ? 'No matching inquiries' : 'No visitor inquiries yet'}</h3>
              <p>
                {contactInquiries.length
                  ? 'Try adjusting your search or status filter.'
                  : 'Messages submitted from the public Contact Us page will appear here.'}
              </p>
            </div>
          ) : (
            <div className="sup-table-wrap">
              <table className="sup-table">
                <thead>
                  <tr>
                    <th>Inquiry</th>
                    <th>Visitor</th>
                    <th>Ref ID</th>
                    <th>Status</th>
                    <th>Received</th>
                    <th className="sup-col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInquiries.map((inq) => (
                    <tr
                      key={inq.id}
                      className={`sup-ticket-row${inq.status === 'open' ? ' is-unread' : ''}`}
                      onClick={() => openInquiryModal(inq)}
                    >
                      <td data-label="Inquiry">
                        <div className="sup-ticket-main-cell">
                          <div className="sup-ticket-id-line">
                            <span className="sup-ticket-ref">{inq.publicId || `#${inq.id}`}</span>
                            <span className="sup-ticket-cat-inline">{getInquiryCategoryLabel(inq.category)}</span>
                            {inq.status === 'open' && <span className="sup-unread-tag">Open</span>}
                          </div>
                          <strong className="sup-ticket-subject">{inq.subject}</strong>
                        </div>
                      </td>
                      <td data-label="Visitor">
                        <div className="sup-inquiry-sender-cell">
                          <strong className="sup-from-name">{inq.name}</strong>
                          <small>{inq.email}</small>
                        </div>
                      </td>
                      <td data-label="Ref ID">
                        <span className="sup-time-cell">{inq.referenceCode || '—'}</span>
                      </td>
                      <td data-label="Status">
                        <span className={`sup-badge sup-status-${inq.status}`}>
                          {getInquiryStatusLabel(inq.status)}
                        </span>
                      </td>
                      <td data-label="Received">
                        <span className="sup-time-cell" title={formatDateTime(inq.createdAt)}>
                          {formatRelativeTime(inq.createdAt)}
                        </span>
                      </td>
                      <td className="sup-col-actions" data-label="Actions" onClick={(e) => e.stopPropagation()}>
                        <div className="sup-row-actions">
                          <button
                            type="button"
                            className="sup-action-open-btn"
                            onClick={() => openInquiryModal(inq)}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            className="sup-action-delete-btn"
                            onClick={() => handleDeleteInquiry(inq)}
                            disabled={admin.busy}
                            title={`Delete ${inq.publicId || `#${inq.id}`}`}
                            aria-label={`Delete inquiry ${inq.publicId || inq.id}`}
                          >
                            <SupportSvg name="trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <VisitorInquiryDetailModal
            inquiry={activeInquiry}
            onClose={closeInquiryModal}
            onUpdateStatus={handleUpdateInquiryStatus}
            onDelete={handleDeleteInquiry}
            busy={admin.busy}
          />
        </>
      ) : (
        <>
          {/* KPI Strip */}
      <div className={`sup-kpi-grid${admin.isSuperAdmin ? ' is-five' : ''}`}>
        {admin.isSuperAdmin ? (
          <>
            <button
              type="button"
              aria-pressed={statusFilter === 'open' && !unreadOnly && priorityFilter === 'all'}
              className={`sup-kpi-card${statusFilter === 'open' && !unreadOnly && priorityFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('open')}
            >
              <span>Open</span>
              <strong>{summary.open}</strong>
              <small>{summary.unreadCount} unread</small>
            </button>
            <button
              type="button"
              aria-pressed={priorityFilter === 'urgent' && statusFilter === 'active'}
              className={`sup-kpi-card${summary.urgentOpen > 0 ? ' is-urgent' : ''}${priorityFilter === 'urgent' && statusFilter === 'active' ? ' is-active' : ''}`}
              onClick={toggleUrgentKpi}
            >
              <span>Urgent</span>
              <strong>{summary.urgentOpen}</strong>
              <small>High-priority active</small>
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'in_progress' && !unreadOnly}
              className={`sup-kpi-card${statusFilter === 'in_progress' && !unreadOnly ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('in_progress')}
            >
              <span>In Progress</span>
              <strong>{summary.inProgress}</strong>
              <small>Being handled</small>
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'waiting_on_requester' && !unreadOnly}
              className={`sup-kpi-card${statusFilter === 'waiting_on_requester' && !unreadOnly ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('waiting_on_requester')}
            >
              <span>Waiting</span>
              <strong>{summary.waitingOnRequester}</strong>
              <small>Awaiting organizer</small>
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'resolved_closed' && !unreadOnly}
              className={`sup-kpi-card${statusFilter === 'resolved_closed' && !unreadOnly ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('resolved_closed')}
            >
              <span>Resolved</span>
              <strong>{summary.resolved + summary.closed}</strong>
              <small>{summary.resolved} resolved · {summary.closed} closed</small>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={statusFilter === 'active' && !unreadOnly}
              className={`sup-kpi-card${statusFilter === 'active' && !unreadOnly ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('active')}
            >
              <span>Active</span>
              <strong>{summary.open + summary.inProgress + summary.waitingOnRequester}</strong>
              <small>{summary.open} open · {summary.inProgress} in progress</small>
            </button>
            <button
              type="button"
              aria-pressed={unreadOnly}
              className={`sup-kpi-card${summary.unreadCount > 0 ? ' is-attention' : ''}${unreadOnly ? ' is-active' : ''}`}
              onClick={toggleUnreadKpi}
            >
              <span>Unread</span>
              <strong>{summary.unreadCount}</strong>
              <small>{summary.waitingOnRequester} awaiting reply</small>
            </button>
            <button
              type="button"
              aria-pressed={statusFilter === 'resolved_closed' && !unreadOnly}
              className={`sup-kpi-card${statusFilter === 'resolved_closed' && !unreadOnly ? ' is-active' : ''}`}
              onClick={() => toggleStatusKpi('resolved_closed')}
            >
              <span>Resolved</span>
              <strong>{summary.resolved + summary.closed}</strong>
              <small>{summary.resolved} resolved · {summary.closed} closed</small>
            </button>
            {admin.isOrganizer ? (
              <button
                type="button"
                aria-pressed={scopeFilter === 'team'}
                className={`sup-kpi-card${scopeFilter === 'team' ? ' is-active' : ''}`}
                onClick={toggleTeamKpi}
              >
                <span>Gate Staff</span>
                <strong>{summary.teamCount}</strong>
                <small>Managed by you</small>
              </button>
            ) : (
              <button
                type="button"
                aria-pressed={!hasFilters}
                className={`sup-kpi-card${!hasFilters ? ' is-active' : ''}`}
                onClick={resetAllFilters}
              >
                <span>Total</span>
                <strong>{summary.total}</strong>
                <small>Sent to your Organizer</small>
              </button>
            )}
          </>
        )}
      </div>

      {/* Organizer Segmented Inbox Switch */}
      {admin.isOrganizer && (
        <div className="sup-scope-tabs" role="tablist" aria-label="Ticket inbox">
          {[
            ['all', 'All', summary.total],
            ['mine', 'My Tickets', Math.max(0, summary.total - summary.teamCount)],
            ['team', 'Gate Staff', summary.teamCount],
          ].map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={scopeFilter === key}
              className={`sup-scope-tab${scopeFilter === key ? ' is-active' : ''}`}
              onClick={() => setScopeFilter(key)}
            >
              <span>{label}</span>
              <b>{count}</b>
            </button>
          ))}
        </div>
      )}

      {/* Filters Toolbar */}
      <div className="sup-filter-bar">
        <label className="sup-search-box">
          <SupportSvg name="search" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              admin.isSuperAdmin
                ? 'Search SUP-ID, subject, organizer, event...'
                : 'Search SUP-ID, subject, event...'
            }
          />
        </label>

        <div className="sup-filter-selects">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setUnreadOnly(false)
              setStatusFilter(e.target.value)
            }}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="resolved_closed">Resolved &amp; Closed</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All categories</option>
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.shortLabel}</option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
          >
            <option value="all">All priorities</option>
            {PRIORITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          {unreadOnly && (
            <button
              type="button"
              className="sup-active-filter-chip"
              onClick={() => setUnreadOnly(false)}
            >
              Unread only ×
            </button>
          )}

          {hasFilters && (
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={resetAllFilters}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Tickets Table */}
      {admin.loading && (admin.supportTickets || []).length === 0 ? (
        <div className="sup-skeleton-wrap">
          <div className="sup-skeleton-row" />
          <div className="sup-skeleton-row" />
          <div className="sup-skeleton-row" />
        </div>
      ) : filteredTickets.length === 0 ? (
        <div className="sup-empty-state">
          <div className="sup-empty-icon">
            <SupportSvg name="chat" />
          </div>
          <h3>{hasFilters ? 'No matching tickets' : 'No support tickets yet'}</h3>
          <p>
            {hasFilters
              ? 'Try clearing a filter or adjusting your search.'
              : admin.isSuperAdmin
                ? 'Support tickets raised by Organizers will appear here.'
                : admin.isGateStaff
                  ? 'Need help with the scanner or an event? Start a ticket with your Organizer.'
                  : 'Need help from Super Admin or waiting for Gate Staff requests? Create a ticket anytime.'}
          </p>
          {!admin.isSuperAdmin && !hasFilters && (
            <button
              type="button"
              className="admin-primary-button"
              onClick={() => setNewModalOpen(true)}
            >
              <SupportSvg name="plus" /> New Ticket
            </button>
          )}
        </div>
      ) : (
        <div className="sup-table-wrap">
          <table className="sup-table">
            <thead>
              <tr>
                {admin.isSuperAdmin && (
                  <th className="sup-col-check">
                    <input
                      type="checkbox"
                      aria-label="Select all visible tickets"
                      checked={validSelectedIds.length === filteredTickets.length && filteredTickets.length > 0}
                      onChange={toggleSelectAll}
                    />
                  </th>
                )}
                <th>
                  <button type="button" className="sup-sort-btn" onClick={() => handleSort('subject')}>
                    Ticket <SupportSvg name="sort" />
                  </button>
                </th>
                {(admin.isSuperAdmin || admin.isOrganizer) && <th>From</th>}
                <th>
                  <button type="button" className="sup-sort-btn" onClick={() => handleSort('priority')}>
                    Priority <SupportSvg name="sort" />
                  </button>
                </th>
                <th>
                  <button type="button" className="sup-sort-btn" onClick={() => handleSort('status')}>
                    Status <SupportSvg name="sort" />
                  </button>
                </th>
                <th>
                  <button type="button" className="sup-sort-btn" onClick={() => handleSort('lastActivityAt')}>
                    Updated <SupportSvg name="sort" />
                  </button>
                </th>
                <th className="sup-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTickets.map((ticket) => (
                <tr
                  key={ticket.id}
                  className={`sup-ticket-row${ticket.hasUnread ? ' is-unread' : ''}${ticket.priority === 'urgent' && !['resolved', 'closed'].includes(ticket.status) ? ' is-urgent-row' : ''}`}
                  onClick={() => admin.openSupportTicket(ticket)}
                >
                  {admin.isSuperAdmin && (
                    <td className="sup-col-check" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${ticket.publicId || ticket.subject}`}
                        checked={validSelectedIds.includes(ticket.id)}
                        onChange={() => toggleSelectOne(ticket.id)}
                      />
                    </td>
                  )}
                  <td data-label="Ticket">
                    <div className="sup-ticket-main-cell">
                      <div className="sup-ticket-id-line">
                        <span className="sup-ticket-ref">{formatEntityRef(ticket.publicId, ticket.id)}</span>
                        <span className="sup-ticket-cat-inline">{getCategoryLabel(ticket.category, true)}</span>
                        {ticket.hasUnread && <span className="sup-unread-tag">New</span>}
                        {ticket.isTeamTicket && <span className="sup-team-tag">Gate Staff</span>}
                      </div>
                      <strong className="sup-ticket-subject">{ticket.subject}</strong>
                    </div>
                  </td>

                  {(admin.isSuperAdmin || admin.isOrganizer) && (
                    <td data-label="From">
                      <span className="sup-from-name">
                        {getShortDisplayName(ticket.requester?.name || ticket.requester?.email, ticket.requesterRole)}
                      </span>
                    </td>
                  )}

                  <td data-label="Priority">
                    <span className={`sup-badge sup-priority-${ticket.priority}`}>
                      {getPriorityLabel(ticket.priority)}
                    </span>
                  </td>

                  <td data-label="Status">
                    <span className={`sup-badge sup-status-${ticket.status}`}>
                      {getStatusLabel(ticket.status)}
                    </span>
                  </td>

                  <td data-label="Updated">
                    <span className="sup-time-cell" title={formatDateTime(ticket.lastActivityAt || ticket.createdAt)}>
                      {formatRelativeTime(ticket.lastActivityAt || ticket.createdAt)}
                    </span>
                  </td>

                  <td className="sup-col-actions" data-label="Actions" onClick={(e) => e.stopPropagation()}>
                    <div className="sup-row-actions">
                      <button
                        type="button"
                        className="sup-action-open-btn"
                        onClick={() => admin.openSupportTicket(ticket)}
                      >
                        Open
                      </button>
                      {ticket.canManageTicket && (
                        <button
                          type="button"
                          className="sup-action-delete-btn"
                          onClick={(e) => handleDeleteSingle(e, ticket)}
                          disabled={admin.busy}
                          title={`Delete ${ticket.publicId || `#${ticket.id}`}`}
                          aria-label={`Delete ticket ${ticket.publicId || ticket.id}`}
                        >
                          <SupportSvg name="trash" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewSupportTicketModal
        key={newModalOpen ? 'open' : 'closed'}
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onSubmit={handleCreateTicket}
        contextEvents={admin.supportContextEvents || []}
        isGateStaff={admin.isGateStaff}
        busy={admin.busy}
      />

      <PurgeClosedModal
        open={purgeModalOpen}
        closedCount={summary.closed}
        onClose={() => setPurgeModalOpen(false)}
        onConfirm={handlePurgeClosed}
        busy={admin.busy}
      />
        </>
      )}
    </section>
  )
}
