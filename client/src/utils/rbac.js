export const DEFAULT_ORGANIZER_PERMISSIONS = {
  canCreateEvents: true,
  canPublishEvents: true,
  maxActiveEvents: null,
  canUseTimeSlots: true,
  canUseDynamicPricing: true,
  canManageHighlights: true,
  canScanQr: true,
  canViewScanHistory: true,
  canDeleteRecords: true,
  canDeleteScanHistory: false,
  canPermanentlyDelete: false,
}

export const DEFAULT_GATE_STAFF_PERMISSIONS = {
  canCreateEvents: false,
  canPublishEvents: false,
  maxActiveEvents: 0,
  canUseTimeSlots: false,
  canUseDynamicPricing: false,
  canManageHighlights: false,
  canScanQr: true,
  canViewScanHistory: true,
  canDeleteRecords: false,
  canDeleteScanHistory: false,
  canPermanentlyDelete: false,
  assignedEventIds: null,
}

export const FULL_SUPER_ADMIN_PERMISSIONS = {
  canCreateEvents: true,
  canPublishEvents: true,
  maxActiveEvents: null,
  canUseTimeSlots: true,
  canUseDynamicPricing: true,
  canManageHighlights: false,
  canScanQr: false,
  canViewScanHistory: false,
  canDeleteRecords: true,
  canDeleteScanHistory: false,
  canPermanentlyDelete: true,
}

export const PERMISSION_GROUPS = [
  {
    title: 'Event lifecycle',
    items: [
      {
        key: 'canCreateEvents',
        label: 'Create new events',
        hint: 'Allow creating new events in the organizer workspace.',
      },
      {
        key: 'canPublishEvents',
        label: 'Publish events to portal',
        hint: 'When off, organizer can only save events as Draft until Super Admin publishes.',
      },
    ],
  },
  {
    title: 'Entry & check-in tools',
    items: [
      {
        key: 'canScanQr',
        label: 'QR scanner & entry check-in',
        hint: 'Allow scanning visitor QR codes, verifying tokens, and managing gate staff.',
      },
      {
        key: 'canViewScanHistory',
        label: 'QR scan history & analytics',
        hint: 'Allow viewing scan counts, check-in progress, and check-in history logs.',
      },
    ],
  },
  {
    title: 'Advanced event features',
    items: [
      {
        key: 'canUseTimeSlots',
        label: 'Time-slot booking',
        hint: 'Allow enabling and managing per-slot visit schedules.',
      },
      {
        key: 'canUseDynamicPricing',
        label: 'Capacity-based dynamic pricing',
        hint: 'Allow enabling automatic capacity pricing tiers (+5% / +10% / +15%).',
      },
      {
        key: 'canManageHighlights',
        label: 'Sponsors, Chief Guests & Celebrities',
        hint: 'Allow enabling and curating sponsor, chief guest, anchor, and celebrity showcases on events.',
      },
    ],
  },
  {
    title: 'Trash & audit governance',
    items: [
      {
        key: 'canDeleteRecords',
        label: 'Move events, passes & registrations to trash',
        hint: 'Allow soft-deleting events, passes, and registrations.',
      },
      {
        key: 'canDeleteScanHistory',
        label: 'Delete QR scan audit logs',
        hint: 'Off by default to keep entry scan history immutable for compliance.',
      },
      {
        key: 'canPermanentlyDelete',
        label: 'Permanently delete from trash',
        hint: 'Allow irreversible database deletion from Trash.',
      },
    ],
  },
]

export function normalizeClientRole(role, type) {
  const normalized = typeof role === 'string' ? role.trim().toLowerCase() : ''
  if (normalized === 'super_admin' || normalized === 'admin') return 'super_admin'
  if (normalized === 'organizer') return 'organizer'
  if (normalized === 'gate_staff') return 'gate_staff'
  if (normalized === 'user') return 'user'
  if (type === 'ADMIN') return 'super_admin'
  if (type === 'USER') return 'user'
  return ''
}

export function isStaffRole(role) {
  return role === 'gate_staff' || role === 'organizer' || role === 'super_admin'
}

export function isGateStaffRole(role) {
  return role === 'gate_staff'
}

export function isSuperAdminRole(role) {
  return role === 'super_admin'
}

export function getRoleLabel(role) {
  if (role === 'super_admin') return 'Super Admin'
  if (role === 'organizer') return 'Organizer'
  if (role === 'gate_staff') return 'Gate Staff'
  if (role === 'user') return 'Visitor'
  return 'Account'
}

export function getEffectivePermissions(role, permissions) {
  if (role === 'super_admin') return { ...FULL_SUPER_ADMIN_PERMISSIONS }
  if (role === 'gate_staff') {
    const source = permissions && typeof permissions === 'object' ? permissions : {}
    return {
      ...DEFAULT_GATE_STAFF_PERMISSIONS,
      canScanQr:
        typeof source.canScanQr === 'boolean'
          ? source.canScanQr
          : DEFAULT_GATE_STAFF_PERMISSIONS.canScanQr,
      canViewScanHistory:
        typeof source.canViewScanHistory === 'boolean'
          ? source.canViewScanHistory
          : DEFAULT_GATE_STAFF_PERMISSIONS.canViewScanHistory,
      assignedEventIds: Array.isArray(source.assignedEventIds)
        ? source.assignedEventIds
        : null,
    }
  }
  if (role !== 'organizer') return null
  const source = permissions && typeof permissions === 'object' ? permissions : {}
  const parsedQuota =
    source.maxActiveEvents === null || source.maxActiveEvents === undefined || source.maxActiveEvents === ''
      ? null
      : Number(source.maxActiveEvents)
  return {
    canCreateEvents:
      typeof source.canCreateEvents === 'boolean'
        ? source.canCreateEvents
        : DEFAULT_ORGANIZER_PERMISSIONS.canCreateEvents,
    canPublishEvents:
      typeof source.canPublishEvents === 'boolean'
        ? source.canPublishEvents
        : DEFAULT_ORGANIZER_PERMISSIONS.canPublishEvents,
    maxActiveEvents:
      parsedQuota !== null && Number.isInteger(parsedQuota) && parsedQuota >= 0
        ? parsedQuota
        : null,
    canUseTimeSlots:
      typeof source.canUseTimeSlots === 'boolean'
        ? source.canUseTimeSlots
        : DEFAULT_ORGANIZER_PERMISSIONS.canUseTimeSlots,
    canUseDynamicPricing:
      typeof source.canUseDynamicPricing === 'boolean'
        ? source.canUseDynamicPricing
        : DEFAULT_ORGANIZER_PERMISSIONS.canUseDynamicPricing,
    canManageHighlights:
      typeof source.canManageHighlights === 'boolean'
        ? source.canManageHighlights
        : DEFAULT_ORGANIZER_PERMISSIONS.canManageHighlights,
    canScanQr:
      typeof source.canScanQr === 'boolean'
        ? source.canScanQr
        : DEFAULT_ORGANIZER_PERMISSIONS.canScanQr,
    canViewScanHistory:
      typeof source.canViewScanHistory === 'boolean'
        ? source.canViewScanHistory
        : DEFAULT_ORGANIZER_PERMISSIONS.canViewScanHistory,
    canDeleteRecords:
      typeof source.canDeleteRecords === 'boolean'
        ? source.canDeleteRecords
        : DEFAULT_ORGANIZER_PERMISSIONS.canDeleteRecords,
    canDeleteScanHistory:
      typeof source.canDeleteScanHistory === 'boolean'
        ? source.canDeleteScanHistory
        : DEFAULT_ORGANIZER_PERMISSIONS.canDeleteScanHistory,
    canPermanentlyDelete:
      typeof source.canPermanentlyDelete === 'boolean'
        ? source.canPermanentlyDelete
        : DEFAULT_ORGANIZER_PERMISSIONS.canPermanentlyDelete,
  }
}
