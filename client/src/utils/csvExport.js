function escapeCsvCell(value) {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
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

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...records.map((scan) => {
      const slot = scan.slotStartTime
        ? `${String(scan.slotStartTime).slice(0, 5)}-${String(scan.slotEndTime || '').slice(0, 5)}`
        : ''
      const row = [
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
      return row.map(escapeCsvCell).join(',')
    }),
  ]

  const bom = '\uFEFF'
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const today = new Date().toISOString().slice(0, 10)
  link.href = url
  link.download = `gather-scan-history-${today}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
