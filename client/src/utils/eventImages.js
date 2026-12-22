import { resolveMediaUrl } from '../models/visitorModel.js'

export const DEFAULT_EVENT_IMAGE_IDS = [
  'photo-1506157786151-b8491531f063',
  'photo-1514525253161-7a46d19cd819',
  'photo-1511795409834-ef04bbd61622',
  'photo-1492684223066-81342ee5ff30',
]

export function buildDefaultEventImageUrl(photoId, width = 1000) {
  return `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=${width}&q=82`
}

export function getDefaultEventImageIndex(event, fallbackIndex = 0) {
  const numericId = Number(event?.id)
  const seed = Number.isFinite(numericId) && numericId > 0
    ? numericId
    : Math.abs(Number(fallbackIndex) || 0)
  return Math.abs(seed) % DEFAULT_EVENT_IMAGE_IDS.length
}

export function getDefaultEventImage(event, { slot = 'card', index = 0 } = {}) {
  const width = slot === 'banner' || slot === 'hero' ? 1600 : 900
  const startIdx = getDefaultEventImageIndex(event, index)
  return buildDefaultEventImageUrl(DEFAULT_EVENT_IMAGE_IDS[startIdx], width)
}

export function getEventImageCandidates(
  event,
  { slot = 'card', index = 0, srcOverride = '', includeOppositeSlot = true } = {},
) {
  const width = slot === 'banner' || slot === 'hero' ? 1600 : 900
  const startIdx = getDefaultEventImageIndex(event, index)

  const primaryUploaded = slot === 'banner' || slot === 'hero'
    ? resolveMediaUrl(event?.bannerImageUrl)
    : resolveMediaUrl(event?.cardImageUrl)
  const secondaryUploaded = includeOppositeSlot
    ? (slot === 'banner' || slot === 'hero'
      ? resolveMediaUrl(event?.cardImageUrl)
      : resolveMediaUrl(event?.bannerImageUrl))
    : ''

  const rotatedDefaults = DEFAULT_EVENT_IMAGE_IDS.map((_, offset) => {
    const photoId = DEFAULT_EVENT_IMAGE_IDS[(startIdx + offset) % DEFAULT_EVENT_IMAGE_IDS.length]
    return buildDefaultEventImageUrl(photoId, width)
  })

  const rawList = [
    srcOverride ? String(srcOverride).trim() : '',
    primaryUploaded,
    secondaryUploaded,
    ...rotatedDefaults,
  ].filter(Boolean)

  return [...new Set(rawList)]
}
