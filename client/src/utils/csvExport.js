function escapeCsvCell(value) {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function downloadCsv(filenamePrefix, headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ]
  const bom = '\uFEFF'
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const today = new Date().toISOString().slice(0, 10)
  link.href = url
  link.download = `${filenamePrefix}-${today}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function downloadScanHistoryCsv(records, { includeOrganizer = false } = {}) {
  const headers = [
    'Scan ID',
    'Booking ID',
    'Scanned At',
    'Result',
    'Failure Reason',
    'Method',
    'Scan #',
    'Attendee Name',
    'Email',
    'Phone',
    'Event',
    'Event ID',
    ...(includeOrganizer ? ['Organizer'] : []),
    'Pass',
    'Visit Date',
    'Time Slot',
    'Quantity',
    'Scanned By',
    'Scanner Role',
  ]

  const rows = records.map((scan) => {
    const slot = scan.slotStartTime
      ? `${String(scan.slotStartTime).slice(0, 5)}-${String(scan.slotEndTime || '').slice(0, 5)}`
      : ''
    return [
      scan.publicId || `#${scan.id}`,
      scan.registrationPublicId || (scan.registrationId ? `#${scan.registrationId}` : ''),
      scan.scannedAt ? new Date(scan.scannedAt).toISOString() : '',
      scan.scanResult || '',
      scan.failureReason || '',
      scan.verificationMethod || 'camera',
      scan.scanNumber ?? 0,
      scan.attendeeName || '',
      scan.email || '',
      scan.phone || '',
      scan.eventName || '',
      scan.eventPublicId || '',
      ...(includeOrganizer ? [scan.organizerName || ''] : []),
      scan.passName || '',
      scan.selectedDate || '',
      slot,
      scan.quantity ?? 0,
      scan.scannedByName || '',
      scan.scannedByRole || '',
    ]
  })

  downloadCsv('gather-scan-history', headers, rows)
}

export function downloadEventsCsv(events, { includeOrganizer = true } = {}) {
  const headers = [
    'Event ID',
    'Event Name',
    ...(includeOrganizer ? ['Organizer', 'Organizer Email'] : []),
    'Location',
    'Start Date',
    'End Date',
    'Published',
    'Booking State',
    'Event Phase',
    'Time Zone',
    'Time Slots Enabled',
    'Dynamic Pricing',
  ]

  const rows = events.map((event) => [
    event.publicId || `#${event.id}`,
    event.name || '',
    ...(includeOrganizer ? [event.organizer?.name || 'Unassigned', event.organizer?.email || ''] : []),
    event.location || '',
    event.startDate ? new Date(event.startDate).toISOString() : '',
    event.endDate ? new Date(event.endDate).toISOString() : '',
    event.isPublished !== false ? 'Yes' : 'Draft',
    event.bookingState || '',
    event.eventPhase || '',
    event.timeZone || 'UTC',
    event.timeSlotsEnabled ? 'Yes' : 'No',
    event.dynamicPricingEnabled ? 'Yes' : 'No',
  ])

  downloadCsv('gather-events', headers, rows)
}

export function downloadRegistrationsCsv(
  registrations,
  { includeOrganizer = true, filenamePrefix = 'gather-registrations' } = {},
) {
  const headers = [
    'Booking ID',
    'Attendee Name',
    'Email',
    'Phone',
    'Event',
    ...(includeOrganizer ? ['Organizer'] : []),
    'Pass',
    'Visit Date',
    'Time Slot',
    'Quantity',
    'Amount (INR)',
    'Status',
    'Check-In Status',
    'Registered At',
  ]

  const rows = registrations.map((reg) => {
    const slot = reg.slotStartTime
      ? `${String(reg.slotStartTime).slice(0, 5)}-${String(reg.slotEndTime || '').slice(0, 5)}`
      : ''
    const checkInLabel = reg.status === 'confirmed'
      ? (reg.isCheckedIn ? 'Checked In' : 'Not Checked In')
      : ''
    return [
      reg.publicId || `#${reg.id}`,
      reg.attendeeName || '',
      reg.email || '',
      reg.phone || '',
      reg.eventNameSnapshot || reg.event?.name || 'Deleted event',
      ...(includeOrganizer ? [reg.organizerName || ''] : []),
      reg.passName || reg.passNameSnapshot || reg.pass?.name || 'Deleted pass',
      reg.selectedDate || '',
      slot,
      reg.quantity ?? 1,
      reg.amount ?? 0,
      reg.status || '',
      checkInLabel,
      reg.createdAt ? new Date(reg.createdAt).toISOString() : '',
    ]
  })

  downloadCsv(filenamePrefix, headers, rows)
}

export function downloadOrganizersCsv(organizers) {
  const headers = [
    'Account ID',
    'Name',
    'Email',
    'Phone',
    'Company',
    'City',
    'Status',
    'Total Events',
    'Active Events',
    'Registrations',
    'Confirmed Revenue (INR)',
    'Gate Staff',
    'Max Active Events Quota',
    'Joined At',
  ]

  const rows = organizers.map((org) => [
    org.publicId || `#${org.id}`,
    org.name || '',
    org.email || '',
    org.phone || '',
    org.company || '',
    org.city || '',
    org.isActive ? 'Active' : 'Suspended',
    org.eventCount ?? 0,
    org.activeEventCount ?? 0,
    org.registrationCount ?? 0,
    org.confirmedRevenue ?? 0,
    org.gateStaffCount ?? 0,
    org.permissions?.maxActiveEvents ?? 'Unlimited',
    org.createdAt ? new Date(org.createdAt).toISOString() : '',
  ])

  downloadCsv('gather-organizers', headers, rows)
}

export function downloadUsersCsv(users) {
  const headers = [
    'Account ID',
    'Name',
    'Email',
    'Phone',
    'Role',
    'Managed By',
    'Company',
    'City',
    'Status',
    'Events',
    'Registrations',
    'Joined At',
  ]

  const rows = users.map((u) => [
    u.publicId || `#${u.id}`,
    u.name || '',
    u.email || '',
    u.phone || '',
    u.role || '',
    u.managerName || '',
    u.company || '',
    u.city || '',
    u.isActive ? 'Active' : 'Suspended',
    u.eventCount ?? 0,
    u.registrationCount ?? 0,
    u.createdAt ? new Date(u.createdAt).toISOString() : '',
  ])

  downloadCsv('gather-users', headers, rows)
}

export function downloadAuditLogsCsv(logs) {
  const headers = [
    'Log ID',
    'Timestamp',
    'Admin Name',
    'Admin Email',
    'Action',
    'Target Type',
    'Target Ref',
    'Target Label',
    'Summary',
  ]

  const rows = logs.map((log) => [
    log.id,
    log.createdAt ? new Date(log.createdAt).toISOString() : '',
    log.actorName || '',
    log.actorEmail || '',
    log.action || '',
    log.targetType || '',
    log.targetPublicId || (log.targetId ? `#${log.targetId}` : ''),
    log.targetLabel || '',
    log.summary || '',
  ])

  downloadCsv('gather-admin-audit-log', headers, rows)
}
