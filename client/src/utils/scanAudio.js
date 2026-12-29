let sharedAudioContext = null

function getAudioContext() {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return null
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx()
  }
  if (sharedAudioContext.state === 'suspended') {
    sharedAudioContext.resume().catch(() => {})
  }
  return sharedAudioContext
}

function playTone(ctx, { freq, startOffset, duration, type = 'sine', gain = 0.14 }) {
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset)
  amp.gain.setValueAtTime(0.001, ctx.currentTime + startOffset)
  amp.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + startOffset + 0.015)
  amp.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration)
  osc.connect(amp)
  amp.connect(ctx.destination)
  osc.start(ctx.currentTime + startOffset)
  osc.stop(ctx.currentTime + startOffset + duration + 0.01)
}

export function playScanFeedback(kind, { soundEnabled = true } = {}) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'allowed') navigator.vibrate(60)
      else if (kind === 'partial') navigator.vibrate([45, 35, 45])
      else if (kind === 'prompt') navigator.vibrate(35)
      else if (kind === 'repeated') navigator.vibrate([70, 50, 70])
      else navigator.vibrate([120, 55, 120])
    }
  } catch {
    // Ignore unsupported haptics
  }

  if (!soundEnabled) return

  try {
    const ctx = getAudioContext()
    if (!ctx) return
    if (kind === 'allowed') {
      playTone(ctx, { freq: 880, startOffset: 0, duration: 0.11, type: 'sine', gain: 0.15 })
      playTone(ctx, { freq: 1175, startOffset: 0.1, duration: 0.16, type: 'sine', gain: 0.15 })
    } else if (kind === 'partial') {
      playTone(ctx, { freq: 740, startOffset: 0, duration: 0.09, type: 'sine', gain: 0.14 })
      playTone(ctx, { freq: 988, startOffset: 0.09, duration: 0.1, type: 'sine', gain: 0.14 })
      playTone(ctx, { freq: 1175, startOffset: 0.18, duration: 0.12, type: 'sine', gain: 0.12 })
    } else if (kind === 'prompt') {
      playTone(ctx, { freq: 660, startOffset: 0, duration: 0.1, type: 'sine', gain: 0.12 })
    } else if (kind === 'repeated') {
      playTone(ctx, { freq: 520, startOffset: 0, duration: 0.12, type: 'triangle', gain: 0.16 })
      playTone(ctx, { freq: 440, startOffset: 0.14, duration: 0.16, type: 'triangle', gain: 0.16 })
    } else {
      playTone(ctx, { freq: 260, startOffset: 0, duration: 0.16, type: 'sawtooth', gain: 0.1 })
      playTone(ctx, { freq: 195, startOffset: 0.17, duration: 0.22, type: 'sawtooth', gain: 0.1 })
    }
  } catch {
    // Ignore autoplay/WebAudio restrictions
  }
}
