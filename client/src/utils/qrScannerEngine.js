let nativeQrSupportPromise = null
let html5QrcodeModulePromise = null

export async function supportsNativeQrDetector() {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
    return false
  }
  if (!nativeQrSupportPromise) {
    nativeQrSupportPromise = (async () => {
      try {
        if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
          const formats = await window.BarcodeDetector.getSupportedFormats()
          return Array.isArray(formats) && formats.includes('qr_code')
        }
        new window.BarcodeDetector({ formats: ['qr_code'] })
        return true
      } catch {
        return false
      }
    })()
  }
  return nativeQrSupportPromise
}

export async function preloadQrEngine() {
  const hasNative = await supportsNativeQrDetector()
  if (!hasNative && !html5QrcodeModulePromise) {
    html5QrcodeModulePromise = import('html5-qrcode').catch(() => {
      html5QrcodeModulePromise = null
      return null
    })
  }
  return hasNative ? 'native' : 'html5-qrcode'
}

export function describeCameraError(error) {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Camera access requires HTTPS or localhost. Use a secure URL or verify using Token / Booking ID.'
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'This browser does not support camera access. Use Token / Booking ID verification instead.'
  }

  const name = error?.name || ''
  const rawMessage = String(error?.message || '')

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission/i.test(rawMessage)) {
    return 'Camera permission was denied. Allow camera access in your browser address bar, then try again.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /requested device not found|no camera/i.test(rawMessage)) {
    return 'No camera was detected on this device. Connect a webcam or use Token / Booking ID verification.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || /in use|could not start video source/i.test(rawMessage)) {
    return 'Your camera is currently being used by another app or browser tab. Close it and try again.'
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'The selected camera could not match video settings. Try switching cameras or restarting scan.'
  }
  if (name === 'AbortError' || /timed out/i.test(rawMessage)) {
    return 'Camera took too long to respond. Please check camera permissions and try again.'
  }
  return rawMessage || 'Unable to start the camera. Check permissions or use Token / Booking ID verification.'
}

function withTimeout(promise, ms, timeoutMessage) {
  let timerId
  return Promise.race([
    promise.finally(() => {
      if (timerId) window.clearTimeout(timerId)
    }),
    new Promise((_, reject) => {
      timerId = window.setTimeout(() => {
        const err = new Error(timeoutMessage)
        err.name = 'AbortError'
        reject(err)
      }, ms)
    }),
  ])
}

export async function listVideoCameras() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return []
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices
      .filter((device) => device.kind === 'videoinput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Camera ${index + 1}`,
      }))
  } catch {
    return []
  }
}

/**
 * High-speed hybrid QR scanner controller:
 * - Primary: Native hardware BarcodeDetector + direct getUserMedia (fast open, <50ms decode, instant pause/resume)
 * - Fallback: QR-code-only html5-qrcode with warm pause(true)/resume()
 */
export function createQrScannerController({
  videoElement,
  fallbackContainerId,
  onDetect,
}) {
  let mode = null // 'native' | 'html5'
  let stream = null
  let detector = null
  let rafId = 0
  let paused = false
  let stopped = true
  let detectingFrame = false
  let lastScanAt = 0
  let html5Scanner = null

  async function openNativeStream(deviceId) {
    const baseConstraints = deviceId
      ? {
          deviceId: { exact: deviceId },
          width: { ideal: 960 },
          height: { ideal: 540 },
        }
      : {
          facingMode: { ideal: 'environment' },
          width: { ideal: 960 },
          height: { ideal: 540 },
        }

    try {
      return await withTimeout(
        navigator.mediaDevices.getUserMedia({ video: baseConstraints, audio: false }),
        9000,
        'Camera initialization timed out.',
      )
    } catch (firstError) {
      if (
        firstError?.name === 'OverconstrainedError'
        || firstError?.name === 'ConstraintNotSatisfiedError'
        || firstError?.name === 'NotFoundError'
      ) {
        return withTimeout(
          navigator.mediaDevices.getUserMedia({ video: true, audio: false }),
          9000,
          'Camera initialization timed out.',
        )
      }
      throw firstError
    }
  }

  function scheduleNativeLoop() {
    if (stopped || paused || mode !== 'native') return
    rafId = window.requestAnimationFrame(async (timestamp) => {
      if (stopped || paused || mode !== 'native') return

      // ~30 fps decode cadence for near-instant QR detection without starving the main thread
      if (!detectingFrame && timestamp - lastScanAt >= 33 && videoElement?.readyState >= 2) {
        detectingFrame = true
        lastScanAt = timestamp
        try {
          const codes = await detector.detect(videoElement)
          if (!stopped && !paused && Array.isArray(codes) && codes.length > 0) {
            const rawValue = String(codes[0]?.rawValue || '').trim()
            if (rawValue) {
              detectingFrame = false
              onDetect(rawValue)
              return
            }
          }
        } catch {
          // Ignore single-frame decode errors
        } finally {
          detectingFrame = false
        }
      }
      scheduleNativeLoop()
    })
  }

  async function start({ deviceId } = {}) {
    await stop()

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      throw new Error(describeCameraError(null))
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(describeCameraError(null))
    }

    const useNative = await supportsNativeQrDetector()

    if (useNative && videoElement) {
      mode = 'native'
      detector = new window.BarcodeDetector({ formats: ['qr_code'] })
      stream = await openNativeStream(deviceId)
      videoElement.srcObject = stream
      videoElement.muted = true
      videoElement.playsInline = true
      videoElement.setAttribute('playsinline', 'true')

      await withTimeout(
        new Promise((resolve, reject) => {
          const onReady = () => {
            cleanup()
            resolve()
          }
          const onErr = () => {
            cleanup()
            reject(new Error('Unable to display camera feed.'))
          }
          const cleanup = () => {
            videoElement.removeEventListener('loadedmetadata', onReady)
            videoElement.removeEventListener('error', onErr)
          }
          if (videoElement.readyState >= 1) {
            resolve()
            return
          }
          videoElement.addEventListener('loadedmetadata', onReady, { once: true })
          videoElement.addEventListener('error', onErr, { once: true })
        }),
        6000,
        'Camera feed timed out.',
      )

      await videoElement.play()
      stopped = false
      paused = false
      scheduleNativeLoop()
      return { engine: 'native' }
    }

    // Fallback to optimized QR-code-only html5-qrcode for browsers without BarcodeDetector
    mode = 'html5'
    const mod = await (html5QrcodeModulePromise || import('html5-qrcode'))
    const { Html5Qrcode, Html5QrcodeSupportedFormats } = mod
    const qrOnlyFormat = Html5QrcodeSupportedFormats?.QR_CODE ?? 0

    const scanner = new Html5Qrcode(fallbackContainerId, {
      formatsToSupport: [qrOnlyFormat],
      verbose: false,
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },
    })
    html5Scanner = scanner

    const cameraConfig = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' }
    await withTimeout(
      scanner.start(
        cameraConfig,
        {
          fps: 25,
          disableFlip: false,
          videoConstraints: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 960 }, height: { ideal: 540 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 960 }, height: { ideal: 540 } },
        },
        (decodedText) => {
          if (stopped || paused) return
          const cleaned = String(decodedText || '').trim()
          if (cleaned) onDetect(cleaned)
        },
        () => {
          // Ignore frame misses
        },
      ),
      10000,
      'Camera initialization timed out.',
    )

    stopped = false
    paused = false
    return { engine: 'html5-qrcode' }
  }

  function pause() {
    if (stopped || paused) return
    paused = true
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (mode === 'native' && videoElement) {
      try {
        videoElement.pause()
      } catch {
        // Ignore pause errors
      }
    } else if (mode === 'html5' && html5Scanner) {
      try {
        html5Scanner.pause(true)
      } catch {
        // Ignore if not running
      }
    }
  }

  async function resume() {
    if (stopped) return false
    if (!paused) return true
    paused = false
    if (mode === 'native' && videoElement) {
      const tracksLive = stream?.getVideoTracks().some((t) => t.readyState === 'live')
      if (!tracksLive) return false
      try {
        await videoElement.play()
        scheduleNativeLoop()
        return true
      } catch {
        return false
      }
    }
    if (mode === 'html5' && html5Scanner) {
      try {
        html5Scanner.resume()
        return true
      } catch {
        return false
      }
    }
    return false
  }

  async function stop() {
    stopped = true
    paused = false
    detectingFrame = false
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }

    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          // Ignore track stop errors
        }
      })
      stream = null
    }
    if (videoElement) {
      try {
        videoElement.pause()
        videoElement.srcObject = null
      } catch {
        // Ignore video cleanup errors
      }
    }

    const activeHtml5 = html5Scanner
    html5Scanner = null
    if (activeHtml5) {
      try {
        await activeHtml5.stop()
      } catch {
        // Already stopped
      }
      try {
        await activeHtml5.clear()
      } catch {
        // Ignore clear errors
      }
    }
    mode = null
  }

  function isAlive() {
    if (stopped) return false
    if (mode === 'native') {
      return Boolean(stream?.getVideoTracks().some((t) => t.readyState === 'live'))
    }
    return Boolean(html5Scanner)
  }

  return {
    start,
    pause,
    resume,
    stop,
    isAlive,
    getEngine: () => mode,
  }
}
