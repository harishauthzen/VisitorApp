import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import NameInput from './NameInput.jsx'
import SortableTh from './SortableTh.jsx'
import { useAdminConfirm } from '../controllers/useAdminConfirm.js'
import {
  DEFAULT_ORGANIZER_PERMISSIONS,
  PERMISSION_GROUPS,
  getEffectivePermissions,
  getRoleLabel,
} from '../utils/rbac.js'
import { sanitizeName } from '../utils/nameText.js'
import { EMPTY_SORT, nextSortState, sortItems, toTimestamp } from '../utils/tableSort.js'
import {
  downloadAuditLogsCsv,
  downloadOrganizersCsv,
  downloadUsersCsv,
} from '../utils/csvExport.js'

const TABLE_PAGE_SIZE = 10

function formatMoney(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

function formatDate(value, withTime = false) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(
    'en-IN',
    withTime
      ? { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { day: '2-digit', month: 'short', year: 'numeric' },
  )
}

function summarizePermissions(permissions) {
  if (!permissions) return []
  const labels = []
  if (permissions.canCreateEvents) labels.push('Create')
  if (permissions.canPublishEvents) labels.push('Publish')
  if (permissions.canUseTimeSlots) labels.push('Slots')
  if (permissions.canUseDynamicPricing) labels.push('Dynamic pricing')
  if (permissions.canManageHighlights) labels.push('Sponsors')
  if (permissions.canScanQr) labels.push('QR Scan')
  if (permissions.canViewScanHistory) labels.push('Scan logs')
  if (permissions.canDeleteRecords) labels.push('Trash')
  if (permissions.canDeleteScanHistory) labels.push('Delete scans')
  if (permissions.canPermanentlyDelete) labels.push('Purge')
  return labels
}

function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$'
  let out = ''
  for (let i = 0; i < 12; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

function LocalPagination({ total, page, pageSize = TABLE_PAGE_SIZE, onPageChange }) {
  if (total <= pageSize) return null
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(page, pageCount)
  const firstItem = (currentPage - 1) * pageSize + 1
  const lastItem = Math.min(currentPage * pageSize, total)

  return (
    <nav className="admin-pagination" aria-label="List pagination">
      <span>Showing {firstItem}–{lastItem} of {total}</span>
      <div>
        <button
          type="button"
          className="admin-secondary-button"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
        >
          Previous
        </button>
        <span className="admin-pagination-page">Page {currentPage} of {pageCount}</span>
        <button
          type="button"
          className="admin-secondary-button"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === pageCount}
        >
          Next
        </button>
      </div>
    </nav>
  )
}

function PermissionEditorFields({ value, onChange, layout = 'stack', hideQuota = false }) {
  const isGrid = layout === 'grid'
  return (
    <div className={`permission-groups-stack${isGrid ? ' is-bento-grid' : ''}`}>
      {PERMISSION_GROUPS.map((group) => (
        <div className="permission-group-box" key={group.title}>
          <div className="permission-group-head">
            <span className="permission-group-title">{group.title}</span>
            {isGrid && (
              <span className="permission-group-count">
                {group.items.filter((item) => Boolean(value[item.key])).length}/{group.items.length}
              </span>
            )}
          </div>
          <div className="permission-toggle-list">
            {group.items.map((item) => {
              const checked = Boolean(value[item.key])
              return isGrid ? (
                <label className={`sa-perm-row${checked ? ' is-checked' : ''}`} key={item.key}>
                  <span className="sa-perm-copy">
                    <strong>{item.label}</strong>
                    <small>{item.hint}</small>
                  </span>
                  <span className="sa-perm-switch-wrap">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => onChange({ ...value, [item.key]: e.target.checked })}
                    />
                    <span className="sa-perm-switch-track" aria-hidden="true">
                      <span className="sa-perm-switch-thumb" />
                    </span>
                  </span>
                </label>
              ) : (
                <label className="admin-feature-toggle" key={item.key}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onChange({ ...value, [item.key]: e.target.checked })}
                  />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.hint}</small>
                  </span>
                </label>
              )
            })}
          </div>
        </div>
      ))}
      {!hideQuota && (
        <div className="permission-group-box">
          <span className="permission-group-title">Active event quota</span>
          <label className="permission-quota-field">
            <span>Max active events (leave blank for unlimited)</span>
            <input
              type="number"
              min="0"
              step="1"
              value={value.maxActiveEvents ?? ''}
              onChange={(e) => {
                const raw = e.target.value.trim()
                onChange({
                  ...value,
                  maxActiveEvents: raw === '' ? null : Math.max(0, Math.floor(Number(raw) || 0)),
                })
              }}
              placeholder="Unlimited"
            />
          </label>
        </div>
      )}
    </div>
  )
}

export function SuperAdminPasswordModal({
  kicker = 'SECURITY VERIFICATION',
  title,
  description,
  confirmLabel = 'Confirm action',
  confirmTone = 'primary',
  extraContent = null,
  busy = false,
  onConfirm,
  onClose,
}) {
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, submitting, onClose])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!password.trim()) {
      setError('Enter your Super Admin account password to continue.')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      const result = await onConfirm(password)
      if (result && result.ok === false) {
        setError(result.message || 'Incorrect account password. Verification failed.')
      } else {
        onClose()
      }
    } catch (err) {
      setError(err?.message || 'Verification failed.')
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sa-verify-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">{kicker}</span>
            <h2 id="sa-verify-title">{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy || submitting}
            aria-label="Close security verification dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          {description && <p className="sa-verify-desc">{description}</p>}

          {extraContent}

          <label>
            Your Super Admin password
            <div className="sa-password-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (error) setError('')
                }}
                placeholder="Enter your account password"
                autoFocus
                autoComplete="current-password"
                disabled={busy || submitting}
              />
              <button
                type="button"
                className="sa-password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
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
              disabled={busy || submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={confirmTone === 'danger' ? 'admin-danger-button' : 'admin-primary-button'}
              disabled={busy || submitting || !password.trim()}
            >
              {submitting || busy ? 'Verifying…' : confirmLabel}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function ResetUserPasswordModal({ account, busy, onSubmit, onClose }) {
  const [newPassword, setNewPassword] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [showNew, setShowNew] = useState(true)
  const [showAdmin, setShowAdmin] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, submitting, onClose])

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    if (newPassword.trim().length < 8) {
      setError('Temporary password must be at least 8 characters.')
      return
    }
    if (!adminPassword.trim()) {
      setError('Enter your Super Admin account password to confirm.')
      return
    }
    setSubmitting(true)
    try {
      const result = await onSubmit({
        newPassword: newPassword.trim(),
        adminPassword,
      })
      if (result && result.ok === false) {
        setError(result.message || 'Unable to reset password.')
      } else {
        onClose()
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
        if (e.target === e.currentTarget && !busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sa-reset-pw-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">SECURITY · PASSWORD RESET</span>
            <h2 id="sa-reset-pw-title">Reset password for {account.name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy || submitting}
            aria-label="Close reset password dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="sa-verify-desc">
            Set a new temporary password for <strong>{account.email}</strong> ({getRoleLabel(account.role)}).
            Share it securely with the account holder.
          </p>

          <label>
            <span className="sa-label-with-action">
              <span>New temporary password</span>
              <button
                type="button"
                className="inline-clear-link"
                onClick={() => setNewPassword(generateTempPassword())}
              >
                Generate strong
              </button>
            </span>
            <div className="sa-password-input-wrap">
              <input
                type={showNew ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
                placeholder="At least 8 characters"
                autoComplete="new-password"
              />
              <button
                type="button"
                className="sa-password-toggle"
                onClick={() => setShowNew((prev) => !prev)}
                tabIndex={-1}
              >
                {showNew ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          <label>
            Your Super Admin password
            <div className="sa-password-input-wrap">
              <input
                type={showAdmin ? 'text' : 'password'}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                required
                placeholder="Confirm with your Super Admin password"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="sa-password-toggle"
                onClick={() => setShowAdmin((prev) => !prev)}
                tabIndex={-1}
              >
                {showAdmin ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={busy || submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-primary-button"
              disabled={busy || submitting}
            >
              {submitting || busy ? 'Updating…' : 'Reset password'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function EditOrganizerDialog({ organizer, admin, onClose }) {
  const [firstName, setFirstName] = useState(organizer.firstName || '')
  const [lastName, setLastName] = useState(organizer.lastName || '')
  const [phone, setPhone] = useState(organizer.phone || '')
  const [company, setCompany] = useState(organizer.company || '')
  const [city, setCity] = useState(organizer.city || '')
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    const cleanedPhone = phone.replace(/\s+/g, '')
    if (cleanedPhone && !/^\+?\d{10,15}$/.test(cleanedPhone)) {
      setError('Enter a valid phone number with 10 to 15 digits.')
      return
    }
    const result = await admin.updateOrganizerProfile(organizer.publicId || organizer.id, {
      firstName: sanitizeName(firstName).trim(),
      lastName: sanitizeName(lastName).trim(),
      phone: cleanedPhone || undefined,
      company: company.trim(),
      city: city.trim(),
    })
    if (result?.ok) {
      onClose()
    } else {
      setError(result?.message || 'Unable to update organizer profile.')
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
      <section
        className="admin-dialog super-admin-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-organizer-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">ORGANIZER PROFILE</span>
            <h2 id="edit-organizer-title">Edit {organizer.name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close edit organizer dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="admin-muted" style={{ marginTop: 0 }}>
            Account email: <strong>{organizer.email}</strong> ({organizer.publicId || `#${organizer.id}`})
          </p>
          <div className="admin-form-grid">
            <label>
              First name
              <NameInput
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                minLength="2"
                maxLength="50"
              />
            </label>
            <label>
              Last name
              <NameInput
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
                minLength="2"
                maxLength="50"
              />
            </label>
            <label className="wide-field">
              Phone number
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                placeholder="+919876543210"
              />
            </label>
            <label>
              Organization / Company
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Event Studio"
              />
            </label>
            <label>
              City
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Bengaluru"
              />
            </label>
          </div>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={admin.busy}
            >
              Cancel
            </button>
            <button className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function CreateOrganizerDialog({ admin, onClose }) {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [company, setCompany] = useState('')
  const [city, setCity] = useState('')
  const [permissions, setPermissions] = useState(() =>
    getEffectivePermissions(
      'organizer',
      admin.platformSettings?.defaultOrganizerPermissions || DEFAULT_ORGANIZER_PERMISSIONS,
    ),
  )
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    const cleanedPhone = phone.replace(/\s+/g, '')
    if (!/^\+?\d{10,15}$/.test(cleanedPhone)) {
      setError('Enter a valid phone number with 10 to 15 digits.')
      return
    }
    const created = await admin.createOrganizer({
      firstName: sanitizeName(firstName).trim(),
      lastName: sanitizeName(lastName).trim(),
      email: email.trim().toLowerCase(),
      phone: cleanedPhone,
      password,
      company: company.trim() || undefined,
      city: city.trim() || undefined,
      permissions,
    })
    if (created) {
      onClose()
    } else {
      setError(admin.getLastError() || admin.error || 'Unable to create organizer account.')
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
      <section
        className="admin-dialog super-admin-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-organizer-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">SUPER ADMIN · ONBOARDING</span>
            <h2 id="create-organizer-title">Create organizer account</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close create organizer dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="admin-form-grid">
            <label>
              First name
              <NameInput
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                minLength="2"
                maxLength="50"
                placeholder="Priya"
              />
            </label>
            <label>
              Last name
              <NameInput
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
                minLength="2"
                maxLength="50"
                placeholder="Sharma"
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="organizer@company.com"
              />
            </label>
            <label>
              Phone number
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                placeholder="+919876543210"
              />
            </label>
            <label className="wide-field">
              Temporary password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength="8"
                placeholder="At least 8 characters"
              />
            </label>
            <label>
              Organization / Company (optional)
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Event Studio"
              />
            </label>
            <label>
              City (optional)
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Bengaluru"
              />
            </label>
          </div>

          <PermissionEditorFields value={permissions} onChange={setPermissions} />

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={admin.busy}
            >
              Cancel
            </button>
            <button className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Creating…' : 'Create organizer'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function PermissionsDialog({ organizer, admin, onClose }) {
  const [permissions, setPermissions] = useState(() =>
    getEffectivePermissions('organizer', organizer.permissions),
  )
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    const saved = await admin.updateOrganizerPermissions(
      organizer.publicId || organizer.id,
      permissions,
    )
    if (saved) {
      onClose()
    } else {
      setError(admin.getLastError() || admin.error || 'Unable to update permissions.')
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
      <section
        className="admin-dialog super-admin-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="permissions-editor-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">ORGANIZER CAPABILITIES</span>
            <h2 id="permissions-editor-title">{organizer.name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close permissions editor"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="admin-muted" style={{ marginTop: 0 }}>
            Changes apply immediately on the organizer&apos;s next request ({organizer.email}).
          </p>

          <PermissionEditorFields value={permissions} onChange={setPermissions} />

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={admin.busy}
            >
              Cancel
            </button>
            <button className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Saving…' : 'Save permissions'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

export function SuperAdminDashboardBlock({
  admin,
  summary,
  onNavigate,
  onManageEvent,
  onPublishDraft,
}) {
  const data = admin.platformOverview
  const accounts = data?.accounts || {}
  const events = data?.events || {}
  const db = data?.database || {}
  const trash = db.trash || {}
  const health = data?.systemHealth || {}
  const settings = data?.settings || admin.platformSettings || {}
  const pendingDrafts = Array.isArray(data?.pendingDrafts) ? data.pendingDrafts : []

  return (
    <div className="sa-overview-stack">
      {settings.bookingsPaused && (
        <div className="sa-maintenance-banner" role="alert">
          <div>
            <strong>Maintenance mode active — new ticket bookings are paused</strong>
            <p>
              {settings.maintenanceNotice
                || 'Visitors currently cannot submit new event registrations.'}
            </p>
          </div>
          <button
            type="button"
            className="admin-secondary-button compact-button"
            onClick={() => onNavigate('settings')}
          >
            Manage in Settings →
          </button>
        </div>
      )}

      <div className="admin-metrics">
        <article className="admin-metric">
          <span className="metric-symbol metric-green">₹</span>
          <div>
            <p>Confirmed revenue</p>
            <strong>{formatMoney(db.confirmedRevenue ?? summary?.totalRevenue)}</strong>
            <span>{db.registrations ?? summary?.totalRegistrations ?? 0} registrations · {summary?.totalSoldSlots ?? 0} tickets</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-gold">◈</span>
          <div>
            <p>Platform events</p>
            <strong>{events.total ?? summary?.totalEvents ?? 0}</strong>
            <span>{events.active ?? summary?.activeEvents ?? 0} open · {events.upcoming ?? summary?.upcomingEvents ?? 0} upcoming · {events.draft ?? summary?.draftEvents ?? 0} draft</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-coral">★</span>
          <div>
            <p>Total accounts</p>
            <strong>{accounts.total ?? '—'}</strong>
            <span>{accounts.organizers ?? 0} organizers · {accounts.visitors ?? 0} visitors · {accounts.gateStaff ?? 0} gate staff</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-blue">⛁</span>
          <div>
            <p>Trash inventory</p>
            <strong>{trash.total ?? 0}</strong>
            <span>{trash.events ?? 0} events · {trash.passes ?? 0} passes · {trash.registrations ?? 0} registrations</span>
          </div>
        </article>
      </div>

      {pendingDrafts.length > 0 && (
        <section className="event-editor-card sa-approval-queue">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">APPROVAL QUEUE</span>
              <h2>Draft events awaiting publication ({pendingDrafts.length})</h2>
            </div>
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => onNavigate('events')}
            >
              View all events
            </button>
          </div>
          <div className="sa-draft-list">
            {pendingDrafts.map((draft) => (
              <div className="sa-draft-row" key={draft.id}>
                <div className="sa-draft-info">
                  <strong>{draft.name}</strong>
                  <span>
                    {draft.publicId ? `${draft.publicId} · ` : ''}
                    {draft.organizerName ? `by ${draft.organizerName}` : 'Platform draft'}
                    {draft.location ? ` · ${draft.location}` : ''}
                    {' · '}
                    Starts {formatDate(draft.startDate)}
                  </span>
                </div>
                <div className="sa-draft-actions">
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={() => onManageEvent(draft)}
                    disabled={admin.busy}
                  >
                    Review
                  </button>
                  <button
                    type="button"
                    className="admin-secondary-button compact-button quick-state-button is-publish"
                    onClick={() => onPublishDraft(draft)}
                    disabled={admin.busy}
                  >
                    Approve &amp; Publish
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="platform-cards-grid">
        <section className="event-editor-card">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">ACCOUNTS &amp; ACCESS</span>
              <h2>Role distribution</h2>
            </div>
            <div className="sa-card-head-actions">
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={() => onNavigate('organizers')}
              >
                Organizers
              </button>
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={() => onNavigate('users')}
              >
                Users
              </button>
            </div>
          </div>
          <dl className="event-preview-dl">
            <div><dt>Super Admins</dt><dd>{accounts.superAdmins ?? 0}</dd></div>
            <div><dt>Event Organizers</dt><dd>{accounts.organizers ?? 0}</dd></div>
            <div><dt>Gate Staff (Organizer-scoped)</dt><dd>{accounts.gateStaff ?? 0}</dd></div>
            <div><dt>Registered Visitors</dt><dd>{accounts.visitors ?? 0}</dd></div>
            <div><dt>Suspended Accounts</dt><dd>{accounts.suspended ?? 0}</dd></div>
          </dl>
        </section>

        <section className="event-editor-card">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">DATABASE &amp; SYSTEM HEALTH</span>
              <h2>Platform inventory</h2>
            </div>
            <div className="sa-card-head-actions">
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={() => onNavigate('settings')}
              >
                Settings
              </button>
              <button
                type="button"
                className="admin-secondary-button compact-button"
                onClick={() => onNavigate('trash')}
              >
                Trash
              </button>
            </div>
          </div>
          <div className="sa-health-pills">
            <span className={`sa-health-pill ${health.database?.ok !== false ? 'is-ok' : 'is-warn'}`}>
              DB: {health.database?.ok !== false ? `Online${health.database?.latencyMs != null ? ` (${health.database.latencyMs} ms)` : ''}` : 'Unreachable'}
            </span>
            <span className={`sa-health-pill ${health.cloudinaryConfigured ? 'is-ok' : 'is-neutral'}`}>
              Media: {health.cloudinaryConfigured ? 'Cloudinary' : 'Default / Unset'}
            </span>
            <span className={`sa-health-pill ${health.synchronizeEnabled ? 'is-neutral' : 'is-ok'}`}>
              Schema: {health.synchronizeEnabled ? 'Auto-sync (Dev)' : 'Migrations-safe'}
            </span>
          </div>
          <dl className="event-preview-dl">
            <div><dt>Active Events</dt><dd>{events.total ?? 0}</dd></div>
            <div><dt>Event Passes</dt><dd>{db.passes ?? 0}</dd></div>
            <div><dt>Registrations</dt><dd>{db.registrations ?? 0}</dd></div>
            <div><dt>QR Scan Logs (Archived)</dt><dd>{db.qrScans ?? 0}</dd></div>
            <div><dt>Soft-deleted (Actionable Trash)</dt><dd>{trash.total ?? 0}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  )
}

function OrganizerCascadeConfirmModal({
  account,
  mode, // 'suspend' | 'reactivate' | 'demote'
  busy,
  onConfirm,
  onClose,
}) {
  const activeStaff = Number(account.activeGateStaffCount ?? 0)
  const totalStaff = Number(account.gateStaffCount ?? 0)
  const suspendedWithOrg = Number(account.suspendedWithOrganizerCount ?? 0)
  const [reactivateStaff, setReactivateStaff] = useState(suspendedWithOrg > 0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, submitting, onClose])

  async function handleConfirm() {
    setError('')
    setSubmitting(true)
    try {
      const result = await onConfirm({ reactivateGateStaff: reactivateStaff })
      if (result && result.ok === false) {
        setError(result.message || 'Unable to complete this action.')
      } else {
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const isSuspend = mode === 'suspend'
  const isReactivate = mode === 'reactivate'
  const isDemote = mode === 'demote'

  const title = isSuspend
    ? `Suspend ${account.name}?`
    : isReactivate
      ? `Reactivate ${account.name}?`
      : `Demote ${account.name} to Visitor?`

  const kicker = isSuspend
    ? 'ORGANIZER SUSPENSION'
    : isReactivate
      ? 'ORGANIZER REACTIVATION'
      : 'ORGANIZER ROLE DEMOTION'

  const confirmLabel = isSuspend
    ? 'Confirm suspend'
    : isReactivate
      ? 'Confirm reactivate'
      : 'Demote organizer'

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sa-cascade-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">{kicker}</span>
            <h2 id="sa-cascade-title">{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy || submitting}
            aria-label="Close confirmation dialog"
          >
            ×
          </button>
        </div>

        <div className="admin-form">
          <p className="sa-verify-desc">
            {isSuspend && (
              <>
                Suspending <strong>{account.email}</strong> immediately blocks them from signing in or managing their events.
              </>
            )}
            {isReactivate && (
              <>
                Reactivating <strong>{account.email}</strong> restores their Organizer workspace access immediately.
              </>
            )}
            {isDemote && (
              <>
                Demoting <strong>{account.email}</strong> to a regular Visitor immediately revokes their <code>/admin</code> dashboard access. Their existing events remain intact in the platform catalog.
              </>
            )}
          </p>

          {isSuspend && activeStaff > 0 && (
            <div className="sa-cascade-callout is-warning" role="note">
              <strong>Gate Staff cascade ({activeStaff} active)</strong>
              <p>
                {activeStaff === 1
                  ? '1 active gate staff account managed by this organizer will also be automatically suspended.'
                  : `${activeStaff} active gate staff accounts managed by this organizer will also be automatically suspended.`}
              </p>
            </div>
          )}

          {isDemote && totalStaff > 0 && (
            <div className="sa-cascade-callout is-danger" role="note">
              <strong>Gate Staff revocation ({totalStaff} {totalStaff === 1 ? 'account' : 'accounts'})</strong>
              <p>
                {totalStaff === 1
                  ? '1 gate staff account created by this organizer will also be automatically demoted to regular Visitor and lose check-in access.'
                  : `All ${totalStaff} gate staff accounts created by this organizer will also be automatically demoted to regular Visitors and lose check-in access.`}
              </p>
            </div>
          )}

          {isReactivate && suspendedWithOrg > 0 && (
            <label className="sa-cascade-checkbox">
              <input
                type="checkbox"
                checked={reactivateStaff}
                onChange={(e) => setReactivateStaff(e.target.checked)}
                disabled={busy || submitting}
              />
              <span>
                <strong>
                  Also reactivate {suspendedWithOrg} gate staff {suspendedWithOrg === 1 ? 'account' : 'accounts'} suspended with this organizer
                </strong>
                <small>
                  Any gate staff that were suspended individually will remain suspended until manually reactivated.
                </small>
              </span>
            </label>
          )}

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={busy || submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              className={isReactivate ? 'admin-primary-button' : 'admin-danger-button'}
              onClick={handleConfirm}
              disabled={busy || submitting}
            >
              {submitting || busy ? 'Applying…' : confirmLabel}
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export function OrganizersSection({ admin }) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [page, setPage] = useState(1)
  const [showCreate, setShowCreate] = useState(false)
  const [editingProfileFor, setEditingProfileFor] = useState(null)
  const [editingPermissionsFor, setEditingPermissionsFor] = useState(null)
  const [resetPasswordFor, setResetPasswordFor] = useState(null)
  const [cascadeAction, setCascadeAction] = useState(null)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.organizers.filter((account) => {
      if (statusFilter === 'active' && !account.isActive) return false
      if (statusFilter === 'suspended' && account.isActive) return false
      if (!query) return true
      const haystack = `${account.publicId || ''} ${account.name} ${account.email} ${account.phone || ''} ${account.company || ''} ${account.city || ''}`.toLowerCase()
      return haystack.includes(query)
    })
    return sortItems(matched, sortState, {
      organizer: (account) => account.name || account.email || '',
      events: (account) => Number(account.eventCount ?? 0),
      revenue: (account) => Number(account.confirmedRevenue ?? 0),
      capabilities: (account) => summarizePermissions(account.permissions).length,
      status: (account) => (account.isActive ? 'Active' : 'Suspended'),
    })
  }, [admin.organizers, search, statusFilter, sortState])

  const pageCount = Math.max(1, Math.ceil(filtered.length / TABLE_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const paged = filtered.slice((currentPage - 1) * TABLE_PAGE_SIZE, currentPage * TABLE_PAGE_SIZE)

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
    setPage(1)
  }

  function handleToggleStatus(account) {
    setCascadeAction({
      account,
      mode: account.isActive ? 'suspend' : 'reactivate',
    })
  }

  function handleDemote(account) {
    setCascadeAction({
      account,
      mode: 'demote',
    })
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · TEAM &amp; ACCESS</span>
          <h1>Event Organizers</h1>
          <p>Onboard event organizers, edit profiles, tune feature capabilities, and track portfolio revenue.</p>
        </div>
        <div className="scan-history-header-actions">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => downloadOrganizersCsv(filtered)}
            disabled={filtered.length === 0}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="admin-primary-button"
            onClick={() => setShowCreate(true)}
          >
            + Add organizer
          </button>
        </div>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search organizers by name, ID, email, phone, company, or city"
          />
        </label>
        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter organizers by status"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'organizer' : 'organizers'}
        </span>
      </div>

      {admin.loading && !admin.organizers.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table organizers-table">
              <thead>
                <tr>
                  <SortableTh label="ORGANIZER" sortKey="organizer" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="EVENTS" sortKey="events" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="REVENUE & STAFF" sortKey="revenue" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="CAPABILITIES" sortKey="capabilities" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={handleSort} />
                  <th className="table-actions-col">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((account) => {
                  const chips = summarizePermissions(account.permissions)
                  const quota = account.permissions?.maxActiveEvents != null
                    ? `Limit: ${account.permissions.maxActiveEvents}`
                    : null
                  const initials = String(account.name || account.email || 'O')
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part[0])
                    .join('')
                    .toUpperCase() || 'O'
                  const metaLine = [account.publicId, account.email, account.company, account.city]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <tr key={account.id}>
                      <td className="organizer-account-cell">
                        <div className="organizer-account-meta">
                          <span className="organizer-table-avatar is-organizer" aria-hidden="true">
                            {initials}
                          </span>
                          <div className="organizer-account-text">
                            <strong className="table-primary" title={account.name}>
                              {account.name}
                            </strong>
                            <span className="table-secondary" title={metaLine}>
                              {metaLine}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="organizer-events-cell">
                        <strong className="organizer-event-total">{account.eventCount ?? 0}</strong>
                        <span className="table-secondary">
                          {account.activeEventCount ?? 0} active{quota ? ` · ${quota}` : ''}
                        </span>
                      </td>
                      <td>
                        <strong className="amount-cell">{formatMoney(account.confirmedRevenue ?? 0)}</strong>
                        <span className="table-secondary">
                          {account.registrationCount ?? 0} bookings · {account.gateStaffCount ?? 0} staff
                        </span>
                      </td>
                      <td className="organizer-caps-cell">
                        <div className="permission-chip-list">
                          {chips.slice(0, 3).map((label) => (
                            <span className="permission-chip" key={label}>{label}</span>
                          ))}
                          {chips.length > 3 && (
                            <span className="permission-chip is-muted">+{chips.length - 3} more</span>
                          )}
                          {quota && <span className="permission-chip is-quota">{quota}</span>}
                        </div>
                      </td>
                      <td className="organizer-status-cell">
                        <span className={`admin-status ${account.isActive ? 'is-active' : 'is-sold-out'}`}>
                          {account.isActive ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="event-table-actions organizer-actions-cell">
                        <div className="table-action-group">
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => setEditingProfileFor(account)}
                            disabled={admin.busy}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => setEditingPermissionsFor(account)}
                            disabled={admin.busy}
                          >
                            Permissions
                          </button>
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => setResetPasswordFor(account)}
                            disabled={admin.busy}
                          >
                            Reset PW
                          </button>
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => handleDemote(account)}
                            disabled={admin.busy}
                          >
                            Demote
                          </button>
                          <button
                            type="button"
                            className={`admin-secondary-button row-edit-button ${account.isActive ? 'registration-delete-button' : 'trash-restore-button'}`}
                            onClick={() => handleToggleStatus(account)}
                            disabled={admin.busy}
                          >
                            {account.isActive ? 'Suspend' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <LocalPagination total={filtered.length} page={currentPage} onPageChange={setPage} />
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <h3>No organizer accounts found</h3>
          <p>Create a new organizer or promote an existing visitor from the Users directory.</p>
        </div>
      )}

      {showCreate && (
        <CreateOrganizerDialog admin={admin} onClose={() => setShowCreate(false)} />
      )}
      {editingProfileFor && (
        <EditOrganizerDialog
          organizer={editingProfileFor}
          admin={admin}
          onClose={() => setEditingProfileFor(null)}
        />
      )}
      {editingPermissionsFor && (
        <PermissionsDialog
          organizer={editingPermissionsFor}
          admin={admin}
          onClose={() => setEditingPermissionsFor(null)}
        />
      )}
      {resetPasswordFor && (
        <ResetUserPasswordModal
          account={resetPasswordFor}
          busy={admin.busy}
          onSubmit={(payload) =>
            admin.resetUserPassword(resetPasswordFor.publicId || resetPasswordFor.id, payload)
          }
          onClose={() => setResetPasswordFor(null)}
        />
      )}
      {cascadeAction && (
        <OrganizerCascadeConfirmModal
          account={cascadeAction.account}
          mode={cascadeAction.mode}
          busy={admin.busy}
          onConfirm={({ reactivateGateStaff }) => {
            const targetId = cascadeAction.account.publicId || cascadeAction.account.id
            if (cascadeAction.mode === 'demote') {
              return admin.updateUserRole(targetId, { role: 'user' }, { silentError: true })
            }
            return admin.updateUserStatus(
              targetId,
              cascadeAction.mode === 'reactivate',
              cascadeAction.mode === 'reactivate' ? { reactivateGateStaff } : undefined,
              { silentError: true },
            )
          }}
          onClose={() => setCascadeAction(null)}
        />
      )}
    </>
  )
}

function RestoreOrganizerModal({ account, busy, onConfirm, onClose }) {
  const restorableStaff = Number(account.restorableGateStaffCount ?? 0)
  const [restorePreviousPermissions, setRestorePreviousPermissions] = useState(true)
  const [restorePreviousGateStaff, setRestorePreviousGateStaff] = useState(restorableStaff > 0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy && !submitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, submitting, onClose])

  async function handleConfirm() {
    setError('')
    setSubmitting(true)
    try {
      const result = await onConfirm({
        restorePreviousPermissions,
        restorePreviousGateStaff,
      })
      if (result && result.ok === false) {
        setError(result.message || 'Unable to restore organizer.')
      } else {
        onClose()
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
        if (e.target === e.currentTarget && !busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sa-restore-org-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">RESTORE PREVIOUS ORGANIZER</span>
            <h2 id="sa-restore-org-title">Restore {account.name} to Organizer?</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy || submitting}
            aria-label="Close restore organizer dialog"
          >
            ×
          </button>
        </div>

        <div className="admin-form">
          <p className="sa-verify-desc">
            <strong>{account.email}</strong> previously held Event Organizer access. Choose what to restore when promoting them back:
          </p>

          <label className="sa-cascade-checkbox">
            <input
              type="checkbox"
              checked={restorePreviousPermissions}
              onChange={(e) => setRestorePreviousPermissions(e.target.checked)}
              disabled={busy || submitting}
            />
            <span>
              <strong>Restore previous organizer permissions &amp; event quota</strong>
              <small>Uncheck to start fresh with the platform’s current default organizer permissions.</small>
            </span>
          </label>

          {restorableStaff > 0 && (
            <label className="sa-cascade-checkbox">
              <input
                type="checkbox"
                checked={restorePreviousGateStaff}
                onChange={(e) => setRestorePreviousGateStaff(e.target.checked)}
                disabled={busy || submitting}
              />
              <span>
                <strong>
                  Also restore {restorableStaff} former gate staff {restorableStaff === 1 ? 'account' : 'accounts'}
                </strong>
                <small>
                  Re-links active team members who were demoted when this organizer was demoted.
                </small>
              </span>
            </label>
          )}

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={busy || submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="admin-primary-button"
              onClick={handleConfirm}
              disabled={busy || submitting}
            >
              {submitting || busy ? 'Restoring…' : 'Restore Organizer'}
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export function UsersDirectorySection({ admin, currentUserId }) {
  const confirmAction = useAdminConfirm()
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [page, setPage] = useState(1)
  const [removeSuperAdminTarget, setRemoveSuperAdminTarget] = useState(null)
  const [removeSuperAdminNextRole, setRemoveSuperAdminNextRole] = useState('organizer')
  const [suspendSuperAdminTarget, setSuspendSuperAdminTarget] = useState(null)
  const [resetPasswordTarget, setResetPasswordTarget] = useState(null)
  const [organizerCascadeAction, setOrganizerCascadeAction] = useState(null)
  const [restoreOrganizerTarget, setRestoreOrganizerTarget] = useState(null)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.users.filter((account) => {
      if (roleFilter !== 'all' && account.role !== roleFilter) return false
      if (statusFilter === 'active' && !account.isActive) return false
      if (statusFilter === 'suspended' && account.isActive) return false
      if (query) {
        const haystack = `${account.publicId || ''} ${account.name} ${account.email} ${account.phone || ''} ${account.city || ''} ${account.company || ''} ${account.managerName || ''}`.toLowerCase()
        return haystack.includes(query)
      }
      return true
    })
    return sortItems(matched, sortState, {
      user: (account) => account.name || account.email || '',
      phone: (account) => account.phone || '',
      role: (account) => getRoleLabel(account.role),
      activity: (account) => Number(account.eventCount ?? 0) + Number(account.registrationCount ?? 0),
      joined: (account) => toTimestamp(account.createdAt),
      status: (account) => (account.isActive ? 'Active' : 'Suspended'),
    })
  }, [admin.users, search, roleFilter, statusFilter, sortState])

  const pageCount = Math.max(1, Math.ceil(filtered.length / TABLE_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const paged = filtered.slice((currentPage - 1) * TABLE_PAGE_SIZE, currentPage * TABLE_PAGE_SIZE)

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
    setPage(1)
  }

  async function handleStandardRoleChange(account, nextRole) {
    if (account.role === 'organizer' && nextRole === 'user') {
      setOrganizerCascadeAction({ account, mode: 'demote' })
      return
    }
    const nextLabel = getRoleLabel(nextRole)
    const isDemote = nextRole === 'user'
    const ok = await confirmAction({
      kicker: isDemote ? 'REVOKE ROLE ACCESS' : 'PROMOTE ACCOUNT',
      title: isDemote
        ? `Demote ${account.name} to ${nextLabel}?`
        : `Promote ${account.name} to ${nextLabel}?`,
      description: isDemote
        ? `${account.email} will lose their ${getRoleLabel(account.role)} privileges and become a regular Visitor.`
        : `${account.email} will gain Event Organizer workspace access with the platform’s default organizer permissions.`,
      note: isDemote
        ? 'This takes effect immediately on their next request.'
        : 'You can customize their individual permissions anytime in the Organizers tab.',
      confirmLabel: isDemote ? `Demote to ${nextLabel}` : `Promote to ${nextLabel}`,
      tone: isDemote ? 'danger' : 'primary',
    })
    if (!ok) return
    await admin.updateUserRole(account.publicId || account.id, { role: nextRole })
  }

  async function handleToggleStatus(account) {
    if (account.role === 'super_admin' && account.isActive) {
      setSuspendSuperAdminTarget(account)
      return
    }
    if (account.role === 'organizer') {
      setOrganizerCascadeAction({
        account,
        mode: account.isActive ? 'suspend' : 'reactivate',
      })
      return
    }
    const suspending = account.isActive
    const ok = await confirmAction({
      kicker: 'ACCOUNT STATUS',
      title: suspending ? `Suspend ${account.name}?` : `Reactivate ${account.name}?`,
      description: suspending
        ? `Suspending ${account.email} (${getRoleLabel(account.role)}) will immediately block them from signing in.`
        : `Reactivating ${account.email} (${getRoleLabel(account.role)}) will immediately restore account access.`,
      note: suspending
        ? 'Their historical registrations and data will remain intact.'
        : 'They will be able to sign in right away using their existing credentials.',
      confirmLabel: suspending ? 'Suspend account' : 'Reactivate account',
      tone: suspending ? 'danger' : 'primary',
    })
    if (!ok) return
    await admin.updateUserStatus(account.publicId || account.id, !account.isActive)
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · DIRECTORY</span>
          <h1>Users Directory</h1>
          <p>Browse all accounts, promote visitors to Event Organizers, reset credentials, or manage account access.</p>
        </div>
        <button
          type="button"
          className="admin-secondary-button"
          onClick={() => downloadUsersCsv(filtered)}
          disabled={filtered.length === 0}
        >
          Export CSV
        </button>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search name, ID, email, phone, city, company, or manager"
          />
        </label>
        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter users by role"
            value={roleFilter}
            onChange={(e) => { setRoleFilter(e.target.value); setPage(1) }}
          >
            <option value="all">All roles</option>
            <option value="user">Visitors</option>
            <option value="gate_staff">Gate Staff</option>
            <option value="organizer">Organizers</option>
            <option value="super_admin">Super Admins</option>
          </select>
          <select
            className="admin-filter-select"
            aria-label="Filter users by status"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'account' : 'accounts'}
        </span>
      </div>

      {admin.loading && !admin.users.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <SortableTh label="USER" sortKey="user" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="PHONE" sortKey="phone" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="ROLE" sortKey="role" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="ACTIVITY" sortKey="activity" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="JOINED" sortKey="joined" sortState={sortState} onSort={handleSort} />
                  <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={handleSort} />
                  <th className="table-actions-col">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((account) => {
                  const isSelf = Number(account.id) === Number(currentUserId)
                  return (
                    <tr key={account.id}>
                      <td>
                        <strong className="table-primary">
                          {account.name}{isSelf ? ' (You)' : ''}
                        </strong>
                        <span className="table-secondary">
                          {account.publicId ? `${account.publicId} · ` : ''}{account.email}{account.city ? ` · ${account.city}` : ''}
                        </span>
                      </td>
                      <td><span className="table-date">{account.phone || '—'}</span></td>
                      <td>
                        <span className={`role-pill is-${account.role}`}>
                          {getRoleLabel(account.role)}
                        </span>
                        {account.role === 'gate_staff' && (
                          <span className="table-secondary">
                            {account.managerName
                              ? `Managed by ${account.managerName}`
                              : 'Organizer-managed'}
                          </span>
                        )}
                        {account.role === 'user' && account.hasPreviousOrganizerRole && (
                          <span className="table-secondary sa-former-org-note">
                            Former Organizer{account.restorableGateStaffCount > 0 ? ` · ${account.restorableGateStaffCount} staff` : ''}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="table-date">
                          {account.role === 'user'
                            ? `${account.registrationCount ?? 0} bookings`
                            : account.role === 'gate_staff'
                              ? 'Gate scanner'
                              : `${account.eventCount ?? 0} events · ${account.registrationCount ?? 0} bookings`}
                        </span>
                      </td>
                      <td><span className="table-date">{formatDate(account.createdAt)}</span></td>
                      <td>
                        <span className={`admin-status ${account.isActive ? 'is-active' : 'is-sold-out'}`}>
                          {account.isActive ? 'Active' : 'Suspended'}
                        </span>
                        {!account.isActive && account.role === 'gate_staff' && account.permissions?.suspendedWithOrganizer && (
                          <span className="table-secondary sa-staff-cascade-note">With organizer</span>
                        )}
                      </td>
                      <td className="event-table-actions">
                        <div className="table-action-group">
                          {!isSelf && account.role === 'user' && (
                            account.hasPreviousOrganizerRole ? (
                              <button
                                type="button"
                                className="admin-secondary-button row-edit-button trash-restore-button"
                                onClick={() => setRestoreOrganizerTarget(account)}
                                disabled={admin.busy}
                              >
                                Restore Organizer
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="admin-secondary-button row-edit-button trash-restore-button"
                                onClick={() => handleStandardRoleChange(account, 'organizer')}
                                disabled={admin.busy}
                              >
                                Make Organizer
                              </button>
                            )
                          )}
                          {!isSelf && account.role === 'organizer' && (
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button"
                              onClick={() => handleStandardRoleChange(account, 'user')}
                              disabled={admin.busy}
                            >
                              Demote
                            </button>
                          )}
                          {!isSelf && account.role === 'super_admin' && (
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button registration-delete-button"
                              onClick={() => {
                                setRemoveSuperAdminNextRole('organizer')
                                setRemoveSuperAdminTarget(account)
                              }}
                              disabled={admin.busy}
                            >
                              Remove Super Admin
                            </button>
                          )}
                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                className="admin-secondary-button row-edit-button"
                                onClick={() => setResetPasswordTarget(account)}
                                disabled={admin.busy}
                              >
                                Reset PW
                              </button>
                              <button
                                type="button"
                                className={`admin-secondary-button row-edit-button ${account.isActive ? 'registration-delete-button' : 'trash-restore-button'}`}
                                onClick={() => handleToggleStatus(account)}
                                disabled={admin.busy}
                              >
                                {account.isActive ? 'Suspend' : 'Reactivate'}
                              </button>
                            </>
                          )}
                          {isSelf && <span className="organizer-self-note">Current session</span>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <LocalPagination total={filtered.length} page={currentPage} onPageChange={setPage} />
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <h3>No matching users</h3>
          <p>Try adjusting your search or role filter.</p>
        </div>
      )}

      {removeSuperAdminTarget && (
        <SuperAdminPasswordModal
          kicker="SUPER ADMIN · REVOKE PRIVILEGES"
          title={`Remove Super Admin from ${removeSuperAdminTarget.name}`}
          description={`Revoke Super Admin access from ${removeSuperAdminTarget.email}. Choose their new role and confirm with your Super Admin password.`}
          confirmLabel="Revoke Super Admin"
          confirmTone="danger"
          busy={admin.busy}
          extraContent={(
            <div className="sa-role-choice-group" role="radiogroup" aria-label="Target role after removing Super Admin">
              <label className={`sa-role-choice${removeSuperAdminNextRole === 'organizer' ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="demote-sa-role"
                  value="organizer"
                  checked={removeSuperAdminNextRole === 'organizer'}
                  onChange={() => setRemoveSuperAdminNextRole('organizer')}
                />
                <span>
                  <strong>Demote to Event Organizer</strong>
                  <small>Keeps access to their own events with default organizer permissions.</small>
                </span>
              </label>
              <label className={`sa-role-choice${removeSuperAdminNextRole === 'user' ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="demote-sa-role"
                  value="user"
                  checked={removeSuperAdminNextRole === 'user'}
                  onChange={() => setRemoveSuperAdminNextRole('user')}
                />
                <span>
                  <strong>Demote to Regular Visitor</strong>
                  <small>Immediately revokes all /admin dashboard access.</small>
                </span>
              </label>
            </div>
          )}
          onConfirm={(password) =>
            admin.updateUserRole(
              removeSuperAdminTarget.publicId || removeSuperAdminTarget.id,
              { role: removeSuperAdminNextRole, password },
              { silentError: true },
            )
          }
          onClose={() => setRemoveSuperAdminTarget(null)}
        />
      )}

      {suspendSuperAdminTarget && (
        <SuperAdminPasswordModal
          kicker="SUPER ADMIN · ACCOUNT SUSPENSION"
          title={`Suspend Super Admin ${suspendSuperAdminTarget.name}`}
          description={`Suspending ${suspendSuperAdminTarget.email} immediately locks them out of the platform. Enter your Super Admin password to confirm.`}
          confirmLabel="Suspend Super Admin"
          confirmTone="danger"
          busy={admin.busy}
          onConfirm={(password) =>
            admin.updateUserStatus(
              suspendSuperAdminTarget.publicId || suspendSuperAdminTarget.id,
              false,
              password,
              { silentError: true },
            )
          }
          onClose={() => setSuspendSuperAdminTarget(null)}
        />
      )}

      {resetPasswordTarget && (
        <ResetUserPasswordModal
          account={resetPasswordTarget}
          busy={admin.busy}
          onSubmit={(payload) =>
            admin.resetUserPassword(resetPasswordTarget.publicId || resetPasswordTarget.id, payload)
          }
          onClose={() => setResetPasswordTarget(null)}
        />
      )}

      {organizerCascadeAction && (
        <OrganizerCascadeConfirmModal
          account={organizerCascadeAction.account}
          mode={organizerCascadeAction.mode}
          busy={admin.busy}
          onConfirm={({ reactivateGateStaff }) => {
            const targetId = organizerCascadeAction.account.publicId || organizerCascadeAction.account.id
            if (organizerCascadeAction.mode === 'demote') {
              return admin.updateUserRole(targetId, { role: 'user' }, { silentError: true })
            }
            return admin.updateUserStatus(
              targetId,
              organizerCascadeAction.mode === 'reactivate',
              organizerCascadeAction.mode === 'reactivate' ? { reactivateGateStaff } : undefined,
              { silentError: true },
            )
          }}
          onClose={() => setOrganizerCascadeAction(null)}
        />
      )}

      {restoreOrganizerTarget && (
        <RestoreOrganizerModal
          account={restoreOrganizerTarget}
          busy={admin.busy}
          onConfirm={({ restorePreviousPermissions, restorePreviousGateStaff }) =>
            admin.updateUserRole(
              restoreOrganizerTarget.publicId || restoreOrganizerTarget.id,
              {
                role: 'organizer',
                restorePreviousPermissions,
                restorePreviousGateStaff,
              },
              { silentError: true },
            )
          }
          onClose={() => setRestoreOrganizerTarget(null)}
        />
      )}
    </>
  )
}

const AUDIT_ACTION_META = {
  organizer_created: { label: 'Organizer Created', tone: 'green' },
  organizer_profile_updated: { label: 'Profile Updated', tone: 'blue' },
  organizer_permissions_updated: { label: 'Permissions Updated', tone: 'blue' },
  user_role_updated: { label: 'Role Changed', tone: 'amber' },
  super_admin_promoted: { label: 'Super Admin Promoted', tone: 'purple' },
  super_admin_removed: { label: 'Super Admin Removed', tone: 'red' },
  user_suspended: { label: 'Account Suspended', tone: 'red' },
  user_reactivated: { label: 'Account Reactivated', tone: 'green' },
  user_password_reset: { label: 'Password Reset', tone: 'amber' },
  event_reassigned: { label: 'Event Reassigned', tone: 'blue' },
  organizer_ownership_transferred: { label: 'Ownership Transferred', tone: 'purple' },
  gate_staff_demoted: { label: 'Gate Staff Demoted', tone: 'amber' },
  gate_staff_restored: { label: 'Gate Staff Restored', tone: 'green' },
  gate_staff_password_reset: { label: 'Staff Password Reset', tone: 'amber' },
  platform_settings_updated: { label: 'Settings Updated', tone: 'purple' },
}

export function AuditLogsSection({ admin }) {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [actionFilter, setActionFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [loadedKey, setLoadedKey] = useState('')
  const [exporting, setExporting] = useState(false)
  const PAGE_LIMIT = 20

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  const queryFilters = useMemo(() => ({
    page,
    limit: PAGE_LIMIT,
    ...(actionFilter !== 'all' ? { action: actionFilter } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  }), [page, actionFilter, debouncedSearch])

  const { loadAuditLogs } = admin
  const currentKey = `${JSON.stringify(queryFilters)}:${admin.detailRefreshKey}`
  const tableLoading = loadedKey !== currentKey

  useEffect(() => {
    let active = true
    loadAuditLogs(queryFilters)
      .catch(() => {})
      .finally(() => {
        if (active) setLoadedKey(currentKey)
      })
    return () => { active = false }
  }, [queryFilters, currentKey, loadAuditLogs])

  const rows = admin.auditLogs || []
  const pagination = admin.auditLogsMeta || { page: 1, limit: PAGE_LIMIT, total: rows.length, pageCount: 1 }

  async function handleExport() {
    if (exporting) return
    setExporting(true)
    try {
      const exportRows = await admin.fetchAuditLogsExport(queryFilters)
      downloadAuditLogsCsv(exportRows)
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · GOVERNANCE</span>
          <h1>Admin Audit Log</h1>
          <p>Immutable chronological record of role promotions, permission changes, password resets, event reassignments, and platform settings.</p>
        </div>
        <button
          type="button"
          className="admin-secondary-button"
          onClick={handleExport}
          disabled={exporting || pagination.total === 0}
        >
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search admin, target account, public ID, or summary"
          />
        </label>
        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter audit logs by action"
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setPage(1) }}
          >
            <option value="all">All governance actions</option>
            {Object.entries(AUDIT_ACTION_META).map(([key, meta]) => (
              <option key={key} value={key}>{meta.label}</option>
            ))}
          </select>
        </div>
        <span className="admin-results-count">
          {pagination.total} {pagination.total === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {tableLoading ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : rows.length ? (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table audit-log-table">
              <thead>
                <tr>
                  <th>TIMESTAMP</th>
                  <th>ADMIN</th>
                  <th>ACTION</th>
                  <th>TARGET</th>
                  <th>DETAILS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((log) => {
                  const meta = AUDIT_ACTION_META[log.action] || { label: log.action, tone: 'blue' }
                  return (
                    <tr key={log.id}>
                      <td><span className="table-date">{formatDate(log.createdAt, true)}</span></td>
                      <td>
                        <strong className="table-primary">{log.actorName || log.actorEmail || 'Super Admin'}</strong>
                        {log.actorEmail && log.actorName && (
                          <span className="table-secondary">{log.actorEmail}</span>
                        )}
                      </td>
                      <td>
                        <span className={`audit-action-badge is-${meta.tone}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td>
                        <strong className="table-primary">{log.targetLabel || 'Platform'}</strong>
                        <span className="table-secondary">
                          {[log.targetType, log.targetPublicId || (log.targetId ? `#${log.targetId}` : '')]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </td>
                      <td><span className="audit-summary-text">{log.summary}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {pagination.pageCount > 1 && (
            <nav className="admin-pagination" aria-label="Audit log pagination">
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
          <h3>No audit entries yet</h3>
          <p>Super Admin governance actions will automatically be recorded here.</p>
        </div>
      )}
    </>
  )
}

export function PlatformSettingsSection({ admin }) {
  const persisted = admin.platformSettings || admin.platformOverview?.settings || null
  const health = admin.platformOverview?.systemHealth || {}

  const [bookingHoldMinutes, setBookingHoldMinutes] = useState(
    () => persisted?.bookingHoldMinutes ?? 10,
  )
  const [maxTicketsPerBooking, setMaxTicketsPerBooking] = useState(
    () => persisted?.maxTicketsPerBooking ?? 10,
  )
  const [maintenanceNotice, setMaintenanceNotice] = useState(
    () => persisted?.maintenanceNotice ?? '',
  )
  const [defaultPermissions, setDefaultPermissions] = useState(() =>
    getEffectivePermissions(
      'organizer',
      persisted?.defaultOrganizerPermissions || DEFAULT_ORGANIZER_PERMISSIONS,
    ),
  )
  const [hydratedAt, setHydratedAt] = useState(() => persisted?.updatedAt || '')
  const [pauseModalTarget, setPauseModalTarget] = useState(null)
  const [formError, setFormError] = useState('')

  // Sync form state once persisted settings load from API
  const persistedStamp = persisted ? `${persisted.updatedAt || 'init'}:${persisted.bookingsPaused}` : ''
  if (persisted && hydratedAt !== persistedStamp) {
    setHydratedAt(persistedStamp)
    setBookingHoldMinutes(persisted.bookingHoldMinutes ?? 10)
    setMaxTicketsPerBooking(persisted.maxTicketsPerBooking ?? 10)
    setMaintenanceNotice(persisted.maintenanceNotice ?? '')
    setDefaultPermissions(
      getEffectivePermissions(
        'organizer',
        persisted.defaultOrganizerPermissions || DEFAULT_ORGANIZER_PERMISSIONS,
      ),
    )
  }

  const bookingsPaused = Boolean(persisted?.bookingsPaused)
  const totalPermissionCount = PERMISSION_GROUPS.reduce((sum, group) => sum + group.items.length, 0)
  const enabledPermissionCount = PERMISSION_GROUPS.reduce(
    (sum, group) => sum + group.items.filter((item) => Boolean(defaultPermissions[item.key])).length,
    0,
  )

  async function handleSaveBookingPolicy(e) {
    e.preventDefault()
    setFormError('')
    const hold = Math.max(5, Math.min(60, Number(bookingHoldMinutes) || 10))
    const maxQty = Math.max(1, Math.min(50, Number(maxTicketsPerBooking) || 10))
    const result = await admin.updatePlatformSettings({
      bookingHoldMinutes: hold,
      maxTicketsPerBooking: maxQty,
      maintenanceNotice: maintenanceNotice.trim(),
    })
    if (!result?.ok) {
      setFormError(result?.message || 'Unable to save booking policy.')
    }
  }

  async function handleSaveDefaultPermissions(e) {
    e.preventDefault()
    setFormError('')
    const result = await admin.updatePlatformSettings({
      defaultOrganizerPermissions: defaultPermissions,
    })
    if (!result?.ok) {
      setFormError(result?.message || 'Unable to save default organizer permissions.')
    }
  }

  return (
    <div className="sa-settings-page">
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · CONFIGURATION</span>
          <h1>Platform Settings &amp; Health</h1>
          <p>Monitor live infrastructure health, configure global booking safeguards, and define default organizer permissions.</p>
        </div>
        {persisted?.updatedAt && (
          <span className="admin-tz-badge">Updated {formatDate(persisted.updatedAt, true)}</span>
        )}
      </div>

      <section className="event-editor-card sa-settings-section">
        <div className="event-editor-card-head">
          <div>
            <span className="admin-kicker">INFRASTRUCTURE</span>
            <h2>Live system health</h2>
          </div>
          <span className="admin-tz-badge">{String(health.environment || 'development').toUpperCase()}</span>
        </div>
        <div className="sa-health-grid">
          <div className="sa-health-tile">
            <span className="sa-health-label">PostgreSQL Database</span>
            <strong className={`sa-health-status ${health.database?.ok !== false ? 'is-ok' : 'is-warn'}`}>
              <i aria-hidden="true" />
              {health.database?.ok !== false ? 'Connected' : 'Unreachable'}
            </strong>
            <small>
              {health.database?.latencyMs != null ? `Query latency: ${health.database.latencyMs} ms` : 'Live connection pool'}
            </small>
          </div>
          <div className="sa-health-tile">
            <span className="sa-health-label">Cloudinary Media</span>
            <strong className={`sa-health-status ${health.cloudinaryConfigured ? 'is-ok' : 'is-neutral'}`}>
              <i aria-hidden="true" />
              {health.cloudinaryConfigured ? 'Configured' : 'Not configured'}
            </strong>
            <small>
              {health.cloudinaryConfigured ? 'Persistent cloud image uploads active' : 'Falling back to default covers'}
            </small>
          </div>
          <div className="sa-health-tile">
            <span className="sa-health-label">Email / SMTP Service</span>
            <strong className={`sa-health-status ${health.emailConfigured ? 'is-ok' : 'is-neutral'}`}>
              <i aria-hidden="true" />
              {health.emailConfigured ? 'Configured' : 'Local / Unset'}
            </strong>
            <small>
              {health.emailConfigured ? 'Outbound transactional mail ready' : 'Configure SMTP env vars for production'}
            </small>
          </div>
          <div className="sa-health-tile">
            <span className="sa-health-label">TypeORM Schema Sync</span>
            <strong className={`sa-health-status ${health.synchronizeEnabled ? 'is-neutral' : 'is-ok'}`}>
              <i aria-hidden="true" />
              {health.synchronizeEnabled ? 'Enabled (Dev)' : 'Disabled (Safe)'}
            </strong>
            <small>
              Controlled by TYPEORM_SYNCHRONIZE env flag
            </small>
          </div>
        </div>
      </section>

      <section className="event-editor-card sa-settings-section">
        <div className="event-editor-card-head">
          <div>
            <span className="admin-kicker">BOOKING SAFEGUARDS</span>
            <h2>Global registration controls</h2>
          </div>
          <span className={`sa-health-pill ${bookingsPaused ? 'is-warn' : 'is-ok'}`}>
            {bookingsPaused ? 'Maintenance Mode · Paused' : 'Bookings Active'}
          </span>
        </div>

        <div className={`sa-pause-box${bookingsPaused ? ' is-paused' : ''}`}>
          <div className="sa-pause-box-copy">
            <strong>
              {bookingsPaused
                ? 'New ticket bookings are currently paused platform-wide'
                : 'Bookings are open across all active events'}
            </strong>
            <small>
              {bookingsPaused
                ? 'Visitors cannot create new registrations until resumed. Existing confirmed QR tickets remain valid.'
                : 'Emergency kill-switch to pause all new registrations during payment or database maintenance (password verified).'}
            </small>
          </div>
          <button
            type="button"
            className={bookingsPaused ? 'admin-primary-button' : 'admin-danger-button'}
            onClick={() => setPauseModalTarget(!bookingsPaused)}
            disabled={admin.busy}
          >
            {bookingsPaused ? 'Resume bookings' : 'Pause all bookings'}
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSaveBookingPolicy}>
          <div className="sa-booking-policy-grid">
            <div className="sa-booking-limits-col">
              <label>
                Payment hold duration (minutes)
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={bookingHoldMinutes}
                  onChange={(e) => setBookingHoldMinutes(e.target.value)}
                  required
                />
                <small className="sa-field-hint">Pending reservations auto-release after 5–60 minutes.</small>
              </label>
              <label>
                Max tickets per registration
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={maxTicketsPerBooking}
                  onChange={(e) => setMaxTicketsPerBooking(e.target.value)}
                  required
                />
                <small className="sa-field-hint">Maximum seats allowed in a single booking (1–50).</small>
              </label>
            </div>

            <label className="sa-notice-col">
              Maintenance notice message (shown when bookings are paused)
              <textarea
                rows={4}
                maxLength={300}
                value={maintenanceNotice}
                onChange={(e) => setMaintenanceNotice(e.target.value)}
                placeholder="e.g. Scheduled payment gateway maintenance — bookings will resume at 2:00 PM IST."
              />
              <small className="sa-field-hint">{maintenanceNotice.length}/300 characters</small>
            </label>
          </div>

          {formError && <p className="admin-form-error" role="alert">{formError}</p>}

          <div className="sa-settings-card-footer">
            <span className="admin-muted">Applies immediately to all newly submitted visitor registrations.</span>
            <button type="submit" className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Saving…' : 'Save booking controls'}
            </button>
          </div>
        </form>
      </section>

      <section className="event-editor-card sa-settings-section sa-onboarding-card">
        <div className="event-editor-card-head">
          <div>
            <span className="admin-kicker">ONBOARDING DEFAULTS</span>
            <h2>Default organizer permissions</h2>
            <p className="sa-section-subtitle">
              Automatically applied whenever you create a new organizer or promote a visitor. Existing organizers keep their individual settings.
            </p>
          </div>
          <div className="sa-onboarding-head-badges">
            <span className="sa-health-pill is-ok">
              {enabledPermissionCount} / {totalPermissionCount} enabled
            </span>
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => setDefaultPermissions({ ...DEFAULT_ORGANIZER_PERMISSIONS })}
              disabled={admin.busy}
            >
              Reset recommended
            </button>
          </div>
        </div>

        <form className="admin-form" onSubmit={handleSaveDefaultPermissions}>
          <PermissionEditorFields
            value={defaultPermissions}
            onChange={setDefaultPermissions}
            layout="grid"
            hideQuota
          />

          <div className="sa-onboarding-footer-bar">
            <label className="sa-quota-inline-field">
              <span>
                <strong>Default active event quota</strong>
                <small>Leave blank for unlimited active events per new organizer.</small>
              </span>
              <input
                type="number"
                min="0"
                step="1"
                value={defaultPermissions.maxActiveEvents ?? ''}
                onChange={(e) => {
                  const raw = e.target.value.trim()
                  setDefaultPermissions((prev) => ({
                    ...prev,
                    maxActiveEvents: raw === '' ? null : Math.max(0, Math.floor(Number(raw) || 0)),
                  }))
                }}
                placeholder="Unlimited"
              />
            </label>
            <button type="submit" className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Saving…' : 'Save default template'}
            </button>
          </div>
        </form>
      </section>

      {pauseModalTarget !== null && (
        <SuperAdminPasswordModal
          kicker="PLATFORM SAFETY · PASSWORD VERIFICATION"
          title={pauseModalTarget ? 'Pause all platform bookings?' : 'Resume platform bookings?'}
          description={
            pauseModalTarget
              ? 'This immediately blocks all visitors from creating new event registrations across the entire platform until resumed.'
              : 'Visitors will immediately be able to register for active events again.'
          }
          confirmLabel={pauseModalTarget ? 'Pause all bookings' : 'Resume bookings'}
          confirmTone={pauseModalTarget ? 'danger' : 'primary'}
          busy={admin.busy}
          onConfirm={(adminPassword) =>
            admin.updatePlatformSettings(
              {
                bookingsPaused: pauseModalTarget,
                maintenanceNotice: maintenanceNotice.trim(),
                adminPassword,
              },
              { silentError: true },
            )
          }
          onClose={() => setPauseModalTarget(null)}
        />
      )}
    </div>
  )
}
