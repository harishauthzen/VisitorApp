import { useMemo, useState } from 'react'
import { getEventImageCandidates } from '../utils/eventImages.js'

export default function EventImage({
  event,
  slot = 'card',
  index = 0,
  srcOverride = '',
  includeOppositeSlot = true,
  alt = 'Event',
  className = '',
  loading,
  onLoad,
  onFallbackChange,
}) {
  const candidates = useMemo(
    () => getEventImageCandidates(event, { slot, index, srcOverride, includeOppositeSlot }),
    [event, slot, index, srcOverride, includeOppositeSlot],
  )
  const candidatesKey = candidates.join('|')
  const [fallbackState, setFallbackState] = useState({ key: candidatesKey, idx: 0 })

  const activeIdx = fallbackState.key === candidatesKey
    ? Math.min(fallbackState.idx, Math.max(candidates.length - 1, 0))
    : 0
  const activeSrc = candidates[activeIdx] || ''

  function handleLoad(loadEvent) {
    onLoad?.(loadEvent, { src: activeSrc, usedFallback: activeIdx > 0 })
  }

  function handleError() {
    if (activeIdx + 1 < candidates.length) {
      const nextIdx = activeIdx + 1
      setFallbackState({ key: candidatesKey, idx: nextIdx })
      onFallbackChange?.(true)
    } else {
      onLoad?.(null, { src: activeSrc, usedFallback: true })
    }
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      className={className || undefined}
      loading={loading}
      onLoad={handleLoad}
      onError={handleError}
    />
  )
}
