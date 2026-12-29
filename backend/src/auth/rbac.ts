export type UserRole = 'user' | 'gate_staff' | 'organizer' | 'super_admin';

export const ALL_USER_ROLES: readonly UserRole[] = [
  'user',
  'gate_staff',
  'organizer',
  'super_admin',
] as const;

export const STAFF_ROLES: readonly UserRole[] = [
  'gate_staff',
  'organizer',
  'super_admin',
] as const;

export interface OrganizerPermissions {
  canCreateEvents: boolean;
  canPublishEvents: boolean;
  maxActiveEvents: number | null;
  canUseTimeSlots: boolean;
  canUseDynamicPricing: boolean;
  canManageHighlights: boolean;
  canScanQr: boolean;
  canViewScanHistory: boolean;
  canDeleteRecords: boolean;
  canDeleteScanHistory: boolean;
  canPermanentlyDelete: boolean;
  assignedEventIds?: number[] | null;
  suspendedWithOrganizer?: boolean;
}

export type BooleanPermissionKey = Exclude<
  keyof OrganizerPermissions,
  'maxActiveEvents' | 'assignedEventIds' | 'suspendedWithOrganizer'
>;

export const BOOLEAN_PERMISSION_KEYS: readonly BooleanPermissionKey[] = [
  'canCreateEvents',
  'canPublishEvents',
  'canUseTimeSlots',
  'canUseDynamicPricing',
  'canManageHighlights',
  'canScanQr',
  'canViewScanHistory',
  'canDeleteRecords',
  'canDeleteScanHistory',
  'canPermanentlyDelete',
] as const;

export const DEFAULT_ORGANIZER_PERMISSIONS: OrganizerPermissions = {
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
};

export const DEFAULT_GATE_STAFF_PERMISSIONS: OrganizerPermissions = {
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
};

export const FULL_SUPER_ADMIN_PERMISSIONS: OrganizerPermissions = {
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
};

export const PERMISSION_LABELS: Record<BooleanPermissionKey, string> = {
  canCreateEvents: 'create events',
  canPublishEvents: 'publish events',
  canUseTimeSlots: 'use time-slot booking',
  canUseDynamicPricing: 'use dynamic pricing',
  canManageHighlights: 'manage event sponsors and guests',
  canScanQr: 'scan QR codes',
  canViewScanHistory: 'view QR scan history',
  canDeleteRecords: 'delete records',
  canDeleteScanHistory: 'delete QR scan history records',
  canPermanentlyDelete: 'permanently delete records from trash',
};

export interface UserRoleHistory {
  previousRole?: 'organizer' | 'gate_staff' | null;
  previousPermissions?: OrganizerPermissions | null;
  previousManagedByAdminId?: number | null;
  transferredToOrganizerId?: number | null;
  transferredAt?: string | null;
  demotedByAdminId?: number | null;
  demotedAt?: string | null;
  demotedWithOrganizerId?: number | null;
  demotedReason?:
    | 'super_admin_demote'
    | 'organizer_demote'
    | 'organizer_cascade'
    | 'ownership_transfer'
    | null;
}

export interface ActorContext {
  id: number;
  publicId?: string | null;
  email: string;
  role: UserRole;
  isActive?: boolean;
  managedByAdminId?: number | null;
  permissions?: OrganizerPermissions | null;
}

export function normalizeUserRole(value: unknown): UserRole | null {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'user') return 'user';
  if (normalized === 'gate_staff') return 'gate_staff';
  if (normalized === 'organizer') return 'organizer';
  if (normalized === 'super_admin' || normalized === 'admin') return 'super_admin';
  return null;
}

export function isStaffRole(
  role: unknown,
): role is 'gate_staff' | 'organizer' | 'super_admin' {
  const normalized = normalizeUserRole(role);
  return (
    normalized === 'gate_staff' ||
    normalized === 'organizer' ||
    normalized === 'super_admin'
  );
}

export function isGateStaffRole(role: unknown): boolean {
  return normalizeUserRole(role) === 'gate_staff';
}

export function isSuperAdminRole(role: unknown): boolean {
  return normalizeUserRole(role) === 'super_admin';
}

export function normalizeAssignedEventIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const cleaned = [
    ...new Set(
      value
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0),
    ),
  ];
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeOrganizerPermissions(
  input?: Partial<OrganizerPermissions> | null,
): OrganizerPermissions {
  const source = input && typeof input === 'object' ? input : {};
  let maxActiveEvents: number | null = DEFAULT_ORGANIZER_PERMISSIONS.maxActiveEvents;
  if (source.maxActiveEvents === null || source.maxActiveEvents === undefined) {
    maxActiveEvents = null;
  } else {
    const parsed = Number(source.maxActiveEvents);
    maxActiveEvents =
      Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  return {
    canCreateEvents:
      typeof source.canCreateEvents === 'boolean'
        ? source.canCreateEvents
        : DEFAULT_ORGANIZER_PERMISSIONS.canCreateEvents,
    canPublishEvents:
      typeof source.canPublishEvents === 'boolean'
        ? source.canPublishEvents
        : DEFAULT_ORGANIZER_PERMISSIONS.canPublishEvents,
    maxActiveEvents,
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
  };
}

export function normalizeGateStaffPermissions(
  input?: Partial<OrganizerPermissions> | null,
): OrganizerPermissions {
  const source = input && typeof input === 'object' ? input : {};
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
    assignedEventIds: normalizeAssignedEventIds(source.assignedEventIds),
    ...(source.suspendedWithOrganizer === true
      ? { suspendedWithOrganizer: true }
      : {}),
  };
}

export function getEffectivePermissions(
  role: UserRole | string | null | undefined,
  permissions?: Partial<OrganizerPermissions> | null,
): OrganizerPermissions | null {
  const normalized = normalizeUserRole(role);
  if (normalized === 'super_admin') return { ...FULL_SUPER_ADMIN_PERMISSIONS };
  if (normalized === 'organizer') return normalizeOrganizerPermissions(permissions);
  if (normalized === 'gate_staff') return normalizeGateStaffPermissions(permissions);
  return null;
}
