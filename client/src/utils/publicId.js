export const EVENT_ID_PATTERN = '(?:\\d+|EVT-[2-9A-HJ-NP-Z]{6})'
export const REGISTRATION_ID_PATTERN = '(?:\\d+|REG-[2-9A-HJ-NP-Z]{6})'
export const SUPPORT_TICKET_ID_PATTERN = '(?:\\d+|SUP-[2-9A-HJ-NP-Z]{6})'

export const EVENT_ID_REGEX = new RegExp(`^${EVENT_ID_PATTERN}$`, 'i')
export const REGISTRATION_ID_REGEX = new RegExp(`^${REGISTRATION_ID_PATTERN}$`, 'i')
export const SUPPORT_TICKET_ID_REGEX = new RegExp(`^${SUPPORT_TICKET_ID_PATTERN}$`, 'i')

export function getEntityRouteId(entity) {
  if (entity && typeof entity === 'object') {
    return entity.publicId || entity.id || ''
  }
  return entity ?? ''
}

export function formatEntityRef(publicId, numericId, fallbackPrefix = '#') {
  if (publicId) return String(publicId)
  if (numericId != null && numericId !== '') {
    return /^\d+$/.test(String(numericId))
      ? `${fallbackPrefix}${numericId}`
      : String(numericId)
  }
  return '—'
}
