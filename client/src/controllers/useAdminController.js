import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { adminModel } from '../models/adminModel.js'
import { getBrowserTimeZone } from '../utils/eventTime.js'
import {
  getEffectivePermissions,
  isGateStaffRole,
  isSuperAdminRole,
} from '../utils/rbac.js'
import {
  EVENT_ID_PATTERN,
  getEntityRouteId,
  REGISTRATION_ID_PATTERN,
  SUPPORT_TICKET_ID_PATTERN,
} from '../utils/publicId.js'

const sections = [
  'overview',
  'events',
  'highlights',
  'registrations',
  'trash',
  'scanner',
  'scan-history',
  'gate-staff',
  'support',
  'approvals',
  'organizers',
  'users',
  'audit-logs',
  'settings',
]
const superAdminOnlySections = ['approvals', 'organizers', 'users', 'audit-logs', 'settings']
const gateStaffAllowedSections = ['scanner', 'scan-history', 'support']

const ADMIN_MANAGE_EVENT_REGEX = new RegExp(`^/admin/events/(${EVENT_ID_PATTERN})/manage$`, 'i')
const ADMIN_EVENT_REGISTRATIONS_REGEX = new RegExp(`^/admin/events/(${EVENT_ID_PATTERN})/registrations$`, 'i')
const ADMIN_REGISTRATION_REGEX = new RegExp(`^/admin/registrations/(${REGISTRATION_ID_PATTERN})$`, 'i')
const ADMIN_SUPPORT_TICKET_REGEX = new RegExp(`^/admin/support/(${SUPPORT_TICKET_ID_PATTERN})$`, 'i')

function getAdminRoute(pathname) {
  if (pathname === '/admin/events/new') {
    return { section: 'events', eventId: '', registrationId: '', eventEditorMode: 'new', managedEventId: '', supportTicketId: '' }
  }

  const manageEvent = pathname.match(ADMIN_MANAGE_EVENT_REGEX)
  if (manageEvent) {
    return { section: 'events', eventId: '', registrationId: '', eventEditorMode: 'manage', managedEventId: manageEvent[1], supportTicketId: '' }
  }

  const eventRegistrations = pathname.match(ADMIN_EVENT_REGISTRATIONS_REGEX)
  if (eventRegistrations) {
    return { section: 'registrations', eventId: eventRegistrations[1], registrationId: '', eventEditorMode: '', managedEventId: '', supportTicketId: '' }
  }

  const registration = pathname.match(ADMIN_REGISTRATION_REGEX)
  if (registration) {
    return { section: 'registrations', eventId: '', registrationId: registration[1], eventEditorMode: '', managedEventId: '', supportTicketId: '' }
  }

  const supportTicket = pathname.match(ADMIN_SUPPORT_TICKET_REGEX)
  if (supportTicket) {
    return { section: 'support', eventId: '', registrationId: '', eventEditorMode: '', managedEventId: '', supportTicketId: supportTicket[1] }
  }

  const section = pathname.match(/^\/admin\/(events|highlights|registrations|trash|scanner|scan-history|gate-staff|support|approvals|organizers|users|audit-logs|settings)$/)?.[1] || 'overview'
  return { section, eventId: '', registrationId: '', eventEditorMode: '', managedEventId: '', supportTicketId: '' }
}

export function useAdminController(token, role = 'super_admin', rawPermissions = null) {
  const isSuperAdmin = isSuperAdminRole(role)
  const isGateStaff = isGateStaffRole(role)
  const isOrganizer = !isSuperAdmin && !isGateStaff
  const permissions = getEffectivePermissions(role, rawPermissions)
  const canScanQr = !isSuperAdmin && Boolean(permissions?.canScanQr)
  const canViewScanHistory = !isSuperAdmin && Boolean(permissions?.canViewScanHistory)
  const canCreateEvents = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canCreateEvents))
  const canPublishEvents = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canPublishEvents))
  const canUseTimeSlots = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canUseTimeSlots))
  const canUseDynamicPricing = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canUseDynamicPricing))
  const canEnableHighlights = isOrganizer && Boolean(permissions?.canManageHighlights)
  const canDeleteRecords = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canDeleteRecords))
  const canDeleteScanHistory = !isSuperAdmin && !isGateStaff && Boolean(permissions?.canDeleteScanHistory)
  const canPermanentlyDelete = !isGateStaff && (isSuperAdmin || Boolean(permissions?.canPermanentlyDelete))
  const canManageGateStaff = !isSuperAdmin && !isGateStaff && canScanQr

  const location = useLocation()
  const navigate = useNavigate()
  const route = getAdminRoute(location.pathname)
  const routeInitialized = useRef(false)
  const lastActionErrorRef = useRef('')
  const loadedEventRegsKeyRef = useRef('')
  const { section, registrationId, eventId, eventEditorMode, managedEventId, supportTicketId } = route
  const [summary, setSummary] = useState(null)
  const [events, setEvents] = useState([])
  const [registrations, setRegistrations] = useState([])
  const [deletedEvents, setDeletedEvents] = useState([])
  const [deletedPasses, setDeletedPasses] = useState([])
  const [deletedRegistrations, setDeletedRegistrations] = useState([])
  const [deletedScanHistory, setDeletedScanHistory] = useState([])
  const [platformOverview, setPlatformOverview] = useState(null)
  const [platformSettings, setPlatformSettings] = useState(null)
  const [auditLogs, setAuditLogs] = useState([])
  const [auditLogsMeta, setAuditLogsMeta] = useState({
    page: 1,
    limit: 20,
    total: 0,
    pageCount: 1,
  })
  const [organizers, setOrganizers] = useState([])
  const [users, setUsers] = useState([])
  const [gateStaff, setGateStaff] = useState([])
  const [approvals, setApprovals] = useState({
    summary: {
      pendingDraftsCount: 0,
      pendingQuotaRequestsCount: 0,
      totalPendingApprovals: 0,
      reviewedQuotaRequestsCount: 0,
    },
    draftEvents: [],
    quotaRequests: [],
  })
  const [myQuotaRequests, setMyQuotaRequests] = useState([])
  const [supportTickets, setSupportTickets] = useState([])
  const [supportSummary, setSupportSummary] = useState({
    total: 0,
    open: 0,
    inProgress: 0,
    waitingOnRequester: 0,
    resolved: 0,
    closed: 0,
    urgentOpen: 0,
    unreadCount: 0,
    teamCount: 0,
    needsAttentionCount: 0,
  })
  const [supportContextEvents, setSupportContextEvents] = useState([])
  const [contactInquiries, setContactInquiries] = useState([])
  const [formerGateTeam, setFormerGateTeam] = useState({
    previousOrganizer: null,
    formerGateStaff: [],
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [qrResult, setQrResult] = useState(null)
  const [qrLoading, setQrLoading] = useState(false)
  const [qrError, setQrError] = useState('')
  const [totalScanCount, setTotalScanCount] = useState(null)
  const [scanHistory, setScanHistory] = useState([])
  const [scanHistoryMeta, setScanHistoryMeta] = useState({
    facets: { scanners: [], organizers: [] },
    pagination: { page: 1, limit: 20, total: 0, pageCount: 1 },
  })
  const [checkInProgress, setCheckInProgress] = useState(null)
  const [detailRefreshKey, setDetailRefreshKey] = useState(0)
  const highlightsEnabledEvents = events.filter((item) => Boolean(item.highlightsEnabled))
  const canManageHighlights = isOrganizer && highlightsEnabledEvents.length > 0
  const trashCount = deletedEvents.length
    + deletedPasses.length
    + deletedRegistrations.length
    + (canDeleteScanHistory ? deletedScanHistory.length : 0)
  const canSeeTrash = isSuperAdmin || canDeleteRecords || trashCount > 0
  const maxActiveEvents = isOrganizer
    ? (summary?.maxActiveEvents ?? permissions?.maxActiveEvents ?? null)
    : null
  const nowTimestamp = Date.now()
  const nonEndedEvents = events.filter((item) => {
    const end = Date.parse(item.endDate)
    return !Number.isNaN(end) && end > nowTimestamp
  })
  const activeQuotaUsed = isOrganizer
    ? (summary?.activeQuotaUsed ?? nonEndedEvents.filter((item) => item.isPublished !== false).length)
    : 0
  const draftQuotaUsed = isOrganizer
    ? (summary?.draftQuotaUsed ?? nonEndedEvents.filter((item) => item.isPublished === false).length)
    : 0
  const totalNonEndedQuotaUsed = isOrganizer
    ? (summary?.totalNonEndedQuotaUsed ?? (activeQuotaUsed + draftQuotaUsed))
    : 0
  const extraDraftQuota = isOrganizer && maxActiveEvents !== null ? 1 : null
  const maxTotalNonEndedEvents = isOrganizer && maxActiveEvents !== null ? maxActiveEvents + 1 : null
  const isPublishedQuotaReached = isOrganizer && maxActiveEvents !== null && activeQuotaUsed >= maxActiveEvents
  const canCreateExtraDraft = isOrganizer && maxActiveEvents !== null && totalNonEndedQuotaUsed < maxActiveEvents + 1
  const isQuotaReached = isOrganizer && maxActiveEvents !== null && totalNonEndedQuotaUsed >= maxActiveEvents + 1
  const pendingQuotaRequest = myQuotaRequests.find((item) => item.status === 'pending') || null
  const endedArchivedCount = isOrganizer
    ? (summary?.endedArchivedCount ?? Math.max(0, events.length - nonEndedEvents.length))
    : 0
  const earliestActivePublished = nonEndedEvents
    .filter((item) => item.isPublished !== false)
    .sort((a, b) => (Date.parse(a.endDate) || 0) - (Date.parse(b.endDate) || 0))[0] || null
  const nextQuotaSlotOpensAt = summary?.nextQuotaSlotOpensAt ?? earliestActivePublished?.endDate ?? null
  const nextQuotaSlotEventName = summary?.nextQuotaSlotEventName ?? earliestActivePublished?.name ?? null

  useEffect(() => {
    if (!notice) return undefined
    const timeout = window.setTimeout(() => setNotice(null), 10000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  const loadDeletedRecords = useCallback(async () => {
    const [nextEvents, nextPasses, nextRegistrations, nextScanHistory] = await Promise.all([
      adminModel.getDeletedEvents(token),
      adminModel.getDeletedPasses(token),
      adminModel.getDeletedRegistrations(token),
      canDeleteScanHistory ? adminModel.getDeletedScanHistory(token) : Promise.resolve([]),
    ])
    setDeletedEvents(nextEvents)
    setDeletedPasses(nextPasses)
    setDeletedRegistrations(nextRegistrations)
    setDeletedScanHistory(nextScanHistory)
  }, [token, canDeleteScanHistory])

  const loadScanHistory = useCallback(async (filters = {}) => {
    if (!canViewScanHistory) return null
    const result = await adminModel.getScanHistory(token, {
      timeZone: getBrowserTimeZone(),
      ...filters,
    })
    setScanHistory(Array.isArray(result?.records) ? result.records : [])
    if (result?.summary) {
      setTotalScanCount(result.summary)
    }
    if (result?.facets || result?.pagination) {
      setScanHistoryMeta({
        facets: result?.facets || { scanners: [], organizers: [] },
        pagination: result?.pagination || { page: 1, limit: 20, total: 0, pageCount: 1 },
      })
    }
    return result
  }, [token, canViewScanHistory])

  const fetchScanHistoryExport = useCallback(async (filters = {}) => {
    if (!canViewScanHistory) return []
    const result = await adminModel.getScanHistory(token, {
      timeZone: getBrowserTimeZone(),
      ...filters,
      page: undefined,
      limit: undefined,
    })
    return Array.isArray(result?.records) ? result.records : []
  }, [token, canViewScanHistory])

  const loadCheckInProgress = useCallback(async (filters = {}) => {
    if (!canViewScanHistory) return null
    try {
      const result = await adminModel.getCheckInProgress(token, filters)
      setCheckInProgress(result)
      return result
    } catch {
      return null
    }
  }, [token, canViewScanHistory])

  const scanCount = useCallback(async (eventId, { silent = true } = {}) => {
    if (!token) return null
    if (!silent) setError('')

    try {
      const result = await adminModel.getTotalScanCount(token, getBrowserTimeZone(), eventId)
      setTotalScanCount(result)
      return result
    } catch (requestError) {
      if (!silent) {
        setError(requestError.message || 'Unable to get total scan count')
      }
      return null
    }
  }, [token])

  const loadGateStaff = useCallback(async () => {
    if (!canManageGateStaff) return []
    const [result, former] = await Promise.all([
      adminModel.getGateStaff(token),
      adminModel.getFormerGateTeam(token),
    ])
    setGateStaff(result)
    setFormerGateTeam(former)
    return result
  }, [token, canManageGateStaff])

  const loadPlatformOverview = useCallback(async () => {
    if (!isSuperAdmin) return null
    const result = await adminModel.getPlatformOverview(token)
    setPlatformOverview(result)
    if (result?.settings) {
      setPlatformSettings(result.settings)
    }
    return result
  }, [token, isSuperAdmin])

  const loadPlatformSettings = useCallback(async () => {
    if (!isSuperAdmin) return null
    const result = await adminModel.getPlatformSettings(token)
    setPlatformSettings(result)
    return result
  }, [token, isSuperAdmin])

  const loadAuditLogs = useCallback(async (filters = {}) => {
    if (!isSuperAdmin) return null
    const result = await adminModel.getAuditLogs(token, filters)
    setAuditLogs(Array.isArray(result?.records) ? result.records : [])
    if (result?.pagination) {
      setAuditLogsMeta(result.pagination)
    }
    return result
  }, [token, isSuperAdmin])

  const fetchAuditLogsExport = useCallback(async (filters = {}) => {
    if (!isSuperAdmin) return []
    const result = await adminModel.getAuditLogs(token, {
      ...filters,
      page: 1,
      limit: 100,
    })
    return Array.isArray(result?.records) ? result.records : []
  }, [token, isSuperAdmin])

  const loadOrganizers = useCallback(async () => {
    if (!isSuperAdmin) return []
    const result = await adminModel.getOrganizers(token)
    setOrganizers(result)
    return result
  }, [token, isSuperAdmin])

  const loadUsers = useCallback(async () => {
    if (!isSuperAdmin) return []
    const result = await adminModel.getUsers(token)
    setUsers(result)
    return result
  }, [token, isSuperAdmin])

  const loadApprovals = useCallback(async (filters = {}) => {
    if (!isSuperAdmin) return null
    const result = await adminModel.getApprovals(token, filters)
    if (result) setApprovals(result)
    return result
  }, [token, isSuperAdmin])

  const loadMyQuotaRequests = useCallback(async () => {
    if (!isOrganizer) return []
    const result = await adminModel.getMyQuotaRequests(token)
    setMyQuotaRequests(result)
    return result
  }, [token, isOrganizer])

  const loadSupportSummary = useCallback(async () => {
    if (!token) return null
    const result = await adminModel.getSupportSummary(token)
    if (result) setSupportSummary(result)
    return result
  }, [token])

  const loadSupportContextEvents = useCallback(async () => {
    if (!token) return []
    const result = await adminModel.getSupportContextEvents(token)
    setSupportContextEvents(result)
    return result
  }, [token])

  const loadSupportTickets = useCallback(async (filters = {}) => {
    if (!token) return null
    const result = await adminModel.getSupportTickets(token, filters)
    if (result) {
      setSupportTickets(Array.isArray(result.tickets) ? result.tickets : [])
      if (result.summary) setSupportSummary(result.summary)
    }
    return result
  }, [token])

  const loadContactInquiries = useCallback(async () => {
    if (!token || !isSuperAdmin) return []
    const list = await adminModel.getContactInquiries(token)
    setContactInquiries(list)
    return list
  }, [token, isSuperAdmin])

  useEffect(() => {
    if (isGateStaff) {
      if (!gateStaffAllowedSections.includes(section) || registrationId || eventEditorMode) {
        navigate(canScanQr ? '/admin/scanner' : '/admin/scan-history', { replace: true })
        return
      }
      if (section === 'scanner' && !canScanQr && canViewScanHistory) {
        navigate('/admin/scan-history', { replace: true })
      } else if (section === 'scan-history' && !canViewScanHistory && canScanQr) {
        navigate('/admin/scanner', { replace: true })
      }
      return
    }
    if (!isSuperAdmin && superAdminOnlySections.includes(section)) {
      navigate('/admin', { replace: true })
    } else if (section === 'highlights' && (!isOrganizer || (!loading && !canManageHighlights))) {
      navigate('/admin', { replace: true })
    } else if (section === 'scanner' && !canScanQr) {
      navigate('/admin', { replace: true })
    } else if (section === 'scan-history' && !canViewScanHistory) {
      navigate('/admin', { replace: true })
    } else if (section === 'gate-staff' && !canManageGateStaff) {
      navigate('/admin', { replace: true })
    } else if (section === 'trash' && !loading && !canSeeTrash) {
      navigate('/admin', { replace: true })
    } else if (eventEditorMode === 'new' && (!canCreateEvents || (!loading && isQuotaReached))) {
      navigate('/admin/events', { replace: true })
    }
  }, [isGateStaff, isSuperAdmin, isOrganizer, loading, section, registrationId, eventEditorMode, canScanQr, canViewScanHistory, canManageGateStaff, canManageHighlights, canSeeTrash, canCreateEvents, isQuotaReached, navigate])

  async function refresh() {
    setLoading(true);
    setError('');

    try {
      if (isGateStaff) {
        const [nextEvents, nextSupportSummary] = await Promise.all([
          adminModel.getEvents(token),
          adminModel.getSupportSummary(token),
        ])
        setEvents(nextEvents)
        if (nextSupportSummary) setSupportSummary(nextSupportSummary)
        if (canViewScanHistory) {
          await Promise.all([
            scanCount(),
            loadCheckInProgress(),
          ])
        }
        if (route.section === 'scan-history' && canViewScanHistory) await loadScanHistory()
        if (route.section === 'support') {
          await Promise.all([loadSupportTickets(), loadSupportContextEvents()])
        }
        setDetailRefreshKey((key) => key + 1)
        return
      }

      const [nextSummary, nextEvents, nextRegistrations] =
        await Promise.all([
          adminModel.getSummary(token),
          adminModel.getEvents(token),
          route.eventId
            ? adminModel.getRegistrationsByEvent(route.eventId, token)
            : adminModel.getRegistrations(token),
        ]);

      setSummary(nextSummary);
      setEvents(nextEvents);
      setRegistrations(nextRegistrations);
      await loadDeletedRecords()
      if (canViewScanHistory) {
        await Promise.all([scanCount(), loadCheckInProgress()])
      }
      if (route.section === 'scan-history' && canViewScanHistory) await loadScanHistory()
      if (canManageGateStaff) await loadGateStaff()
      if (isOrganizer) await loadMyQuotaRequests()
      if (isSuperAdmin) {
        await loadPlatformOverview()
      }
      await loadSupportSummary()
      if (route.section === 'support') {
        await Promise.all([
          loadSupportTickets(),
          loadSupportContextEvents(),
          ...(isSuperAdmin ? [loadContactInquiries()] : []),
        ])
      }
      if (route.section === 'approvals' && isSuperAdmin) await loadApprovals()
      if (route.section === 'organizers' && isSuperAdmin) await loadOrganizers()
      if (route.section === 'users' && isSuperAdmin) await loadUsers()
      if (route.section === 'audit-logs' && isSuperAdmin) await loadAuditLogs()
      if (route.section === 'settings' && isSuperAdmin) await loadPlatformSettings()
      setDetailRefreshKey((key) => key + 1)
    } catch (requestError) {
      setError(
        requestError.message || 'Unable to load the admin workspace.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true

    async function loadWorkspace() {
      setLoading(true)
      setError('')

      try {
        if (isGateStaff) {
          const [nextEvents, nextSupportSummary] = await Promise.all([
            adminModel.getEvents(token),
            adminModel.getSupportSummary(token),
          ])
          if (!active) return
          setEvents(nextEvents)
          if (nextSupportSummary) setSupportSummary(nextSupportSummary)
          return
        }

        const [
          nextSummary,
          nextEvents,
          nextRegistrations,
          nextOrganizers,
          nextOverview,
          nextDeletedEvents,
          nextDeletedPasses,
          nextDeletedRegistrations,
          nextDeletedScans,
          nextGateStaff,
          nextFormerTeam,
          nextMyQuotaRequests,
          nextSupportSummary,
        ] = await Promise.all([
          adminModel.getSummary(token),
          adminModel.getEvents(token),
          adminModel.getRegistrations(token),
          isSuperAdmin ? adminModel.getOrganizers(token).catch(() => []) : Promise.resolve([]),
          isSuperAdmin ? adminModel.getPlatformOverview(token).catch(() => null) : Promise.resolve(null),
          adminModel.getDeletedEvents(token).catch(() => []),
          adminModel.getDeletedPasses(token).catch(() => []),
          adminModel.getDeletedRegistrations(token).catch(() => []),
          canDeleteScanHistory ? adminModel.getDeletedScanHistory(token).catch(() => []) : Promise.resolve([]),
          canManageGateStaff ? adminModel.getGateStaff(token).catch(() => []) : Promise.resolve([]),
          canManageGateStaff ? adminModel.getFormerGateTeam(token).catch(() => ({ previousOrganizer: null, formerGateStaff: [] })) : Promise.resolve({ previousOrganizer: null, formerGateStaff: [] }),
          isOrganizer ? adminModel.getMyQuotaRequests(token).catch(() => []) : Promise.resolve([]),
          adminModel.getSupportSummary(token),
        ])

        if (!active) return

        setSummary(nextSummary)
        setEvents(nextEvents)
        setRegistrations(nextRegistrations)
        setDeletedEvents(nextDeletedEvents)
        setDeletedPasses(nextDeletedPasses)
        setDeletedRegistrations(nextDeletedRegistrations)
        setDeletedScanHistory(nextDeletedScans)
        if (nextSupportSummary) setSupportSummary(nextSupportSummary)
        if (canManageGateStaff) {
          setGateStaff(nextGateStaff)
          setFormerGateTeam(nextFormerTeam)
        }
        if (isOrganizer) {
          setMyQuotaRequests(nextMyQuotaRequests)
        }
        if (isSuperAdmin) {
          setOrganizers(nextOrganizers)
          if (nextOverview) {
            setPlatformOverview(nextOverview)
            if (nextOverview.settings) setPlatformSettings(nextOverview.settings)
          }
        }
      } catch (requestError) {
        if (active) {
          setError(
            requestError.message || 'Unable to load the admin workspace.',
          )
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    loadWorkspace()

    return () => {
      active = false
    }
  }, [token, isSuperAdmin, isGateStaff, isOrganizer, canManageGateStaff, canDeleteScanHistory])

  useEffect(() => {
    if (section !== 'registrations' || !eventId || !events.length) return
    const matched = events.find(
      (item) => String(item.id) === String(eventId)
        || String(item.publicId || '').toUpperCase() === String(eventId).toUpperCase(),
    )
    if (matched?.publicId && matched.publicId !== eventId) {
      loadedEventRegsKeyRef.current = matched.publicId
      navigate(`/admin/events/${matched.publicId}/registrations`, {
        replace: true,
        state: { ...(location.state || {}), preserveScroll: true },
      })
    }
  }, [section, eventId, events, navigate, location.state])

  useEffect(() => {
    const nextRoute = getAdminRoute(location.pathname)
    const isInitialRoute = !routeInitialized.current
    routeInitialized.current = true
    if (
      isInitialRoute
      && nextRoute.section !== 'trash'
      && nextRoute.section !== 'scan-history'
      && nextRoute.section !== 'gate-staff'
      && nextRoute.section !== 'scanner'
      && nextRoute.section !== 'support'
      && !superAdminOnlySections.includes(nextRoute.section)
      && !nextRoute.eventId
    ) return
    if (nextRoute.registrationId || nextRoute.eventEditorMode) return
    if (
      nextRoute.section === 'registrations'
      && nextRoute.eventId
      && loadedEventRegsKeyRef.current === nextRoute.eventId
    ) {
      loadedEventRegsKeyRef.current = ''
      return
    }

    let active = true
    async function loadSectionData() {
      setError('')
      setLoading(true)
      try {
        if (nextRoute.section === 'trash' && !isGateStaff) {
          await loadDeletedRecords()
        } else if (nextRoute.section === 'scan-history' && canViewScanHistory) {
          await Promise.all([
            loadScanHistory(),
            loadCheckInProgress(),
          ])
        } else if (nextRoute.section === 'scanner') {
          // AdminQrScanner loads scoped scanCount & checkInProgress directly once per lockedEventId
        } else if (nextRoute.section === 'gate-staff' && canManageGateStaff) {
          await loadGateStaff()
        } else if (nextRoute.section === 'support') {
          await Promise.all([
            loadSupportTickets(),
            loadSupportContextEvents(),
            ...(isSuperAdmin ? [loadContactInquiries()] : []),
          ])
        } else if (nextRoute.section === 'overview' && isSuperAdmin) {
          await loadPlatformOverview()
        } else if (nextRoute.section === 'approvals' && isSuperAdmin) {
          await Promise.all([loadApprovals(), loadOrganizers()])
        } else if (nextRoute.section === 'organizers' && isSuperAdmin) {
          await loadOrganizers()
        } else if (nextRoute.section === 'users' && isSuperAdmin) {
          await loadUsers()
        } else if (nextRoute.section === 'audit-logs' && isSuperAdmin) {
          await loadAuditLogs()
        } else if (nextRoute.section === 'settings' && isSuperAdmin) {
          await Promise.all([loadPlatformSettings(), loadPlatformOverview()])
        } else if (nextRoute.section === 'registrations' && !isGateStaff) {
          const nextRegistrations = nextRoute.eventId
            ? await adminModel.getRegistrationsByEvent(nextRoute.eventId, token)
            : await adminModel.getRegistrations(token)
          if (active) setRegistrations(nextRegistrations)
        }
      } catch (requestError) {
        if (active) setError(requestError.message || 'Unable to load admin data.')
      } finally {
        if (active) setLoading(false)
      }
    }

    void loadSectionData()
    return () => { active = false }
  }, [location.pathname, token, isSuperAdmin, isGateStaff, canViewScanHistory, canManageGateStaff, loadDeletedRecords, loadScanHistory, loadCheckInProgress, loadGateStaff, loadSupportTickets, loadSupportContextEvents, loadContactInquiries, loadPlatformOverview, loadPlatformSettings, loadAuditLogs, loadApprovals, loadOrganizers, loadUsers])

  async function selectSection(nextSection) {
    if (!sections.includes(nextSection)) return;

    const targetPath = nextSection === 'overview' ? '/admin' : `/admin/${nextSection}`
    if (location.pathname === targetPath) {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
      return
    }
    navigate(targetPath)
  }

  function viewRegistration(registrationOrId) {
    const targetId = getEntityRouteId(registrationOrId)
    if (!targetId) return
    navigate(`/admin/registrations/${targetId}`, { state: { from: location.pathname } })
  }

  function backToRegistrations() {
    const previousPath = location.state?.from
    if (
      previousPath === '/admin/scan-history'
      || (previousPath && ADMIN_EVENT_REGISTRATIONS_REGEX.test(previousPath))
    ) {
      navigate(previousPath)
      return
    }
    navigate('/admin/registrations')
  }

  const getRegistration = useCallback((id) => adminModel.getRegistration(id, token), [token]);

  async function viewEventRegistrations(event) {
    const targetId = getEntityRouteId(event)
    if (!targetId) return

    navigate(`/admin/events/${targetId}/registrations`)
  }

  function openNewEvent() {
    navigate('/admin/events/new', { state: { from: location.pathname } })
  }

  function openSupportTicket(ticketOrId) {
    const targetId = getEntityRouteId(ticketOrId)
    if (!targetId) return
    navigate(`/admin/support/${targetId}`)
  }

  function backToSupport() {
    navigate('/admin/support')
  }

  const getSupportTicket = useCallback(
    async (id) => {
      const detail = await adminModel.getSupportTicket(id, token)
      void loadSupportSummary()
      return detail
    },
    [token, loadSupportSummary],
  )

  async function createSupportTicket(payload, attachmentFile) {
    setBusy(true)
    try {
      const created = await adminModel.createSupportTicket(payload, attachmentFile, token)
      setNotice({
        type: 'success',
        message: `Support ticket ${created?.publicId || ''} submitted.`,
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return created
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to submit support ticket.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function replySupportTicket(id, payload, attachmentFile) {
    setBusy(true)
    try {
      const updated = await adminModel.replySupportTicket(id, payload, attachmentFile, token)
      setNotice({
        type: 'success',
        message: payload.isInternal ? 'Internal note added.' : 'Reply sent.',
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return updated
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to send message.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function updateSupportTicket(id, payload) {
    setBusy(true)
    try {
      const updated = await adminModel.updateSupportTicket(id, payload, token)
      setNotice({
        type: 'success',
        message: `Ticket ${updated?.publicId || ''} updated.`,
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return updated
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to update support ticket.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function deleteSupportTicket(id) {
    setBusy(true)
    try {
      const result = await adminModel.deleteSupportTicket(id, token)
      setNotice({
        type: 'success',
        message: `Ticket ${result?.publicId || ''} permanently deleted.`,
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return result
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to delete support ticket.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function bulkDeleteSupportTickets(ids) {
    setBusy(true)
    try {
      const result = await adminModel.bulkDeleteSupportTickets(ids, token)
      setNotice({
        type: 'success',
        message: `Deleted ${result?.deletedCount ?? ids.length} support ticket${(result?.deletedCount ?? ids.length) === 1 ? '' : 's'}.`,
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return result
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to bulk delete tickets.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function purgeClosedSupportTickets(olderThanDays) {
    setBusy(true)
    try {
      const result = await adminModel.purgeClosedSupportTickets(olderThanDays, token)
      setNotice({
        type: 'success',
        message: result?.deletedCount
          ? `Purged ${result.deletedCount} closed support ticket${result.deletedCount === 1 ? '' : 's'}.`
          : 'No matching closed support tickets to purge.',
      })
      await Promise.all([loadSupportTickets(), loadSupportSummary()])
      return result
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to purge closed tickets.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function updateContactInquiryStatus(idOrPublicId, status) {
    setBusy(true)
    try {
      const updated = await adminModel.updateContactInquiryStatus(idOrPublicId, status, token)
      setContactInquiries((prev) =>
        prev.map((item) =>
          item.publicId === idOrPublicId || String(item.id) === String(idOrPublicId)
            ? { ...item, status: updated?.status || status, updatedAt: updated?.updatedAt || new Date().toISOString() }
            : item,
        ),
      )
      setNotice({
        type: 'success',
        message: `Inquiry status updated to ${status.replace('_', ' ')}.`,
      })
      return updated
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to update inquiry status.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  async function deleteContactInquiry(idOrPublicId) {
    setBusy(true)
    try {
      await adminModel.deleteContactInquiry(idOrPublicId, token)
      setContactInquiries((prev) =>
        prev.filter((item) => item.publicId !== idOrPublicId && String(item.id) !== String(idOrPublicId)),
      )
      setNotice({
        type: 'success',
        message: 'Visitor inquiry deleted permanently.',
      })
      return true
    } catch (requestError) {
      setNotice({
        type: 'error',
        message: requestError.message || 'Unable to delete visitor inquiry.',
      })
      throw requestError
    } finally {
      setBusy(false)
    }
  }

  function openManageEvent(event) {
    const targetId = getEntityRouteId(event)
    if (!targetId) return
    navigate(`/admin/events/${targetId}/manage`, { state: { from: location.pathname } })
  }

  const canonicalizeManagedEvent = useCallback((publicId) => {
    if (!publicId || publicId === managedEventId) return
    navigate(`/admin/events/${publicId}/manage`, {
      replace: true,
      state: { ...(location.state || {}), preserveScroll: true },
    })
  }, [managedEventId, navigate, location.state])

  const canonicalizeRegistration = useCallback((publicId) => {
    if (!publicId || publicId === registrationId) return
    navigate(`/admin/registrations/${publicId}`, {
      replace: true,
      state: { ...(location.state || {}), preserveScroll: true },
    })
  }, [registrationId, navigate, location.state])

  function backToEvents() {
    if (location.state?.from === '/admin') {
      navigate('/admin')
      return
    }
    navigate('/admin/events')
  }

  async function quickUpdateEventBooking(id, patch, message) {
    return runAction(
      () => adminModel.updateEvent(id, patch, token),
      message || 'Event booking state updated.',
    )
  }


  async function runAction(action, message, refreshAfter = true) {
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    try {
      const result = await action()
      if (refreshAfter) await refresh()
      setNotice({ type: 'success', message })
      return result
    } catch (actionError) {
      const errorMessage = actionError.message || 'The requested change could not be saved.'
      lastActionErrorRef.current = errorMessage
      setError(errorMessage)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function saveEvent(id, details) {
    return runAction(
      () => id ? adminModel.updateEvent(id, details, token) : adminModel.createEvent(details, token),
      id ? 'Event changes saved.' : 'Event created.',
    )
  }

  async function duplicateEvent(id) {
    return runAction(
      () => adminModel.duplicateEvent(id, token),
      'Event duplicated as a Draft. Update dates and publish when ready.',
    )
  }

  async function uploadEventImages(eventId, files, { silentRefresh = false } = {}) {
    const label = files.cardImage && files.bannerImage
      ? 'Event images uploaded.'
      : files.bannerImage
        ? 'Detail banner image uploaded.'
        : 'Card image uploaded.'
    return runAction(
      () => adminModel.uploadEventImages(eventId, files, token),
      label,
      !silentRefresh,
    )
  }

  async function removeEventImage(eventId, slot) {
    return runAction(
      () => adminModel.removeEventImage(eventId, slot, token),
      slot === 'banner' ? 'Detail banner image removed.' : 'Card image removed.',
    )
  }

  async function runBulkAction(items, runItem, { singular, plural, verb, actionLabel = 'Deleted', failureFallback = 'The selected items could not be updated.' }) {
    if (!Array.isArray(items) || items.length === 0) {
      return { succeededIds: [], deletedIds: [], failedCount: 0, errorMessage: '' }
    }

    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''

    const succeededIds = []
    let failedCount = 0
    let lastError = ''

    try {
      for (const item of items) {
        try {
          await runItem(item)
          succeededIds.push(typeof item === 'object' && item !== null ? item.id : item)
        } catch (itemError) {
          failedCount += 1
          lastError = itemError.message || 'The requested change could not be saved.'
        }
      }

      if (succeededIds.length > 0) {
        await refresh()
      }

      if (failedCount === 0) {
        const label = succeededIds.length === 1 ? singular : plural
        setNotice({ type: 'success', message: `${succeededIds.length} ${label} ${verb}.` })
      } else {
        const summaryError = succeededIds.length > 0
          ? `${actionLabel} ${succeededIds.length} of ${items.length}; ${failedCount} failed${lastError ? `: ${lastError}` : '.'}`
          : (lastError || failureFallback)
        lastActionErrorRef.current = summaryError
        setError(summaryError)
        if (succeededIds.length > 0) {
          const label = succeededIds.length === 1 ? singular : plural
          setNotice({ type: 'success', message: `${succeededIds.length} ${label} ${verb}.` })
        }
      }

      return { succeededIds, deletedIds: succeededIds, failedCount, errorMessage: lastError }
    } finally {
      setBusy(false)
    }
  }

  async function removeEvent(id) {
    return runAction(() => adminModel.deleteEvent(id, token), 'Event deleted.')
  }

  async function removeEvents(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.deleteEvent(id, token),
      {
        singular: 'event',
        plural: 'events',
        verb: 'moved to trash',
        actionLabel: 'Moved',
        failureFallback: 'The selected events could not be moved to trash.',
      },
    )
  }

  async function restoreEvent(id) {
    return (await runAction(() => adminModel.restoreEvent(id, token), 'Event restored.')) !== false
  }

  async function restoreEvents(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.restoreEvent(id, token),
      {
        singular: 'event',
        plural: 'events',
        verb: 'restored',
        actionLabel: 'Restored',
        failureFallback: 'The selected events could not be restored.',
      },
    )
  }

  async function permanentlyDeleteEvent(id) {
    return (await runAction(() => adminModel.permanentlyDeleteEvent(id, token), 'Event permanently deleted.')) !== false
  }

  async function permanentlyDeleteEvents(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.permanentlyDeleteEvent(id, token),
      { singular: 'event', plural: 'events', verb: 'permanently deleted', actionLabel: 'Deleted', failureFallback: 'The selected events could not be deleted.' },
    )
  }

  async function savePass(eventId, passId, details) {
    return runAction(
      () => passId
        ? adminModel.updatePass(eventId, passId, details, token)
        : adminModel.createPass(eventId, details, token),
      passId ? 'Pass changes saved.' : 'Pass created.',
    )
  }

  async function saveTimeSlot(eventId, details) {
    return runAction(
      () => adminModel.createTimeSlot(eventId, details, token),
      'Time slot created.',
      false,
    )
  }

  async function saveEventSetupBatch(eventId, { passes = [], timeSlots = [], timeZone } = {}) {
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    let createdPasses = 0
    let createdSlots = 0
    const failedItems = []
    try {
      for (const pass of passes) {
        try {
          await adminModel.createPass(eventId, {
            name: pass.name,
            description: pass.description,
            price: Number(pass.price),
            totalSlots: Number(pass.totalSlots),
          }, token)
          createdPasses += 1
        } catch {
          failedItems.push(`pass “${pass.name}”`)
        }
      }
      for (const slot of timeSlots) {
        try {
          await adminModel.createTimeSlot(eventId, {
            slotDate: slot.slotDate,
            startTime: slot.startTime,
            endTime: slot.endTime,
            timeZone,
          }, token)
          createdSlots += 1
        } catch {
          failedItems.push(`slot ${slot.slotDate} ${slot.startTime}–${slot.endTime}`)
        }
      }
      await refresh()
      if (createdPasses > 0 || createdSlots > 0) {
        const parts = []
        if (createdPasses > 0) parts.push(`${createdPasses} ${createdPasses === 1 ? 'pass' : 'passes'}`)
        if (createdSlots > 0) parts.push(`${createdSlots} time ${createdSlots === 1 ? 'slot' : 'slots'}`)
        setNotice({
          type: failedItems.length > 0 ? 'warning' : 'success',
          message: `Event created with ${parts.join(' and ')}.`,
        })
      }
      return { createdPasses, createdSlots, failedItems }
    } finally {
      setBusy(false)
    }
  }

  async function bulkCreateTimeSlots(eventId, details) {
    const result = await runAction(
      () => adminModel.bulkCreateTimeSlots(eventId, details, token),
      'Time slots generated.',
      false,
    )
    if (result && typeof result.createdCount === 'number') {
      const reasons = result.skippedReasons || {}
      const detailParts = []
      if (reasons.overlap > 0) detailParts.push(`${reasons.overlap} overlapping`)
      if (reasons.outsideEventHours > 0) detailParts.push(`${reasons.outsideEventHours} outside hours`)
      if (reasons.inPast > 0) detailParts.push(`${reasons.inPast} in past`)
      const skippedText = result.skippedCount > 0
        ? ` (${result.skippedCount} skipped${detailParts.length ? `: ${detailParts.join(', ')}` : ''})`
        : ''
      setNotice({
        type: 'success',
        message: `Generated ${result.createdCount} time slot${result.createdCount === 1 ? '' : 's'}${skippedText}.`,
      })
    }
    return result
  }

  async function updateTimeSlot(eventId, slotId, details) {
    return runAction(
      () => adminModel.updateTimeSlot(eventId, slotId, details, token),
      details.isActive === false ? 'Time slot disabled.' : 'Time slot updated.',
      false,
    )
  }

  async function removeTimeSlot(eventId, slotId) {
    return runAction(
      () => adminModel.deleteTimeSlot(eventId, slotId, token),
      'Time slot removed.',
      false,
    )
  }

  async function updateTimeSlotsBulk(eventId, slotIds, isActive) {
    if (!Array.isArray(slotIds) || slotIds.length === 0) {
      return { succeededIds: [], failedCount: 0, errorMessage: '' }
    }
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    const succeededIds = []
    let failedCount = 0
    let lastError = ''
    try {
      for (const slotId of slotIds) {
        try {
          await adminModel.updateTimeSlot(eventId, slotId, { isActive }, token)
          succeededIds.push(slotId)
        } catch (itemError) {
          failedCount += 1
          lastError = itemError.message || 'Unable to update time slot.'
        }
      }
      const verb = isActive ? 'enabled' : 'disabled'
      const actionLabel = isActive ? 'Enabled' : 'Disabled'
      if (failedCount === 0) {
        setNotice({
          type: 'success',
          message: `${succeededIds.length} time ${succeededIds.length === 1 ? 'slot' : 'slots'} ${verb}.`,
        })
      } else {
        const summaryError = succeededIds.length > 0
          ? `${actionLabel} ${succeededIds.length} of ${slotIds.length} slots; ${failedCount} failed${lastError ? `: ${lastError}` : '.'}`
          : (lastError || 'Selected time slots could not be updated.')
        lastActionErrorRef.current = summaryError
        setError(summaryError)
      }
      return { succeededIds, failedCount, errorMessage: lastError }
    } finally {
      setBusy(false)
    }
  }

  async function removeTimeSlotsBulk(eventId, slotIds) {
    if (!Array.isArray(slotIds) || slotIds.length === 0) {
      return { succeededIds: [], failedCount: 0, errorMessage: '' }
    }
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    const succeededIds = []
    let failedCount = 0
    let lastError = ''
    try {
      for (const slotId of slotIds) {
        try {
          await adminModel.deleteTimeSlot(eventId, slotId, token)
          succeededIds.push(slotId)
        } catch (itemError) {
          failedCount += 1
          lastError = itemError.message || 'Unable to remove time slot.'
        }
      }
      if (failedCount === 0) {
        setNotice({
          type: 'success',
          message: `${succeededIds.length} time ${succeededIds.length === 1 ? 'slot' : 'slots'} removed.`,
        })
      } else {
        const summaryError = succeededIds.length > 0
          ? `Removed ${succeededIds.length} of ${slotIds.length} slots; ${failedCount} failed${lastError ? `: ${lastError}` : '.'}`
          : (lastError || 'Selected time slots could not be removed.')
        lastActionErrorRef.current = summaryError
        setError(summaryError)
      }
      return { succeededIds, failedCount, errorMessage: lastError }
    } finally {
      setBusy(false)
    }
  }

  async function removePass(eventId, passId) {
    return runAction(() => adminModel.deletePass(eventId, passId, token), 'Pass deleted.')
  }

  async function restorePass(eventId, passId) {
    return (await runAction(() => adminModel.restorePass(eventId, passId, token), 'Pass restored.')) !== false
  }

  async function restorePasses(passes) {
    return runBulkAction(
      passes,
      (pass) => adminModel.restorePass(pass.eventId ?? 0, pass.id, token),
      {
        singular: 'pass',
        plural: 'passes',
        verb: 'restored',
        actionLabel: 'Restored',
        failureFallback: 'The selected passes could not be restored.',
      },
    )
  }

  async function permanentlyDeletePass(eventId, passId) {
    return (await runAction(() => adminModel.permanentlyDeletePass(eventId, passId, token), 'Pass permanently deleted.')) !== false
  }

  async function permanentlyDeletePasses(passes) {
    return runBulkAction(
      passes,
      (pass) => adminModel.permanentlyDeletePass(pass.eventId ?? 0, pass.id, token),
      { singular: 'pass', plural: 'passes', verb: 'permanently deleted', actionLabel: 'Deleted', failureFallback: 'The selected passes could not be deleted.' },
    )
  }

  async function removeRegistration(id) {
    return (await runAction(() => adminModel.deleteRegistration(id, token), 'Registration deleted.')) !== false
  }

  async function removeRegistrations(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.deleteRegistration(id, token),
      { singular: 'registration', plural: 'registrations', verb: 'moved to trash', actionLabel: 'Moved', failureFallback: 'The selected registrations could not be deleted.' },
    )
  }

  async function restoreRegistration(id) {
    return (await runAction(() => adminModel.restoreRegistration(id, token), 'Registration restored.')) !== false
  }

  async function restoreRegistrations(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.restoreRegistration(id, token),
      {
        singular: 'registration',
        plural: 'registrations',
        verb: 'restored',
        actionLabel: 'Restored',
        failureFallback: 'The selected registrations could not be restored.',
      },
    )
  }

  async function permanentlyDeleteRegistration(id) {
    return (await runAction(() => adminModel.permanentlyDeleteRegistration(id, token), 'Registration permanently deleted.')) !== false
  }

  async function permanentlyDeleteRegistrations(ids) {
    return runBulkAction(
      ids,
      (id) => adminModel.permanentlyDeleteRegistration(id, token),
      { singular: 'registration', plural: 'registrations', verb: 'permanently deleted', actionLabel: 'Deleted', failureFallback: 'The selected registrations could not be deleted.' },
    )
  }

  const getEvent = useCallback((id) => adminModel.getEvent(id, token), [token])

  async function verifyQr(qrToken, options = {}) {
    if (!qrToken || !String(qrToken).trim()) {
      setQrError('QR token or booking ID is missing.')
      return null
    }

    setQrLoading(true)
    setQrError('')
    setQrResult(null)

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), 15000)
      : null

    try {
      const result = await adminModel.verifyQr(
        String(qrToken).trim(),
        token,
        {
          ...options,
          ...(controller ? { signal: controller.signal } : {}),
        },
      )

      setQrResult(result)
      setQrLoading(false)

      // Refresh counts & progress in the background when a check-in or rejection was recorded
      if (canViewScanHistory && !result?.requiresCountSelection) {
        void Promise.allSettled([
          scanCount(options.expectedEventId, { silent: true }),
          loadCheckInProgress(options.expectedEventId ? { eventId: options.expectedEventId } : {}),
        ])
      }

      return result
    } catch (requestError) {
      const isTimeout = requestError?.name === 'AbortError'
      setQrError(
        isTimeout
          ? 'Verification timed out. Check your internet connection and try again.'
          : requestError.message || 'Unable to verify the QR code.',
      )
      setQrLoading(false)
      if (canViewScanHistory) {
        void scanCount(options.expectedEventId, { silent: true })
      }

      return null
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId)
    }
  }

  async function undoQrCheckIn(scanId, { expectedEventId } = {}) {
    if (!scanId) return null
    setQrLoading(true)
    setQrError('')
    try {
      const result = await adminModel.undoQrCheckIn(scanId, token)
      setQrResult((prev) => (prev ? {
        ...prev,
        valid: false,
        partial: false,
        undone: true,
        admittedCount: 0,
        checkedInCount: result.checkedInCount,
        remainingCount: result.remainingCount,
        message: `Undid +${result.undoneCount} check-in — now ${result.checkedInCount} of ${result.quantity} entered (${result.remainingCount} remaining).`,
      } : null))
      setNotice({
        type: 'success',
        message: `Undid +${result.undoneCount} check-in (${result.checkedInCount}/${result.quantity} entered).`,
      })
      if (canViewScanHistory) {
        void Promise.allSettled([
          scanCount(expectedEventId, { silent: true }),
          loadCheckInProgress(expectedEventId ? { eventId: expectedEventId } : {}),
        ])
      }
      return result
    } catch (requestError) {
      setQrError(requestError.message || 'Unable to undo this check-in.')
      return null
    } finally {
      setQrLoading(false)
    }
  }

  async function removeScanRecord(scanId) {
    return (await runAction(
      () => adminModel.deleteScanHistoryRecord(scanId, token),
      'Scan record moved to trash.',
    )) !== false
  }

  async function removeScanRecords(scanIds) {
    return runBulkAction(
      scanIds,
      (scanId) => adminModel.deleteScanHistoryRecord(scanId, token),
      {
        singular: 'scan record',
        plural: 'scan records',
        verb: 'moved to trash',
        actionLabel: 'Moved',
        failureFallback: 'The selected scan records could not be moved to trash.',
      },
    )
  }

  async function restoreScanRecord(scanId) {
    return (await runAction(
      () => adminModel.restoreScanHistoryRecord(scanId, token),
      'Scan record restored.',
    )) !== false
  }

  async function restoreScanRecords(scanIds) {
    return runBulkAction(
      scanIds,
      (scanId) => adminModel.restoreScanHistoryRecord(scanId, token),
      {
        singular: 'scan record',
        plural: 'scan records',
        verb: 'restored',
        actionLabel: 'Restored',
        failureFallback: 'The selected scan records could not be restored.',
      },
    )
  }

  async function permanentlyDeleteScanRecord(scanId) {
    return (await runAction(
      () => adminModel.permanentlyDeleteScanHistoryRecord(scanId, token),
      'Scan record permanently deleted.',
    )) !== false
  }

  async function permanentlyDeleteScanRecords(scanIds) {
    return runBulkAction(
      scanIds,
      (scanId) => adminModel.permanentlyDeleteScanHistoryRecord(scanId, token),
      {
        singular: 'scan record',
        plural: 'scan records',
        verb: 'permanently deleted',
        actionLabel: 'Deleted',
        failureFallback: 'The selected scan records could not be deleted.',
      },
    )
  }

  async function reassignEventOrganizer(targetEventId, organizerId) {
    return runAction(
      () => adminModel.reassignEventOrganizer(targetEventId, organizerId, token),
      'Event organizer reassigned.',
    )
  }

  async function createOrganizer(details) {
    const created = await runAction(
      () => adminModel.createOrganizer(details, token),
      'Organizer account created.',
    )
    if (created) {
      await Promise.all([loadOrganizers(), loadUsers(), loadPlatformOverview()])
    }
    return created
  }

  async function updateOrganizerProfile(organizerId, details) {
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    try {
      const updated = await adminModel.updateOrganizerProfile(organizerId, details, token)
      await Promise.all([loadOrganizers(), loadUsers(), loadPlatformOverview()])
      setNotice({ type: 'success', message: 'Organizer profile updated.' })
      return { ok: true, data: updated }
    } catch (actionError) {
      const message = actionError.message || 'Unable to update organizer profile.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function updateOrganizerPermissions(organizerId, nextPermissions) {
    const updated = await runAction(
      () => adminModel.updateOrganizerPermissions(organizerId, nextPermissions, token),
      'Organizer permissions updated.',
    )
    if (updated) {
      await Promise.all([loadOrganizers(), loadUsers(), loadPlatformOverview()])
    }
    return updated
  }

  async function updateUserRole(targetUserId, payload, { silentError = false } = {}) {
    setBusy(true)
    if (!silentError) setError('')
    lastActionErrorRef.current = ''
    try {
      const updated = await adminModel.updateUserRole(targetUserId, payload, token)
      await Promise.all([loadUsers(), loadOrganizers(), loadPlatformOverview()])
      const cascaded = Number(updated?.cascadedGateStaffCount || 0)
      const restoredStaff = Number(updated?.restoredGateStaffCount || 0)
      const restoredPerms = Boolean(updated?.restoredPreviousPermissions)
      let message = 'Account role updated.'
      if (cascaded > 0) {
        message = `Account role updated (${cascaded} managed gate staff also demoted to Visitor${cascaded === 1 ? '' : 's'}).`
      } else if (restoredStaff > 0 || restoredPerms) {
        const parts = []
        if (restoredPerms) parts.push('previous permissions restored')
        if (restoredStaff > 0) {
          parts.push(`${restoredStaff} former gate staff restored`)
        }
        message = `Organizer restored (${parts.join(', ')}).`
      }
      setNotice({
        type: 'success',
        message,
      })
      return { ok: true, data: updated }
    } catch (actionError) {
      const message = actionError.message || 'Unable to update account role.'
      lastActionErrorRef.current = message
      if (!silentError) setError(message)
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function updateUserStatus(targetUserId, isActive, passwordOrOptions, { silentError = false } = {}) {
    setBusy(true)
    if (!silentError) setError('')
    lastActionErrorRef.current = ''
    try {
      const updated = await adminModel.updateUserStatus(targetUserId, isActive, token, passwordOrOptions)
      await Promise.all([loadUsers(), loadOrganizers(), loadPlatformOverview()])
      const cascaded = Number(updated?.cascadedGateStaffCount || 0)
      const baseVerb = isActive ? 'Account reactivated' : 'Account suspended'
      const cascadeSuffix = cascaded > 0
        ? ` (${cascaded} managed gate staff also ${isActive ? 'reactivated' : 'suspended'}).`
        : '.'
      setNotice({ type: 'success', message: `${baseVerb}${cascadeSuffix}` })
      return { ok: true, data: updated }
    } catch (actionError) {
      const message = actionError.message || 'Unable to update account status.'
      lastActionErrorRef.current = message
      if (!silentError) setError(message)
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function resetUserPassword(targetUserId, payload) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const result = await adminModel.resetUserPassword(targetUserId, payload, token)
      await loadPlatformOverview()
      setNotice({ type: 'success', message: 'Account password reset successfully.' })
      return { ok: true, data: result }
    } catch (actionError) {
      const message = actionError.message || 'Unable to reset password.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function updatePlatformSettings(payload, { silentError = false } = {}) {
    setBusy(true)
    if (!silentError) setError('')
    lastActionErrorRef.current = ''
    try {
      const updated = await adminModel.updatePlatformSettings(payload, token)
      setPlatformSettings(updated)
      await loadPlatformOverview()
      setNotice({
        type: 'success',
        message: payload?.resetOnboardingDefaults
          ? 'Onboarding defaults reset to recommended template and saved.'
          : 'Platform settings saved.',
      })
      return { ok: true, data: updated }
    } catch (actionError) {
      const message = actionError.message || 'Unable to save platform settings.'
      lastActionErrorRef.current = message
      if (!silentError) setError(message)
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function sendPlatformTestEmail(to) {
    setBusy(true)
    setError('')
    try {
      const result = await adminModel.sendPlatformTestEmail(to, token)
      setNotice({
        type: result?.sent ? 'success' : 'info',
        message: result?.message || 'Test email processed.',
      })
      return { ok: true, data: result }
    } catch (actionError) {
      const message = actionError.message || 'Unable to send test email.'
      setError(message)
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function deleteAuditLog(id) {
    const deleted = await runAction(
      () => adminModel.deleteAuditLog(id, token),
      'Audit log entry deleted.',
      false,
    )
    if (deleted) {
      await loadPlatformOverview()
    }
    return deleted
  }

  async function bulkDeleteAuditLogs(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return false
    const result = await runAction(
      () => adminModel.bulkDeleteAuditLogs(ids, token),
      `${ids.length} audit log ${ids.length === 1 ? 'entry' : 'entries'} deleted.`,
      false,
    )
    if (result) {
      await loadPlatformOverview()
    }
    return result
  }

  async function purgeAuditLogs(payload) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const result = await adminModel.purgeAuditLogs(payload, token)
      await loadPlatformOverview()
      const count = Number(result?.deletedCount ?? 0)
      setNotice({
        type: 'success',
        message: payload.olderThanDays === 0
          ? `Cleared ${count} audit log ${count === 1 ? 'entry' : 'entries'}.`
          : `Pruned ${count} audit log ${count === 1 ? 'entry' : 'entries'} older than ${payload.olderThanDays} days.`,
      })
      return { ok: true, data: result }
    } catch (actionError) {
      const message = actionError.message || 'Unable to prune audit logs.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function createGateStaff(details) {
    const created = await runAction(
      () => adminModel.createGateStaff(details, token),
      'Gate staff account created.',
      false,
    )
    if (created) {
      await Promise.all([
        loadGateStaff(),
        ...(isSuperAdmin ? [loadUsers(), loadPlatformOverview()] : []),
      ])
    }
    return created
  }

  async function updateGateStaff(staffId, details) {
    const updated = await runAction(
      () => adminModel.updateGateStaff(staffId, details, token),
      'Gate staff settings updated.',
      false,
    )
    if (updated) {
      await Promise.all([
        loadGateStaff(),
        ...(isSuperAdmin ? [loadUsers()] : []),
      ])
    }
    return updated
  }

  async function demoteGateStaff(staffId) {
    const updated = await runAction(
      () => adminModel.demoteGateStaff(staffId, token),
      'Gate staff member demoted to regular Visitor.',
      false,
    )
    if (updated) {
      await loadGateStaff()
    }
    return updated
  }

  async function restoreGateStaff(userId) {
    const updated = await runAction(
      () => adminModel.restoreGateStaff(userId, token),
      'Account promoted back to Gate Staff.',
      false,
    )
    if (updated) {
      await loadGateStaff()
    }
    return updated
  }

  async function resetGateStaffPassword(staffId, details) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const result = await adminModel.resetGateStaffPassword(staffId, details, token)
      setNotice({ type: 'success', message: 'Gate staff password reset successfully.' })
      return { ok: true, data: result }
    } catch (actionError) {
      const message = actionError.message || 'Unable to reset gate staff password.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function transferOrganizership(staffId, details) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const result = await adminModel.transferOrganizership(staffId, details, token)
      return { ok: true, data: result }
    } catch (actionError) {
      const message = actionError.message || 'Unable to transfer organizership.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  function openHighlightsForEvent(eventOrId) {
    const targetId = typeof eventOrId === 'object' ? getEntityRouteId(eventOrId) : eventOrId
    if (!targetId) {
      navigate('/admin/highlights')
      return
    }
    navigate(`/admin/highlights?event=${encodeURIComponent(targetId)}`)
  }

  const verifyHighlightsPassword = useCallback(async (password) => {
    try {
      await adminModel.verifyHighlightsPassword(password, token)
      return { ok: true }
    } catch (requestError) {
      return {
        ok: false,
        message: requestError.message || 'Incorrect account password. Verification failed.',
      }
    }
  }, [token])

  async function toggleEventHighlightsFeature(eventIdOrPublicId, { enabled, password }) {
    setBusy(true)
    setError('')
    lastActionErrorRef.current = ''
    try {
      const updated = await adminModel.toggleEventHighlightsFeature(
        eventIdOrPublicId,
        { enabled, password },
        token,
      )
      setEvents((prev) => prev.map((item) => (
        item.id === updated.id ? { ...item, ...updated } : item
      )))
      setNotice({
        type: 'success',
        message: enabled
          ? 'Sponsors & Guests enabled! Open the Sponsors & Guests tab in your sidebar to add entries.'
          : 'Sponsors & Guests hidden from this event’s details page.',
      })
      return { ok: true, event: updated }
    } catch (requestError) {
      const message = requestError.message || 'Unable to update Sponsors & Guests setting.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  const getEventHighlights = useCallback(
    (eventIdOrPublicId) => adminModel.getEventHighlights(eventIdOrPublicId, token),
    [token],
  )

  async function createEventHighlight(eventIdOrPublicId, details) {
    return runAction(
      () => adminModel.createEventHighlight(eventIdOrPublicId, details, token),
      'Sponsor / guest entry added.',
      false,
    )
  }

  async function updateEventHighlight(eventIdOrPublicId, highlightId, details) {
    return runAction(
      () => adminModel.updateEventHighlight(eventIdOrPublicId, highlightId, details, token),
      'Sponsor / guest entry updated.',
      false,
    )
  }

  async function uploadEventHighlightImage(eventIdOrPublicId, highlightId, file) {
    return runAction(
      () => adminModel.uploadEventHighlightImage(eventIdOrPublicId, highlightId, file, token),
      'Image uploaded.',
      false,
    )
  }

  async function removeEventHighlightImage(eventIdOrPublicId, highlightId) {
    return runAction(
      () => adminModel.removeEventHighlightImage(eventIdOrPublicId, highlightId, token),
      'Image removed.',
      false,
    )
  }

  async function deleteEventHighlight(eventIdOrPublicId, highlightId) {
    return runAction(
      () => adminModel.deleteEventHighlight(eventIdOrPublicId, highlightId, token),
      'Entry deleted.',
      false,
    )
  }

  async function createQuotaRequest(payload) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const created = await adminModel.createQuotaRequest(payload, token)
      await loadMyQuotaRequests()
      setNotice({
        type: 'success',
        message: 'Quota increase request submitted for Super Admin review.',
      })
      return { ok: true, data: created }
    } catch (actionError) {
      const message = actionError.message || 'Unable to submit quota increase request.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  async function cancelMyQuotaRequest(requestId) {
    const result = await runAction(
      () => adminModel.cancelMyQuotaRequest(requestId, token),
      'Pending quota increase request cancelled.',
      false,
    )
    if (result) {
      await loadMyQuotaRequests()
    }
    return result
  }

  async function reviewQuotaRequest(requestId, payload) {
    setBusy(true)
    lastActionErrorRef.current = ''
    try {
      const reviewed = await adminModel.reviewQuotaRequest(requestId, payload, token)
      await Promise.all([loadApprovals(), loadPlatformOverview(), loadOrganizers()])
      setNotice({
        type: 'success',
        message: payload.decision === 'approved'
          ? `Quota increase approved (new limit: ${reviewed.approvedLimit}).`
          : 'Quota increase request declined.',
      })
      return { ok: true, data: reviewed }
    } catch (actionError) {
      const message = actionError.message || 'Unable to review quota request.'
      lastActionErrorRef.current = message
      return { ok: false, message }
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!token || !canViewScanHistory) return

    let active = true
    adminModel.getTotalScanCount(token, getBrowserTimeZone())
      .then((result) => {
        if (active) setTotalScanCount(result)
      })
      .catch(() => {
        // Keep initial background badge fetch silent so transient network blips never flicker the UI
      })

    return () => { active = false }
  }, [token, canViewScanHistory])


  function resetQrVerification() {
    setQrResult(null)
    setQrError('')
    setQrLoading(false)
  }

  return {
    role,
    isSuperAdmin,
    isGateStaff,
    isOrganizer,
    permissions,
    canCreateEvents,
    canPublishEvents,
    canUseTimeSlots,
    canUseDynamicPricing,
    canEnableHighlights,
    canScanQr,
    canViewScanHistory,
    canDeleteRecords,
    canDeleteScanHistory,
    canPermanentlyDelete,
    canManageGateStaff,
    canManageHighlights,
    canSeeTrash,
    trashCount,
    maxActiveEvents,
    activeQuotaUsed,
    draftQuotaUsed,
    totalNonEndedQuotaUsed,
    extraDraftQuota,
    maxTotalNonEndedEvents,
    isPublishedQuotaReached,
    canCreateExtraDraft,
    isQuotaReached,
    nextQuotaSlotOpensAt,
    nextQuotaSlotEventName,
    endedArchivedCount,
    approvals,
    myQuotaRequests,
    pendingQuotaRequest,
    loadApprovals,
    loadMyQuotaRequests,
    createQuotaRequest,
    cancelMyQuotaRequest,
    reviewQuotaRequest,
    highlightsEnabledEvents,
    openHighlightsForEvent,
    verifyHighlightsPassword,
    toggleEventHighlightsFeature,
    getEventHighlights,
    createEventHighlight,
    updateEventHighlight,
    uploadEventHighlightImage,
    removeEventHighlightImage,
    deleteEventHighlight,
    section,
    selectSection,
    platformOverview,
    platformSettings,
    auditLogs,
    auditLogsMeta,
    organizers,
    users,
    gateStaff,
    formerGateTeam,
    loadPlatformOverview,
    loadPlatformSettings,
    updatePlatformSettings,
    sendPlatformTestEmail,
    loadAuditLogs,
    fetchAuditLogsExport,
    deleteAuditLog,
    bulkDeleteAuditLogs,
    purgeAuditLogs,
    loadOrganizers,
    loadUsers,
    loadGateStaff,
    createGateStaff,
    updateGateStaff,
    demoteGateStaff,
    restoreGateStaff,
    resetGateStaffPassword,
    transferOrganizership,
    createOrganizer,
    updateOrganizerProfile,
    updateOrganizerPermissions,
    updateUserRole,
    updateUserStatus,
    resetUserPassword,
    reassignEventOrganizer,
    supportTickets,
    supportSummary,
    supportContextEvents,
    supportTicketId,
    openSupportTicket,
    backToSupport,
    loadSupportSummary,
    loadSupportTickets,
    loadSupportContextEvents,
    getSupportTicket,
    createSupportTicket,
    replySupportTicket,
    updateSupportTicket,
    deleteSupportTicket,
    bulkDeleteSupportTickets,
    purgeClosedSupportTickets,
    contactInquiries,
    loadContactInquiries,
    updateContactInquiryStatus,
    deleteContactInquiry,
    registrationId,
    viewRegistration,
    backToRegistrations,
    canonicalizeManagedEvent,
    canonicalizeRegistration,
    summary,
    events,
    registrations,
    deletedEvents,
    deletedPasses,
    deletedRegistrations,
    deletedScanHistory,
    loading,
    error,
    getLastError: () => lastActionErrorRef.current,
    busy,
    notice,
    dismissNotice: () => setNotice(null),
    refresh,
    saveEvent,
    duplicateEvent,
    uploadEventImages,
    removeEventImage,
    quickUpdateEventBooking,
    getEvent,
    eventId,
    eventEditorMode,
    managedEventId,
    openNewEvent,
    openManageEvent,
    backToEvents,
    viewEventRegistrations,
    verifyQr,
    undoQrCheckIn,
    resetQrVerification,
    qrResult,
    qrLoading,
    qrError,
    scanCount,
    totalScanCount,
    scanHistory,
    scanHistoryMeta,
    checkInProgress,
    loadScanHistory,
    fetchScanHistoryExport,
    loadCheckInProgress,
    removeScanRecord,
    removeScanRecords,
    restoreScanRecord,
    restoreScanRecords,
    permanentlyDeleteScanRecord,
    permanentlyDeleteScanRecords,
    detailRefreshKey,
    getRegistration,
    removeEvent,
    removeEvents,
    restoreEvent,
    restoreEvents,
    permanentlyDeleteEvent,
    permanentlyDeleteEvents,
    savePass,
    saveEventSetupBatch,
    saveTimeSlot,
    bulkCreateTimeSlots,
    updateTimeSlot,
    removeTimeSlot,
    updateTimeSlotsBulk,
    removeTimeSlotsBulk,
    removePass,
    restorePass,
    restorePasses,
    permanentlyDeletePass,
    permanentlyDeletePasses,
    removeRegistration,
    removeRegistrations,
    restoreRegistration,
    restoreRegistrations,
    permanentlyDeleteRegistration,
    permanentlyDeleteRegistrations,
  }
}