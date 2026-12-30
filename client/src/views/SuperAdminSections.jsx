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
  const initialFirstName = organizer.firstName || ''
  const initialLastName = organizer.lastName || ''
  const initialPhone = organizer.phone || ''
  const initialCompany = organizer.company || ''
  const initialCity = organizer.city || ''

  const [firstName, setFirstName] = useState(initialFirstName)
  const [lastName, setLastName] = useState(initialLastName)
  const [phone, setPhone] = useState(initialPhone)
  const [company, setCompany] = useState(initialCompany)
  const [city, setCity] = useState(initialCity)
  const [error, setError] = useState('')

  const hasChanges = (
    sanitizeName(firstName).trim() !== sanitizeName(initialFirstName).trim()
    || sanitizeName(lastName).trim() !== sanitizeName(initialLastName).trim()
    || phone.replace(/\s+/g, '') !== initialPhone.replace(/\s+/g, '')
    || company.trim() !== initialCompany.trim()
    || city.trim() !== initialCity.trim()
  )
  const isFormValid = Boolean(
    sanitizeName(firstName).trim().length >= 2
    && sanitizeName(lastName).trim().length >= 2
    && phone.trim(),
  )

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
            <button
              className="admin-primary-button"
              disabled={admin.busy || !isFormValid || !hasChanges}
              title={!hasChanges ? 'Make a change before saving' : undefined}
            >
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

  const isCreateValid = Boolean(
    sanitizeName(firstName).trim().length >= 2
    && sanitizeName(lastName).trim().length >= 2
    && email.trim()
    && phone.trim()
    && password.length >= 8,
  )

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
            <button className="admin-primary-button" disabled={admin.busy || !isCreateValid}>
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
  const initialPermissions = useMemo(
    () => getEffectivePermissions('organizer', organizer.permissions),
    [organizer.permissions],
  )
  const [permissions, setPermissions] = useState(() => initialPermissions)
  const [error, setError] = useState('')

  const hasChanges = useMemo(() => {
    const keys = new Set([...Object.keys(initialPermissions), ...Object.keys(permissions)])
    for (const key of keys) {
      const a = initialPermissions[key] ?? null
      const b = permissions[key] ?? null
      if (a !== b) return true
    }
    return false
  }, [initialPermissions, permissions])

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
            <button
              className="admin-primary-button"
              disabled={admin.busy || !hasChanges}
              title={!hasChanges ? 'Make a change before saving' : undefined}
            >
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
  const recentQuotaRequests = Array.isArray(data?.recentQuotaRequests) ? data.recentQuotaRequests : []
  const approvalsSummary = data?.approvalsSummary || {
    pendingDraftsCount: pendingDrafts.length,
    pendingQuotaRequestsCount: recentQuotaRequests.length,
    totalPendingApprovals: pendingDrafts.length + recentQuotaRequests.length,
  }
  const [reviewingQuota, setReviewingQuota] = useState(null)

  const recentCombinedApprovals = [
    ...recentQuotaRequests.map((req) => ({
      kind: 'quota',
      id: `q-${req.id}`,
      createdAt: req.createdAt,
      item: req,
    })),
    ...pendingDrafts.map((draft) => ({
      kind: 'draft',
      id: `d-${draft.id}`,
      createdAt: draft.createdAt,
      item: draft,
    })),
  ]
    .sort((a, b) => toTimestamp(b.createdAt) - toTimestamp(a.createdAt))
    .slice(0, 3)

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

      {approvalsSummary.totalPendingApprovals > 0 && (
        <section className="event-editor-card sa-approval-queue">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">APPROVALS QUEUE</span>
              <h2>Pending approvals ({approvalsSummary.totalPendingApprovals})</h2>
              <p className="sa-section-subtitle">
                {approvalsSummary.pendingDraftsCount} draft {approvalsSummary.pendingDraftsCount === 1 ? 'event' : 'events'} awaiting publication
                {' · '}
                {approvalsSummary.pendingQuotaRequestsCount} quota increase {approvalsSummary.pendingQuotaRequestsCount === 1 ? 'request' : 'requests'}
              </p>
            </div>
            <button
              type="button"
              className="admin-primary-button compact-button"
              onClick={() => onNavigate('approvals')}
            >
              View all approvals ({approvalsSummary.totalPendingApprovals}) →
            </button>
          </div>
          <div className="sa-draft-list">
            {recentCombinedApprovals.map((entry) => {
              if (entry.kind === 'quota') {
                const req = entry.item
                return (
                  <div className="sa-draft-row is-quota-req" key={entry.id}>
                    <div className="sa-draft-info">
                      <div className="sa-approval-title-row">
                        <span className="sa-approval-type-pill is-quota">Quota Request</span>
                        <strong>
                          {req.organizerName}: {req.currentLimit ?? 0} → {req.requestedLimit} active events
                        </strong>
                      </div>
                      <span>
                        {req.publicId ? `${req.publicId} · ` : ''}
                        {req.reason}
                      </span>
                    </div>
                    <div className="sa-draft-actions">
                      <button
                        type="button"
                        className="admin-secondary-button compact-button quick-state-button is-publish"
                        onClick={() => setReviewingQuota({ request: req, mode: 'approved' })}
                        disabled={admin.busy}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="admin-secondary-button compact-button registration-delete-button"
                        onClick={() => setReviewingQuota({ request: req, mode: 'declined' })}
                        disabled={admin.busy}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                )
              }
              const draft = entry.item
              return (
                <div className="sa-draft-row" key={entry.id}>
                  <div className="sa-draft-info">
                    <div className="sa-approval-title-row">
                      <span className="sa-approval-type-pill is-draft">Draft Event</span>
                      <strong>{draft.name}</strong>
                    </div>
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
              )
            })}
          </div>
          {approvalsSummary.totalPendingApprovals > recentCombinedApprovals.length && (
            <div className="sa-approval-preview-footer">
              <span>
                Showing {recentCombinedApprovals.length} most recent of {approvalsSummary.totalPendingApprovals} pending approvals.
              </span>
              <button
                type="button"
                className="admin-link-button"
                onClick={() => onNavigate('approvals')}
              >
                Open full Approvals inbox →
              </button>
            </div>
          )}
        </section>
      )}

      {reviewingQuota && (
        <QuotaRequestReviewModal
          request={reviewingQuota.request}
          initialDecision={reviewingQuota.mode}
          admin={admin}
          onClose={() => setReviewingQuota(null)}
        />
      )}

      {admin.supportSummary && admin.supportSummary.total > 0 && (
        <section className="event-editor-card sa-support-overview-card">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">SUPPORT DESK</span>
              <h2>Organizer Support</h2>
              <p className="sa-section-subtitle">
                {admin.supportSummary.needsAttentionCount > 0
                  ? `${admin.supportSummary.needsAttentionCount} organizer ticket${admin.supportSummary.needsAttentionCount === 1 ? '' : 's'} currently need Super Admin attention.`
                  : 'All submitted Organizer tickets are caught up.'}
              </p>
            </div>
            <button
              type="button"
              className="admin-primary-button compact-button"
              onClick={() => onNavigate('support')}
            >
              Open Support Desk →
            </button>
          </div>
          <div className="sa-support-overview-stats">
            <div className="sa-support-stat-tile">
              <span>Open</span>
              <strong>{admin.supportSummary.open}</strong>
            </div>
            <div className={`sa-support-stat-tile${admin.supportSummary.urgentOpen > 0 ? ' is-urgent' : ''}`}>
              <span>Urgent</span>
              <strong>{admin.supportSummary.urgentOpen}</strong>
            </div>
            <div className="sa-support-stat-tile">
              <span>In Progress</span>
              <strong>{admin.supportSummary.inProgress}</strong>
            </div>
            <div className="sa-support-stat-tile">
              <span>Unread</span>
              <strong>{admin.supportSummary.unreadCount}</strong>
            </div>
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
  const [quotaFilter, setQuotaFilter] = useState('all')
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
      const limit = account.permissions?.maxActiveEvents
      const activeCount = Number(account.activeEventCount ?? 0)
      if (quotaFilter === 'near_or_full') {
        if (limit == null) return false
        const pct = limit === 0 ? 100 : (activeCount / limit) * 100
        if (pct < 80) return false
      } else if (quotaFilter === 'unlimited' && limit != null) {
        return false
      } else if (quotaFilter === 'capped' && limit == null) {
        return false
      }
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
  }, [admin.organizers, search, statusFilter, quotaFilter, sortState])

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
          <select
            className="admin-filter-select"
            aria-label="Filter organizers by quota utilization"
            value={quotaFilter}
            onChange={(e) => { setQuotaFilter(e.target.value); setPage(1) }}
          >
            <option value="all">All quotas</option>
            <option value="near_or_full">Near / at limit (≥80%)</option>
            <option value="capped">Capped quota</option>
            <option value="unlimited">Unlimited</option>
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
                          {account.activeEventCount ?? 0}
                          {account.permissions?.maxActiveEvents != null
                            ? ` / ${account.permissions.maxActiveEvents} published`
                            : ' published'}
                          {Number(account.draftEventCount ?? 0) > 0
                            ? ` · +${account.draftEventCount} draft`
                            : ''}
                        </span>
                        {account.permissions?.maxActiveEvents != null && (() => {
                          const maxLimit = Number(account.permissions.maxActiveEvents)
                          const used = Number(account.activeEventCount ?? 0)
                          const pct = maxLimit === 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / maxLimit) * 100))
                          const barTone = pct >= 100 ? 'is-full' : pct >= 80 ? 'is-warn' : 'is-ok'
                          return (
                            <div
                              className="sa-quota-bar-track"
                              title={`${used} of ${maxLimit} active published events used (${pct}%) + 1 extra draft slot`}
                            >
                              <span className={`sa-quota-bar-fill ${barTone}`} style={{ width: `${pct}%` }} />
                            </div>
                          )
                        })()}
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
  organizer_quota_approved: { label: 'Quota Approved', tone: 'green' },
  organizer_quota_declined: { label: 'Quota Declined', tone: 'red' },
  audit_logs_purged: { label: 'Audit Logs Pruned', tone: 'red' },
  platform_settings_updated: { label: 'Settings Updated', tone: 'purple' },
}

const AUDIT_TARGET_TYPE_LABELS = {
  platform: 'Platform',
  organizer: 'Organizer',
  user: 'User',
  event: 'Event',
  quota_request: 'Quota Request',
  registration: 'Registration',
}

const AUDIT_CAPABILITY_LABELS = {
  canCreateEvents: 'Create events',
  canPublishEvents: 'Publish events',
  canManagePasses: 'Manage passes',
  canManageTimeSlots: 'Manage time slots',
  canManageGateStaff: 'Manage gate staff',
  canExportData: 'Export data',
}

const AUDIT_METADATA_LABELS = {
  section: 'Settings section',
  bookingHoldMinutes: 'Booking hold duration',
  maxTicketsPerBooking: 'Max tickets per booking',
  defaultMaxActiveEvents: 'Default active event limit',
  maxActiveEvents: 'Active event limit',
  previousLimit: 'Previous limit',
  requestedLimit: 'Requested limit',
  approvedLimit: 'Approved limit',
  newLimit: 'New limit',
  quotaRequestId: 'Quota request ID',
  quotaRequestPublicId: 'Quota request reference',
  reviewNote: 'Review note',
  reason: 'Reason',
  previousRole: 'Previous role',
  newRole: 'New role',
  enabled: 'Capabilities enabled',
  disabled: 'Capabilities disabled',
  olderThanDays: 'Retention cutoff',
  deletedCount: 'Entries removed',
  autoApprovedDraftEvents: 'Auto-approved draft events',
  transferredEventCount: 'Events transferred',
  transferredStaffCount: 'Gate staff transferred',
  previousOrganizerId: 'Previous organizer ID',
  newOrganizerId: 'New organizer ID',
}

const AUDIT_SETTINGS_SECTION_LABELS = {
  onboarding: 'Onboarding defaults',
  safeguards: 'Booking safeguards',
  onboarding_and_safeguards: 'Onboarding defaults & booking safeguards',
}

function formatAuditTargetType(targetType) {
  if (!targetType) return 'Platform'
  const key = String(targetType).toLowerCase()
  if (AUDIT_TARGET_TYPE_LABELS[key]) return AUDIT_TARGET_TYPE_LABELS[key]
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function humanizeAuditKey(key) {
  if (AUDIT_METADATA_LABELS[key]) return AUDIT_METADATA_LABELS[key]
  if (AUDIT_CAPABILITY_LABELS[key]) return AUDIT_CAPABILITY_LABELS[key]
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (ch) => ch.toUpperCase())
}

function formatAuditCapabilityName(value) {
  if (AUDIT_CAPABILITY_LABELS[value]) return AUDIT_CAPABILITY_LABELS[value]
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
}

function formatAuditMetadataRows(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return []
  const rows = []

  for (const [key, rawVal] of Object.entries(metadata)) {
    if (rawVal === undefined) continue

    if (key === 'onboardingDefaults' && rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      if ('defaultMaxActiveEvents' in rawVal) {
        const limit = rawVal.defaultMaxActiveEvents
        rows.push({
          key: 'onboardingDefaults.defaultMaxActiveEvents',
          label: 'Default active event limit',
          value: limit === null || limit === '' ? 'Unlimited' : String(limit),
        })
      }
      const perms = rawVal.defaultPermissions && typeof rawVal.defaultPermissions === 'object'
        ? rawVal.defaultPermissions
        : rawVal
      const enabledCaps = []
      const disabledCaps = []
      for (const [capKey, capVal] of Object.entries(perms)) {
        if (capKey === 'defaultMaxActiveEvents' || capKey === 'defaultPermissions') continue
        if (typeof capVal === 'boolean') {
          if (capVal) enabledCaps.push(formatAuditCapabilityName(capKey))
          else disabledCaps.push(formatAuditCapabilityName(capKey))
        }
      }
      if (enabledCaps.length > 0) {
        rows.push({
          key: 'onboardingDefaults.enabled',
          label: 'Default enabled capabilities',
          chips: enabledCaps,
          chipTone: 'green',
        })
      }
      if (disabledCaps.length > 0) {
        rows.push({
          key: 'onboardingDefaults.disabled',
          label: 'Default disabled capabilities',
          chips: disabledCaps,
          chipTone: 'neutral',
        })
      }
      continue
    }

    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue
      const tone = key === 'enabled' ? 'green' : key === 'disabled' ? 'red' : 'neutral'
      rows.push({
        key,
        label: humanizeAuditKey(key),
        chips: rawVal.map((item) => (
          typeof item === 'object' && item !== null
            ? JSON.stringify(item)
            : formatAuditCapabilityName(String(item))
        )),
        chipTone: tone,
      })
      continue
    }

    if (rawVal && typeof rawVal === 'object') {
      const subEntries = Object.entries(rawVal).filter(([, v]) => v !== undefined)
      for (const [subKey, subVal] of subEntries) {
        rows.push({
          key: `${key}.${subKey}`,
          label: `${humanizeAuditKey(key)} · ${humanizeAuditKey(subKey)}`,
          value: subVal === null
            ? 'None'
            : typeof subVal === 'boolean'
              ? (subVal ? 'Yes' : 'No')
              : String(subVal),
        })
      }
      continue
    }

    if (key === 'section' && AUDIT_SETTINGS_SECTION_LABELS[rawVal]) {
      rows.push({ key, label: humanizeAuditKey(key), value: AUDIT_SETTINGS_SECTION_LABELS[rawVal] })
      continue
    }

    if (key === 'bookingHoldMinutes' && typeof rawVal === 'number') {
      rows.push({ key, label: humanizeAuditKey(key), value: `${rawVal} min` })
      continue
    }

    if (key === 'olderThanDays' && typeof rawVal === 'number') {
      rows.push({
        key,
        label: humanizeAuditKey(key),
        value: rawVal === 0 ? 'All entries' : `Older than ${rawVal} days`,
      })
      continue
    }

    if ((key === 'previousRole' || key === 'newRole') && typeof rawVal === 'string') {
      rows.push({ key, label: humanizeAuditKey(key), value: getRoleLabel(rawVal) })
      continue
    }

    if (
      (key === 'previousLimit' || key === 'newLimit' || key === 'approvedLimit' || key === 'requestedLimit' || key === 'maxActiveEvents' || key === 'defaultMaxActiveEvents')
      && (rawVal === null || rawVal === '')
    ) {
      rows.push({ key, label: humanizeAuditKey(key), value: 'Unlimited' })
      continue
    }

    if (rawVal === null || rawVal === '') {
      rows.push({ key, label: humanizeAuditKey(key), value: 'None' })
      continue
    }

    if (typeof rawVal === 'boolean') {
      rows.push({ key, label: humanizeAuditKey(key), value: rawVal ? 'Yes' : 'No' })
      continue
    }

    rows.push({ key, label: humanizeAuditKey(key), value: String(rawVal) })
  }

  return rows
}

function AuditLogDetailModal({ entry, onDelete, busy, onClose }) {
  const meta = AUDIT_ACTION_META[entry.action] || { label: entry.action, tone: 'blue' }
  const metadataRows = useMemo(() => formatAuditMetadataRows(entry.metadata), [entry.metadata])
  const hasRawMetadata = Boolean(entry.metadata && Object.keys(entry.metadata).length > 0)
  const targetTypeLabel = formatAuditTargetType(entry.targetType)
  const targetRef = entry.targetPublicId || (entry.targetId ? `#${entry.targetId}` : '')
  const targetSubline = [targetTypeLabel, targetRef].filter(Boolean).join(' · ')
  const actorPrimary = entry.actorName || entry.actorEmail || 'Super Admin'
  const actorSubline = entry.actorEmail && entry.actorName ? entry.actorEmail : ''

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop audit-modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <section
        className="admin-dialog audit-detail-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-detail-title"
      >
        <div className="admin-dialog-heading audit-detail-header">
          <div className="audit-detail-header-copy">
            <div className="audit-detail-kicker-row">
              <span className="admin-kicker">AUDIT ENTRY #{entry.id}</span>
              <span className={`audit-action-badge is-${meta.tone}`}>{meta.label}</span>
            </div>
            <h2 id="audit-detail-title">Audit log details</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close audit log detail"
          >
            ×
          </button>
        </div>

        <div className="audit-detail-body">
          <div className="audit-detail-summary-box">
            <span className="audit-detail-section-label">SUMMARY</span>
            <p>{entry.summary}</p>
          </div>

          <div className="audit-detail-section">
            <span className="audit-detail-section-label">EVENT RECORD</span>
            <dl className="audit-detail-info-grid">
              <div className="audit-detail-info-item">
                <dt>Timestamp</dt>
                <dd>
                  <strong>{formatDate(entry.createdAt, true)}</strong>
                </dd>
              </div>
              <div className="audit-detail-info-item">
                <dt>Actor role</dt>
                <dd>
                  <strong>{getRoleLabel(entry.actorRole || 'super_admin')}</strong>
                </dd>
              </div>
              <div className="audit-detail-info-item">
                <dt>Performed by</dt>
                <dd>
                  <strong>{actorPrimary}</strong>
                  {actorSubline && <small>{actorSubline}</small>}
                </dd>
              </div>
              <div className="audit-detail-info-item">
                <dt>Target</dt>
                <dd>
                  <strong>{entry.targetLabel || 'Platform'}</strong>
                  {targetSubline && <small>{targetSubline}</small>}
                </dd>
              </div>
            </dl>
          </div>

          {hasRawMetadata && (
            <div className="audit-detail-section">
              <span className="audit-detail-section-label">CHANGE DETAILS</span>
              {metadataRows.length > 0 && (
                <dl className="audit-meta-list">
                  {metadataRows.map((row) => (
                    <div key={row.key} className="audit-meta-row">
                      <dt>{row.label}</dt>
                      <dd>
                        {row.chips ? (
                          <div className="audit-meta-chips">
                            {row.chips.map((chip) => (
                              <span
                                key={`${row.key}-${chip}`}
                                className={`audit-meta-chip is-${row.chipTone || 'neutral'}`}
                              >
                                {chip}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span>{row.value}</span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              <details className="audit-raw-json">
                <summary>View raw JSON payload</summary>
                <pre>{JSON.stringify(entry.metadata, null, 2)}</pre>
              </details>
            </div>
          )}
        </div>

        <div className="admin-form-actions audit-detail-footer">
          <button
            type="button"
            className="admin-secondary-button registration-delete-button"
            onClick={() => onDelete(entry)}
            disabled={busy}
          >
            Delete entry
          </button>
          <button
            type="button"
            className="admin-primary-button"
            onClick={onClose}
            disabled={busy}
          >
            Close
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}

function AuditLogPurgeModal({ admin, totalCount, onPurged, onClose }) {
  const [olderThanDays, setOlderThanDays] = useState(90)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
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
    if (!password.trim()) {
      setError('Enter your Super Admin password to confirm.')
      return
    }
    setSubmitting(true)
    try {
      const result = await admin.purgeAuditLogs({
        olderThanDays: Number(olderThanDays),
        adminPassword: password,
      })
      if (result?.ok) {
        onClose()
        await onPurged()
      } else {
        setError(result?.message || 'Unable to prune audit logs.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const isClearAll = Number(olderThanDays) === 0

  return createPortal(
    <div
      className="admin-modal-backdrop nested-backdrop audit-modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !admin.busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog audit-purge-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-purge-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">AUDIT LOG RETENTION</span>
            <h2 id="audit-purge-title">Manage &amp; prune audit logs</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={admin.busy || submitting}
            aria-label="Close audit log retention dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="sa-verify-desc">
            Currently storing <strong>{totalCount}</strong> audit log {totalCount === 1 ? 'entry' : 'entries'}. Choose a retention window to permanently remove older records.
          </p>

          <div className="sa-role-choice-group" role="radiogroup" aria-label="Retention cleanup range">
            {[
              { days: 90, title: 'Prune logs older than 90 days', hint: 'Keeps the last 3 months of governance history.' },
              { days: 60, title: 'Prune logs older than 60 days', hint: 'Keeps the last 2 months of governance history.' },
              { days: 30, title: 'Prune logs older than 30 days', hint: 'Keeps the last 30 days of governance history.' },
              { days: 7, title: 'Prune logs older than 7 days', hint: 'Keeps only the past week of governance history.' },
              { days: 0, title: 'Clear all audit log entries', hint: 'Permanently removes all existing entries (a single cleanup record will be logged).' },
            ].map((opt) => (
              <label
                key={opt.days}
                className={`sa-role-choice${Number(olderThanDays) === opt.days ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="audit-retention-days"
                  checked={Number(olderThanDays) === opt.days}
                  onChange={() => { setOlderThanDays(opt.days); setError('') }}
                  disabled={admin.busy || submitting}
                />
                <span>
                  <strong>{opt.title}</strong>
                  <small>{opt.hint}</small>
                </span>
              </label>
            ))}
          </div>

          <label>
            Super Admin password
            <div className="sa-password-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => { setPassword(e.target.value); if (error) setError('') }}
                placeholder="Enter your Super Admin password"
                autoComplete="current-password"
                disabled={admin.busy || submitting}
                required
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
              disabled={admin.busy || submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-danger-button"
              disabled={admin.busy || submitting || !password.trim()}
            >
              {submitting || admin.busy
                ? 'Cleaning up…'
                : isClearAll
                  ? 'Clear all logs'
                  : `Prune (> ${olderThanDays}d)`}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

export function AuditLogsSection({ admin }) {
  const confirmAction = useAdminConfirm()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [actionFilter, setActionFilter] = useState('all')
  const [dateRangeFilter, setDateRangeFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [loadedKey, setLoadedKey] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [inspectingEntry, setInspectingEntry] = useState(null)
  const [showPurgeModal, setShowPurgeModal] = useState(false)
  const PAGE_LIMIT = 20

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  const queryFilters = useMemo(() => ({
    page,
    limit: PAGE_LIMIT,
    ...(actionFilter !== 'all' ? { action: actionFilter } : {}),
    ...(dateRangeFilter !== 'all' ? { dateRange: dateRangeFilter } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  }), [page, actionFilter, dateRangeFilter, debouncedSearch])

  const { loadAuditLogs } = admin
  const currentKey = `${JSON.stringify(queryFilters)}:${admin.detailRefreshKey}:${reloadTick}`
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

  const rows = useMemo(() => admin.auditLogs || [], [admin.auditLogs])
  const pagination = admin.auditLogsMeta || { page: 1, limit: PAGE_LIMIT, total: rows.length, pageCount: 1 }

  const pageIds = useMemo(() => rows.map((r) => r.id), [rows])
  const pageIdSet = useMemo(() => new Set(pageIds), [pageIds])
  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => pageIdSet.has(id)),
    [selectedIds, pageIdSet],
  )
  const selectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds])
  const allPageSelected = pageIds.length > 0 && activeSelectedIds.length === pageIds.length
  const hasFilters = Boolean(search.trim() || actionFilter !== 'all' || dateRangeFilter !== 'all')

  function toggleOne(id) {
    setSelectedIds((prev) => {
      const valid = prev.filter((item) => pageIdSet.has(item))
      return valid.includes(id) ? valid.filter((item) => item !== id) : [...valid, id]
    })
  }

  function togglePage() {
    if (allPageSelected) {
      setSelectedIds([])
    } else {
      setSelectedIds(pageIds)
    }
  }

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

  async function handleDeleteOne(entry) {
    const ok = await confirmAction({
      kicker: 'DELETE AUDIT ENTRY',
      title: `Delete audit log entry #${entry.id}?`,
      description: `This permanently removes “${entry.summary}” from the Admin Audit Log.`,
      note: 'Deleted audit entries cannot be restored. Export CSV first if you need an offline backup.',
      confirmLabel: 'Delete entry',
      tone: 'danger',
    })
    if (!ok) return
    const deleted = await admin.deleteAuditLog(entry.id)
    if (deleted) {
      if (inspectingEntry?.id === entry.id) setInspectingEntry(null)
      setSelectedIds((prev) => prev.filter((id) => id !== entry.id))
      setReloadTick((t) => t + 1)
    }
  }

  async function handleBulkDelete() {
    const count = activeSelectedIds.length
    if (count === 0) return
    const ok = await confirmAction({
      kicker: 'BULK DELETE AUDIT LOGS',
      title: `Delete ${count} selected audit ${count === 1 ? 'entry' : 'entries'}?`,
      description: `This permanently removes the ${count} selected governance audit ${count === 1 ? 'entry' : 'entries'} from the database.`,
      note: 'Deleted audit entries cannot be restored. Export CSV first if you want an archive copy.',
      confirmLabel: `Delete ${count} selected`,
      tone: 'danger',
    })
    if (!ok) return
    const result = await admin.bulkDeleteAuditLogs(activeSelectedIds)
    if (result) {
      setSelectedIds([])
      setReloadTick((t) => t + 1)
    }
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · GOVERNANCE</span>
          <h1>Admin Audit Log</h1>
          <p>Inspect, filter, export, and manage chronological records of governance actions, settings changes, and quota decisions.</p>
        </div>
        <div className="scan-history-header-actions audit-header-actions">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => setShowPurgeModal(true)}
            disabled={admin.busy || pagination.total === 0}
          >
            Manage / Prune logs
          </button>
          <button
            type="button"
            className="admin-secondary-button"
            onClick={handleExport}
            disabled={exporting || pagination.total === 0}
          >
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </div>
      </div>

      <div className="admin-toolbar scan-filters-bar audit-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); setSelectedIds([]) }}
            placeholder="Search admin, target account, public ID, or summary"
          />
        </label>
        <div className="scan-filter-controls audit-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter audit logs by action"
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setPage(1); setSelectedIds([]) }}
          >
            <option value="all">All governance actions</option>
            {Object.entries(AUDIT_ACTION_META).map(([key, meta]) => (
              <option key={key} value={key}>{meta.label}</option>
            ))}
          </select>
          <select
            className="admin-filter-select"
            aria-label="Filter audit logs by date range"
            value={dateRangeFilter}
            onChange={(e) => { setDateRangeFilter(e.target.value); setPage(1); setSelectedIds([]) }}
          >
            <option value="all">All dates</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
          {hasFilters && (
            <button
              type="button"
              className="admin-secondary-button compact-button audit-clear-filters-btn"
              onClick={() => {
                setSearch('')
                setDebouncedSearch('')
                setActionFilter('all')
                setDateRangeFilter('all')
                setPage(1)
                setSelectedIds([])
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        <span className="admin-results-count">
          {pagination.total} {pagination.total === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {activeSelectedIds.length > 0 && (
        <div className="admin-bulk-bar audit-bulk-bar" role="region" aria-label="Bulk audit log actions">
          <div className="admin-bulk-summary">
            <strong>{activeSelectedIds.length} selected</strong>
            <button
              type="button"
              className="admin-bulk-link"
              onClick={() => setSelectedIds([])}
              disabled={admin.busy}
            >
              Clear selection
            </button>
          </div>
          <div className="admin-bulk-actions">
            <button
              type="button"
              className="admin-secondary-button row-edit-button admin-bulk-delete-button"
              onClick={handleBulkDelete}
              disabled={admin.busy}
            >
              {admin.busy ? 'Deleting…' : `Delete selected (${activeSelectedIds.length})`}
            </button>
          </div>
        </div>
      )}

      {tableLoading ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : rows.length ? (
        <>
          <div className="audit-mobile-select-bar">
            <label className="audit-mobile-select-label">
              <input
                type="checkbox"
                className="admin-table-checkbox"
                checked={allPageSelected}
                disabled={admin.busy}
                onChange={togglePage}
                aria-label="Select all audit log entries on this page"
              />
              <span>
                {allPageSelected
                  ? `All ${rows.length} entries on page selected`
                  : `Select all on page (${rows.length})`}
              </span>
            </label>
            <span className="audit-mobile-page-hint">
              Page {pagination.page} of {pagination.pageCount}
            </span>
          </div>

          <div className="admin-table-wrap audit-table-wrap">
            <table className="admin-table audit-log-table has-select-col">
              <thead>
                <tr>
                  <th className="table-select-col audit-col-select">
                    <input
                      type="checkbox"
                      className="admin-table-checkbox"
                      checked={allPageSelected}
                      disabled={admin.busy}
                      onChange={togglePage}
                      aria-label="Select all audit log entries on this page"
                    />
                  </th>
                  <th className="audit-col-time">TIMESTAMP</th>
                  <th className="audit-col-admin">ADMIN</th>
                  <th className="audit-col-action">ACTION</th>
                  <th className="audit-col-target">TARGET</th>
                  <th className="audit-col-details">DETAILS</th>
                  <th className="table-actions-col audit-col-actions">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((log) => {
                  const meta = AUDIT_ACTION_META[log.action] || { label: log.action, tone: 'blue' }
                  const isSelected = selectedSet.has(log.id)
                  const targetSubline = [
                    formatAuditTargetType(log.targetType),
                    log.targetPublicId || (log.targetId ? `#${log.targetId}` : ''),
                  ].filter(Boolean).join(' · ')

                  return (
                    <tr key={log.id} className={isSelected ? 'is-selected' : ''}>
                      <td className="table-select-col audit-col-select">
                        <input
                          type="checkbox"
                          className="admin-table-checkbox"
                          checked={isSelected}
                          disabled={admin.busy}
                          onChange={() => toggleOne(log.id)}
                          aria-label={`Select audit log entry ${log.id}`}
                        />
                      </td>
                      <td className="audit-col-time" data-label="Timestamp">
                        <span className="table-date">{formatDate(log.createdAt, true)}</span>
                      </td>
                      <td className="audit-col-admin" data-label="Admin">
                        <strong className="table-primary">{log.actorName || log.actorEmail || 'Super Admin'}</strong>
                        {log.actorEmail && log.actorName && (
                          <span className="table-secondary">{log.actorEmail}</span>
                        )}
                      </td>
                      <td className="audit-col-action" data-label="Action">
                        <span className={`audit-action-badge is-${meta.tone}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="audit-col-target" data-label="Target">
                        <strong className="table-primary">{log.targetLabel || 'Platform'}</strong>
                        {targetSubline && (
                          <span className="table-secondary">{targetSubline}</span>
                        )}
                      </td>
                      <td className="audit-col-details" data-label="Details">
                        <span className="audit-summary-text">{log.summary}</span>
                      </td>
                      <td className="event-table-actions audit-actions-cell audit-col-actions">
                        <div className="table-action-group audit-action-group">
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => setInspectingEntry(log)}
                            disabled={admin.busy}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button registration-delete-button"
                            onClick={() => handleDeleteOne(log)}
                            disabled={admin.busy}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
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
                  onClick={() => { setPage((p) => Math.max(1, p - 1)); setSelectedIds([]) }}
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
                  onClick={() => { setPage((p) => Math.min(pagination.pageCount, p + 1)); setSelectedIds([]) }}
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
          <h3>{hasFilters ? 'No matching audit entries' : 'No audit entries yet'}</h3>
          <p>{hasFilters ? 'Try adjusting or clearing your search or filters.' : 'Super Admin governance actions will automatically be recorded here.'}</p>
        </div>
      )}

      {inspectingEntry && (
        <AuditLogDetailModal
          entry={inspectingEntry}
          busy={admin.busy}
          onDelete={handleDeleteOne}
          onClose={() => setInspectingEntry(null)}
        />
      )}

      {showPurgeModal && (
        <AuditLogPurgeModal
          admin={admin}
          totalCount={pagination.total}
          onPurged={async () => {
            setSelectedIds([])
            setPage(1)
            setReloadTick((t) => t + 1)
          }}
          onClose={() => setShowPurgeModal(false)}
        />
      )}
    </>
  )
}

export function PlatformSettingsSection({ admin }) {
  const confirmAction = useAdminConfirm()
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
  const [testingMail, setTestingMail] = useState(false)
  const [mailTestStatus, setMailTestStatus] = useState('')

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
  const savedBookingHold = persisted?.bookingHoldMinutes ?? 10
  const savedMaxTickets = persisted?.maxTicketsPerBooking ?? 10
  const savedMaintenanceNotice = persisted?.maintenanceNotice ?? ''
  const savedDefaultPermissions = useMemo(
    () => getEffectivePermissions(
      'organizer',
      persisted?.defaultOrganizerPermissions || DEFAULT_ORGANIZER_PERMISSIONS,
    ),
    [persisted?.defaultOrganizerPermissions],
  )

  const parsedHold = Number(bookingHoldMinutes)
  const parsedMaxTickets = Number(maxTicketsPerBooking)
  const bookingPolicyValid = Number.isFinite(parsedHold)
    && parsedHold >= 5
    && parsedHold <= 60
    && Number.isFinite(parsedMaxTickets)
    && parsedMaxTickets >= 1
    && parsedMaxTickets <= 50
  const bookingPolicyDirty = (
    Number(bookingHoldMinutes) !== Number(savedBookingHold)
    || Number(maxTicketsPerBooking) !== Number(savedMaxTickets)
    || String(maintenanceNotice).trim() !== String(savedMaintenanceNotice).trim()
  )

  const onboardingDirty = useMemo(() => {
    const keys = new Set([...Object.keys(savedDefaultPermissions), ...Object.keys(defaultPermissions)])
    for (const key of keys) {
      const a = savedDefaultPermissions[key] ?? null
      const b = defaultPermissions[key] ?? null
      if (a !== b) return true
    }
    return false
  }, [savedDefaultPermissions, defaultPermissions])

  const isAlreadyRecommended = useMemo(() => {
    const recommended = getEffectivePermissions('organizer', DEFAULT_ORGANIZER_PERMISSIONS)
    const keys = new Set([...Object.keys(recommended), ...Object.keys(defaultPermissions)])
    for (const key of keys) {
      if ((recommended[key] ?? null) !== (defaultPermissions[key] ?? null)) return false
    }
    return !onboardingDirty
  }, [defaultPermissions, onboardingDirty])

  function handleDiscardBookingPolicy() {
    setFormError('')
    setBookingHoldMinutes(savedBookingHold)
    setMaxTicketsPerBooking(savedMaxTickets)
    setMaintenanceNotice(savedMaintenanceNotice)
  }

  function handleDiscardOnboardingDefaults() {
    setFormError('')
    setDefaultPermissions(savedDefaultPermissions)
  }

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

  async function handleResetRecommendedDefaults() {
    setFormError('')
    const ok = await confirmAction({
      kicker: 'ONBOARDING DEFAULTS',
      title: 'Reset onboarding defaults to recommended?',
      description: 'This resets all 10 default organizer capability toggles and the default active event quota back to the platform recommended template and saves it immediately.',
      note: 'Existing organizers keep their current individual permissions. This change will be recorded in the Admin Audit Log.',
      confirmLabel: 'Reset & save defaults',
      tone: 'warning',
    })
    if (!ok) return
    const recommended = { ...DEFAULT_ORGANIZER_PERMISSIONS }
    setDefaultPermissions(recommended)
    const result = await admin.updatePlatformSettings({
      defaultOrganizerPermissions: recommended,
      resetOnboardingDefaults: true,
    })
    if (!result?.ok) {
      setFormError(result?.message || 'Unable to reset default organizer permissions.')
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
              {health.emailConfigured ? 'SMTP Connected' : 'Console Preview'}
            </strong>
            <small>
              {health.emailConfigured
                ? `${health.mail?.host || 'SMTP'} · Reminders ${health.mail?.reminderSchedulerEnabled ? 'active' : 'paused'}`
                : 'Set SMTP_HOST / SMTP_USER in backend .env for live email'}
            </small>
            <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <button
                type="button"
                className="admin-secondary-button compact-button"
                disabled={testingMail || admin.busy}
                onClick={async () => {
                  setTestingMail(true)
                  setMailTestStatus('')
                  const res = await admin.sendPlatformTestEmail()
                  setMailTestStatus(res?.data?.message || res?.message || '')
                  setTestingMail(false)
                }}
              >
                {testingMail ? 'Testing…' : 'Send test email'}
              </button>
              {mailTestStatus && (
                <small style={{ color: '#175e42', fontWeight: 500 }}>{mailTestStatus}</small>
              )}
            </div>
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
            <span className={`form-dirty-indicator${bookingPolicyDirty ? ' is-dirty' : ''}`}>
              {bookingPolicyDirty
                ? 'Unsaved booking safeguard changes'
                : 'Applies immediately to all newly submitted visitor registrations.'}
            </span>
            <div className="form-action-buttons-group">
              {bookingPolicyDirty && (
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={handleDiscardBookingPolicy}
                  disabled={admin.busy}
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                className="admin-primary-button"
                disabled={admin.busy || !bookingPolicyDirty || !bookingPolicyValid}
                title={!bookingPolicyDirty ? 'Make a change before saving' : undefined}
              >
                {admin.busy ? 'Saving…' : 'Save booking controls'}
              </button>
            </div>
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
              onClick={handleResetRecommendedDefaults}
              disabled={admin.busy || isAlreadyRecommended}
              title={isAlreadyRecommended ? 'Already using recommended defaults' : undefined}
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
            <div className="form-action-buttons-group">
              {onboardingDirty && (
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={handleDiscardOnboardingDefaults}
                  disabled={admin.busy}
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                className="admin-primary-button"
                disabled={admin.busy || !onboardingDirty}
                title={!onboardingDirty ? 'Make a change before saving' : undefined}
              >
                {admin.busy ? 'Saving…' : 'Save default template'}
              </button>
            </div>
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

function QuotaRequestReviewModal({ request, initialDecision = 'approved', admin, onClose }) {
  const [decision, setDecision] = useState(initialDecision)
  const [approvedLimit, setApprovedLimit] = useState(String(request.requestedLimit ?? ''))
  const [reviewNote, setReviewNote] = useState('')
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
    const payload = {
      decision,
      reviewNote: reviewNote.trim() || undefined,
    }
    if (decision === 'approved') {
      const parsed = Number(approvedLimit)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
        setError('Enter a valid approved active event limit between 1 and 1000.')
        return
      }
      payload.approvedLimit = parsed
    }
    setSubmitting(true)
    try {
      const result = await admin.reviewQuotaRequest(request.publicId || request.id, payload)
      if (result?.ok) {
        onClose()
      } else {
        setError(result?.message || 'Unable to review this quota request.')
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
        if (e.target === e.currentTarget && !admin.busy && !submitting) onClose()
      }}
    >
      <section
        className="admin-dialog super-admin-verify-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quota-review-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">
              QUOTA REQUEST · {request.publicId || `#${request.id}`}
            </span>
            <h2 id="quota-review-title">
              {decision === 'approved' ? 'Approve quota increase' : 'Decline quota request'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={admin.busy || submitting}
            aria-label="Close quota review dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <div className="sa-quota-request-summary">
            <div>
              <span>Organizer</span>
              <strong>{request.organizerName}</strong>
              <small>{request.organizerEmail}</small>
            </div>
            <div>
              <span>Requested change</span>
              <strong>
                {request.currentLimit ?? 'Unlimited'} → {request.requestedLimit} active published
              </strong>
              <small>+1 extra draft slot included automatically</small>
            </div>
          </div>

          <div className="sa-quota-reason-box">
            <span>Organizer&apos;s reason</span>
            <p>{request.reason}</p>
          </div>

          <div className="sa-role-choice-group" role="radiogroup" aria-label="Review decision">
            <label className={`sa-role-choice${decision === 'approved' ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="quota-decision"
                checked={decision === 'approved'}
                onChange={() => { setDecision('approved'); setError('') }}
                disabled={submitting || admin.busy}
              />
              <span>
                <strong>Approve &amp; update organizer quota</strong>
                <small>Updates the organizer&apos;s active published event limit immediately and logs to Audit Log.</small>
              </span>
            </label>
            <label className={`sa-role-choice${decision === 'declined' ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="quota-decision"
                checked={decision === 'declined'}
                onChange={() => { setDecision('declined'); setError('') }}
                disabled={submitting || admin.busy}
              />
              <span>
                <strong>Decline request</strong>
                <small>Keeps the organizer&apos;s current quota unchanged and shares your note.</small>
              </span>
            </label>
          </div>

          {decision === 'approved' && (
            <label>
              Approved active published event limit
              <input
                type="number"
                min={1}
                max={1000}
                step={1}
                value={approvedLimit}
                onChange={(e) => { setApprovedLimit(e.target.value); setError('') }}
                required
              />
              <small className="sa-field-hint">
                You can approve the requested limit ({request.requestedLimit}) or adjust it to any value.
              </small>
            </label>
          )}

          <label>
            Review note for organizer (optional)
            <textarea
              rows={3}
              maxLength={500}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder={decision === 'approved'
                ? 'e.g. Approved for upcoming seasonal event schedule.'
                : 'e.g. Please complete current active events before requesting a higher limit.'}
            />
          </label>

          {error && <p className="admin-form-error" role="alert">{error}</p>}

          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={onClose}
              disabled={submitting || admin.busy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={decision === 'approved' ? 'admin-primary-button' : 'admin-danger-button'}
              disabled={
                submitting
                || admin.busy
                || (decision === 'approved' && (!Number.isInteger(Number(approvedLimit)) || Number(approvedLimit) < 1 || Number(approvedLimit) > 1000))
              }
            >
              {submitting || admin.busy
                ? 'Saving…'
                : decision === 'approved'
                  ? 'Approve quota'
                  : 'Decline request'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

export function ApprovalsSection({ admin, onManageEvent, onPublishDraft }) {
  const confirmAction = useAdminConfirm()
  const [activeTab, setActiveTab] = useState('all_pending')
  const [search, setSearch] = useState('')
  const [organizerFilter, setOrganizerFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [reviewingQuota, setReviewingQuota] = useState(null)

  const data = admin.approvals || {}
  const summary = data.summary || {
    pendingDraftsCount: 0,
    pendingQuotaRequestsCount: 0,
    totalPendingApprovals: 0,
    reviewedQuotaRequestsCount: 0,
  }
  const allDrafts = useMemo(() => (Array.isArray(data.draftEvents) ? data.draftEvents : []), [data.draftEvents])
  const allQuotaRequests = useMemo(() => (Array.isArray(data.quotaRequests) ? data.quotaRequests : []), [data.quotaRequests])

  const pendingQuotaRequests = useMemo(
    () => allQuotaRequests.filter((r) => r.status === 'pending'),
    [allQuotaRequests],
  )
  const reviewedQuotaRequests = useMemo(
    () => allQuotaRequests.filter((r) => r.status !== 'pending'),
    [allQuotaRequests],
  )

  const organizerOptions = useMemo(() => {
    const map = new Map()
    for (const org of admin.organizers || []) {
      if (org?.id != null) map.set(String(org.id), org.name || org.email || `Organizer #${org.id}`)
    }
    for (const d of allDrafts) {
      if (d.organizerId != null && !map.has(String(d.organizerId))) {
        map.set(String(d.organizerId), d.organizerName || `Organizer #${d.organizerId}`)
      }
    }
    for (const r of allQuotaRequests) {
      if (r.organizerId != null && !map.has(String(r.organizerId))) {
        map.set(String(r.organizerId), r.organizerName || `Organizer #${r.organizerId}`)
      }
    }
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [admin.organizers, allDrafts, allQuotaRequests])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matchesCommon = (orgId, haystack) => {
      if (organizerFilter !== 'all' && String(orgId ?? '') !== String(organizerFilter)) return false
      if (q && !haystack.toLowerCase().includes(q)) return false
      return true
    }

    const draftEntries = allDrafts
      .filter((draft) =>
        matchesCommon(
          draft.organizerId,
          `${draft.publicId || ''} ${draft.name} ${draft.location || ''} ${draft.organizerName || ''} ${draft.organizerEmail || ''}`,
        ),
      )
      .map((draft) => ({
        kind: 'draft',
        key: `draft-${draft.id}`,
        createdAt: draft.createdAt,
        item: draft,
      }))

    const pendingQuotaEntries = pendingQuotaRequests
      .filter((req) =>
        matchesCommon(
          req.organizerId,
          `${req.publicId || ''} ${req.organizerName || ''} ${req.organizerEmail || ''} ${req.reason || ''}`,
        ),
      )
      .map((req) => ({
        kind: 'quota_pending',
        key: `qreq-${req.id}`,
        createdAt: req.createdAt,
        item: req,
      }))

    const reviewedQuotaEntries = reviewedQuotaRequests
      .filter((req) =>
        matchesCommon(
          req.organizerId,
          `${req.publicId || ''} ${req.organizerName || ''} ${req.organizerEmail || ''} ${req.reason || ''} ${req.reviewNote || ''}`,
        ),
      )
      .map((req) => ({
        kind: 'quota_reviewed',
        key: `qrev-${req.id}`,
        createdAt: req.reviewedAt || req.createdAt,
        item: req,
      }))

    if (activeTab === 'drafts') return draftEntries
    if (activeTab === 'quota_pending') return pendingQuotaEntries
    if (activeTab === 'reviewed') return reviewedQuotaEntries
    return [...pendingQuotaEntries, ...draftEntries].sort(
      (a, b) => toTimestamp(b.createdAt) - toTimestamp(a.createdAt),
    )
  }, [activeTab, allDrafts, pendingQuotaRequests, reviewedQuotaRequests, search, organizerFilter])

  const pageCount = Math.max(1, Math.ceil(filteredItems.length / TABLE_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pagedItems = filteredItems.slice(
    (currentPage - 1) * TABLE_PAGE_SIZE,
    currentPage * TABLE_PAGE_SIZE,
  )

  async function handleConfirmPublishDraft(draft) {
    const overQuota = draft.organizerMaxActiveEvents != null
      && Number(draft.organizerActivePublishedCount ?? 0) >= Number(draft.organizerMaxActiveEvents)
    const ok = await confirmAction({
      kicker: 'PUBLISH DRAFT EVENT',
      title: `Approve & publish “${draft.name}”?`,
      description: `This makes “${draft.name}” by ${draft.organizerName || 'this organizer'} immediately visible on the visitor portal.`,
      note: overQuota
        ? `Heads up: ${draft.organizerName} is already at ${draft.organizerActivePublishedCount}/${draft.organizerMaxActiveEvents} active published events. Publishing as Super Admin will override their limit.`
        : 'Visitors will be able to browse and register according to the event’s booking window.',
      confirmLabel: 'Approve & Publish',
      tone: overQuota ? 'warning' : 'primary',
    })
    if (!ok) return
    await onPublishDraft(draft)
    await admin.loadApprovals()
  }

  return (
    <div className="sa-approvals-page">
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · APPROVAL INBOX</span>
          <h1>Approvals</h1>
          <p>Review draft events awaiting publication and organizer quota increase requests across the platform.</p>
        </div>
      </div>

      <div className="admin-metrics">
        <article className="admin-metric">
          <span className="metric-symbol metric-gold">!</span>
          <div>
            <p>Total pending</p>
            <strong>{summary.totalPendingApprovals}</strong>
            <span>Items awaiting Super Admin action</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-blue">▤</span>
          <div>
            <p>Draft events</p>
            <strong>{summary.pendingDraftsCount}</strong>
            <span>Unpublished events across organizers</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-coral">↑</span>
          <div>
            <p>Quota requests</p>
            <strong>{summary.pendingQuotaRequestsCount}</strong>
            <span>Active event limit upgrade requests</span>
          </div>
        </article>
        <article className="admin-metric">
          <span className="metric-symbol metric-green">✓</span>
          <div>
            <p>Reviewed history</p>
            <strong>{summary.reviewedQuotaRequestsCount}</strong>
            <span>Approved or declined quota requests</span>
          </div>
        </article>
      </div>

      <div className="sa-approval-tabs" role="tablist" aria-label="Approval categories">
        {[
          ['all_pending', 'All Pending', summary.totalPendingApprovals],
          ['drafts', 'Draft Events', summary.pendingDraftsCount],
          ['quota_pending', 'Quota Requests', summary.pendingQuotaRequestsCount],
          ['reviewed', 'Reviewed History', summary.reviewedQuotaRequestsCount],
        ].map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={`highlights-cat-chip${activeTab === key ? ' is-active' : ''}`}
            onClick={() => { setActiveTab(key); setPage(1) }}
          >
            <span>{label}</span>
            <b>{count}</b>
          </button>
        ))}
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder="Search by organizer, event name, request ID, or reason"
          />
        </label>
        <div className="scan-filter-controls">
          {organizerOptions.length > 0 && (
            <select
              className="admin-filter-select"
              aria-label="Filter approvals by organizer"
              value={organizerFilter}
              onChange={(e) => { setOrganizerFilter(e.target.value); setPage(1) }}
            >
              <option value="all">All organizers</option>
              {organizerOptions.map((org) => (
                <option key={org.value} value={org.value}>{org.label}</option>
              ))}
            </select>
          )}
          {(search.trim() || organizerFilter !== 'all') && (
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => { setSearch(''); setOrganizerFilter('all'); setPage(1) }}
            >
              Clear filters
            </button>
          )}
        </div>
        <span className="admin-results-count">
          {filteredItems.length} {filteredItems.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      {admin.loading ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : pagedItems.length ? (
        <>
          <div className="sa-approvals-list">
            {pagedItems.map((entry) => {
              if (entry.kind === 'draft') {
                const draft = entry.item
                const quotaLabel = draft.organizerMaxActiveEvents != null
                  ? `Quota: ${draft.organizerActivePublishedCount}/${draft.organizerMaxActiveEvents} published`
                  : 'Quota: Unlimited'
                return (
                  <article className="sa-approval-card is-draft" key={entry.key}>
                    <div className="sa-approval-card-main">
                      <div className="sa-approval-title-row">
                        <span className="sa-approval-type-pill is-draft">Draft Event</span>
                        <h3>{draft.name}</h3>
                        {draft.passesCount === 0 && (
                          <span className="event-setup-warning-tag">No active passes</span>
                        )}
                      </div>
                      <p className="sa-approval-meta">
                        {draft.publicId ? `${draft.publicId} · ` : ''}
                        Organizer: <strong>{draft.organizerName}</strong>
                        {draft.organizerEmail ? ` (${draft.organizerEmail})` : ''}
                        {' · '}
                        {quotaLabel}
                      </p>
                      <p className="sa-approval-sub">
                        {draft.location || 'Location TBA'} · Starts {formatDate(draft.startDate, true)} · Created {formatDate(draft.createdAt, true)}
                      </p>
                    </div>
                    <div className="sa-approval-card-actions">
                      <button
                        type="button"
                        className="admin-secondary-button compact-button"
                        onClick={() => onManageEvent(draft)}
                        disabled={admin.busy}
                      >
                        Review event
                      </button>
                      <button
                        type="button"
                        className="admin-primary-button compact-button"
                        onClick={() => handleConfirmPublishDraft(draft)}
                        disabled={admin.busy}
                      >
                        Approve &amp; Publish
                      </button>
                    </div>
                  </article>
                )
              }

              const req = entry.item
              const isPending = req.status === 'pending'
              return (
                <article
                  className={`sa-approval-card is-quota${!isPending ? ` is-${req.status}` : ''}`}
                  key={entry.key}
                >
                  <div className="sa-approval-card-main">
                    <div className="sa-approval-title-row">
                      <span className="sa-approval-type-pill is-quota">Quota Increase</span>
                      <h3>
                        {req.organizerName}: {req.currentLimit ?? 'Unlimited'} → {req.requestedLimit} active events
                      </h3>
                      {!isPending && (
                        <span className={`payment-status ${req.status === 'approved' ? 'confirmed' : 'cancelled'}`}>
                          {req.status === 'approved' ? `Approved (${req.approvedLimit})` : 'Declined'}
                        </span>
                      )}
                    </div>
                    <p className="sa-approval-meta">
                      {req.publicId || `#${req.id}`}
                      {' · '}
                      {req.organizerEmail}
                      {req.organizerCompany ? ` · ${req.organizerCompany}` : ''}
                      {req.usage && (
                        <>
                          {' · Live usage: '}
                          <strong>{req.usage.activePublishedCount} published</strong>
                          {req.usage.draftCount > 0 ? `, ${req.usage.draftCount} draft` : ''}
                        </>
                      )}
                    </p>
                    <p className="sa-approval-reason">&ldquo;{req.reason}&rdquo;</p>
                    <p className="sa-approval-sub">
                      Submitted {formatDate(req.createdAt, true)}
                      {!isPending && req.reviewedAt && (
                        <>
                          {' · Reviewed '}
                          {formatDate(req.reviewedAt, true)}
                          {req.reviewedByName ? ` by ${req.reviewedByName}` : ''}
                          {req.reviewNote ? ` — “${req.reviewNote}”` : ''}
                        </>
                      )}
                    </p>
                  </div>
                  {isPending && (
                    <div className="sa-approval-card-actions">
                      <button
                        type="button"
                        className="admin-secondary-button compact-button registration-delete-button"
                        onClick={() => setReviewingQuota({ request: req, mode: 'declined' })}
                        disabled={admin.busy}
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        className="admin-primary-button compact-button"
                        onClick={() => setReviewingQuota({ request: req, mode: 'approved' })}
                        disabled={admin.busy}
                      >
                        Approve
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
          <LocalPagination
            total={filteredItems.length}
            page={currentPage}
            onPageChange={setPage}
          />
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <h3>
            {activeTab === 'reviewed'
              ? 'No reviewed quota requests yet'
              : 'All caught up — no pending approvals'}
          </h3>
          <p>
            {search.trim() || organizerFilter !== 'all'
              ? 'Try adjusting or clearing your search or organizer filter.'
              : 'Draft events awaiting publication and organizer quota increase requests will appear here.'}
          </p>
        </div>
      )}

      {reviewingQuota && (
        <QuotaRequestReviewModal
          request={reviewingQuota.request}
          initialDecision={reviewingQuota.mode}
          admin={admin}
          onClose={() => setReviewingQuota(null)}
        />
      )}
    </div>
  )
}
