import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import NameInput from './NameInput.jsx'
import SortableTh from './SortableTh.jsx'
import {
  DEFAULT_ORGANIZER_PERMISSIONS,
  PERMISSION_GROUPS,
  getEffectivePermissions,
  getRoleLabel,
} from '../utils/rbac.js'
import { sanitizeName } from '../utils/nameText.js'
import { EMPTY_SORT, nextSortState, sortItems, toTimestamp } from '../utils/tableSort.js'

function formatMoney(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function summarizePermissions(permissions) {
  if (!permissions) return []
  const labels = []
  if (permissions.canCreateEvents) labels.push('Create')
  if (permissions.canPublishEvents) labels.push('Publish')
  if (permissions.canUseTimeSlots) labels.push('Slots')
  if (permissions.canUseDynamicPricing) labels.push('Dynamic pricing')
  if (permissions.canScanQr) labels.push('QR Scan')
  if (permissions.canViewScanHistory) labels.push('Scan logs')
  if (permissions.canDeleteRecords) labels.push('Trash')
  if (permissions.canDeleteScanHistory) labels.push('Delete scans')
  if (permissions.canPermanentlyDelete) labels.push('Purge')
  return labels
}

function PermissionEditorFields({ value, onChange }) {
  return (
    <div className="permission-groups-stack">
      {PERMISSION_GROUPS.map((group) => (
        <div className="permission-group-box" key={group.title}>
          <span className="permission-group-title">{group.title}</span>
          <div className="permission-toggle-list">
            {group.items.map((item) => (
              <label className="admin-feature-toggle" key={item.key}>
                <input
                  type="checkbox"
                  checked={Boolean(value[item.key])}
                  onChange={(e) => onChange({ ...value, [item.key]: e.target.checked })}
                />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
      ))}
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
    </div>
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
  const [permissions, setPermissions] = useState(() => ({ ...DEFAULT_ORGANIZER_PERMISSIONS }))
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

export function PlatformOverviewSection({ admin, onNavigate }) {
  const data = admin.platformOverview
  const accounts = data?.accounts || {}
  const events = data?.events || {}
  const db = data?.database || {}
  const trash = db.trash || {}

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · PLATFORM CONTROL</span>
          <h1>Platform &amp; Database</h1>
          <p>Global view of accounts, organizers, events, revenue, and database tables.</p>
        </div>
        <button
          type="button"
          className="admin-primary-button"
          onClick={() => onNavigate('organizers')}
        >
          Manage organizers →
        </button>
      </div>

      {admin.loading && !data ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : (
        <>
          <div className="admin-metrics">
            <article className="admin-metric">
              <div className="metric-symbol metric-green">★</div>
              <div>
                <p>Total accounts</p>
                <strong>{accounts.total ?? 0}</strong>
                <span>{accounts.visitors ?? 0} visitors · {accounts.gateStaff ?? 0} gate staff · {accounts.organizers ?? 0} organizers · {accounts.superAdmins ?? 0} super admins</span>
              </div>
            </article>
            <article className="admin-metric">
              <div className="metric-symbol metric-gold">◈</div>
              <div>
                <p>Platform events</p>
                <strong>{events.total ?? 0}</strong>
                <span>{events.active ?? 0} open · {events.upcoming ?? 0} upcoming · {events.draft ?? 0} draft</span>
              </div>
            </article>
            <article className="admin-metric">
              <div className="metric-symbol metric-coral">₹</div>
              <div>
                <p>Confirmed revenue</p>
                <strong>{formatMoney(db.confirmedRevenue)}</strong>
                <span>{db.registrations ?? 0} total registrations</span>
              </div>
            </article>
            <article className="admin-metric">
              <div className="metric-symbol metric-blue">⛁</div>
              <div>
                <p>Trash records</p>
                <strong>{trash.total ?? 0}</strong>
                <span>{trash.events ?? 0} events · {trash.passes ?? 0} passes · {trash.registrations ?? 0} regs · {trash.scans ?? 0} scans</span>
              </div>
            </article>
          </div>

          <div className="platform-cards-grid">
            <section className="event-editor-card">
              <div className="event-editor-card-head">
                <div>
                  <span className="admin-kicker">ACCOUNTS &amp; ACCESS</span>
                  <h2>Role distribution</h2>
                </div>
                <button
                  type="button"
                  className="admin-secondary-button compact-button"
                  onClick={() => onNavigate('users')}
                >
                  Open Users
                </button>
              </div>
              <dl className="event-preview-dl">
                <div><dt>Super Admins</dt><dd>{accounts.superAdmins ?? 0}</dd></div>
                <div><dt>Event Organizers</dt><dd>{accounts.organizers ?? 0}</dd></div>
                <div><dt>Gate Staff</dt><dd>{accounts.gateStaff ?? 0}</dd></div>
                <div><dt>Registered Visitors</dt><dd>{accounts.visitors ?? 0}</dd></div>
                <div><dt>Suspended Accounts</dt><dd>{accounts.suspended ?? 0}</dd></div>
              </dl>
            </section>

            <section className="event-editor-card">
              <div className="event-editor-card-head">
                <div>
                  <span className="admin-kicker">DATABASE TABLES</span>
                  <h2>Live record inventory</h2>
                </div>
                <button
                  type="button"
                  className="admin-secondary-button compact-button"
                  onClick={() => onNavigate('trash')}
                >
                  Open Trash
                </button>
              </div>
              <dl className="event-preview-dl">
                <div><dt>Active Events</dt><dd>{events.total ?? 0}</dd></div>
                <div><dt>Event Passes</dt><dd>{db.passes ?? 0}</dd></div>
                <div><dt>Registrations</dt><dd>{db.registrations ?? 0}</dd></div>
                <div><dt>QR Scan Logs</dt><dd>{db.qrScans ?? 0}</dd></div>
                <div><dt>Soft-deleted (Trash)</dt><dd>{trash.total ?? 0}</dd></div>
              </dl>
            </section>
          </div>
        </>
      )}
    </>
  )
}

export function OrganizersSection({ admin, currentUserId }) {
  const [search, setSearch] = useState('')
  const [sortState, setSortState] = useState(EMPTY_SORT)
  const [showCreate, setShowCreate] = useState(false)
  const [editingPermissionsFor, setEditingPermissionsFor] = useState(null)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.organizers.filter((account) => {
      if (!query) return true
      const haystack = `${account.publicId || ''} ${account.name} ${account.email} ${account.phone || ''} ${account.company || ''} ${account.role}`.toLowerCase()
      return haystack.includes(query)
    })
    return sortItems(matched, sortState, {
      organizer: (account) => account.name || account.email || '',
      role: (account) => getRoleLabel(account.role),
      events: (account) => Number(account.eventCount ?? 0),
      capabilities: (account) => (account.role === 'organizer'
        ? summarizePermissions(account.permissions).length
        : Number.MAX_SAFE_INTEGER),
      status: (account) => (account.isActive ? 'Active' : 'Suspended'),
    })
  }, [admin.organizers, search, sortState])

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
  }

  async function handleToggleStatus(account) {
    const verb = account.isActive ? 'suspend' : 'reactivate'
    if (!window.confirm(`Are you sure you want to ${verb} ${account.name} (${account.email})?`)) return
    await admin.updateUserStatus(account.publicId || account.id, !account.isActive)
  }

  async function handleDemote(account) {
    if (!window.confirm(`Demote ${account.name} from Organizer to regular Visitor? They will immediately lose access to /admin.`)) return
    await admin.updateUserRole(account.publicId || account.id, { role: 'user' })
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · TEAM &amp; ACCESS</span>
          <h1>Organizers &amp; Permissions</h1>
          <p>Create event organizers, grant or revoke feature capabilities, and control account status.</p>
        </div>
        <button
          type="button"
          className="admin-primary-button"
          onClick={() => setShowCreate(true)}
        >
          + Add organizer
        </button>
      </div>

      <div className="admin-toolbar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search organizers by name, email, phone, or company"
          />
        </label>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'account' : 'accounts'}
        </span>
      </div>

      {admin.loading && !admin.organizers.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
        <div className="admin-table-wrap">
          <table className="admin-table organizers-table">
            <thead>
              <tr>
                <SortableTh label="ORGANIZER" sortKey="organizer" sortState={sortState} onSort={handleSort} />
                <SortableTh label="ROLE" sortKey="role" sortState={sortState} onSort={handleSort} />
                <SortableTh label="EVENTS" sortKey="events" sortState={sortState} onSort={handleSort} />
                <SortableTh label="CAPABILITIES" sortKey="capabilities" sortState={sortState} onSort={handleSort} />
                <SortableTh label="STATUS" sortKey="status" sortState={sortState} onSort={handleSort} />
                <th className="table-actions-col">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((account) => {
                const isSelf = Number(account.id) === Number(currentUserId)
                const isOrganizer = account.role === 'organizer'
                const chips = isOrganizer ? summarizePermissions(account.permissions) : ['Full platform access']
                const quota = isOrganizer && account.permissions?.maxActiveEvents != null
                  ? `Limit: ${account.permissions.maxActiveEvents}`
                  : null
                const initials = String(account.name || account.email || 'O')
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join('')
                  .toUpperCase() || 'O'
                return (
                  <tr key={account.id}>
                    <td className="organizer-account-cell">
                      <div className="organizer-account-meta">
                        <span className={`organizer-table-avatar is-${account.role}`} aria-hidden="true">
                          {initials}
                        </span>
                        <div className="organizer-account-text">
                          <strong className="table-primary" title={account.name}>
                            {account.name}{isSelf ? ' (You)' : ''}
                          </strong>
                          <span className="table-secondary" title={`${account.publicId ? `${account.publicId} · ` : ''}${account.email}${account.company ? ` · ${account.company}` : ''}`}>
                            {account.publicId ? `${account.publicId} · ` : ''}{account.email}{account.company ? ` · ${account.company}` : ''}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="organizer-role-cell">
                      <span className={`role-pill is-${account.role}`}>
                        {getRoleLabel(account.role)}
                      </span>
                    </td>
                    <td className="organizer-events-cell">
                      <strong className="organizer-event-total">{account.eventCount ?? 0}</strong>
                      <span className="table-secondary">{account.activeEventCount ?? 0} active</span>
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
                        {isOrganizer && (
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => setEditingPermissionsFor(account)}
                            disabled={admin.busy}
                          >
                            Permissions
                          </button>
                        )}
                        {isOrganizer && (
                          <button
                            type="button"
                            className="admin-secondary-button row-edit-button"
                            onClick={() => handleDemote(account)}
                            disabled={admin.busy}
                          >
                            Demote
                          </button>
                        )}
                        {!isSelf ? (
                          <button
                            type="button"
                            className={`admin-secondary-button row-edit-button ${account.isActive ? 'registration-delete-button' : 'trash-restore-button'}`}
                            onClick={() => handleToggleStatus(account)}
                            disabled={admin.busy}
                          >
                            {account.isActive ? 'Suspend' : 'Reactivate'}
                          </button>
                        ) : (
                          <span className="organizer-self-note">Current session</span>
                        )}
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
          <h3>No organizer accounts found</h3>
          <p>Create a new organizer or promote an existing visitor from the Users directory.</p>
        </div>
      )}

      {showCreate && (
        <CreateOrganizerDialog admin={admin} onClose={() => setShowCreate(false)} />
      )}
      {editingPermissionsFor && (
        <PermissionsDialog
          organizer={editingPermissionsFor}
          admin={admin}
          onClose={() => setEditingPermissionsFor(null)}
        />
      )}
    </>
  )
}

export function UsersDirectorySection({ admin, currentUserId }) {
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [sortState, setSortState] = useState(EMPTY_SORT)

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matched = admin.users.filter((account) => {
      if (roleFilter !== 'all' && account.role !== roleFilter) return false
      if (query) {
        const haystack = `${account.publicId || ''} ${account.name} ${account.email} ${account.phone || ''} ${account.city || ''} ${account.company || ''}`.toLowerCase()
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
  }, [admin.users, search, roleFilter, sortState])

  function handleSort(key) {
    setSortState((prev) => nextSortState(prev, key))
  }

  async function handleRoleChange(account, nextRole) {
    const nextLabel = getRoleLabel(nextRole)
    if (!window.confirm(`Change ${account.name} (${account.email}) to ${nextLabel}?`)) return
    await admin.updateUserRole(account.publicId || account.id, { role: nextRole })
  }

  async function handleToggleStatus(account) {
    const verb = account.isActive ? 'suspend' : 'reactivate'
    if (!window.confirm(`Are you sure you want to ${verb} ${account.name} (${account.email})?`)) return
    await admin.updateUserStatus(account.publicId || account.id, !account.isActive)
  }

  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="admin-kicker">SUPER ADMIN · DIRECTORY</span>
          <h1>Users Directory</h1>
          <p>Browse all accounts, promote visitors to Event Organizers, or suspend access.</p>
        </div>
      </div>

      <div className="admin-toolbar scan-filters-bar">
        <label className="admin-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, phone, city, or company"
          />
        </label>
        <div className="scan-filter-controls">
          <select
            className="admin-filter-select"
            aria-label="Filter users by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">All roles</option>
            <option value="user">Visitors</option>
            <option value="gate_staff">Gate Staff</option>
            <option value="organizer">Organizers</option>
            <option value="super_admin">Super Admins</option>
          </select>
        </div>
        <span className="admin-results-count">
          {filtered.length} {filtered.length === 1 ? 'account' : 'accounts'}
        </span>
      </div>

      {admin.loading && !admin.users.length ? (
        <div className="admin-loading"><span /><span /><span /></div>
      ) : filtered.length ? (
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
              {filtered.map((account) => {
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
                    </td>
                    <td>
                      <span className="table-date">
                        {account.role === 'user'
                          ? `${account.registrationCount ?? 0} bookings`
                          : `${account.eventCount ?? 0} events · ${account.registrationCount ?? 0} bookings`}
                      </span>
                    </td>
                    <td><span className="table-date">{formatDate(account.createdAt)}</span></td>
                    <td>
                      <span className={`admin-status ${account.isActive ? 'is-active' : 'is-sold-out'}`}>
                        {account.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="event-table-actions">
                      <div className="table-action-group">
                        {!isSelf && account.role === 'user' && (
                          <>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button trash-restore-button"
                              onClick={() => handleRoleChange(account, 'organizer')}
                              disabled={admin.busy}
                            >
                              Make Organizer
                            </button>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button"
                              onClick={() => handleRoleChange(account, 'gate_staff')}
                              disabled={admin.busy}
                            >
                              Make Gate Staff
                            </button>
                          </>
                        )}
                        {!isSelf && account.role === 'gate_staff' && (
                          <>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button trash-restore-button"
                              onClick={() => handleRoleChange(account, 'organizer')}
                              disabled={admin.busy}
                            >
                              Promote Organizer
                            </button>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button"
                              onClick={() => handleRoleChange(account, 'user')}
                              disabled={admin.busy}
                            >
                              Demote
                            </button>
                          </>
                        )}
                        {!isSelf && account.role === 'organizer' && (
                          <>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button"
                              onClick={() => handleRoleChange(account, 'super_admin')}
                              disabled={admin.busy}
                            >
                              Make Super Admin
                            </button>
                            <button
                              type="button"
                              className="admin-secondary-button row-edit-button"
                              onClick={() => handleRoleChange(account, 'user')}
                              disabled={admin.busy}
                            >
                              Demote
                            </button>
                          </>
                        )}
                        {!isSelf && (
                          <button
                            type="button"
                            className={`admin-secondary-button row-edit-button ${account.isActive ? 'registration-delete-button' : 'trash-restore-button'}`}
                            onClick={() => handleToggleStatus(account)}
                            disabled={admin.busy}
                          >
                            {account.isActive ? 'Suspend' : 'Reactivate'}
                          </button>
                        )}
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
          <h3>No matching users</h3>
          <p>Try adjusting your search or role filter.</p>
        </div>
      )}
    </>
  )
}
