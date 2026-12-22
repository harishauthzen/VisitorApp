import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import NameInput from './NameInput.jsx'
import SortableTh from './SortableTh.jsx'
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
            <button className="admin-primary-button" disabled={admin.busy}>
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
  const [assignedEventIds, setAssignedEventIds] = useState(
    () => (Array.isArray(staff.assignedEventIds) ? staff.assignedEventIds : []),
  )
  const [canScanQr, setCanScanQr] = useState(() => staff.permissions?.canScanQr !== false)
  const [canViewScanHistory, setCanViewScanHistory] = useState(
    () => staff.permissions?.canViewScanHistory !== false,
  )
  const [error, setError] = useState('')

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
            <button className="admin-primary-button" disabled={admin.busy}>
              {admin.busy ? 'Saving…' : 'Save access'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

export default function GateStaffSection({ admin }) {
  const [search, setSearch] = useState('')
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [showCreate, setShowCreate] = useState(false)
  const [editingStaff, setEditingStaff] = useState(null)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.gateStaff.filter((staff) => {
      if (!query) return true
      const eventNames = (staff.assignedEvents || []).map((e) => e.name).join(' ')
      const haystack = `${staff.publicId || ''} ${staff.name} ${staff.email} ${staff.phone || ''} ${staff.managerName || ''} ${eventNames}`.toLowerCase()
      return haystack.includes(query)
    })
    return sortItems(matched, sortState, {
      staff: (staff) => staff.name || staff.email || '',
      manager: (staff) => staff.managerName || '',
      scans: (staff) => Number(staff.scanCount ?? 0),
      status: (staff) => (staff.isActive ? 'Active' : 'Suspended'),
    })
  }, [admin.gateStaff, search, sortState])

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
  }

  async function handleToggleStatus(staff) {
    const verb = staff.isActive ? 'suspend' : 'reactivate'
    if (!window.confirm(`Are you sure you want to ${verb} gate staff member ${staff.name}?`)) return
    await admin.updateGateStaff(staff.publicId || staff.id, { isActive: !staff.isActive })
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

      <div className="admin-toolbar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search gate staff by name, ID, email, or assigned event"
          />
        </label>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'staff account' : 'staff accounts'}
        </span>
      </div>

      {admin.loading && !admin.gateStaff.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
        <div className="admin-table-wrap">
          <table className="admin-table organizers-table">
            <thead>
              <tr>
                <SortableTh label="GATE STAFF" sortKey="staff" sortState={sortState} onSort={handleSort} />
                {admin.isSuperAdmin && (
                  <SortableTh label="MANAGED BY" sortKey="manager" sortState={sortState} onSort={handleSort} />
                )}
                <th>EVENT SCOPE</th>
                <SortableTh label="SCANS" sortKey="scans" sortState={sortState} onSort={handleSort} />
                <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={handleSort} />
                <th className="table-actions-col">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((staff) => {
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
                          <strong className="table-primary">{staff.name}</strong>
                          <span className="table-secondary">
                            {staff.publicId ? `${staff.publicId} · ` : ''}{staff.email}
                          </span>
                        </div>
                      </div>
                    </td>
                    {admin.isSuperAdmin && (
                      <td>
                        <strong className="table-primary">{staff.managerName || 'Platform'}</strong>
                        <span className="table-secondary">{staff.managerEmail || 'Super Admin'}</span>
                      </td>
                    )}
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
                            {admin.isSuperAdmin && !staff.managerName
                              ? 'All platform events'
                              : 'All organizer events'}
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
      ) : (
        <div className="admin-empty compact-empty">
          <h3>No gate staff accounts yet</h3>
          <p>Add gate staff to let entrance volunteers scan tickets without giving access to event pricing or revenue.</p>
        </div>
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
    </>
  )
}
