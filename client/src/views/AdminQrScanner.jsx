import { useEffect, useRef, useState } from 'react'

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
  const scannerRef = useRef(null)
  const startingRef = useRef(false)
  const processingRef = useRef(false)
  const mountedRef = useRef(false)
  const tokenInputRef = useRef(null)

  const [mode, setMode] = useState('camera')
  const [scannerStarted, setScannerStarted] = useState(false)
  const [scannerStarting, setScannerStarting] = useState(false)
  const [scannerVisible, setScannerVisible] = useState(false)
  const [scannerError, setScannerError] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [tokenError, setTokenError] = useState('')

  const result = admin.qrResult
  const scanCount = admin.totalScanCount

  // Stop the camera and remove its video elements
  async function stopScanner() {
    const scanner = scannerRef.current

    if (!scanner) {
      setScannerStarted(false)
      setScannerStarting(false)
      setScannerVisible(false)
      return
    }

    scannerRef.current = null

    try {
      await scanner.stop()
    } catch {
      console.log('Scanner already stopped.')
    }

    try {
      await scanner.clear()
    } catch (error) {
      console.log('Scanner cleanup:', error)
    }

    if (mountedRef.current) {
      setScannerStarted(false)
      setScannerStarting(false)
      setScannerVisible(false)
    }
  }

  // Start the camera only when the admin clicks Start scan
  async function startScanner() {
    if (startingRef.current || scannerRef.current) return

    startingRef.current = true
    processingRef.current = false
    setMode('camera')
    setScannerStarting(true)
    setScannerError('')
    setTokenError('')
    setScannerVisible(true)

    try {
      const { Html5Qrcode } = await import('html5-qrcode')

      if (!mountedRef.current) return

      const scanner = new Html5Qrcode('admin-qr-reader')
      scannerRef.current = scanner

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight)
            const edge = Math.max(160, Math.min(250, Math.floor(minEdge * 0.72)))
            return { width: edge, height: edge }
          },
          aspectRatio: 1,
        },
        async (decodedText) => {
          // Ignore duplicate detections of the same QR
          if (processingRef.current) return

          processingRef.current = true

          // Hide the scanner immediately and stop the camera
          await stopScanner()

          // Verify the scanned token once
          await admin.verifyQr(decodedText)
        },
        () => {
          // Ignore normal frame-by-frame scan failures
        },
      )

      if (mountedRef.current) {
        setScannerStarted(true)
      } else {
        try {
          await scanner.stop()
          await scanner.clear()
        } catch {
          // Ignore teardown errors when component is already unmounted
        }
      }
    } catch (error) {
      console.error('Unable to start QR scanner:', error)

      scannerRef.current = null

      if (mountedRef.current) {
        setScannerError(
          error.message || 'Unable to access the camera.',
        )
        setScannerVisible(false)
        setScannerStarted(false)
      }
    } finally {
      startingRef.current = false
      if (mountedRef.current) setScannerStarting(false)
    }
  }

  // Stop camera when navigating away from this component
  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false

      const scanner = scannerRef.current
      scannerRef.current = null

      if (scanner) {
        scanner
          .stop()
          .catch(() => {})
          .finally(() => {
            scanner.clear().catch(() => {})
          })
      }
    }
  }, [])

  async function switchMode(nextMode) {
    if (nextMode === mode && !result && !admin.qrError) return
    if (nextMode === 'token') {
      processingRef.current = true
      await stopScanner()
    }
    admin.resetQrVerification()
    setScannerError('')
    setTokenError('')
    setMode(nextMode)

    if (nextMode === 'token') {
      window.requestAnimationFrame(() => {
        tokenInputRef.current?.focus()
      })
    }
  }

  async function handleStopScan() {
    processingRef.current = true
    await stopScanner()
  }

  async function handleScanNext() {
    await stopScanner()

    admin.resetQrVerification()

    processingRef.current = false
    setScannerError('')
    setTokenError('')
    setMode('camera')

    // Start only after the previous camera is cleaned up
    setTimeout(() => {
      if (mountedRef.current) {
        startScanner()
      }
    }, 150)
  }

  async function handleVerifyAnotherToken() {
    await stopScanner()
    admin.resetQrVerification()
    setScannerError('')
    setTokenError('')
    setTokenInput('')
    setMode('token')
    window.requestAnimationFrame(() => {
      tokenInputRef.current?.focus()
    })
  }

  async function handleTokenSubmit(event) {
    event.preventDefault()
    const cleaned = tokenInput.trim()
    if (!cleaned) {
      setTokenError('Enter or paste a visitor QR token to verify.')
      tokenInputRef.current?.focus()
      return
    }

    setTokenError('')
    setScannerError('')
    await stopScanner()

    const verified = await admin.verifyQr(cleaned)
    if (verified) {
      setTokenInput('')
    }
  }

  async function handlePasteToken() {
    setTokenError('')
    if (!navigator.clipboard?.readText) {
      setTokenError('Clipboard paste is unavailable in this browser. Paste manually with Ctrl+V.')
      tokenInputRef.current?.focus()
      return
    }
    try {
      const clipboardText = await navigator.clipboard.readText()
      if (!clipboardText.trim()) {
        setTokenError('Your clipboard is empty.')
      } else {
        setTokenInput(clipboardText.trim())
      }
      tokenInputRef.current?.focus()
    } catch {
      setTokenError('Allow clipboard access or paste manually into the input.')
      tokenInputRef.current?.focus()
    }
  }

  const showingResult = !admin.qrLoading && Boolean(result || admin.qrError)

  return (
    <section className="qr-scanner-page">
      <div className="admin-page-title qr-scanner-header">
        <div className="qr-scanner-heading">
          <span className="admin-kicker">ENTRY CONTROL</span>
          <h1>Scan QR</h1>
          <p>Verify visitor tickets using your camera or by entering the QR token string.</p>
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
          <button
            type="button"
            className="admin-secondary-button qr-history-link"
            onClick={() => admin.selectSection('scan-history')}
          >
            Scan history →
          </button>
        </div>
      </div>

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
              <span>Verify by token</span>
            </button>
          </div>

          {/* Camera mode */}
          {mode === 'camera' && scannerVisible && !showingResult && !admin.qrLoading && (
            <div className="qr-camera-panel">
              <div
                id="admin-qr-reader"
                className="admin-qr-reader"
              />

              <p className="qr-camera-hint">
                Point the camera at the visitor&apos;s QR code.
              </p>

              <button
                type="button"
                className="admin-danger-button"
                onClick={handleStopScan}
                disabled={!scannerStarted && !scannerStarting}
              >
                Stop scan
              </button>
            </div>
          )}

          {mode === 'camera' && !scannerVisible && !admin.qrLoading && !showingResult && !scannerError && (
            <div className="qr-scanner-idle">
              <div className="qr-camera-icon" aria-hidden="true">▦</div>
              <h2>Ready to scan</h2>
              <p>Start the camera when the visitor&apos;s ticket is ready, or switch to token verification.</p>

              <div className="qr-idle-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={startScanner}
                >
                  Start camera scan
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => switchMode('token')}
                >
                  Enter token instead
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
              <p className="qr-result-message">Allow camera access in your browser, or verify using the visitor&apos;s QR token string.</p>

              <div className="qr-result-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={startScanner}
                >
                  Try camera again
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => switchMode('token')}
                >
                  Verify by token
                </button>
              </div>
            </div>
          )}

          {/* Manual string token mode */}
          {mode === 'token' && !admin.qrLoading && !showingResult && (
            <form className="qr-token-form" onSubmit={handleTokenSubmit}>
              <div className="qr-token-intro">
                <h2>Verify with QR token</h2>
                <p>Paste or type the visitor&apos;s registration QR token string when a camera isn&apos;t available or a screen can&apos;t be scanned.</p>
              </div>

              <label className="qr-token-label" htmlFor="qr-token-input">
                <span>QR token string</span>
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
                    placeholder="e.g. 9f3c2e10-..."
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
                        tokenInputRef.current?.focus()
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
                  Verify token →
                </button>
              </div>
            </form>
          )}

          {/* Loading state during verification */}
          {admin.qrLoading && (
            <div className="qr-verification-loading">
              <span className="qr-loading-spinner" />
              <strong>Verifying registration…</strong>
              <p>Please wait while the server checks this QR token.</p>
            </div>
          )}

          {/* Verification result */}
          {showingResult && (
            <div
              className={`qr-result ${
                result?.valid
                  ? 'qr-result-success'
                  : result?.repeated
                    ? 'qr-result-warning'
                    : 'qr-result-error'
              }`}
              role="status"
            >
              <div className="qr-result-top">
                <span className="qr-result-symbol">
                  {result?.valid
                    ? '✓'
                    : result?.repeated
                      ? '!'
                      : '×'}
                </span>
                <div>
                  <h2>
                    {result?.valid
                      ? 'Entry allowed'
                      : result?.repeated
                        ? 'Already checked in'
                        : 'Verification failed'}
                  </h2>
                  {(result?.valid || result?.repeated) && (
                    <span className="qr-result-badge">
                      Check-in #{result?.scanCount ?? 1}
                    </span>
                  )}
                </div>
              </div>

              {(result?.message || admin.qrError) && (
                <p className="qr-result-message">{result?.message || admin.qrError}</p>
              )}

              {(result?.attendeeName || result?.event || result?.pass || result?.quantity != null || result?.selectedDate) && (
                <dl className="qr-result-details">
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
                    <div><dt>Quantity</dt><dd>{result.quantity} {Number(result.quantity) === 1 ? 'person' : 'people'}</dd></div>
                  )}
                  {result?.selectedDate && (
                    <div><dt>Visit date</dt><dd>{formatVisitDate(result.selectedDate)}</dd></div>
                  )}
                  {result?.status && (
                    <div><dt>Status</dt><dd className="qr-result-status-text">{result.status}</dd></div>
                  )}
                </dl>
              )}

              <div className="qr-result-actions">
                <button
                  type="button"
                  className="admin-primary-button"
                  onClick={handleScanNext}
                >
                  Scan next QR
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={handleVerifyAnotherToken}
                >
                  Verify another token
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="qr-scanner-sidebar">
          <div className="qr-scanner-summary-card">
            <span className="admin-kicker">SCAN BREAKDOWN</span>
            <h2>Entry activity</h2>
            <div className="qr-breakdown-grid">
              <div>
                <span>Allowed</span>
                <strong>{scanCount?.allowedScanCount ?? 0}</strong>
              </div>
              <div>
                <span>Repeated</span>
                <strong>{scanCount?.repeatedScanCount ?? 0}</strong>
              </div>
            </div>
            <button
              type="button"
              className="admin-secondary-button qr-breakdown-link"
              onClick={() => admin.selectSection('scan-history')}
            >
              Manage scan history →
            </button>
          </div>

          <div className="qr-scanner-instructions">
            <span className="admin-kicker">HOW IT WORKS</span>
            <h2>Verify a registration</h2>

            <ol>
              <li>Choose <strong>Camera scan</strong> or <strong>Verify by token</strong>.</li>
              <li>Scan the visitor&apos;s QR code or paste their token string.</li>
              <li>The server verifies confirmation status, date, and check-in count.</li>
              <li>Every verified scan is saved automatically to <strong>Scan History</strong>.</li>
            </ol>
          </div>
        </aside>
      </div>
    </section>
  )
}
