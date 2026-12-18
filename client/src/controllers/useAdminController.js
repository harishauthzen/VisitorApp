import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { adminModel } from '../models/adminModel.js'
import { getBrowserTimeZone } from '../utils/eventTime.js'

const sections = ['overview', 'events', 'registrations', 'trash', 'scanner', 'scan-history']

function getAdminRoute(pathname) {
  if (pathname === '/admin/events/new') {
    return { section: 'events', eventId: '', registrationId: '', eventEditorMode: 'new', managedEventId: '' }
  }

  const manageEvent = pathname.match(/^\/admin\/events\/(\d+)\/manage$/)
  if (manageEvent) {
    return { section: 'events', eventId: '', registrationId: '', eventEditorMode: 'manage', managedEventId: manageEvent[1] }
  }

  const eventRegistrations = pathname.match(/^\/admin\/events\/(\d+)\/registrations$/)
  if (eventRegistrations) {
    return { section: 'registrations', eventId: eventRegistrations[1], registrationId: '', eventEditorMode: '', managedEventId: '' }
  }

  const registration = pathname.match(/^\/admin\/registrations\/(\d+)$/)
  if (registration) {
    return { section: 'registrations', eventId: '', registrationId: registration[1], eventEditorMode: '', managedEventId: '' }
  }

  const section = pathname.match(/^\/admin\/(events|registrations|trash|scanner|scan-history)$/)?.[1] || 'overview'
  return { section, eventId: '', registrationId: '', eventEditorMode: '', managedEventId: '' }
}

export function useAdminController(token) {
  const location = useLocation()
  const navigate = useNavigate()
  const route = getAdminRoute(location.pathname)
  const routeInitialized = useRef(false)
  const lastActionErrorRef = useRef('')
  const { section, registrationId, eventId, eventEditorMode, managedEventId } = route
  const [summary, setSummary] = useState(null)
  const [events, setEvents] = useState([])
  const [registrations, setRegistrations] = useState([])
  const [deletedEvents, setDeletedEvents] = useState([])
  const [deletedPasses, setDeletedPasses] = useState([])
  const [deletedRegistrations, setDeletedRegistrations] = useState([])
  const [deletedScanHistory, setDeletedScanHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [qrResult, setQrResult] = useState(null)
  const [qrLoading, setQrLoading] = useState(false)
  const [qrError, setQrError] = useState('')
  const [totalScanCount, setTotalScanCount] = useState(null)
  const [scanHistory, setScanHistory] = useState([])
  const [detailRefreshKey, setDetailRefreshKey] = useState(0)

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
      adminModel.getDeletedScanHistory(token),
    ])
    setDeletedEvents(nextEvents)
    setDeletedPasses(nextPasses)
    setDeletedRegistrations(nextRegistrations)
    setDeletedScanHistory(nextScanHistory)
  }, [token])

  const loadScanHistory = useCallback(async () => {
    const result = await adminModel.getScanHistory(token, {
      timeZone: getBrowserTimeZone(),
    })
    setScanHistory(Array.isArray(result?.records) ? result.records : [])
    if (result?.summary) {
      setTotalScanCount(result.summary)
    }
    return result
  }, [token])

  async function refresh() {
    setLoading(true);
    setError('');

    try {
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
      await scanCount()
      if (route.section === 'trash') await loadDeletedRecords()
      if (route.section === 'scan-history') await loadScanHistory()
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
        const [nextSummary, nextEvents, nextRegistrations] = await Promise.all([
          adminModel.getSummary(token),
          adminModel.getEvents(token),
          adminModel.getRegistrations(token),
        ])

        if (!active) return

        setSummary(nextSummary)
        setEvents(nextEvents)
        setRegistrations(nextRegistrations)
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
  }, [token])

  useEffect(() => {
    const nextRoute = getAdminRoute(location.pathname)
    const isInitialRoute = !routeInitialized.current
    routeInitialized.current = true
    if (
      isInitialRoute
      && nextRoute.section !== 'trash'
      && nextRoute.section !== 'scan-history'
      && !nextRoute.eventId
    ) return
    if (nextRoute.registrationId || nextRoute.eventEditorMode) return

    let active = true
    async function loadSectionData() {
      setError('')
      setLoading(true)
      try {
        if (nextRoute.section === 'trash') {
          await loadDeletedRecords()
        } else if (nextRoute.section === 'scan-history') {
          await loadScanHistory()
        } else if (nextRoute.section === 'registrations') {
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
  }, [location.pathname, token, loadDeletedRecords, loadScanHistory])

  async function selectSection(nextSection) {
    if (!sections.includes(nextSection)) return;

    navigate(nextSection === 'overview' ? '/admin' : `/admin/${nextSection}`)
  }

  function viewRegistration(id) {
    navigate(`/admin/registrations/${id}`, { state: { from: location.pathname } })
  }

  function backToRegistrations() {
    const previousPath = location.state?.from
    if (
      previousPath === '/admin/scan-history'
      || (previousPath && /^\/admin\/events\/\d+\/registrations$/.test(previousPath))
    ) {
      navigate(previousPath)
      return
    }
    navigate('/admin/registrations')
  }

  const getRegistration = useCallback((id) => adminModel.getRegistration(id, token), [token]);

  async function viewEventRegistrations(event) {
    if (!event?.id) return

    navigate(`/admin/events/${event.id}/registrations`)
  }

  function openNewEvent() {
    navigate('/admin/events/new', { state: { from: location.pathname } })
  }

  function openManageEvent(event) {
    const targetId = typeof event === 'object' ? event?.id : event
    if (!targetId) return
    navigate(`/admin/events/${targetId}/manage`, { state: { from: location.pathname } })
  }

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

  function getEvent(id) {
    return adminModel.getEvent(id, token)
  }

  async function verifyQr(qrToken) {
    if (!qrToken || !String(qrToken).trim()) {
      setQrError('QR token is missing.')
      return null
    }

    setQrLoading(true)
    setQrError('')
    setQrResult(null)

    try {
      const result = await adminModel.verifyQr(
        String(qrToken).trim(),
        token,
      )

      setQrResult(result)

      await scanCount();

      return result
    } catch (requestError) {
      setQrError(
        requestError.message ||
        'Unable to verify the QR code.',
      )

      return null
    } finally {
      setQrLoading(false)
    }
  }


  async function scanCount() {
    if (!token) return null;
    setError('');

    try {
      const result = await adminModel.getTotalScanCount(token, getBrowserTimeZone());
      setTotalScanCount(result);
      return result;
    } catch (error) {
      setError(
        error.message ||
        'Unable to get total scan count',
      )
      return null;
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

  useEffect(() => {
    if (!token) return;

    let active = true
    adminModel.getTotalScanCount(token, getBrowserTimeZone())
      .then((result) => {
        if (active) setTotalScanCount(result)
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Unable to get total scan count')
      })

    return () => { active = false }
  }, [token]);


  function resetQrVerification() {
    setQrResult(null)
    setQrError('')
    setQrLoading(false)
  }

  return {
    section,
    selectSection,
    registrationId,
    viewRegistration,
    backToRegistrations,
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
    resetQrVerification,
    qrResult,
    qrLoading,
    qrError,
    scanCount,
    totalScanCount,
    scanHistory,
    loadScanHistory,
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
    saveTimeSlot,
    updateTimeSlot,
    removeTimeSlot,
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