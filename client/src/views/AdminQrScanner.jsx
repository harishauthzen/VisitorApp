import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { playScanFeedback } from '../utils/scanAudio.js'
import { getEventStateMeta } from '../utils/eventState.js'
import {
  createQrScannerController,
  describeCameraError,
  listVideoCameras,
  preloadQrEngine,
} from '../utils/qrScannerEngine.js'

const FAILURE_REASON_LABELS = {
  wrong_event: 'Wrong Event',
  future_date: 'Future Date',
  too_early: 'Too Early',
  expired: 'Pass Expired',
  event_ended: 'Event Ended',
  unconfirmed: 'Unconfirmed',
  cancelled: 'Cancelled',
  invalid_token: 'Invalid Code',
  unauthorized_event: 'Unauthorized Event',
}

function formatVisitDate(value) {
  if (!value) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value).trim())
  if (match) {
    const [, year, month, day] = match.map(Number)
    return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export default function AdminQrScanner({ admin }) {
  const controllerRef = useRef(null)
  const videoRef = useRef(null)
  const startingRef = useRef(false)
  const startRequestIdRef = useRef(0)
  const processingRef = useRef(false)
  const lastDecodedRef = useRef({ value: '', at: 0 })
  const mountedRef = useRef(false)
  const tokenInputRef = useRef(null)
  const autoNextTimerRef = useRef(null)

  const [mode, setMode] = useState('camera')
  const [cameraState, setCameraState] = useState('idle') // 'idle' | 'starting' | 'active' | 'paused'
  const [activeEngine, setActiveEngine] = useState(null) // 'native' | 'html5' | null
  const [cameras, setCameras] = useState([])
  const [selectedCameraId, setSelectedCameraId] = useState('')
  const [scannerError, setScannerError] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [tokenError, setTokenError] = useState('')

  // Gate controls
  const [lockedEventId, setLockedEventId] = useState('')
  const [showArchivedEvents, setShowArchivedEvents] = useState(false)
  const [continuousMode, setContinuousMode] = useState(false)
  const [strictScheduleCheck, setStrictScheduleCheck] = useState(true)
  const [expressSingleAdmit, setExpressSingleAdmit] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [autoResumePaused, setAutoResumePaused] = useState(false)
  const [pendingGroupScan, setPendingGroupScan] = useState(null) // { code, verificationMethod }
  const [groupAdmitCount, setGroupAdmitCount] = useState(1)
  const [undoBusy, setUndoBusy] = useState(false)

  const lockedEventRef = useRef(lockedEventId)
  const strictScheduleRef = useRef(strictScheduleCheck)
  const expressSingleAdmitRef = useRef(expressSingleAdmit)
  const soundEnabledRef = useRef(soundEnabled)
  const continuousModeRef = useRef(continuousMode)
  const selectedCameraIdRef = useRef(selectedCameraId)
  const verifyQrRef = useRef(admin.verifyQr)
  const resetQrRef = useRef(admin.resetQrVerification)

  useEffect(() => { lockedEventRef.current = lockedEventId }, [lockedEventId])
  useEffect(() => { strictScheduleRef.current = strictScheduleCheck }, [strictScheduleCheck])
  useEffect(() => { expressSingleAdmitRef.current = expressSingleAdmit }, [expressSingleAdmit])
  useEffect(() => { soundEnabledRef.current = soundEnabled }, [soundEnabled])
  useEffect(() => { continuousModeRef.current = continuousMode }, [continuousMode])
  useEffect(() => { selectedCameraIdRef.current = selectedCameraId }, [selectedCameraId])
  useEffect(() => { verifyQrRef.current = admin.verifyQr }, [admin.verifyQr])
  useEffect(() => { resetQrRef.current = admin.resetQrVerification }, [admin.resetQrVerification])

  const result = admin.qrResult
  const scanCount = admin.totalScanCount
  const progress = admin.checkInProgress
  const { activeLockEvents, archivedLockEvents } = useMemo(() => {
    const active = []
    const archived = []
    for (const evt of admin.events || []) {
      const meta = getEventStateMeta(evt)
      if (meta.bookingState === 'ended' || meta.bookingState === 'draft') {
        archived.push(evt)
      } else {
        active.push(evt)
      }
    }
    return { activeLockEvents: active, archivedLockEvents: archived }
  }, [admin.events])
  const lockedEvent = admin.events.find(
    (item) => String(item.publicId || item.id) === String(lockedEventId),
  )

  const { scanCount: refreshScanCount, loadCheckInProgress } = admin

  // Preload QR detection engine immediately on mount (zero delay when clicking Start)
  useEffect(() => {
    mountedRef.current = true
    void preloadQrEngine()
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!admin.canViewScanHistory) return
    void refreshScanCount(lockedEventId || undefined, { silent: true })
    void loadCheckInProgress(lockedEventId ? { eventId: lockedEventId } : {})
  }, [lockedEventId, admin.canViewScanHistory, refreshScanCount, loadCheckInProgress])

  const clearAutoNextTimer = useCallback(() => {
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current)
      autoNextTimerRef.current = null
    }
  }, [])

  const triggerFeedbackFromResult = useCallback((verified) => {
    if (verified?.requiresCountSelection) {
      playScanFeedback('prompt', { soundEnabled: soundEnabledRef.current })
    } else if (verified?.valid && verified?.partial) {
      playScanFeedback('partial', { soundEnabled: soundEnabledRef.current })
    } else if (verified?.valid) {
      playScanFeedback('allowed', { soundEnabled: soundEnabledRef.current })
    } else if (verified?.repeated) {
      playScanFeedback('repeated', { soundEnabled: soundEnabledRef.current })
    } else {
      playScanFeedback('rejected', { soundEnabled: soundEnabledRef.current })
    }
  }, [])

  const stopCameraFully = useCallback(async () => {
    startRequestIdRef.current += 1
    startingRef.current = false
    clearAutoNextTimer()
    const controller = controllerRef.current
    controllerRef.current = null
    if (controller) {
      await controller.stop()
    }
    if (mountedRef.current) {
      setCameraState('idle')
      setActiveEngine(null)
    }
  }, [clearAutoNextTimer])

  const handleDecodedQr = useCallback(async (decodedText) => {
    const cleaned = String(decodedText || '').trim()
    if (!cleaned || processingRef.current) return

    const now = Date.now()
    const cooldownMs = expressSingleAdmitRef.current ? 2500 : 1400
    if (
      lastDecodedRef.current.value === cleaned
      && now - lastDecodedRef.current.at < cooldownMs
    ) {
      return
    }
    lastDecodedRef.current = { value: cleaned, at: now }
    processingRef.current = true

    // Pause scanning while keeping the hardware MediaStream warm for instant resume
    controllerRef.current?.pause()
    if (mountedRef.current) {
      setCameraState('paused')
    }

    try {
      const verified = await verifyQrRef.current(cleaned, {
        expectedEventId: lockedEventRef.current || undefined,
        verificationMethod: 'camera',
        strictScheduleCheck: strictScheduleRef.current,
        ...(expressSingleAdmitRef.current ? { admitCount: 1 } : { previewOnly: true }),
      })
      if (mountedRef.current) {
        if (verified?.requiresCountSelection) {
          setPendingGroupScan({ code: cleaned, verificationMethod: 'camera' })
          setGroupAdmitCount(1)
        } else {
          setPendingGroupScan(null)
        }
        triggerFeedbackFromResult(verified)
      }
    } catch {
      if (mountedRef.current) {
        setPendingGroupScan(null)
        triggerFeedbackFromResult(null)
      }
    }
  }, [triggerFeedbackFromResult])

  const startScanner = useCallback(async (overrideDeviceId) => {
    if (startingRef.current) return

    clearAutoNextTimer()
    setAutoResumePaused(false)
    setMode('camera')
    setScannerError('')
    setTokenError('')
    processingRef.current = false

    const targetDeviceId = overrideDeviceId !== undefined
      ? overrideDeviceId
      : selectedCameraIdRef.current

    // Fast path: if stream is already warm and paused on the same camera, resume in <10ms!
    if (
      overrideDeviceId === undefined
      && controllerRef.current
      && controllerRef.current.isAlive()
    ) {
      const resumed = await controllerRef.current.resume()
      if (resumed) {
        if (mountedRef.current) setCameraState('active')
        return
      }
    }

    startingRef.current = true
    const reqId = startRequestIdRef.current + 1
    startRequestIdRef.current = reqId
    setCameraState('starting')

    // Ensure the camera viewport is painted at full dimensions before initializing fallback engines
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()))
    if (!mountedRef.current || startRequestIdRef.current !== reqId) {
      startingRef.current = false
      return
    }

    try {
      if (controllerRef.current) {
        await controllerRef.current.stop()
        controllerRef.current = null
      }

      const controller = createQrScannerController({
        videoElement: videoRef.current,
        fallbackContainerId: 'admin-qr-reader',
        onDetect: (text) => {
          void handleDecodedQr(text)
        },
      })
      controllerRef.current = controller

      const { engine } = await controller.start({
        deviceId: targetDeviceId || undefined,
      })

      // If user cancelled or navigated away during startup, tear down cleanly
      if (!mountedRef.current || startRequestIdRef.current !== reqId) {
        await controller.stop()
        if (controllerRef.current === controller) controllerRef.current = null
        return
      }

      setActiveEngine(engine)
      setCameraState('active')

      // Populate camera list silently in background once permission is granted
      void listVideoCameras().then((found) => {
        if (mountedRef.current && found.length > 0) {
          setCameras(found)
        }
      })
    } catch (error) {
      if (controllerRef.current) {
        await controllerRef.current.stop().catch(() => {})
        controllerRef.current = null
      }
      if (mountedRef.current && startRequestIdRef.current === reqId) {
        setScannerError(describeCameraError(error))
        setCameraState('idle')
        setActiveEngine(null)
      }
    } finally {
      if (startRequestIdRef.current === reqId) {
        startingRef.current = false
      }
    }
  }, [clearAutoNextTimer, handleDecodedQr])

  const showingResult = !admin.qrLoading && Boolean(result || admin.qrError)

  const handleScanNext = useCallback(async () => {
    clearAutoNextTimer()
    setAutoResumePaused(false)
    setPendingGroupScan(null)
    setGroupAdmitCount(1)
    resetQrRef.current()
    processingRef.current = false
    setScannerError('')
    setTokenError('')
    setMode('camera')
    await startScanner()
  }, [clearAutoNextTimer, startScanner])

  // Continuous fast-scan auto-resume in camera mode (paused while selecting group entry count!)
  useEffect(() => {
    clearAutoNextTimer()
    if (
      !continuousMode
      || mode !== 'camera'
      || !showingResult
      || autoResumePaused
      || result?.requiresCountSelection
    ) {
      return undefined
    }
    autoNextTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current || !continuousModeRef.current) return
      void handleScanNext()
    }, 2400)
    return () => clearAutoNextTimer()
  }, [
    continuousMode,
    mode,
    showingResult,
    autoResumePaused,
    result?.requiresCountSelection,
    clearAutoNextTimer,
    handleScanNext,
  ])

  // Pause camera cleanly if browser tab is backgrounded, resume when foregrounded
  useEffect(() => {
    function handleVisibilityChange() {
      const controller = controllerRef.current
      if (!controller) return
      if (document.visibilityState === 'hidden') {
        controller.pause()
      } else if (
        document.visibilityState === 'visible'
        && !processingRef.current
        && !showingResult
        && !admin.qrLoading
        && mode === 'camera'
      ) {
        void controller.resume().then((ok) => {
          if (!ok && mountedRef.current) {
            setCameraState('idle')
          }
        })
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [showingResult, admin.qrLoading, mode])

  // Release camera hardware completely on unmount
  useEffect(() => () => {
    clearAutoNextTimer()
    const controller = controllerRef.current
    controllerRef.current = null
    if (controller) {
      void controller.stop()
    }
  }, [clearAutoNextTimer])

  async function switchMode(nextMode) {
    if (nextMode === mode && !result && !admin.qrError) return
    clearAutoNextTimer()
    setAutoResumePaused(false)
    if (nextMode === 'token') {
      processingRef.current = true
      await stopCameraFully()
    }
    resetQrRef.current()
    setScannerError('')
    setTokenError('')
    setMode(nextMode)

    if (nextMode === 'token') {
      window.requestAnimationFrame(() => {
        tokenInputRef.current?.focus({ preventScroll: true })
      })
    }
  }

  async function handleStopScan() {
    processingRef.current = true
    await stopCameraFully()
  }

  async function handleSwitchCamera(nextDeviceId) {
    setSelectedCameraId(nextDeviceId)
    selectedCameraIdRef.current = nextDeviceId
    if (cameraState === 'active' || cameraState === 'paused') {
      await startScanner(nextDeviceId)
    }
  }

  async function handleVerifyAnotherToken() {
    clearAutoNextTimer()
    setAutoResumePaused(false)
    await stopCameraFully()
    resetQrRef.current()
    setScannerError('')
    setTokenError('')
    setTokenInput('')
    setMode('token')
    window.requestAnimationFrame(() => {
      tokenInputRef.current?.focus({ preventScroll: true })
    })
  }

  async function handleTokenSubmit(event) {
    event.preventDefault()
    const cleaned = tokenInput.trim()
    if (!cleaned) {
      setTokenError('Enter or paste a QR token or Booking ID (REG-XXXXXX) to verify.')
      tokenInputRef.current?.focus({ preventScroll: true })
      return
    }

    setTokenError('')
    setScannerError('')
    clearAutoNextTimer()
    await stopCameraFully()

    const isBookingCode = /^REG-[2-9A-HJ-NP-Z]{6}$/i.test(cleaned)
    const verificationMethod = isBookingCode ? 'booking_code' : 'manual_token'
    const verified = await admin.verifyQr(cleaned, {
      expectedEventId: lockedEventId || undefined,
      verificationMethod,
      strictScheduleCheck,
      ...(expressSingleAdmit ? { admitCount: 1 } : { previewOnly: true }),
    })
    if (verified?.requiresCountSelection) {
      setPendingGroupScan({ code: cleaned, verificationMethod })
      setGroupAdmitCount(1)
    } else {
      setPendingGroupScan(null)
    }
    triggerFeedbackFromResult(verified)
    if (verified) {
      setTokenInput('')
    }
  }

  async function handleConfirmGroupAdmit(countToAdmit) {
    const code = pendingGroupScan?.code || result?.registrationPublicId
    if (!code) return
    const safeCount = Math.max(1, Math.min(Number(result?.remainingCount || 1), Number(countToAdmit) || 1))
    clearAutoNextTimer()
    const verified = await admin.verifyQr(code, {
      expectedEventId: lockedEventId || undefined,
      verificationMethod: pendingGroupScan?.verificationMethod || 'manual_token',
      strictScheduleCheck,
      admitCount: safeCount,
    })
    setPendingGroupScan(null)
    setGroupAdmitCount(1)
    triggerFeedbackFromResult(verified)
  }

  async function handleUndoLastEntry() {
    if (!result?.scanPublicId || undoBusy) return
    clearAutoNextTimer()
    setAutoResumePaused(true)
    setUndoBusy(true)
    try {
      await admin.undoQrCheckIn(result.scanPublicId, {
        expectedEventId: lockedEventId || undefined,
      })
    } finally {
      setUndoBusy(false)
    }
  }

  async function handlePasteToken() {
    setTokenError('')
    if (!navigator.clipboard?.readText) {
      setTokenError('Clipboard paste is unavailable in this browser. Paste manually with Ctrl+V.')
      tokenInputRef.current?.focus({ preventScroll: true })
      return
    }
    try {
      const clipboardText = await navigator.clipboard.readText()
      if (!clipboardText.trim()) {
        setTokenError('Your clipboard is empty.')
      } else {
        setTokenInput(clipboardText.trim())
      }
      tokenInputRef.current?.focus({ preventScroll: true })
    } catch {
      setTokenError('Allow clipboard access or paste manually into the input.')
      tokenInputRef.current?.focus({ preventScroll: true })
    }
  }

  const failureBadge = result?.failureReason
    ? FAILURE_REASON_LABELS[result.failureReason] || result.failureReason
    : null
  const checkInPercent = Number(progress?.checkInPercent ?? 0)
  const showCameraFeed =
    mode === 'camera'
    && (cameraState === 'starting' || cameraState === 'active')
    && !showingResult
    && !admin.qrLoading

  return (
    <section className="qr-scanner-page">
      <div className="admin-page-title qr-scanner-header">
        <div className="qr-scanner-heading">
          <span className="admin-kicker">
            {admin.isGateStaff ? 'GATE CHECK-IN CONSOLE' : 'ENTRY CONTROL'}
          </span>
          <h1>Scan QR</h1>
          <p>
            Verify tickets with your camera, QR token, or booking ID (<code>REG-XXXXXX</code>).
          </p>
        </div>

        <div className="qr-scanner-stats">
          <div className="qr-stat-pill qr-stat-today">
            <span>Today&apos;s Scans</span>
            <strong>{scanCount?.todayScanCount ?? 0}</strong>
          </div>
          <div className="qr-stat-pill qr-stat-total">
            <span>Total Scans</span>
            <strong>{scanCount?.totalScanCount ?? 0}</strong>
          </div>
          {admin.canViewScanHistory && (
            <button
              type="button"
              className="admin-secondary-button qr-history-link"
              onClick={() => admin.selectSection('scan-history')}
            >
              Scan history →
            </button>
          )}
        </div>
      </div>

      {/* Gate Mode Control Bar */}
      <div className="qr-gate-bar" role="region" aria-label="Gate mode settings">
        <label className="qr-gate-event-select">
          <span className="qr-gate-label">ACTIVE EVENT LOCK</span>
          <select
            className="admin-filter-select"
            value={lockedEventId}
            onChange={(event) => {
              setLockedEventId(event.target.value)
              admin.resetQrVerification()
            }}
            aria-label="Lock scanner to a specific event"
          >
            <option value="">
              All assigned events ({activeLockEvents.length} active{archivedLockEvents.length > 0 ? ` · ${admin.events.length} total` : ''})
            </option>
            {activeLockEvents.length > 0 && (
              <optgroup label="Active & Upcoming Events">
                {activeLockEvents.map((eventItem) => (
                  <option key={eventItem.id} value={eventItem.publicId || eventItem.id}>
                    {eventItem.name}{eventItem.publicId ? ` (${eventItem.publicId})` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {(showArchivedEvents || activeLockEvents.length === 0) && archivedLockEvents.length > 0 && (
              <optgroup label="Ended & Draft Events">
                {archivedLockEvents.map((eventItem) => {
                  const stateLabel = getEventStateMeta(eventItem).label
                  return (
                    <option key={eventItem.id} value={eventItem.publicId || eventItem.id}>
                      {eventItem.name}{eventItem.publicId ? ` (${eventItem.publicId})` : ''} · {stateLabel}
                    </option>
                  )
                })}
              </optgroup>
            )}
          </select>
        </label>

        <div className="qr-gate-toggles">
          {archivedLockEvents.length > 0 && activeLockEvents.length > 0 && (
            <label
              className={`qr-gate-checkbox${showArchivedEvents ? ' is-checked' : ''}`}
              title="Include ended or draft events in the event lock dropdown"
            >
              <input
                type="checkbox"
                checked={showArchivedEvents}
                onChange={(event) => {
                  const checked = event.target.checked
                  setShowArchivedEvents(checked)
                  if (!checked && lockedEvent && archivedLockEvents.some((item) => item.id === lockedEvent.id)) {
                    setLockedEventId('')
                    admin.resetQrVerification()
                  }
                }}
              />
              <span>Show ended/draft</span>
            </label>
          )}
          <label
            className={`qr-gate-checkbox${continuousMode ? ' is-checked' : ''}`}
            title="Automatically resume camera 2.4 seconds after each scan"
          >
            <input
              type="checkbox"
              checked={continuousMode}
              onChange={(event) => {
                setContinuousMode(event.target.checked)
                setAutoResumePaused(false)
              }}
            />
            <span>Continuous scan</span>
          </label>

          <label
            className={`qr-gate-checkbox${strictScheduleCheck ? ' is-checked' : ''}`}
            title="Enforce exact visit date (today) and 30-minute early slot window"
          >
            <input
              type="checkbox"
              checked={strictScheduleCheck}
              onChange={(event) => setStrictScheduleCheck(event.target.checked)}
            />
            <span>Strict date &amp; time</span>
          </label>

          <label
            className={`qr-gate-checkbox${expressSingleAdmit ? ' is-checked' : ''}`}
            title="For group passes (quantity > 1), automatically admit 1 person per scan without asking for count"
          >
            <input
              type="checkbox"
              checked={expressSingleAdmit}
              onChange={(event) => setExpressSingleAdmit(event.target.checked)}
            />
            <span>Express 1-by-1</span>
          </label>

          <button
            type="button"
            className={`qr-sound-icon-btn${soundEnabled ? ' is-unmuted' : ' is-muted'}`}
            onClick={() => setSoundEnabled((value) => !value)}
            aria-pressed={!soundEnabled}
            aria-label={soundEnabled ? 'Mute scan sound' : 'Unmute scan sound'}
            title={soundEnabled ? 'Sound on (click to mute)' : 'Sound muted (click to unmute)'}
          >
            {soundEnabled ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {lockedEvent && (
        <div className="qr-locked-banner" role="status">
          <span className="qr-locked-dot" aria-hidden="true" />
          <span>
            Gate locked to <strong>{lockedEvent.name}</strong>
            {lockedEvent.publicId ? ` (${lockedEvent.publicId})` : ''} — tickets for any other event will be flagged immediately.
          </span>
          <button
            type="button"
            className="qr-locked-clear"
            onClick={() => setLockedEventId('')}
          >
            Unlock
          </button>
        </div>
      )}

      <div className="qr-scanner-layout">
        <div className="qr-scanner-card">
          <div className="qr-mode-tabs" role="tablist" aria-label="Verification method">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'camera'}
              className={`qr-mode-tab${mode === 'camera' ? ' is-active' : ''}`}
              onClick={() => switchMode('camera')}
              disabled={admin.qrLoading}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2" />
                <rect x="8" y="8" width="8" height="8" rx="1" />
              </svg>
              <span>Camera scan</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'token'}
              className={`qr-mode-tab${mode === 'token' ? ' is-active' : ''}`}
              onClick={() => switchMode('token')}
              disabled={admin.qrLoading}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M7 10h2M11 10h6M7 14h10" />
              </svg>
              <span>Token / Booking ID</span>
            </button>
          </div>

          {/* Stable stage prevents height jumps and unwanted browser scroll glitches */}
          <div className="qr-scanner-stage">
            {/* Persistent camera viewport stays mounted while paused so Scan Next is instant (<10ms) */}
            <div className={`qr-camera-panel${showCameraFeed ? '' : ' is-stage-hidden'}`}>
              <div className="qr-camera-viewport">
                <video
                  ref={videoRef}
                  className={`qr-native-video${activeEngine === 'html5' ? ' is-hidden' : ''}`}
                  muted
                  playsInline
                  autoPlay
                />
                <div
                  id="admin-qr-reader"
                  className={`admin-qr-reader${activeEngine === 'native' ? ' is-hidden' : ''}`}
                />

                {cameraState === 'active' && (
                  <div className="qr-viewfinder-overlay" aria-hidden="true">
                    <div className="qr-viewfinder-frame">
                      <span className="qr-corner tl" />
                      <span className="qr-corner tr" />
                      <span className="qr-corner bl" />
                      <span className="qr-corner br" />
                      <span className="qr-scan-laser" />
                    </div>
                  </div>
                )}

                {cameraState === 'starting' && (
                  <div className="qr-camera-starting-overlay" role="status">
                    <span className="qr-loading-spinner" />
                    <strong>Opening camera…</strong>
                    <span>Approve browser camera access if prompted</span>
                  </div>
                )}
              </div>

              <div className="qr-camera-footer">
                <p className="qr-camera-hint">
                  {cameraState === 'starting'
                    ? 'Connecting to camera…'
                    : 'Align the QR code inside the frame.'}
                  {cameraState === 'active' && continuousMode ? ' Continuous fast-scan active.' : ''}
                </p>

                <div className="qr-camera-controls">
                  {cameras.length > 1 && (
                    <select
                      className="admin-filter-select qr-camera-select"
                      value={selectedCameraId}
                      onChange={(e) => void handleSwitchCamera(e.target.value)}
                      aria-label="Select camera"
                      disabled={cameraState === 'starting'}
                    >
                      <option value="">Default rear camera</option>
                      {cameras.map((cam) => (
                        <option key={cam.deviceId} value={cam.deviceId}>
                          {cam.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    className="admin-danger-button qr-stop-btn"
                    onClick={handleStopScan}
                  >
                    {cameraState === 'starting' ? 'Cancel' : 'Stop camera'}
                  </button>
                </div>
              </div>
            </div>

            {mode === 'camera' && cameraState === 'idle' && !admin.qrLoading && !showingResult && !scannerError && (
              <div className="qr-scanner-idle">
                <div className="qr-camera-icon" aria-hidden="true">▦</div>
                <h2>Ready for check-in</h2>
                <p>
                  Start the camera to scan passes{lockedEvent ? ` for ${lockedEvent.name}` : ''}, or verify manually with a token or Booking ID.
                </p>

                <div className="qr-idle-actions">
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => void startScanner()}
                  >
                    Start camera scan
                  </button>
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => switchMode('token')}
                  >
                    Enter code instead
                  </button>
                </div>
              </div>
            )}

            {mode === 'camera' && scannerError && !showingResult && !admin.qrLoading && (
              <div className="qr-result qr-result-error" role="alert">
                <div className="qr-result-top">
                  <span className="qr-result-symbol">×</span>
                  <div>
                    <h2>Camera unavailable</h2>
                  </div>
                </div>
                <p className="qr-result-message">{scannerError}</p>

                <div className="qr-result-actions">
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => void startScanner()}
                  >
                    Try camera again
                  </button>
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => switchMode('token')}
                  >
                    Verify by code
                  </button>
                </div>
              </div>
            )}

            {/* Manual string token / Booking ID mode */}
            {mode === 'token' && !admin.qrLoading && !showingResult && (
              <form className="qr-token-form" onSubmit={handleTokenSubmit}>
                <div className="qr-token-intro">
                  <h2>Verify with QR token or Booking ID</h2>
                  <p>
                    Enter the visitor&apos;s manual verification code (UUID) or structured Booking ID (e.g. <code>REG-7K9M2X</code>).
                  </p>
                </div>

                <label className="qr-token-label" htmlFor="qr-token-input">
                  <span>Verification code or Booking ID</span>
                  <div className="qr-token-input-row">
                    <input
                      ref={tokenInputRef}
                      id="qr-token-input"
                      type="text"
                      className="qr-token-input"
                      value={tokenInput}
                      onChange={(event) => {
                        setTokenInput(event.target.value)
                        if (tokenError) setTokenError('')
                      }}
                      placeholder="e.g. REG-7K9M2X or 9f3c2e10-..."
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="admin-secondary-button qr-token-util-btn"
                      onClick={handlePasteToken}
                    >
                      Paste
                    </button>
                    {tokenInput && (
                      <button
                        type="button"
                        className="admin-secondary-button qr-token-util-btn"
                        onClick={() => {
                          setTokenInput('')
                          setTokenError('')
                          tokenInputRef.current?.focus({ preventScroll: true })
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </label>

                {tokenError && (
                  <p className="qr-token-error" role="alert">{tokenError}</p>
                )}

                <div className="qr-token-submit-row">
                  <button
                    type="submit"
                    className="admin-primary-button qr-token-submit-btn"
                    disabled={admin.qrLoading}
                  >
                    Verify &amp; check in →
                  </button>
                </div>
              </form>
            )}

            {/* Loading state during verification */}
            {admin.qrLoading && (
              <div className="qr-verification-loading">
                <span className="qr-loading-spinner" />
                <strong>Verifying registration…</strong>
                <p>Checking confirmation status, schedule window, and gate lock.</p>
              </div>
            )}

            {/* Verification result / Group entry count prompt */}
            {showingResult && (() => {
              const isGroupPrompt = Boolean(result?.requiresCountSelection)
              const isPartialAllowed = Boolean(result?.valid && result?.partial)
              const isFullAllowed = Boolean(result?.valid && !result?.partial)
              const isUndone = Boolean(result?.undone)
              const isExpired = result?.failureReason === 'expired'
                || result?.failureReason === 'event_ended'
                || /expired/i.test(admin.qrError || '')
              const totalQty = Math.max(1, Number(result?.quantity ?? 1))
              const checkedInCount = Number(result?.checkedInCount ?? (result?.valid ? totalQty : 0))
              const remainingCount = Number(result?.remainingCount ?? Math.max(0, totalQty - checkedInCount))
              const groupPct = totalQty > 0 ? Math.min(100, Math.round((checkedInCount / totalQty) * 100)) : 0
              const showGroupMeter = totalQty > 1 && (isGroupPrompt || isPartialAllowed || isFullAllowed || result?.repeated || isUndone)
              const previousEntries = Array.isArray(result?.previousEntries) ? result.previousEntries : []

              const resultToneClass = isGroupPrompt
                ? 'qr-result-group-prompt'
                : isPartialAllowed
                  ? 'qr-result-partial'
                  : isFullAllowed
                    ? 'qr-result-success'
                    : isUndone
                      ? 'qr-result-undone'
                      : result?.repeated
                        ? 'qr-result-warning'
                        : isExpired
                          ? 'qr-result-expired'
                          : 'qr-result-error'

              const resultFlagLabel = isGroupPrompt
                ? 'GROUP PASS · SELECT COUNT'
                : isPartialAllowed
                  ? `PARTIAL ENTRY · +${result?.admittedCount ?? 1} ADMITTED`
                  : isFullAllowed
                    ? (totalQty > 1 ? `GROUP COMPLETE · +${result?.admittedCount ?? totalQty} ADMITTED` : 'ENTRY ALLOWED')
                    : isUndone
                      ? 'ENTRY UNDONE'
                      : result?.repeated
                        ? (totalQty > 1 ? 'ALL ENTRIES USED' : 'ALREADY CHECKED IN')
                        : isExpired
                          ? 'EXPIRED PASS'
                          : 'ENTRY BLOCKED'

              const resultHeading = isGroupPrompt
                ? 'Select arriving guests'
                : isPartialAllowed
                  ? `Partial entry allowed (${checkedInCount} / ${totalQty})`
                  : isFullAllowed
                    ? (totalQty > 1 ? `Group check-in complete (${totalQty} / ${totalQty})` : 'Entry allowed')
                    : isUndone
                      ? 'Check-in reverted'
                      : result?.repeated
                        ? (totalQty > 1 ? `All ${totalQty} entries used` : 'Already checked in')
                        : result?.rejected
                          ? 'Entry blocked'
                          : 'Verification failed'

              const resultSymbol = isGroupPrompt
                ? '👥'
                : isPartialAllowed
                  ? '✓'
                  : isFullAllowed
                    ? '✓'
                    : isUndone
                      ? '↺'
                      : result?.repeated
                        ? '!'
                        : '×'

              const clampedAdmit = Math.max(1, Math.min(Math.max(1, remainingCount), Number(groupAdmitCount) || 1))

              return (
                <div className={`qr-result ${resultToneClass}`} role="status">
                  <div className="qr-result-flag-strip">
                    <span className="qr-result-flag-pill">{resultFlagLabel}</span>
                    {showGroupMeter && (
                      <span className="qr-result-quota-pill">
                        {checkedInCount} / {totalQty} entered · {remainingCount} left
                      </span>
                    )}
                  </div>

                  <div className="qr-result-top">
                    <span className="qr-result-symbol">{resultSymbol}</span>
                    <div className="qr-result-heading-block">
                      <h2>{resultHeading}</h2>
                      <div className="qr-result-badges">
                        {(result?.valid || result?.repeated) && (
                          <span className="qr-result-badge">
                            Scan #{result?.scanCount ?? 1}
                          </span>
                        )}
                        {failureBadge && (
                          <span className="qr-result-badge">{failureBadge}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {showGroupMeter && (
                    <div className="qr-group-meter">
                      <div className="qr-group-meter-track" aria-hidden="true">
                        <span style={{ width: `${groupPct}%` }} />
                      </div>
                      <div className="qr-group-meter-labels">
                        <span><strong>{checkedInCount}</strong> checked in</span>
                        <span><strong>{remainingCount}</strong> remaining of {totalQty}</span>
                      </div>
                    </div>
                  )}

                  {(result?.message || admin.qrError) && (
                    <p className="qr-result-message">{result?.message || admin.qrError}</p>
                  )}

                  {isGroupPrompt && remainingCount > 0 && (
                    <div className="qr-group-admit-box" role="group" aria-label="Select number of guests entering now">
                      <div className="qr-group-admit-quick">
                        <button
                          type="button"
                          className="admin-primary-button qr-admit-one-btn"
                          onClick={() => void handleConfirmGroupAdmit(1)}
                          disabled={admin.qrLoading}
                        >
                          Admit 1 guest
                        </button>
                        {remainingCount > 1 && (
                          <button
                            type="button"
                            className="admin-secondary-button qr-admit-all-btn"
                            onClick={() => void handleConfirmGroupAdmit(remainingCount)}
                            disabled={admin.qrLoading}
                          >
                            Admit all remaining ({remainingCount})
                          </button>
                        )}
                      </div>

                      {remainingCount > 2 && (
                        <div className="qr-group-stepper-row">
                          <span className="qr-group-stepper-label">Custom group count</span>
                          <div className="qr-group-stepper-controls">
                            <button
                              type="button"
                              className="qr-stepper-btn"
                              onClick={() => setGroupAdmitCount(Math.max(1, clampedAdmit - 1))}
                              disabled={clampedAdmit <= 1 || admin.qrLoading}
                              aria-label="Decrease guest count"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              className="qr-stepper-input"
                              min={1}
                              max={remainingCount}
                              value={clampedAdmit}
                              onChange={(e) => {
                                const val = Math.floor(Number(e.target.value) || 1)
                                setGroupAdmitCount(Math.max(1, Math.min(remainingCount, val)))
                              }}
                              aria-label="Number of guests arriving now"
                            />
                            <button
                              type="button"
                              className="qr-stepper-btn"
                              onClick={() => setGroupAdmitCount(Math.min(remainingCount, clampedAdmit + 1))}
                              disabled={clampedAdmit >= remainingCount || admin.qrLoading}
                              aria-label="Increase guest count"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              className="admin-primary-button qr-stepper-confirm-btn"
                              onClick={() => void handleConfirmGroupAdmit(clampedAdmit)}
                              disabled={admin.qrLoading}
                            >
                              Admit {clampedAdmit}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(result?.attendeeName || result?.event || result?.pass || result?.quantity != null || result?.selectedDate) && (
                    <dl className="qr-result-details">
                      {result?.registrationPublicId && (
                        <div><dt>Booking ID</dt><dd>{result.registrationPublicId}</dd></div>
                      )}
                      {result?.scanPublicId && (
                        <div><dt>Scan ID</dt><dd>{result.scanPublicId}</dd></div>
                      )}
                      {result?.attendeeName && (
                        <div><dt>Attendee</dt><dd>{result.attendeeName}</dd></div>
                      )}
                      {result?.event && (
                        <div><dt>Event</dt><dd>{result.event}</dd></div>
                      )}
                      {result?.pass && (
                        <div><dt>Pass</dt><dd>{result.pass}</dd></div>
                      )}
                      {result?.quantity != null && (
                        <div>
                          <dt>Group size</dt>
                          <dd>
                            {totalQty} {totalQty === 1 ? 'person' : 'people'}
                            {totalQty > 1 ? ` (${checkedInCount}/${totalQty} in)` : ''}
                          </dd>
                        </div>
                      )}
                      {result?.selectedDate && (
                        <div>
                          <dt>Visit date</dt>
                          <dd>
                            {formatVisitDate(result.selectedDate)}
                            {result.slotStartTime
                              ? ` · ${String(result.slotStartTime).slice(0, 5)}–${String(result.slotEndTime || '').slice(0, 5)}`
                              : ''}
                          </dd>
                        </div>
                      )}
                      {result?.status && (
                        <div><dt>Status</dt><dd className="qr-result-status-text">{result.status}</dd></div>
                      )}
                    </dl>
                  )}

                  {previousEntries.length > 0 && (isGroupPrompt || isPartialAllowed || result?.repeated) && (
                    <div className="qr-prev-entries">
                      <span className="qr-prev-entries-title">
                        Entry log ({previousEntries.length} {previousEntries.length === 1 ? 'arrival' : 'arrivals'})
                      </span>
                      <ul>
                        {previousEntries.slice(0, 5).map((entry, idx) => (
                          <li key={entry.scanPublicId || idx}>
                            <strong>+{entry.admittedCount}</strong>
                            <span>
                              {entry.checkedInAfter != null ? `(${entry.checkedInAfter}/${totalQty})` : ''}
                              {entry.scannedByName ? ` · ${entry.scannedByName}` : ''}
                            </span>
                            <time>
                              {entry.scannedAt
                                ? new Date(entry.scannedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                                : ''}
                            </time>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {continuousMode && mode === 'camera' && !autoResumePaused && !isGroupPrompt && (
                    <div className="qr-autoresume-wrap" aria-live="polite">
                      <div className="qr-autoresume-bar">
                        <span className="qr-autoresume-fill" />
                      </div>
                      <div className="qr-autoresume-row">
                        <span>Auto-resuming camera for next visitor…</span>
                        <button
                          type="button"
                          className="qr-autoresume-pause"
                          onClick={() => {
                            clearAutoNextTimer()
                            setAutoResumePaused(true)
                          }}
                        >
                          Pause
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="qr-result-actions">
                    <button
                      type="button"
                      className={isGroupPrompt ? 'admin-secondary-button' : 'admin-primary-button'}
                      onClick={() => void handleScanNext()}
                    >
                      {isGroupPrompt ? 'Cancel & scan next' : 'Scan next QR'}
                    </button>
                    {!isGroupPrompt && (
                      <button
                        type="button"
                        className="admin-secondary-button"
                        onClick={handleVerifyAnotherToken}
                      >
                        Verify another code
                      </button>
                    )}
                    {result?.valid && result?.scanPublicId && (
                      <button
                        type="button"
                        className="admin-secondary-button qr-undo-btn"
                        onClick={() => void handleUndoLastEntry()}
                        disabled={undoBusy || admin.qrLoading}
                        title="Revert this check-in if the wrong number of guests was entered"
                      >
                        {undoBusy ? 'Undoing…' : `Undo (+${result.admittedCount ?? 1})`}
                      </button>
                    )}
                    {cameraState === 'paused' && (
                      <button
                        type="button"
                        className="admin-secondary-button qr-stop-inline-btn"
                        onClick={handleStopScan}
                      >
                        Stop camera
                      </button>
                    )}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>

        <aside className="qr-scanner-sidebar">
          {admin.canViewScanHistory && (
            <div className="qr-scanner-summary-card qr-progress-card">
              <div className="qr-progress-head">
                <div>
                  <span className="admin-kicker">LIVE ATTENDANCE</span>
                  <h2>{lockedEvent ? lockedEvent.name : 'Check-in progress'}</h2>
                </div>
                <strong className="qr-progress-pct">{checkInPercent}%</strong>
              </div>
              <div className="qr-progress-track" aria-hidden="true">
                <span style={{ width: `${Math.min(100, Math.max(0, checkInPercent))}%` }} />
              </div>
              <p className="qr-progress-caption">
                <strong>{progress?.checkedInAttendees ?? 0}</strong> of{' '}
                <strong>{progress?.totalExpectedAttendees ?? 0}</strong> expected attendees checked in
                {' · '}
                {progress?.checkedInRegistrations ?? 0}/{progress?.totalConfirmedRegistrations ?? 0} bookings
              </p>

              {Array.isArray(progress?.byPass) && progress.byPass.length > 0 && (
                <div className="qr-pass-breakdown">
                  {progress.byPass.slice(0, 4).map((item) => {
                    const pct = item.expectedAttendees > 0
                      ? Math.round((item.checkedInAttendees / item.expectedAttendees) * 100)
                      : 0
                    return (
                      <div className="qr-pass-breakdown-row" key={`${item.passId}-${item.passName}`}>
                        <div className="qr-pass-breakdown-meta">
                          <span>{item.passName}</span>
                          <strong>{item.checkedInAttendees}/{item.expectedAttendees}</strong>
                        </div>
                        <div className="qr-mini-track" aria-hidden="true">
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="qr-scanner-summary-card">
            <span className="admin-kicker">SCAN BREAKDOWN</span>
            <h2>{lockedEvent ? 'Locked event activity' : 'Entry activity'}</h2>
            <div className="qr-breakdown-grid cols-3">
              <div className="is-allowed">
                <span>Allowed</span>
                <strong>{scanCount?.allowedScanCount ?? 0}</strong>
              </div>
              <div className="is-repeated">
                <span>Repeated</span>
                <strong>{scanCount?.repeatedScanCount ?? 0}</strong>
              </div>
              <div className="is-rejected">
                <span>Rejected</span>
                <strong>{scanCount?.rejectedScanCount ?? 0}</strong>
              </div>
            </div>
            <div className="qr-sidebar-links">
              {admin.canViewScanHistory && (
                <button
                  type="button"
                  className="admin-secondary-button qr-breakdown-link"
                  onClick={() => admin.selectSection('scan-history')}
                >
                  Open scan history →
                </button>
              )}
              {admin.canManageGateStaff && (
                <button
                  type="button"
                  className="admin-secondary-button qr-breakdown-link"
                  onClick={() => admin.selectSection('gate-staff')}
                >
                  Manage gate staff →
                </button>
              )}
            </div>
          </div>

          <div className="qr-scanner-instructions">
            <span className="admin-kicker">GATE CHECKLIST</span>
            <h2>Fast &amp; accurate entry</h2>
            <ol>
              <li>Lock an <strong>Active Event</strong> above to reject passes from other events.</li>
              <li>Enable <strong>Continuous scan</strong> for high-traffic entrance lanes.</li>
              <li>Keep <strong>Strict date &amp; slot</strong> on to block wrong-day or early arrivals.</li>
              <li>Every allowed, repeated, and rejected scan is audited automatically.</li>
            </ol>
          </div>
        </aside>
      </div>
    </section>
  )
}
