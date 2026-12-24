export const HIGHLIGHT_CATEGORIES = [
  {
    key: 'sponsor',
    label: 'Sponsor',
    pluralLabel: 'Sponsors',
    group: 'partner',
    tone: 'sponsor',
    placeholderRole: 'e.g. Title Sponsor, Gold Partner',
    placeholderDesc: 'Highlight what this sponsor brings to the event or their brand story.',
  },
  {
    key: 'chief_guest',
    label: 'Chief Guest',
    pluralLabel: 'Chief Guests',
    group: 'guest',
    tone: 'chief-guest',
    placeholderRole: 'e.g. Guest of Honor, Keynote Dignitary',
    placeholderDesc: 'Share credentials, achievements, and their role in the ceremony.',
  },
  {
    key: 'celebrity',
    label: 'Celebrity',
    pluralLabel: 'Celebrities',
    group: 'guest',
    tone: 'celebrity',
    placeholderRole: 'e.g. Playback Singer, Actor, Headliner',
    placeholderDesc: 'Highlight notable performances, films, or what fans can expect live.',
  },
  {
    key: 'anchor',
    label: 'Anchor / Host',
    pluralLabel: 'Anchors',
    group: 'guest',
    tone: 'anchor',
    placeholderRole: 'e.g. Stage Emcee, Show Host',
    placeholderDesc: 'Introduce the host guiding the show, stage energy, and audience moments.',
  },
  {
    key: 'speaker',
    label: 'Speaker',
    pluralLabel: 'Speakers',
    group: 'guest',
    tone: 'speaker',
    placeholderRole: 'e.g. Industry Leader, Panelist',
    placeholderDesc: 'Share their topic, expertise, and background.',
  },
  {
    key: 'special_guest',
    label: 'Special Guest',
    pluralLabel: 'Special Guests',
    group: 'guest',
    tone: 'special-guest',
    placeholderRole: 'e.g. Jury Member, Featured Artist',
    placeholderDesc: 'Add a short bio or note about their special appearance.',
  },
]

const CATEGORY_MAP = new Map(HIGHLIGHT_CATEGORIES.map((item) => [item.key, item]))

export function getHighlightCategoryMeta(category) {
  return CATEGORY_MAP.get(category) || HIGHLIGHT_CATEGORIES[0]
}

export function getHighlightInitials(name) {
  const cleaned = String(name || '').trim()
  if (!cleaned) return 'SG'
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
}
