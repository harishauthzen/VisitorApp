import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import NameInput from './NameInput.jsx'
import SortableTh from './SortableTh.jsx'
import { useAdminConfirm } from '../controllers/useAdminConfirm.js'
import { sanitizeName } from '../utils/nameText.js'
import { EMPTY_SORT, nextSortState, sortItems } from '../utils/tableSort.js'

function EventAssignmentList({ events, selectedIds, onChange }) {
  const selectedSet = new Set(selectedIds.map(Number))

  function toggleEvent(eventId) {
    const next = new Set(selectedSet)
    if (next.has(eventId)) next.delete(eventId)
    else next.add(eventId)
    onChange([...next])
  }

  return (
    <div className="permission-group-box">
      <div className="gate-assign-head">
        <span className="permission-group-title">Assigned events (optional)</span>
        {selectedIds.length > 0 && (
          <button
            type="button"
            className="inline-clear-link"
            onClick={() => onChange([])}
          >
            Clear ({selectedIds.length})
          </button>
        )}
      </div>
      <p className="gate-assign-hint">
        Leave unchecked to allow check-in for all of your events, or pick specific events to lock this staff member to those gates only.
      </p>
      {events.length ? (
        <div className="gate-event-checklist">
          {events.map((eventItem) => {
            const checked = selectedSet.has(Number(eventItem.id))
            return (
              <label className="admin-feature-toggle" key={eventItem.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleEvent(Number(eventItem.id))}
                />
                <span>
                  <strong>{eventItem.name}</strong>
                  <small>
                    {eventItem.publicId ? `${eventItem.publicId} · ` : ''}
                    {eventItem.location || 'Location TBA'}
                  </small>
                </span>
              </label>
            )
          })}
        </div>
      ) : (
        <p className="admin-muted" style={{ margin: 0 }}>
          No events created yet. This staff account will automatically cover events you create.
        </p>
      )}
    </div>
  )
}

function CreateGateStaffDialog({ admin, onClose }) {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [assignedEventIds, setAssignedEventIds] = useState([])
  const [canViewScanHistory, setCanViewScanHistory] = useState(true)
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

    const created = await admin.createGateStaff({
      firstName: sanitizeName(firstName).trim(),
      lastName: sanitizeName(lastName).trim(),
      email: email.trim().toLowerCase(),
      phone: cleanedPhone,
      password,
      assignedEventIds: assignedEventIds.length > 0 ? assignedEventIds : null,
      canViewScanHistory,
    })

    if (created) {
      onClose()
    } else {
      setError(admin.getLastError() || admin.error || 'Unable to create gate staff account.')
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
        aria-labelledby="create-gate-staff-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">GATE CHECK-IN TEAM</span>
            <h2 id="create-gate-staff-title">Add gate staff</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close add gate staff dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="admin-muted" style={{ marginTop: 0 }}>
            Gate staff can only access the QR Scanner and Scan History. They cannot edit events, view revenue, or delete records.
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
                placeholder="Rohan"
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
                placeholder="Verma"
              />
            </label>
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="gate1@company.com"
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
          </div>

          <EventAssignmentList
            events={admin.events}
            selectedIds={assignedEventIds}
            onChange={setAssignedEventIds}
          />

          <label className="admin-feature-toggle">
            <input
              type="checkbox"
              checked={canViewScanHistory}
              onChange={(e) => setCanViewScanHistory(e.target.checked)}
            />
            <span>
              <strong>Allow viewing scan history</strong>
              <small>When off, this staff member only sees the live QR Scanner screen.</small>
            </span>
          </label>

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
              {admin.busy ? 'Creating…' : 'Create gate staff'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function EditGateStaffDialog({ staff, admin, onClose }) {
  const initialAssignedIds = useMemo(
    () => (Array.isArray(staff.assignedEventIds) ? [...staff.assignedEventIds].map(Number).sort((a, b) => a - b) : []),
    [staff.assignedEventIds],
  )
  const initialCanScanQr = staff.permissions?.canScanQr !== false
  const initialCanViewScanHistory = staff.permissions?.canViewScanHistory !== false

  const [assignedEventIds, setAssignedEventIds] = useState(() => initialAssignedIds)
  const [canScanQr, setCanScanQr] = useState(() => initialCanScanQr)
  const [canViewScanHistory, setCanViewScanHistory] = useState(() => initialCanViewScanHistory)
  const [error, setError] = useState('')

  const hasChanges = useMemo(() => {
    if (canScanQr !== initialCanScanQr || canViewScanHistory !== initialCanViewScanHistory) return true
    const currentSorted = [...assignedEventIds].map(Number).sort((a, b) => a - b)
    if (currentSorted.length !== initialAssignedIds.length) return true
    return currentSorted.some((id, idx) => id !== initialAssignedIds[idx])
  }, [assignedEventIds, canScanQr, canViewScanHistory, initialAssignedIds, initialCanScanQr, initialCanViewScanHistory])

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    const saved = await admin.updateGateStaff(staff.publicId || staff.id, {
      assignedEventIds: assignedEventIds.length > 0 ? assignedEventIds : null,
      canScanQr,
      canViewScanHistory,
    })
    if (saved) {
      onClose()
    } else {
      setError(admin.getLastError() || admin.error || 'Unable to update gate staff.')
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
        aria-labelledby="edit-gate-staff-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">GATE STAFF ACCESS</span>
            <h2 id="edit-gate-staff-title">{staff.name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close gate staff settings"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="admin-muted" style={{ marginTop: 0 }}>
            {staff.publicId ? `${staff.publicId} · ` : ''}{staff.email}
          </p>

          <EventAssignmentList
            events={admin.events}
            selectedIds={assignedEventIds}
            onChange={setAssignedEventIds}
          />

          <div className="permission-group-box">
            <span className="permission-group-title">Check-in capabilities</span>
            <div className="permission-toggle-list">
              <label className="admin-feature-toggle">
                <input
                  type="checkbox"
                  checked={canScanQr}
                  onChange={(e) => setCanScanQr(e.target.checked)}
                />
                <span>
                  <strong>QR Scanner check-in</strong>
                  <small>Allow verifying visitor tickets at the gate.</small>
                </span>
              </label>
              <label className="admin-feature-toggle">
                <input
                  type="checkbox"
                  checked={canViewScanHistory}
                  onChange={(e) => setCanViewScanHistory(e.target.checked)}
                />
                <span>
                  <strong>Scan History &amp; progress</strong>
                  <small>Allow viewing check-in counts and scan records for assigned events.</small>
                </span>
              </label>
            </div>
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
              disabled={admin.busy || !hasChanges}
              title={!hasChanges ? 'Make a change before saving' : undefined}
            >
              {admin.busy ? 'Saving…' : 'Save access'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$'
  let out = ''
  for (let i = 0; i < 12; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

function formatShortDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

function ResetStaffPasswordModal({ staff, admin, onClose }) {
  const [newPassword, setNewPassword] = useState('')
  const [organizerPassword, setOrganizerPassword] = useState('')
  const [showNew, setShowNew] = useState(true)
  const [showOrg, setShowOrg] = useState(false)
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
    if (newPassword.trim().length < 8) {
      setError('Temporary password must be at least 8 characters.')
      return
    }
    if (!organizerPassword.trim()) {
      setError('Enter your organizer account password to confirm.')
      return
    }
    setSubmitting(true)
    try {
      const result = await admin.resetGateStaffPassword(staff.publicId || staff.id, {
        newPassword: newPassword.trim(),
        organizerPassword,
      })
      if (result?.ok) {
        onClose()
      } else {
        setError(result?.message || 'Unable to reset gate staff password.')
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
        aria-labelledby="reset-staff-pw-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">GATE STAFF · PASSWORD RESET</span>
            <h2 id="reset-staff-pw-title">Reset password for {staff.name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={admin.busy || submitting}
            aria-label="Close reset gate staff password dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="sa-verify-desc">
            Set a new temporary password for <strong>{staff.email}</strong> and share it securely with them.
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
            Your Organizer account password
            <div className="sa-password-input-wrap">
              <input
                type={showOrg ? 'text' : 'password'}
                value={organizerPassword}
                onChange={(e) => setOrganizerPassword(e.target.value)}
                required
                placeholder="Confirm with your organizer password"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="sa-password-toggle"
                onClick={() => setShowOrg((prev) => !prev)}
                tabIndex={-1}
              >
                {showOrg ? 'Hide' : 'Show'}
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
              className="admin-primary-button"
              disabled={admin.busy || submitting}
            >
              {submitting || admin.busy ? 'Updating…' : 'Reset password'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function TransferOwnershipModal({ staff, admin, isTransferBack = false, onSuccess, onClose }) {
  const [keepSelfAsGateStaff, setKeepSelfAsGateStaff] = useState(isTransferBack)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const eventCount = admin.events?.length ?? 0
  const isCurrentlyGateStaff = staff.role === 'gate_staff'
  const otherStaffCount = Math.max(
    0,
    (admin.gateStaff?.length ?? 0) - (isCurrentlyGateStaff ? 1 : 0),
  )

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
      setError('Enter your organizer account password to confirm this transfer.')
      return
    }
    setSubmitting(true)
    try {
      const result = await admin.transferOrganizership(staff.publicId || staff.id, {
        password,
        keepSelfAsGateStaff,
      })
      if (result?.ok) {
        onClose()
        if (onSuccess) onSuccess(result.data)
      } else {
        setError(result?.message || 'Unable to transfer organizership.')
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
        aria-labelledby="transfer-ownership-title"
      >
        <div className="admin-dialog-heading">
          <div>
            <span className="admin-kicker">
              {isTransferBack ? 'ORGANIZER · RETURN OWNERSHIP' : 'ORGANIZER · OWNERSHIP TRANSFER'}
            </span>
            <h2 id="transfer-ownership-title">
              {isTransferBack
                ? `Transfer organizership back to ${staff.name}`
                : `Transfer organizership to ${staff.name}`}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={admin.busy || submitting}
            aria-label="Close transfer ownership dialog"
          >
            ×
          </button>
        </div>

        <form className="admin-form" onSubmit={handleSubmit}>
          <p className="sa-verify-desc">
            You are transferring full Event Organizer ownership to <strong>{staff.name}</strong> ({staff.email}).
          </p>

          <div className="sa-cascade-callout is-warning" role="note">
            <strong>What will transfer immediately</strong>
            <p>
              {staff.name} will inherit your organizer permissions, ownership of{' '}
              <strong>{eventCount} {eventCount === 1 ? 'event' : 'events'}</strong>, and management of{' '}
              <strong>{otherStaffCount} other gate staff {otherStaffCount === 1 ? 'account' : 'accounts'}</strong>.
              You will be signed out so your account refreshes with your new role.
            </p>
          </div>

          <div className="sa-role-choice-group" role="radiogroup" aria-label="Your account role after transfer">
            <label className={`sa-role-choice${!keepSelfAsGateStaff ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="transfer-self-role"
                checked={!keepSelfAsGateStaff}
                onChange={() => setKeepSelfAsGateStaff(false)}
                disabled={admin.busy || submitting}
              />
              <span>
                <strong>Convert my account to a regular Visitor</strong>
                <small>Removes your /admin workspace access after the transfer completes.</small>
              </span>
            </label>
            <label className={`sa-role-choice${keepSelfAsGateStaff ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="transfer-self-role"
                checked={keepSelfAsGateStaff}
                onChange={() => setKeepSelfAsGateStaff(true)}
                disabled={admin.busy || submitting}
              />
              <span>
                <strong>Keep my account as Gate Staff under {staff.name}</strong>
                <small>You will keep QR Scanner &amp; Scan History access managed by {staff.name}.</small>
              </span>
            </label>
          </div>

          <label>
            Your Organizer account password
            <div className="sa-password-input-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (error) setError('')
                }}
                placeholder="Enter your account password"
                autoComplete="current-password"
                autoFocus
                disabled={admin.busy || submitting}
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
              {submitting || admin.busy ? 'Transferring…' : 'Confirm transfer'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

const GATE_STAFF_PAGE_SIZE = 10

export default function GateStaffSection({ admin, onOwnershipTransferred }) {
  const confirmAction = useAdminConfirm()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [showCreate, setShowCreate] = useState(false)
  const [editingStaff, setEditingStaff] = useState(null)
  const [resetPasswordFor, setResetPasswordFor] = useState(null)
  const [transferringTo, setTransferringTo] = useState(null)

  const formerTeam = admin.formerGateTeam || { previousOrganizer: null, formerGateStaff: [] }
  const previousOrganizerVisitor =
    formerTeam.previousOrganizer && formerTeam.previousOrganizer.role === 'user'
      ? formerTeam.previousOrganizer
      : null
  const formerStaffList = Array.isArray(formerTeam.formerGateStaff)
    ? formerTeam.formerGateStaff
    : []
  const showFormerSection = Boolean(previousOrganizerVisitor || formerStaffList.length > 0)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.gateStaff.filter((staff) => {
      if (statusFilter === 'active' && !staff.isActive) return false
      if (statusFilter === 'suspended' && staff.isActive) return false
      if (!query) return true
      const eventNames = (staff.assignedEvents || []).map((e) => e.name).join(' ')
      const haystack = `${staff.publicId || ''} ${staff.name} ${staff.email} ${staff.phone || ''} ${eventNames}`.toLowerCase()
      return haystack.includes(query)
    })
    return sortItems(matched, sortState, {
      staff: (staff) => staff.name || staff.email || '',
      scans: (staff) => Number(staff.scanCount ?? 0),
      status: (staff) => (staff.isActive ? 'Active' : 'Suspended'),
    })
  }, [admin.gateStaff, search, statusFilter, sortState])

  const pageCount = Math.max(1, Math.ceil(filtered.length / GATE_STAFF_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pagedStaff = useMemo(() => {
    const start = (currentPage - 1) * GATE_STAFF_PAGE_SIZE
    return filtered.slice(start, start + GATE_STAFF_PAGE_SIZE)
  }, [filtered, currentPage])
  const hasFilters = Boolean(search.trim() || statusFilter !== 'all')

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
    setPage(1)
  }

  async function handleToggleStatus(staff) {
    const suspending = staff.isActive
    const ok = await confirmAction({
      kicker: 'GATE STAFF ACCESS',
      title: suspending ? `Suspend ${staff.name}?` : `Reactivate ${staff.name}?`,
      description: suspending
        ? `${staff.name} (${staff.email}) will immediately lose access to the QR Scanner and Scan History.`
        : `${staff.name} (${staff.email}) will regain access to the QR Scanner for their assigned events.`,
      note: suspending
        ? 'You can reactivate this gate staff account anytime from this page.'
        : 'All previously assigned event scopes will remain intact.',
      confirmLabel: suspending ? 'Suspend staff' : 'Reactivate staff',
      tone: suspending ? 'danger' : 'primary',
    })
    if (!ok) return
    await admin.updateGateStaff(staff.publicId || staff.id, { isActive: !staff.isActive })
  }

  async function handleDemoteStaff(staff) {
    const ok = await confirmAction({
      kicker: 'DEMOTE GATE STAFF',
      title: `Demote ${staff.name} to regular Visitor?`,
      description: `${staff.name} (${staff.email}) will lose Gate Staff check-in access and become a regular Visitor.`,
      note: 'They will remain listed under Former Team below so you can promote them back to Gate Staff anytime.',
      confirmLabel: 'Demote to Visitor',
      tone: 'danger',
    })
    if (!ok) return
    await admin.demoteGateStaff(staff.publicId || staff.id)
  }

  async function handleRestoreStaff(account) {
    const ok = await confirmAction({
      kicker: 'PROMOTE BACK TO GATE STAFF',
      title: `Promote ${account.name} back to Gate Staff?`,
      description: `${account.name} (${account.email}) will regain Gate Staff QR check-in access under your organizer account.`,
      note: 'Their previous scan permissions and still-owned event assignments will be restored automatically.',
      confirmLabel: 'Promote back',
      tone: 'primary',
    })
    if (!ok) return
    await admin.restoreGateStaff(account.publicId || account.id)
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SCOPED CHECK-IN ACCESS</span>
          <h1>Gate Staff</h1>
          <p>
            Create check-in volunteers or entrance operators with scanner-only access scoped to specific events.
          </p>
        </div>
        <button
          type="button"
          className="admin-primary-button"
          onClick={() => setShowCreate(true)}
        >
          + Add gate staff
        </button>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
            placeholder="Search gate staff by name, ID, email, or assigned event"
          />
        </label>
        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter gate staff by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          {hasFilters && (
            <button
              type="button"
              className="admin-secondary-button compact-button"
              onClick={() => {
                setSearch('')
                setStatusFilter('all')
                setPage(1)
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'staff account' : 'staff accounts'}
        </span>
      </div>

      {admin.loading && !admin.gateStaff.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
        <>
        <div className="admin-table-wrap">
          <table className="admin-table organizers-table">
            <thead>
              <tr>
                <SortableTh label="GATE STAFF" sortKey="staff" sortState={sortState} onSort={handleSort} />
                <th>EVENT SCOPE</th>
                <SortableTh label="SCANS" sortKey="scans" sortState={sortState} onSort={handleSort} />
                <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={handleSort} />
                <th className="table-actions-col">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {pagedStaff.map((staff) => {
                const initials = String(staff.name || staff.email || 'G')
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join('')
                  .toUpperCase() || 'G'
                const assigned = Array.isArray(staff.assignedEvents) ? staff.assignedEvents : []
                return (
                  <tr key={staff.id}>
                    <td className="organizer-account-cell">
                      <div className="organizer-account-meta">
                        <span className="organizer-table-avatar is-gate_staff" aria-hidden="true">
                          {initials}
                        </span>
                        <div className="organizer-account-text">
                          <strong className="table-primary">
                            {staff.name}
                            {staff.isPreviousOrganizer && (
                              <span className="gate-prev-org-badge">Previous Organizer</span>
                            )}
                          </strong>
                          <span className="table-secondary">
                            {staff.publicId ? `${staff.publicId} · ` : ''}{staff.email}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="permission-chip-list">
                        {assigned.length > 0 ? (
                          <>
                            {assigned.slice(0, 2).map((evt) => (
                              <span className="permission-chip" key={evt.id}>{evt.name}</span>
                            ))}
                            {assigned.length > 2 && (
                              <span className="permission-chip is-muted">+{assigned.length - 2} more</span>
                            )}
                          </>
                        ) : (
                          <span className="permission-chip is-quota">
                            All organizer events
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <strong className="organizer-event-total">{staff.scanCount ?? 0}</strong>
                      <span className="table-secondary">check-ins logged</span>
                    </td>
                    <td>
                      <span className={`admin-status ${staff.isActive ? 'is-active' : 'is-sold-out'}`}>
                        {staff.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="event-table-actions organizer-actions-cell">
                      <div className="table-action-group">
                        <button
                          type="button"
                          className="admin-secondary-button row-edit-button"
                          onClick={() => setEditingStaff(staff)}
                          disabled={admin.busy}
                        >
                          Configure
                        </button>
                        <button
                          type="button"
                          className="admin-secondary-button row-edit-button"
                          onClick={() => setResetPasswordFor(staff)}
                          disabled={admin.busy}
                        >
                          Reset PW
                        </button>
                        {admin.isOrganizer && staff.isActive && (
                          <button
                            type="button"
                            className={`admin-secondary-button row-edit-button${staff.isPreviousOrganizer ? ' trash-restore-button' : ''}`}
                            onClick={() => setTransferringTo({
                              account: staff,
                              isTransferBack: Boolean(staff.isPreviousOrganizer),
                            })}
                            disabled={admin.busy}
                            title={staff.isPreviousOrganizer
                              ? 'Return Event Organizer ownership back to the previous organizer'
                              : 'Transfer your Event Organizer role and events to this staff member'}
                          >
                            {staff.isPreviousOrganizer ? 'Transfer Back' : 'Transfer Role'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="admin-secondary-button row-edit-button"
                          onClick={() => handleDemoteStaff(staff)}
                          disabled={admin.busy}
                        >
                          Demote
                        </button>
                        <button
                          type="button"
                          className={`admin-secondary-button row-edit-button ${staff.isActive ? 'registration-delete-button' : 'trash-restore-button'}`}
                          onClick={() => handleToggleStatus(staff)}
                          disabled={admin.busy}
                        >
                          {staff.isActive ? 'Suspend' : 'Reactivate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > GATE_STAFF_PAGE_SIZE && (
          <nav className="admin-pagination" aria-label="Gate staff pagination">
            <span>
              Showing {(currentPage - 1) * GATE_STAFF_PAGE_SIZE + 1}–{Math.min(currentPage * GATE_STAFF_PAGE_SIZE, filtered.length)} of {filtered.length}
            </span>
            <div>
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
              >
                Previous
              </button>
              <span className="admin-pagination-page">
                Page {currentPage} of {pageCount}
              </span>
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={currentPage >= pageCount}
              >
                Next
              </button>
            </div>
          </nav>
        )}
        </>
      ) : (
        <div className="admin-empty compact-empty">
          <h3>{hasFilters ? 'No matching gate staff accounts' : 'No gate staff accounts yet'}</h3>
          <p>
            {hasFilters
              ? 'Try adjusting or clearing your search or status filter.'
              : 'Add gate staff to let entrance volunteers scan tickets without giving access to event pricing or revenue.'}
          </p>
        </div>
      )}

      {showFormerSection && (
        <section className="event-editor-card gate-former-card">
          <div className="event-editor-card-head">
            <div>
              <span className="admin-kicker">TEAM RECOVERY &amp; PREVIOUS ROLES</span>
              <h2>Previous Organizer &amp; Former Gate Staff</h2>
              <p className="sa-section-subtitle">
                Promote previously demoted team members back to Gate Staff, or return organizership back to the previous organizer.
              </p>
            </div>
          </div>

          <div className="gate-former-list">
            {previousOrganizerVisitor && (
              <div className="gate-former-row is-previous-org">
                <div className="gate-former-info">
                  <div className="gate-former-title-row">
                    <strong>{previousOrganizerVisitor.name}</strong>
                    <span className="gate-prev-org-badge">Previous Organizer · Visitor</span>
                  </div>
                  <span>
                    {previousOrganizerVisitor.publicId ? `${previousOrganizerVisitor.publicId} · ` : ''}
                    {previousOrganizerVisitor.email}
                    {previousOrganizerVisitor.transferredAt
                      ? ` · Transferred on ${formatShortDate(previousOrganizerVisitor.transferredAt)}`
                      : ''}
                  </span>
                </div>
                <div className="gate-former-actions">
                  <button
                    type="button"
                    className="admin-secondary-button compact-button"
                    onClick={() => handleRestoreStaff(previousOrganizerVisitor)}
                    disabled={admin.busy || !previousOrganizerVisitor.isActive}
                  >
                    Add as Gate Staff
                  </button>
                  <button
                    type="button"
                    className="admin-primary-button compact-button"
                    onClick={() => setTransferringTo({
                      account: previousOrganizerVisitor,
                      isTransferBack: true,
                    })}
                    disabled={admin.busy || !previousOrganizerVisitor.isActive}
                  >
                    Transfer Organizership Back
                  </button>
                </div>
              </div>
            )}

            {formerStaffList.map((member) => (
              <div className="gate-former-row" key={member.id}>
                <div className="gate-former-info">
                  <div className="gate-former-title-row">
                    <strong>{member.name}</strong>
                    <span className="permission-chip is-muted">Former Gate Staff</span>
                    {!member.isActive && (
                      <span className="admin-status is-sold-out">Suspended</span>
                    )}
                  </div>
                  <span>
                    {member.publicId ? `${member.publicId} · ` : ''}
                    {member.email}
                    {member.demotedAt ? ` · Demoted on ${formatShortDate(member.demotedAt)}` : ''}
                  </span>
                </div>
                <div className="gate-former-actions">
                  <button
                    type="button"
                    className="admin-secondary-button compact-button trash-restore-button"
                    onClick={() => handleRestoreStaff(member)}
                    disabled={admin.busy || !member.isActive}
                    title={!member.isActive ? 'Suspended accounts cannot be restored to Gate Staff' : undefined}
                  >
                    Promote Back to Gate Staff
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {showCreate && (
        <CreateGateStaffDialog admin={admin} onClose={() => setShowCreate(false)} />
      )}
      {editingStaff && (
        <EditGateStaffDialog
          staff={editingStaff}
          admin={admin}
          onClose={() => setEditingStaff(null)}
        />
      )}
      {resetPasswordFor && (
        <ResetStaffPasswordModal
          staff={resetPasswordFor}
          admin={admin}
          onClose={() => setResetPasswordFor(null)}
        />
      )}
      {transferringTo && (
        <TransferOwnershipModal
          staff={transferringTo.account}
          isTransferBack={transferringTo.isTransferBack}
          admin={admin}
          onSuccess={onOwnershipTransferred}
          onClose={() => setTransferringTo(null)}
        />
      )}
    </>
  )
}
