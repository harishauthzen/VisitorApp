import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import NameInput from './NameInput.jsx'
import DateTimePicker from './DateTimePicker.jsx'
import EventImage from './EventImage.jsx'
import NotificationBell from './NotificationBell.jsx'
import {
  ContactPage,
  CookieConsentBanner,
  FaqPage,
  LegalDocumentPage,
  NotFoundPage,
} from './PublicPages.jsx'
import { sanitizeName } from '../utils/nameText.js'
import { formatDateKey, getBrowserTimeZone, getDateTimeParts } from '../utils/eventTime.js'
import { formatEventTimestamp, getEventStateMeta } from '../utils/eventState.js'
import { downloadEventTicket } from '../utils/ticketDownload.js'
import { formatEntityRef } from '../utils/publicId.js'
import { resolveMediaUrl, visitorModel } from '../models/visitorModel.js'
import {
  getHighlightCategoryMeta,
  getHighlightInitials,
} from '../utils/highlights.js'
import { QRCodeSVG } from 'qrcode.react'

function getOrganizerInitials(organizer) {
  const raw = organizer?.name || organizer?.company || organizer?.email || 'O'
  return String(raw)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'O'
}

function dateLabel(value, options = { month: 'short', day: 'numeric', year: 'numeric' }, timeZone) {
  if (!value) return 'Date to be announced'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date to be announced'
    : date.toLocaleDateString('en-US', { ...options, ...(timeZone ? { timeZone } : {}) })
}

function timeLabel(value, timeZone) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {}),
    })
}

function formatMoney(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

function formatDate(value, withTime = false) {
  if (!value) return 'Not set'
  if (!withTime) {
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim())
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch.map(Number)
      return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    }
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not set'
  return date.toLocaleString('en-IN', withTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { day: '2-digit', month: 'short', year: 'numeric' })
}

function formatPrice(value) {
  const amount = Number(value || 0)
  return amount === 0
    ? 'Free'
    : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
}

function Header({ visitor, scrolled, scrollProgressRef }) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const profileMenuRef = useRef(null)

  useEffect(() => {
    if (!profileMenuOpen) return undefined

    function closeOnOutsideClick(event) {
      if (!profileMenuRef.current?.contains(event.target)) setProfileMenuOpen(false)
    }

    function closeOnEscape(event) {
      if (event.key === 'Escape') setProfileMenuOpen(false)
    }

    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [profileMenuOpen])

  function navigateTo(page) {
    setProfileMenuOpen(false)
    visitor.openPage(page)
  }

  return (
    <header className={`site-header${scrolled ? ' is-scrolled' : ''}`}>
      <a className="brand" href="/" aria-label="Gather home" onClick={(event) => {
        event.preventDefault()
        visitor.openPage('discover')
      }}>
        <span className="brand-mark" aria-hidden="true">g</span>
        <span>gather<span className="brand-period">.</span></span>
      </a>
      <div className="header-actions">
        {visitor.isStaff && <button className="return-user-button" onClick={visitor.returnToAdmin}>← <span>{visitor.isSuperAdmin ? 'Super Admin' : visitor.role === 'gate_staff' ? 'Gate scanner' : 'Organizer panel'}</span></button>}
        {visitor.token && (
          <NotificationBell
            token={visitor.token}
            variant="visitor"
            refreshSignal={visitor.notifRefreshSignal}
          />
        )}
        {visitor.token ? (
          <div className="account-menu" ref={profileMenuRef} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setProfileMenuOpen(false)
          }}>
            <button className="account-button" aria-haspopup="menu" aria-expanded={profileMenuOpen} onClick={() => setProfileMenuOpen(!profileMenuOpen)}>
              <span className="account-avatar">{visitor.email?.[0]?.toUpperCase() || 'V'}</span>
            </button>
            {profileMenuOpen && <div className="profile-popover" role="menu">
              <div className="profile-popover-heading">
                <span className="profile-popover-avatar" aria-hidden="true">{visitor.email?.[0]?.toUpperCase() || 'V'}</span>
                <div className="profile-popover-meta">
                  <strong>{visitor.email || 'Gather account'}</strong>
                  <span className="profile-popover-role">{visitor.isSuperAdmin ? 'Super Admin' : visitor.role === 'organizer' ? 'Event Organizer' : visitor.role === 'gate_staff' ? 'Gate Staff' : 'Visitor account'}</span>
                </div>
              </div>
              <div className="profile-popover-divider" />
              <button
                className={visitor.activePage === 'profile' ? 'is-active' : ''}
                role="menuitem"
                onClick={() => navigateTo('profile')}
              >
                <Icon name="user" className="popover-item-icon" />
                <span>Profile</span>
                <span className="popover-item-arrow" aria-hidden="true">→</span>
              </button>
              <button
                className={visitor.activePage === 'my-events' ? 'is-active' : ''}
                role="menuitem"
                onClick={() => navigateTo('my-events')}
              >
                <Icon name="calendar" className="popover-item-icon" />
                <span>My events</span>
                <span className="popover-item-arrow" aria-hidden="true">→</span>
              </button>
              <div className="profile-popover-divider" />
              <button className="profile-logout" role="menuitem" onClick={() => { setProfileMenuOpen(false); visitor.signOut() }}>
                <Icon name="logout" className="popover-item-icon" />
                <span>Log out</span>
              </button>
            </div>}
          </div>
        ) : (
          <button className="sign-in-button" onClick={() => visitor.setAuthOpen(true)}>Sign in <span aria-hidden="true">↗</span></button>
        )}
      </div>
      <div className="header-scroll-track" aria-hidden="true">
        <span className="header-scroll-bar" ref={scrollProgressRef} />
      </div>
    </header>
  )
}

function Hero({ featuredEvent, onExplore, onOpenFeatured }) {
  const canOpenFeatured = Boolean(featuredEvent && onOpenFeatured)

  return (
    <section className="hero" id="top">
      <div className="hero-ambient" aria-hidden="true">
        <span className="hero-orb hero-orb-emerald" />
        <span className="hero-orb hero-orb-gold" />
      </div>
      <div className="hero-copy">
        <p className="eyebrow hero-stagger hero-stagger-1">
          <span className="eyebrow-dot" /> GOOD THINGS HAPPEN TOGETHER
        </p>
        <h1 className="hero-stagger hero-stagger-2">
          Make room for<br /><span>something memorable.</span>
        </h1>
        <p className="hero-description hero-stagger hero-stagger-3">
          Find your next favorite thing, from the people making it happen.
        </p>
        <div className="hero-cta-row hero-stagger hero-stagger-4">
          <button className="primary-button hero-button" onClick={onExplore}>
            Explore what’s on <span aria-hidden="true">↓</span>
          </button>
          <a className="hero-secondary-link" href="#about">
            How it works <span aria-hidden="true">↗</span>
          </a>
        </div>
        <div className="hero-footnote hero-stagger hero-stagger-5">
          <span className="avatar-stack"><i>J</i><i>M</i><i>A</i></span>
          <span>Good company. Better plans.</span>
        </div>
      </div>
      <div className={`hero-visual${canOpenFeatured ? ' is-interactive' : ''}`} role="region" aria-label="Featured live event">
        <EventImage
          event={featuredEvent}
          slot="hero"
          alt={featuredEvent ? `${featuredEvent.name} featured event` : 'A crowd gathered beneath the lights at a live event'}
        />
        <div className="hero-image-shade" />
        <div className="image-caption">
          <div className="image-caption-copy">
            <span className="caption-kicker">THE NEXT GOOD PLAN</span>
            <strong>{featuredEvent?.name || 'A little more life, together.'}</strong>
            <span>
              {featuredEvent
                ? `${dateLabel(featuredEvent.startDate)}${featuredEvent.location ? ` · ${featuredEvent.location}` : ''}${featuredEvent.organizer?.company || featuredEvent.organizer?.name ? ` · By ${featuredEvent.organizer.company || featuredEvent.organizer.name}` : ''}`
                : 'Discover experiences worth leaving home for.'}
            </span>
          </div>
          {canOpenFeatured && (
            <button
              type="button"
              className="hero-featured-cta"
              onClick={() => onOpenFeatured(featuredEvent)}
              aria-label={`View featured event ${featuredEvent.name}`}
            >
              View <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
        <span className="hero-sticker" aria-hidden="true">BE<br />THERE</span>
      </div>
    </section>
  )
}

function MaintenanceIcon({ className = 'maint-svg-icon', spin = false }) {
  return (
    <svg
      className={`${className}${spin ? ' is-spinning' : ''}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" />
    </svg>
  )
}

function MaintenanceCogIcon({ className = 'maint-cog-icon' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  )
}

function EventCard({ event, index, onOpen, isMaintenanceMode = false }) {
  const meta = getEventStateMeta(event)
  const ended = meta.bookingState === 'ended'
  const inMaintenance = Boolean(isMaintenanceMode && !ended)
  const timeZone = event.timeZone || getBrowserTimeZone()
  const organizer = event.organizer
  const organizerName = organizer?.name || organizer?.company || ''
  const startMonth = dateLabel(event.startDate, { month: 'short' }, timeZone).toUpperCase()
  const startDay = dateLabel(event.startDate, { day: '2-digit' }, timeZone)
  const hasValidDate = startMonth !== 'DATE TO BE ANNOUNCED' && /^\d{1,2}$/.test(startDay)
  const isLiveNow = !inMaintenance && meta.eventPhase === 'ongoing' && meta.bookingState === 'active'
  const cardBadgeTone = inMaintenance ? 'maintenance' : isLiveNow ? 'ongoing' : meta.tone
  const statusNote = inMaintenance
    ? ''
    : meta.bookingState === 'upcoming' && event.bookingStartDate
      ? `Opens ${formatEventTimestamp(event.bookingStartDate, timeZone)}`
      : isLiveNow
        ? 'Live now'
        : ended
          ? 'Past event'
          : ''
  const statusNoteTone = isLiveNow ? 'ongoing' : meta.tone

  return (
    <article className={`event-card${ended ? ' event-card-ended' : ''}${inMaintenance ? ' event-card-maintenance' : ''}`}>
      <button
        type="button"
        className="event-image-button"
        onClick={() => onOpen(event)}
        aria-label={ended ? `View past event ${event.name}` : `View ${event.name}`}
      >
        <EventImage event={event} slot="card" index={index} alt={`${event.name} event`} loading="lazy" />
        <span className={`image-category badge-${cardBadgeTone}`}>
          {inMaintenance ? <MaintenanceIcon className="maint-badge-icon" /> : <i aria-hidden="true" />}
          {inMaintenance ? 'In Maintenance' : meta.visitorCardBadge}
        </span>
        {hasValidDate && (
          <span className="card-date-chip" aria-hidden="true">
            <small>{startMonth}</small>
            <strong>{startDay}</strong>
          </span>
        )}
        {inMaintenance && (
          <span className="card-maintenance-strip" aria-hidden="true">
            <span className="card-maintenance-strip-inner">
              <MaintenanceCogIcon className="maint-strip-cog" />
              <span>Bookings temporarily paused</span>
            </span>
            <span className="maint-loading-track"><span className="maint-loading-bar" /></span>
          </span>
        )}
        <span className="image-arrow" aria-hidden="true">↗</span>
      </button>
      <div className="event-card-content">
        <div className="event-card-date-row">
          <span className="event-card-date">
            {dateLabel(event.startDate, { month: 'short', day: 'numeric', year: 'numeric' }, timeZone)}
            {timeLabel(event.startDate, timeZone) ? ` · ${timeLabel(event.startDate, timeZone)}` : ''}
          </span>
          {statusNote && <span className={`event-card-state-note tone-${statusNoteTone}`}>{statusNote}</span>}
        </div>
        <h3>
          <button type="button" className="event-card-title-link" onClick={() => onOpen(event)}>
            {event.name}
          </button>
        </h3>
        <p className="event-card-description">{event.description || 'A good reason to get out, meet up, and make a day of it.'}</p>
        {organizerName && (
          <div className="event-card-organizer-minimal" aria-label={`Organized by ${organizerName}`}>
            <span className="card-organizer-logo" aria-hidden="true">
              {getOrganizerInitials(organizer)}
            </span>
            <span className="card-organizer-host-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
            </span>
            <span className="card-organizer-name" title={organizerName}>{organizerName}</span>
          </div>
        )}
        <div className="event-card-meta">
          <span className="event-card-location" title={event.location || 'Location to be announced'}>
            <svg className="card-meta-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            <span>{event.location || 'Location to be announced'}</span>
          </span>
          <button
            type="button"
            className={`event-card-cta-pill${ended ? ' is-archive' : ''}${inMaintenance ? ' is-maintenance-view' : ''}`}
            onClick={() => onOpen(event)}
            aria-label={ended ? `View past details for ${event.name}` : `Details for ${event.name}`}
          >
            {ended || inMaintenance ? 'View details' : 'Explore'} <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </article>
  )
}

function HighlightProfileModal({ item, onClose }) {
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  if (!item) return null
  const isSponsor = item.category === 'sponsor'
  const catMeta = getHighlightCategoryMeta(item.category)
  const imgSrc = resolveMediaUrl(item.imageUrl)
  const desc = (item.description || '').trim()

  return createPortal(
    <div
      className="visitor-spotlight-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section
        className="visitor-spotlight-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="visitor-spotlight-title"
      >
        <button
          type="button"
          className="visitor-spotlight-close"
          onClick={onClose}
          aria-label="Close details"
        >
          ×
        </button>

        <div className="visitor-spotlight-header">
          {isSponsor ? (
            <div className={`visitor-spotlight-logo${imgSrc ? ' has-image' : ''}`}>
              {imgSrc ? (
                <img src={imgSrc} alt={item.name} />
              ) : (
                <span className="visitor-avatar-monogram tone-sponsor">
                  {getHighlightInitials(item.name)}
                </span>
              )}
            </div>
          ) : (
            <div className="visitor-spotlight-avatar">
              {imgSrc ? (
                <img src={imgSrc} alt={item.name} />
              ) : (
                <span className={`visitor-avatar-monogram tone-${catMeta.tone}`}>
                  {getHighlightInitials(item.name)}
                </span>
              )}
            </div>
          )}

          <span className={`visitor-spotlight-kicker tone-${catMeta.tone}`}>
            {isSponsor ? (item.roleTitle || 'Official Sponsor') : catMeta.label}
          </span>
          <h2 id="visitor-spotlight-title">{item.name}</h2>
          {!isSponsor && item.roleTitle && (
            <p className="visitor-spotlight-role">{item.roleTitle}</p>
          )}
        </div>

        <div className="visitor-spotlight-body">
          <p className={desc ? 'visitor-spotlight-desc' : 'visitor-spotlight-desc is-muted'}>
            {desc || (isSponsor
              ? `${item.name} is an official partner supporting this event.`
              : `${item.name} is featured as ${catMeta.label} for this event.`)}
          </p>
        </div>
      </section>
    </div>,
    document.body,
  )
}

function GuestAvatarItem({ item, onSelect }) {
  const catMeta = getHighlightCategoryMeta(item.category)
  const imgSrc = resolveMediaUrl(item.imageUrl)
  const hasDesc = Boolean((item.description || '').trim())

  return (
    <button
      type="button"
      className="visitor-avatar-item"
      onClick={() => onSelect(item)}
      aria-label={`View details for ${item.name}`}
    >
      <span className="visitor-avatar-ring">
        <span className="visitor-avatar-circle">
          {imgSrc ? (
            <img src={imgSrc} alt={item.name} loading="lazy" />
          ) : (
            <span className={`visitor-avatar-monogram tone-${catMeta.tone}`}>
              {getHighlightInitials(item.name)}
            </span>
          )}
        </span>
      </span>
      <strong className="visitor-avatar-name">{item.name}</strong>
      {item.roleTitle && <span className="visitor-avatar-role">{item.roleTitle}</span>}
      {hasDesc && <span className="visitor-avatar-cta">View bio →</span>}
    </button>
  )
}

function SponsorLogoItem({ item, onSelect, duplicate = false }) {
  const imgSrc = resolveMediaUrl(item.imageUrl)
  const hasDesc = Boolean((item.description || '').trim())

  return (
    <button
      type="button"
      className="visitor-logo-item"
      onClick={() => onSelect(item)}
      tabIndex={duplicate ? -1 : undefined}
      aria-label={duplicate ? undefined : `View details for sponsor ${item.name}`}
    >
      <span className={`visitor-logo-stage${imgSrc ? ' has-image' : ''}`}>
        {imgSrc ? (
          <img src={imgSrc} alt={duplicate ? '' : item.name} loading="lazy" />
        ) : (
          <span className="visitor-logo-wordmark">
            {getHighlightInitials(item.name)}
          </span>
        )}
      </span>
      <strong className="visitor-logo-name">{item.name}</strong>
      <span className="visitor-logo-tier">
        {item.roleTitle || (hasDesc ? 'Partner · View details' : 'Official Sponsor')}
      </span>
    </button>
  )
}

function SponsorMarquee({ items, onSelect, paused = false }) {
  const repeatPerHalf = items.length >= 6 ? 1 : Math.ceil(6 / items.length)
  const halfTrack = []
  for (let r = 0; r < repeatPerHalf; r += 1) {
    for (let i = 0; i < items.length; i += 1) {
      halfTrack.push({ item: items[i], key: `${r}-${items[i].id}` })
    }
  }
  const durationSeconds = Math.max(44, Math.round(halfTrack.length * 8.8))

  return (
    <div
      className={`visitor-sponsor-marquee${paused ? ' is-paused' : ''}`}
      style={{ '--sponsor-marquee-duration': `${durationSeconds}s` }}
      aria-label="Event sponsors carousel"
    >
      <div className="visitor-sponsor-marquee-track">
        <div className="visitor-sponsor-marquee-set">
          {halfTrack.map(({ item, key }, idx) => (
            <SponsorLogoItem
              key={`a-${key}`}
              item={item}
              onSelect={onSelect}
              duplicate={idx >= items.length}
            />
          ))}
        </div>
        <div className="visitor-sponsor-marquee-set" aria-hidden="true">
          {halfTrack.map(({ item, key }) => (
            <SponsorLogoItem
              key={`b-${key}`}
              item={item}
              onSelect={onSelect}
              duplicate
            />
          ))}
        </div>
      </div>
    </div>
  )
}

const SHOWCASE_CATEGORY_ORDER = [
  { key: 'chief_guest', heading: 'Chief Guests' },
  { key: 'celebrity', heading: 'Celebrities' },
  { key: 'anchor', heading: 'Anchors & Hosts' },
  { key: 'speaker', heading: 'Speakers' },
  { key: 'special_guest', heading: 'Special Guests' },
  { key: 'sponsor', heading: 'Sponsors' },
]

function EventHighlightsShowcase({ highlights }) {
  const [activeItem, setActiveItem] = useState(null)

  const ordered = [...highlights].sort(
    (a, b) => (Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)) || (Number(a.id ?? 0) - Number(b.id ?? 0)),
  )

  const groups = SHOWCASE_CATEGORY_ORDER
    .map((group) => ({
      ...group,
      items: ordered.filter((item) => item.category === group.key),
    }))
    .filter((group) => group.items.length > 0)

  if (!groups.length) return null

  return (
    <section className="event-highlights-band" aria-label="Event guests and sponsors">
      <div className="event-highlights-inner">
        {groups.map((group) => {
          const isSponsorGroup = group.key === 'sponsor'
          return (
            <ScrollReveal key={group.key} className="event-highlights-group">
              <div className="event-highlights-group-head">
                <h2 className="event-highlights-heading">{group.heading}</h2>
                <span className="event-highlights-hint">
                  {isSponsorGroup ? 'Select a partner for details' : 'Select a profile to read bio'}
                </span>
              </div>

              {isSponsorGroup ? (
                <SponsorMarquee
                  items={group.items}
                  onSelect={setActiveItem}
                  paused={Boolean(activeItem)}
                />
              ) : (
                <div className="visitor-avatar-grid">
                  {group.items.map((item) => (
                    <GuestAvatarItem key={item.id} item={item} onSelect={setActiveItem} />
                  ))}
                </div>
              )}
            </ScrollReveal>
          )
        })}
      </div>

      {activeItem && (
        <HighlightProfileModal item={activeItem} onClose={() => setActiveItem(null)} />
      )}
    </section>
  )
}

function EventDetails({
  event,
  loading,
  onClose,
  onReserve,
  isMaintenanceMode = false,
  maintenanceNotice = '',
}) {
  const detailHeroRef = useRef(null)
  const [showFloatingTape, setShowFloatingTape] = useState(false)
  const meta = event ? getEventStateMeta(event) : null
  const ended = meta?.bookingState === 'ended'
  const inMaintenance = Boolean(event && !loading && isMaintenanceMode && !ended)

  useEffect(() => {
    if (!inMaintenance) return undefined
    let frameId = 0
    const evaluateVisibility = () => {
      frameId = 0
      const heroEl = detailHeroRef.current
      if (!heroEl) {
        setShowFloatingTape(false)
        return
      }
      const heroBottom = heroEl.getBoundingClientRect().bottom
      const isCompactViewport = window.innerWidth <= 768
      const minScrollY = isCompactViewport ? 90 : 120
      const clearThreshold = isCompactViewport
        ? Math.min(window.innerHeight * 0.38, 250)
        : Math.min(window.innerHeight * 0.42, 340)
      const visible = window.scrollY > minScrollY && heroBottom <= clearThreshold
      setShowFloatingTape((prev) => (prev === visible ? prev : visible))
    }
    const handleScrollOrResize = () => {
      if (frameId) return
      frameId = window.requestAnimationFrame(evaluateVisibility)
    }
    evaluateVisibility()
    window.addEventListener('scroll', handleScrollOrResize, { passive: true })
    window.addEventListener('resize', handleScrollOrResize, { passive: true })
    return () => {
      if (frameId) window.cancelAnimationFrame(frameId)
      window.removeEventListener('scroll', handleScrollOrResize)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [inMaintenance, event?.id])

  if (loading) return <section className="event-detail-page"><div className="event-detail-state">Loading event details…</div></section>
  if (!event) return <section className="event-detail-page"><div className="event-detail-state"><h1>Event unavailable</h1><button className="secondary-button" onClick={onClose}>Back to events</button></div></section>

  const passes = Array.isArray(event.passes) ? event.passes.filter((pass) => pass.isActive !== false) : []
  const timeZone = event.timeZone || getBrowserTimeZone()
  const isLiveNow = !inMaintenance && meta.eventPhase === 'ongoing' && meta.bookingState === 'active'
  const heroTone = isLiveNow ? 'ongoing' : meta.tone
  const heroStatusLabel = isLiveNow ? 'Live Now · Open' : meta.label
  const effectiveTone = inMaintenance ? 'maintenance' : meta.tone
  const effectiveStatusLabel = inMaintenance ? 'Temporarily Paused' : meta.label
  const organizer = event.organizer
  const hasOrganizerDetails = Boolean(
    organizer && (organizer.name || organizer.company || organizer.email || organizer.phone),
  )
  const dateRangeLabel = `${dateLabel(event.startDate, undefined, timeZone)}${event.endDate && getDateTimeParts(event.endDate, timeZone).date !== getDateTimeParts(event.startDate, timeZone).date ? ` – ${dateLabel(event.endDate, undefined, timeZone)}` : ''}`
  const startTimeFormatted = timeLabel(event.startDate, timeZone) || 'See event schedule'
  const bookingWindowSummary = event.bookingStartDate && event.bookingEndDate
    ? `${formatEventTimestamp(event.bookingStartDate, timeZone)} – ${formatEventTimestamp(event.bookingEndDate, timeZone)}`
    : event.bookingStartDate
      ? `Opens ${formatEventTimestamp(event.bookingStartDate, timeZone)}`
      : event.bookingEndDate
        ? `Open until ${formatEventTimestamp(event.bookingEndDate, timeZone)}`
        : ''
  const startingPrice = passes.length
    ? Math.min(...passes.map((pass) => Number(event.dynamicPricingEnabled && !event.timeSlotsEnabled ? (pass.currentPrice ?? pass.price) : pass.price) || 0))
    : null
  const canJumpToPasses = !inMaintenance && meta.canBook && passes.length > 0

  const hasHighlights = Boolean(
    event.highlightsEnabled && Array.isArray(event.highlights) && event.highlights.length > 0,
  )

  return (
    <article className={`event-detail-page${ended ? ' is-ended-event' : ''}${inMaintenance ? ' is-maintenance-event' : ''}${hasHighlights ? ' has-highlights' : ''}`}>
      <div className="event-detail-toolbar">
        <button type="button" className="event-back-button" onClick={onClose}>← <span>All events</span></button>
        <div className="event-detail-toolbar-badges">
          {event.publicId && <span className="visitor-reg-ref">{event.publicId}</span>}
          {!inMaintenance && (
            <span className={`visitor-event-pill tone-${heroTone}`}>
              <i aria-hidden="true" />
              {heroStatusLabel}
            </span>
          )}
        </div>
      </div>

      <div ref={detailHeroRef} className={`event-detail-hero${ended ? ' is-ended-hero' : ''}${inMaintenance ? ' is-maintenance-hero' : ''}`}>
        <EventImage event={event} slot="banner" alt={`${event.name} event banner`} />
        <div className="event-detail-hero-shade" />
        {inMaintenance && (
          <div className="hero-maintenance-ribbon" role="status">
            <div className="hero-maintenance-ribbon-copy">
              <MaintenanceCogIcon className="maint-strip-cog" />
              <span><strong>Scheduled Maintenance</strong> — Ticket bookings are temporarily paused</span>
            </div>
            <span className="maint-loading-track" aria-hidden="true"><span className="maint-loading-bar" /></span>
          </div>
        )}
        <div className="event-detail-title">
          <div className="event-detail-hero-top">
            <span className="detail-kicker">
              {organizer?.company ? `PRESENTED BY ${organizer.company.toUpperCase()}` : 'GATHER EXPERIENCE'}
            </span>
            {!inMaintenance && (
              <span className={`hero-status-chip tone-${heroTone}`}>
                <i aria-hidden="true" />
                {heroStatusLabel}
              </span>
            )}
          </div>
          <h1>{event.name}</h1>
          <div className="event-detail-hero-pills">
            <span className="hero-meta-pill">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
              </svg>
              {dateRangeLabel}
            </span>
            <span className="hero-meta-pill">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" />
              </svg>
              {event.location || 'Location to be announced'}
            </span>
            {organizer?.name && (
              <span className="hero-meta-pill">
                <span className="hero-meta-logo" aria-hidden="true">{getOrganizerInitials(organizer)}</span>
                Hosted by {organizer.name}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="event-detail-body">
        {inMaintenance && (
          <div className={`detail-maint-tape-overlay${showFloatingTape ? ' is-visible' : ''}`} aria-hidden="true">
            <div className="detail-maint-tape-stage">
              <div className="detail-maint-ribbon is-back">
                <div className="detail-maint-marquee-track is-reverse">
                  {[0, 1].map((copy) => (
                    <div className="detail-maint-marquee-group" key={copy}>
                      {[0, 1, 2].map((repeat) => (
                        <span className="detail-maint-marquee-segment" key={repeat}>
                          <span className="detail-maint-item">
                            <MaintenanceCogIcon className="detail-maint-tape-cog" />
                            <span>SCHEDULED MAINTENANCE</span>
                          </span>
                          <span className="detail-maint-sep">//</span>
                          <span className="detail-maint-item">
                            <MaintenanceIcon className="detail-maint-tape-icon" />
                            <span>BOOKINGS TEMPORARILY PAUSED</span>
                          </span>
                          <span className="detail-maint-sep">//</span>
                          <span className="detail-maint-item">
                            <span>SYSTEM UPGRADE IN PROGRESS</span>
                          </span>
                          <span className="detail-maint-sep">//</span>
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              <div className="detail-maint-ribbon is-front">
                <div className="detail-maint-marquee-track">
                  {[0, 1].map((copy) => (
                    <div className="detail-maint-marquee-group" key={copy}>
                      {[0, 1, 2].map((repeat) => (
                        <span className="detail-maint-marquee-segment" key={repeat}>
                          <span className="detail-maint-item">
                            <MaintenanceIcon className="detail-maint-tape-icon" />
                            <span>UNDER MAINTENANCE</span>
                          </span>
                          <span className="detail-maint-sep">///</span>
                          <span className="detail-maint-item">
                            <MaintenanceCogIcon className="detail-maint-tape-cog" />
                            <span>TICKET BOOKING PAUSED</span>
                          </span>
                          <span className="detail-maint-sep">///</span>
                          <span className="detail-maint-item">
                            <span>BACK ONLINE SOON</span>
                          </span>
                          <span className="detail-maint-sep">///</span>
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {inMaintenance && (
          <ScrollReveal className="event-maintenance-banner" role="status" aria-live="polite">
            <div className="event-maintenance-banner-main">
              <div className="event-maintenance-icon-badge" aria-hidden="true">
                <MaintenanceCogIcon className="maint-badge-cog" />
                <MaintenanceIcon className="maint-badge-wrench" />
              </div>
              <div className="event-maintenance-copy">
                <span className="event-maintenance-kicker">MAINTENANCE NOTICE</span>
                <strong>Online bookings are temporarily paused</strong>
                <p>{maintenanceNotice}</p>
              </div>
            </div>
            {hasOrganizerDetails && (
              <a className="secondary-button maint-help-jump" href="#event-organizer-help">
                Contact organizer ↓
              </a>
            )}
          </ScrollReveal>
        )}

        {ended && (
          <ScrollReveal className="event-ended-callout" role="status">
            <div className="event-ended-callout-copy">
              <span className="visitor-event-pill tone-ended"><i aria-hidden="true" />Event Ended</span>
              <div>
                <strong>This event has already taken place.</strong>
                <p>Ticket reservations and booking actions are disabled. Need assistance with a past booking or enquiry? You can still contact the organizer directly.</p>
              </div>
            </div>
            {hasOrganizerDetails && (
              <a className="secondary-button ended-help-jump" href="#event-organizer-help">
                Contact organizer ↓
              </a>
            )}
          </ScrollReveal>
        )}

        <div className="event-detail-grid">
          <div className="event-detail-main">
            <ScrollReveal className="event-facts-bento" aria-label="Event key facts">
              <div className="event-fact-tile">
                <span className="fact-tile-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                </span>
                <div>
                  <span>DATES</span>
                  <strong>{dateRangeLabel}</strong>
                </div>
              </div>
              <div className="event-fact-tile">
                <span className="fact-tile-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
                  </svg>
                </span>
                <div>
                  <span>START TIME · {timeZone}</span>
                  <strong>{startTimeFormatted}</strong>
                </div>
              </div>
              <div className="event-fact-tile">
                <span className="fact-tile-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" />
                  </svg>
                </span>
                <div>
                  <span>VENUE / LOCATION</span>
                  <strong>{event.location || 'To be announced'}</strong>
                </div>
              </div>
              <div className="event-fact-tile">
                <span className="fact-tile-icon" aria-hidden="true">
                  {inMaintenance ? (
                    <MaintenanceIcon className="fact-maint-icon" />
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" />
                    </svg>
                  )}
                </span>
                <div>
                  <span>BOOKING STATUS</span>
                  <strong className={`detail-state-${effectiveTone}`}>{effectiveStatusLabel}</strong>
                </div>
              </div>
              {bookingWindowSummary && (
                <div className="event-fact-tile is-wide">
                  <span className="fact-tile-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </span>
                  <div>
                    <span>BOOKING WINDOW</span>
                    <strong>{bookingWindowSummary}</strong>
                  </div>
                </div>
              )}
            </ScrollReveal>

            <ScrollReveal className="event-about-card">
              <p className="eyebrow">ABOUT THIS EVENT</p>
              <h2>What to expect</h2>
              <p className="event-about-copy">{event.description || 'Event details will be added soon.'}</p>
            </ScrollReveal>

            <section className="event-passes-section" id="event-passes">
              <ScrollReveal className="passes-section-heading">
                <div>
                  <p className="eyebrow">{ended ? 'ARCHIVED PASSES' : 'PICK YOUR EXPERIENCE'}</p>
                  <h2>Passes &amp; inclusions</h2>
                </div>
                <span className="passes-count-badge">{passes.length} {passes.length === 1 ? 'pass type' : 'pass types'}</span>
              </ScrollReveal>
              {!inMaintenance && !meta.canBook && !ended && (
                <ScrollReveal className={`event-booking-banner tone-${meta.tone}`}>
                  <span className={`visitor-event-pill tone-${meta.tone}`}><i aria-hidden="true" />{meta.label}</span>
                  <p>{meta.bookingMessage}</p>
                </ScrollReveal>
              )}
              {passes.length ? <div className="event-pass-grid">{passes.map((pass) => {
                const remaining = event.timeSlotsEnabled
                  ? Number(pass.totalSlots || 0)
                  : Math.max(0, Number(pass.totalSlots || 0) - Number(pass.soldSlots || 0))
                const soldOut = remaining === 0
                const capacity = !event.timeSlotsEnabled && Number(pass.totalSlots || 0) > 0
                  ? Math.min(100, Number(pass.soldSlots || 0) / Number(pass.totalSlots) * 100)
                  : 0
                const disabled = inMaintenance || ended || soldOut || !meta.canBook
                const buttonLabel = ended
                  ? 'Event ended'
                  : inMaintenance
                    ? 'In Maintenance'
                    : soldOut
                      ? 'Sold out'
                      : meta.canBook
                        ? 'Reserve this pass'
                        : meta.ctaLabel
                return <ScrollReveal className="event-pass-reveal" key={pass.id}>
                  <article className={`event-pass-card${disabled ? ' is-pass-disabled' : ''}${inMaintenance ? ' is-pass-maintenance' : ''}`}>
                    <div className="event-pass-topline">
                      <span>{pass.publicId || `PASS ${String(pass.id).padStart(2, '0')}`}</span>
                      <strong>{formatPrice(event.dynamicPricingEnabled && !event.timeSlotsEnabled ? pass.currentPrice : pass.price)}</strong>
                    </div>
                    {event.dynamicPricingEnabled && !ended && (
                      <p className="event-pass-price-note">
                        {event.timeSlotsEnabled
                          ? 'Price is based on the time selected.'
                          : pass.priceIncreasePercent > 0
                            ? `Includes a ${pass.priceIncreasePercent}% capacity increase.`
                            : 'Current price may increase as capacity fills.'}
                      </p>
                    )}
                    <h3>{pass.name}</h3>
                    <p className="event-pass-inclusion-title">What’s included</p>
                    <p className="event-pass-description">{pass.description || 'Pass details have not been provided.'}</p>
                    <div className="event-pass-capacity">
                      <div>
                        <span>{ended ? 'Booking closed' : soldOut ? 'Sold out' : event.timeSlotsEnabled ? `${remaining} places per time slot` : `${remaining} spots remaining`}</span>
                        <span>{pass.totalSlots} total</span>
                      </div>
                      {!event.timeSlotsEnabled && <div className="capacity-track"><span style={{ width: `${capacity}%` }} /></div>}
                    </div>
                    <button
                      type="button"
                      className={`primary-button event-pass-cta${inMaintenance ? ' is-maintenance-btn' : ''}`}
                      disabled={disabled}
                      onClick={() => { if (!disabled) onReserve(pass) }}
                    >
                      {inMaintenance && <MaintenanceIcon className="maint-btn-icon" />}
                      {buttonLabel} {!disabled && <span aria-hidden="true">→</span>}
                    </button>
                  </article>
                </ScrollReveal>
              })}</div> : <ScrollReveal className="event-no-passes"><h3>{ended ? 'No passes available' : 'Passes coming soon'}</h3><p>{ended ? 'This event has ended and passes are no longer available.' : 'Pass information has not been published for this event yet.'}</p></ScrollReveal>}
              <p className="pass-facilities-note">Pass inclusions are based on the event organizer’s pass description.</p>
            </section>
          </div>

          <aside className="event-detail-aside" aria-label="Booking summary and organizer contact">
            <ScrollReveal className={`event-summary-aside-card${inMaintenance ? ' is-aside-maintenance' : ''}`}>
              <div className="aside-summary-head">
                <span className="aside-summary-label">{ended ? 'EVENT ARCHIVE' : 'TICKETS & ENTRY'}</span>
                {!inMaintenance && (
                  <span className={`visitor-event-pill tone-${effectiveTone}`}>
                    <i aria-hidden="true" />
                    {effectiveStatusLabel}
                  </span>
                )}
              </div>
              <div className="aside-price-row">
                <small>{startingPrice != null ? (passes.length > 1 ? 'Starting from' : 'Pass price') : 'Pricing'}</small>
                <strong>{startingPrice != null ? formatPrice(startingPrice) : 'TBA'}</strong>
              </div>
              <p className="aside-summary-note">
                {ended
                  ? 'This event has concluded. All reservation buttons are disabled.'
                  : inMaintenance
                    ? 'Registrations are temporarily paused. Check back soon or reach out to the organizer below.'
                    : meta.bookingMessage || 'Select your preferred pass to reserve your spot with instant QR pass delivery.'}
              </p>
              <dl className="aside-summary-list">
                <div>
                  <dt>Pass options</dt>
                  <dd>{passes.length}</dd>
                </div>
                <div>
                  <dt>Entry format</dt>
                  <dd>{event.timeSlotsEnabled ? 'Timed entry slots' : 'Standard day pass'}</dd>
                </div>
                <div>
                  <dt>Schedule</dt>
                  <dd>{meta.eventPhaseLabel}</dd>
                </div>
              </dl>
              <button
                type="button"
                className={`primary-button aside-book-button${inMaintenance ? ' is-maintenance-btn' : ''}`}
                disabled={!canJumpToPasses}
                onClick={() => {
                  if (canJumpToPasses) {
                    document.getElementById('event-passes')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                }}
              >
                {ended
                  ? 'Event ended'
                  : inMaintenance
                    ? <><MaintenanceIcon className="maint-btn-icon" /> In Maintenance</>
                    : canJumpToPasses
                      ? <>Choose a pass <span aria-hidden="true">↓</span></>
                      : meta.ctaLabel || 'Booking unavailable'}
              </button>
            </ScrollReveal>

            {hasOrganizerDetails && (
              <ScrollReveal className="event-organizer-card" id="event-organizer-help" aria-label="Event organizer and enquiry details">
                <div className="event-organizer-header">
                  <span className="event-organizer-avatar" aria-hidden="true">
                    {getOrganizerInitials(organizer)}
                  </span>
                  <div className="event-organizer-identity">
                    <p className="eyebrow">{ended ? 'NEED HELP? CONTACT HOST' : 'EVENT ORGANIZER'}</p>
                    <h3>{organizer.name || organizer.company || 'Event Organizer'}</h3>
                    {(organizer.company || organizer.city) && (
                      <p className="event-organizer-org">
                        {organizer.company && <span>{organizer.company}</span>}
                        {organizer.company && organizer.city && <span aria-hidden="true">·</span>}
                        {organizer.city && <span>{organizer.city}</span>}
                      </p>
                    )}
                  </div>
                </div>
                <p className="event-organizer-note">
                  {ended
                    ? 'Need help with a past ticket, attendance record, or post-event enquiry? Reach out to the organizer directly.'
                    : 'Have questions about passes, schedules, group bookings, or accessibility? Reach out to the organizer directly.'}
                </p>
                <div className="event-organizer-contacts">
                  {organizer.email && (
                    <a
                      className="organizer-contact-chip"
                      href={`mailto:${organizer.email}?subject=${encodeURIComponent(`Enquiry: ${event.name}`)}`}
                    >
                      <span className="organizer-contact-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" />
                        </svg>
                      </span>
                      <span>
                        <small>Email organizer</small>
                        <strong>{organizer.email}</strong>
                      </span>
                    </a>
                  )}
                  {organizer.phone && (
                    <a className="organizer-contact-chip" href={`tel:${organizer.phone}`}>
                      <span className="organizer-contact-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z" />
                        </svg>
                      </span>
                      <span>
                        <small>Call for enquiry</small>
                        <strong>{organizer.phone}</strong>
                      </span>
                    </a>
                  )}
                </div>
              </ScrollReveal>
            )}
          </aside>
        </div>
      </div>

      {hasHighlights && (
        <EventHighlightsShowcase
          key={event.publicId || event.id}
          highlights={event.highlights}
        />
      )}
    </article>
  )
}

function AuthDialog({ open, onClose, onSubmit, onRequestCode, onCompleteSignup, onRequestPasswordReset, onResetPassword, submitting, intent }) {
  const [error, setError] = useState('')
  const [mode, setMode] = useState('login')
  const [signupStep, setSignupStep] = useState('contact')
  const [signupDetails, setSignupDetails] = useState(null)
  const [developmentCode, setDevelopmentCode] = useState('')
  const [resetCodeSent, setResetCodeSent] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetMessage, setResetMessage] = useState('')
  if (!open) return null

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      await onSubmit({ email: form.get('email'), password: form.get('password') })
    } catch (err) {
      setError(err.message || 'Sign in failed. Please try again.')
    }
  }

  async function handleRequestCode(event) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const details = {
      email: form.get('email'),
      phone: form.get('phone'),
      password: form.get('password'),
      confirmPassword: form.get('confirmPassword'),
    }
    if (details.password !== details.confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    try {
      const result = await onRequestCode(details)
      setSignupDetails(details)
      setDevelopmentCode(result.otp || '')
      setSignupStep('profile')
    } catch (err) {
      setError(err.message || 'Unable to send a verification code.')
    }
  }

  async function handleCompleteSignup(event) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      await onCompleteSignup({
        ...signupDetails,
        otp: form.get('otp'),
        firstName: sanitizeName(form.get('firstName')),
        lastName: sanitizeName(form.get('lastName')),
        gender: form.get('gender'),
        city: form.get('city'),
        company: form.get('company'),
      })
    } catch (err) {
      setError(err.message || 'Unable to complete your account.')
    }
  }

  async function handleRequestPasswordReset(event) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const email = form.get('email').trim()
    try {
      const result = await onRequestPasswordReset(email)
      setResetEmail(email)
      setDevelopmentCode(result.otp || '')
      setResetCodeSent(true)
    } catch (err) {
      setError(err.message || 'Unable to send a reset code.')
    }
  }

  async function handleResetPassword(event) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const password = form.get('password')
    const confirmPassword = form.get('confirmPassword')
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    try {
      await onResetPassword({
        email: resetEmail,
        otp: form.get('otp'),
        password,
        confirmPassword,
      })
      setMode('login')
      setResetCodeSent(false)
      setDevelopmentCode('')
      setResetMessage('Your password has been reset. Sign in with your new password.')
    } catch (err) {
      setError(err.message || 'Unable to reset your password.')
    }
  }

  function showLogin() {
    setMode('login')
    setSignupStep('contact')
    setResetCodeSent(false)
    setDevelopmentCode('')
    setError('')
  }

  return (
    <div className="modal-backdrop modal-top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="dialog-close" onClick={onClose} aria-label="Close sign in">×</button>
        <div className="auth-symbol" aria-hidden="true">g.</div>
        <p className="eyebrow">GOOD TO HAVE YOU HERE</p>
        <h2 id="auth-title">{intent === 'admin' ? 'Administrator sign in' : mode === 'login' ? 'Sign in to reserve' : mode === 'forgot' ? resetCodeSent ? 'Reset your password' : 'Forgot password' : signupStep === 'contact' ? 'Create your account' : 'A few more details'}</h2>
        <p className="auth-intro">{intent === 'admin' ? 'Use an administrator account to open the operations workspace.' : mode === 'login' ? 'Use your Gather account to keep your plans together.' : mode === 'forgot' ? resetCodeSent ? `Enter the reset code sent to ${resetEmail}.` : 'Enter your account email and we’ll send a reset code if it matches an account.' : signupStep === 'contact' ? 'Verify your email and phone to get started.' : `Code sent to ${signupDetails?.email}.`}</p>
        {mode === 'login' ? (
          <form className="form-stack" onSubmit={handleSubmit}>
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Your password" required /></label>
            {resetMessage && <p className="signup-code" role="status">{resetMessage}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'} <span aria-hidden="true">→</span></button>
            {intent !== 'admin' && <button className="text-button auth-recovery-link" type="button" onClick={() => { setMode('forgot'); setResetMessage(''); setError('') }}>Forgot password?</button>}
          </form>
        ) : mode === 'forgot' && !resetCodeSent ? (
          <form className="form-stack" onSubmit={handleRequestPasswordReset}>
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" disabled={submitting}>{submitting ? 'Sending code…' : 'Send reset code'} <span aria-hidden="true">→</span></button>
          </form>
        ) : mode === 'forgot' ? (
          <form className="form-stack" onSubmit={handleResetPassword}>
            {developmentCode && <p className="signup-code">Development reset code: <strong>{developmentCode}</strong></p>}
            <label>Reset code<input name="otp" inputMode="numeric" autoComplete="one-time-code" minLength="6" maxLength="6" defaultValue={developmentCode} required /></label>
            <label>New password<input name="password" type="password" autoComplete="new-password" minLength="8" placeholder="At least 8 characters" required /></label>
            <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength="8" placeholder="Enter password again" required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" disabled={submitting}>{submitting ? 'Resetting password…' : 'Reset password'} <span aria-hidden="true">→</span></button>
          </form>
        ) : signupStep === 'contact' ? (
          <form key="signup-contact" className="form-stack" onSubmit={handleRequestCode}>
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
            <label>Phone number<input name="phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" required /></label>
            <label>Password<input name="password" type="password" autoComplete="new-password" minLength="8" placeholder="At least 8 characters" required /></label>
            <label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength="8" placeholder="Enter password again" required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" disabled={submitting}>{submitting ? 'Sending code…' : 'Send verification code'} <span aria-hidden="true">→</span></button>
          </form>
        ) : (
          <form key="signup-profile" className="form-stack" autoComplete="off" onSubmit={handleCompleteSignup}>
            {developmentCode && <p className="signup-code">Development verification code: <strong>{developmentCode}</strong></p>}
            <label>Verification code<input name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" minLength="6" maxLength="6" defaultValue={developmentCode} required /></label>
            <div className="form-grid">
              <label>First name<NameInput name="firstName" autoComplete="given-name" required /></label>
              <label>Last name<NameInput name="lastName" autoComplete="family-name" required /></label>
            </div>
            <div className="form-grid">
              <label>Gender<select name="gender" autoComplete="sex" defaultValue="" required>
                <option value="" disabled>Select gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select></label>
              <label>City<input name="city" autoComplete="address-level2" required /></label>
            </div>
            <label>Company (optional)<input name="company" autoComplete="organization" maxLength="150" placeholder="Optional" /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" disabled={submitting}>{submitting ? 'Creating account…' : 'Verify and continue'} <span aria-hidden="true">→</span></button>
          </form>
        )}
        {intent === 'admin' ? <p className="auth-note">Administrator credentials are required for this area.</p> : <p className="auth-note">{mode === 'login' ? <>New to Gather? <button className="text-button" onClick={() => { setMode('signup'); setResetMessage(''); setError('') }}>Create an account</button></> : mode === 'signup' ? <>Already have an account? <button className="text-button" onClick={showLogin}>Sign in</button></> : <>Remembered it? <button className="text-button" onClick={showLogin}>Back to sign in</button></>}</p>}
      </section>
    </div>
  )
}

function getUpcomingSlotDates(timeSlots, { minBookableDate, endDate, todayDate, nowTime }) {
  if (!Array.isArray(timeSlots)) return []
  const dates = new Set()
  for (const slot of timeSlots) {
    if (!slot || slot.isActive === false || !slot.slotDate) continue
    if (minBookableDate && slot.slotDate < minBookableDate) continue
    if (endDate && slot.slotDate > endDate) continue
    const endHHMM = String(slot.endTime || '').slice(0, 5)
    if (slot.slotDate === todayDate && nowTime && endHHMM && endHHMM <= nowTime) continue
    dates.add(slot.slotDate)
  }
  return [...dates].sort()
}

function BookingDialog({ visitor }) {
  const [error, setError] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [emailOverride, setEmailOverride] = useState(null)
  const [phoneOverride, setPhoneOverride] = useState(null)
  const event = visitor.bookingEvent
  const timeZone = event?.timeZone || getBrowserTimeZone()
  const startDate = event ? getDateTimeParts(event.startDate, timeZone).date : ''
  const endDate = event ? getDateTimeParts(event.endDate, timeZone).date : ''
  const nowParts = event ? getDateTimeParts(new Date(), timeZone) : { date: '', time: '' }
  const todayDate = nowParts.date
  const nowTime = nowParts.time
  const minBookableDate = startDate && todayDate && todayDate > startDate
    ? todayDate
    : startDate
  const hasBookableDates = Boolean(minBookableDate && endDate && minBookableDate <= endDate)
  const usesTimeSlots = event?.timeSlotsEnabled === true

  const upcomingSlotDates = usesTimeSlots
    ? getUpcomingSlotDates(event?.timeSlots, { minBookableDate, endDate, todayDate, nowTime })
    : []

  const initialDate = hasBookableDates
    ? (usesTimeSlots && upcomingSlotDates.length > 0 ? upcomingSlotDates[0] : minBookableDate)
    : ''
  const [selectedDate, setSelectedDate] = useState(initialDate)
  const [selectedTimeSlotId, setSelectedTimeSlotId] = useState('')
  const [slotResult, setSlotResult] = useState(null)
  const pass = visitor.selectedPass
  const eventId = event?.publicId || event?.id
  const isBookingOpen = visitor.bookingOpen
  const setBookingOpen = visitor.setBookingOpen
  const isDialogVisible = Boolean(isBookingOpen && event && pass && !visitor.isMaintenanceMode)
  const getEventTimeSlots = visitor.getEventTimeSlots
  const emailValue = emailOverride !== null ? emailOverride : (visitor.email || '')
  const phoneValue = phoneOverride !== null ? phoneOverride : (visitor.phone || '')

  useEffect(() => {
    if (!isDialogVisible) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (keyboardEvent) => {
      if (keyboardEvent.key === 'Escape' && !document.querySelector('.dtp-backdrop')) {
        setBookingOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isDialogVisible, setBookingOpen])

  useEffect(() => {
    if (!isDialogVisible || !usesTimeSlots || !eventId || !selectedDate) return undefined

    let active = true
    getEventTimeSlots(eventId, selectedDate, pass?.publicId || pass?.id)
      .then((result) => {
        if (active) setSlotResult({
          slotDate: selectedDate,
          slots: Array.isArray(result) ? result : [],
          error: '',
        })
      })
      .catch((requestError) => {
        if (active) {
          setSlotResult({
            slotDate: selectedDate,
            slots: [],
            error: requestError.message || 'Unable to load times for this date.',
          })
        }
      })

    return () => { active = false }
  }, [isDialogVisible, usesTimeSlots, eventId, selectedDate, pass?.publicId, pass?.id, getEventTimeSlots])

  if (!isDialogVisible) return null

  const timeSlots = slotResult?.slotDate === selectedDate ? slotResult.slots : []
  const availableTimeSlots = timeSlots.filter((slot) => Number(slot.remainingCapacity) > 0)
  const timeSlotsLoading = usesTimeSlots && Boolean(selectedDate) && slotResult?.slotDate !== selectedDate
  const timeSlotsError = slotResult?.slotDate === selectedDate ? slotResult.error : ''
  const selectedTimeSlot = availableTimeSlots.find((slot) => Number(slot.id) === Number(selectedTimeSlotId))
  const remainingPassSlots = usesTimeSlots
    ? Number(pass.totalSlots || 0)
    : Math.max(0, Number(pass.totalSlots || 0) - Number(pass.soldSlots || 0))
  const remaining = Math.min(
    remainingPassSlots,
    usesTimeSlots ? Number(selectedTimeSlot?.remainingCapacity || 0) : remainingPassSlots,
  )
  const priceIncreasePercent = !event.dynamicPricingEnabled
    ? 0
    : usesTimeSlots
      ? Number(selectedTimeSlot?.priceIncreasePercent || 0)
      : Number(pass.priceIncreasePercent || 0)
  const unitPrice = usesTimeSlots
    ? Math.round(Number(pass.price || 0) * (1 + priceIncreasePercent / 100) * 100) / 100
    : Number(pass.currentPrice ?? pass.price)
  const selectedQuantity = Math.min(quantity, Math.max(remaining, 1))

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    setError('')
    if (!hasBookableDates) {
      setError('This event has no remaining bookable dates.')
      return
    }
    if (!selectedDate) {
      setError('Please select a visit date.')
      return
    }
    const currentToday = getDateTimeParts(new Date(), timeZone).date
    const effectiveMinDate = startDate && currentToday > startDate ? currentToday : startDate
    if (selectedDate < currentToday) {
      setError('Visit date cannot be in the past.')
      return
    }
    if ((effectiveMinDate && selectedDate < effectiveMinDate) || (endDate && selectedDate > endDate)) {
      setError('Visit date must be within the remaining event dates.')
      return
    }
    if (usesTimeSlots && !selectedTimeSlot) {
      setError('Please select an available visit time.')
      return
    }
    const form = new FormData(formEvent.currentTarget)
    try {
      await visitor.submitReservation({
        attendeeName: sanitizeName(form.get('attendeeName')),
        email: String(form.get('email') || '').trim(),
        phone: String(form.get('phone') || '').trim(),
        selectedDate,
        quantity: Number(form.get('quantity')),
        ...(usesTimeSlots ? { timeSlotId: Number(selectedTimeSlot.id) } : {}),
      })
    } catch (err) {
      setError(err.message || 'We could not complete your reservation.')
    }
  }

  return (
    <div
      className="modal-backdrop modal-top booking-modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && setBookingOpen(false)}
    >
      <section className="dialog booking-dialog" role="dialog" aria-modal="true" aria-labelledby="booking-title">
        <header className="booking-dialog-header">
          <div className="booking-dialog-header-copy">
            <p className="eyebrow">ONE STEP FROM A GOOD DAY</p>
            <h2 id="booking-title">Reserve your spot</h2>
          </div>
          <button
            type="button"
            className="dialog-close booking-dialog-close"
            onClick={() => setBookingOpen(false)}
            aria-label="Close reservation"
          >
            ×
          </button>
        </header>

        <form className="booking-dialog-form" onSubmit={handleSubmit}>
          <div className="booking-dialog-body">
            <div className="booking-summary">
              <div>
                <strong>{event.name}</strong>
                <span>{pass.name} · {formatPrice(unitPrice)} per person{priceIncreasePercent > 0 ? ` (${priceIncreasePercent}% capacity increase)` : ''}</span>
              </div>
              {selectedDate && (
                <span className="summary-date">
                  {formatDateKey(selectedDate, { month: 'short', day: 'numeric' })}
                  {selectedTimeSlot ? ` · ${String(selectedTimeSlot.startTime).slice(0, 5)}` : ''}
                </span>
              )}
            </div>

            <div className="form-stack">
              <label>
                Attendee name
                <NameInput name="attendeeName" autoComplete="name" placeholder="Full name" required />
              </label>

              <div className="form-grid">
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={emailValue}
                    onChange={(changeEvent) => setEmailOverride(changeEvent.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </label>
                <label>
                  Phone number
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    inputMode="numeric"
                    pattern="[0-9]{10}"
                    minLength="10"
                    maxLength="10"
                    value={phoneValue}
                    onChange={(changeEvent) => setPhoneOverride(changeEvent.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit phone number"
                    title="Enter exactly 10 digits"
                    required
                  />
                </label>
              </div>

              <div className={usesTimeSlots ? 'form-stack-single' : 'form-grid'}>
                <label>
                  Visit date
                  <DateTimePicker
                    type="date"
                    name="selectedDate"
                    label="Visit date"
                    min={minBookableDate}
                    max={endDate}
                    today={todayDate}
                    value={selectedDate}
                    onChange={(nextDate) => { setSelectedDate(nextDate); setSelectedTimeSlotId(''); setError('') }}
                    placeholder="Select visit date"
                    disabled={!hasBookableDates}
                    required
                  />
                </label>
                {!usesTimeSlots && (
                  <label>
                    People
                    <select
                      name="quantity"
                      value={selectedQuantity}
                      onChange={(changeEvent) => setQuantity(Number(changeEvent.target.value))}
                    >
                      {Array.from({ length: Math.min(10, remainingPassSlots) }, (_, index) => (
                        <option key={index + 1} value={index + 1}>{index + 1} {index === 0 ? 'person' : 'people'}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {usesTimeSlots && (
                <>
                  <div className="form-grid">
                    <label>
                      Visit time
                      <select
                        name="timeSlotId"
                        value={selectedTimeSlotId}
                        onChange={(changeEvent) => { setSelectedTimeSlotId(changeEvent.target.value); setError('') }}
                        required
                        disabled={timeSlotsLoading || !availableTimeSlots.length}
                      >
                        <option value="">
                          {timeSlotsLoading
                            ? 'Loading available times…'
                            : availableTimeSlots.length
                              ? 'Select a time'
                              : timeSlots.length
                                ? 'All time slots are full for this date'
                                : 'No times available for this date'}
                        </option>
                        {availableTimeSlots.map((slot) => (
                          <option key={slot.id} value={slot.id}>
                            {String(slot.startTime).slice(0, 5)}–{String(slot.endTime).slice(0, 5)} · {slot.remainingCapacity} places left
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      People
                      <select
                        name="quantity"
                        value={selectedQuantity}
                        onChange={(changeEvent) => setQuantity(Number(changeEvent.target.value))}
                        disabled={!selectedTimeSlot}
                      >
                        {Array.from({ length: Math.min(10, remaining) }, (_, index) => (
                          <option key={index + 1} value={index + 1}>{index + 1} {index === 0 ? 'person' : 'people'}</option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {!timeSlotsLoading && !availableTimeSlots.length && !timeSlots.length && upcomingSlotDates.length > 0 && (() => {
                    const nextAvailableDate = upcomingSlotDates.find((d) => d > selectedDate) || upcomingSlotDates[0]
                    if (!nextAvailableDate || nextAvailableDate === selectedDate) return null
                    return (
                      <div className="booking-next-slot-hint">
                        <span>No time slots are scheduled for this date.</span>
                        <button
                          type="button"
                          className="booking-next-slot-btn"
                          onClick={() => { setSelectedDate(nextAvailableDate); setSelectedTimeSlotId(''); setError('') }}
                        >
                          Jump to {formatDateKey(nextAvailableDate, { weekday: 'short', month: 'short', day: 'numeric' })} →
                        </button>
                      </div>
                    )
                  })()}
                </>
              )}

              {timeSlotsError && <p className="form-error" role="alert">{timeSlotsError}</p>}
              {error && <p className="form-error" role="alert">{error}</p>}
            </div>
          </div>

          <footer className="booking-dialog-footer">
            <div className="booking-total">
              <span>Amount due at event</span>
              <strong>{formatPrice(unitPrice * selectedQuantity)}</strong>
            </div>
            <div className="booking-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setBookingOpen(false)}
                disabled={visitor.submitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary-button"
                disabled={visitor.submitting || !hasBookableDates || !remaining || (usesTimeSlots && !selectedTimeSlot)}
              >
                {visitor.submitting ? 'Reserving…' : 'Confirm reservation'} <span aria-hidden="true">→</span>
              </button>
            </div>
            <p className="booking-fineprint">
              {event.dynamicPricingEnabled
                ? 'Price reflects remaining capacity and is confirmed on reservation.'
                : 'A 15-minute hold begins once your reservation is created.'}
            </p>
          </footer>
        </form>
      </section>
    </div>
  )
}

function DemoPaymentDialog({ visitor }) {
  const registration = visitor.pendingPayment
  if (!visitor.paymentOpen || !registration) return null

  return (
    <div className="modal-backdrop modal-top" onMouseDown={(event) => event.target === event.currentTarget && visitor.deferDemoPayment()}>
      <section className="dialog demo-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="demo-payment-title">
        <button className="dialog-close" onClick={visitor.deferDemoPayment} aria-label="Close payment confirmation">×</button>
        <span className="demo-payment-mark" aria-hidden="true">✓</span>
        <p className="eyebrow">DEMO CHECKOUT</p>
        <h2 id="demo-payment-title">Confirm your payment</h2>
        <p className="demo-payment-intro">This is a demo confirmation. No payment provider or card charge is involved.</p>
        <div className="demo-payment-summary">
          <div><span>EVENT</span><strong>{registration.event?.name || registration.eventNameSnapshot || visitor.bookingEvent?.name || 'Gather event'}</strong></div>
          <div><span>PASS</span><strong>{registration.pass?.name || registration.passNameSnapshot || visitor.selectedPass?.name || 'Selected pass'} · {registration.quantity} {Number(registration.quantity) === 1 ? 'attendee' : 'attendees'}</strong></div>
          <div><span>REGISTRATION</span><strong>{formatEntityRef(registration.publicId, registration.id)}</strong></div>
          <div className="demo-payment-amount"><span>DEMO AMOUNT</span><strong>{formatPrice(registration.amount)}</strong></div>
        </div>
        <div className="demo-payment-actions">
          <button className="secondary-button" onClick={visitor.deferDemoPayment}>Do this later</button>
          <button className="primary-button" disabled={visitor.submitting} onClick={visitor.confirmDemoPayment}>{visitor.submitting ? 'Confirming…' : 'Confirm demo payment'} <span aria-hidden="true">→</span></button>
        </div>
        <p className="demo-payment-note">Confirming will mark this registration as paid in the demo backend.</p>
      </section>
    </div>
  )
}

function Icon({ name, className = '' }) {
  const paths = {
    eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    download: <><path d="M12 3v12m0 0-4-4m4 4 4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
    copy: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    check: <path d="M20 6 9 17l-5-5" />,
    pin: <><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></>,
    lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 20a8 8 0 0 1 16 0" /></>,
    calendar: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
    logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></>,
    refresh: <><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></>,
    shield: <><path d="M12 3 4 7v5c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V7l-8-4Z" /><path d="m9 12 2 2 4-4" /></>,
    edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" /></>,
  }
  return <svg className={`user-icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  document.body.removeChild(textarea)
  if (!copied) {
    throw new Error('Unable to copy token in this browser.')
  }
}

function MyEventsPage({ visitor }) {
  const count = visitor.myEvents.length
  return (
    <section className="account-page my-events-page">
      <ScrollReveal className="account-page-heading">
        <div>
          <p className="eyebrow"><span className="eyebrow-dot" /> YOUR PLANS, ALL IN ONE PLACE</p>
          <div className="account-title-row">
            <h1>My events</h1>
            {!visitor.myEventsLoading && !visitor.myEventsError && (
              <span className="account-count-pill">
                {count} {count === 1 ? 'reservation' : 'reservations'}
              </span>
            )}
          </div>
          <p>Reservations made with your Gather account.</p>
        </div>
        <button className="secondary-button account-refresh-button" onClick={() => visitor.loadMyEvents()} disabled={visitor.myEventsLoading}>
          <Icon name="refresh" className={`refresh-button-icon${visitor.myEventsLoading ? ' is-spinning' : ''}`} />
          {visitor.myEventsLoading ? 'Refreshing…' : 'Refresh'}
        </button>
      </ScrollReveal>
      {visitor.myEventsError ? (
        <ScrollReveal className="account-state"><span className="state-symbol">!</span><h2>We couldn’t load your events.</h2><p>{visitor.myEventsError}</p><button className="secondary-button" onClick={() => visitor.loadMyEvents()}>Try again</button></ScrollReveal>
      ) : visitor.myEventsLoading ? (
        <div className="account-state"><span className="loading-indicator" /><p>Loading your reservations…</p></div>
      ) : visitor.myEvents.length ? (
        <div className="registration-list">
          {visitor.myEvents.map((registration, index) => {
            const selectedDate = new Date(`${registration.selectedDate}T12:00:00`)
            const validDate = !Number.isNaN(selectedDate.getTime())
            const day = validDate ? selectedDate.toLocaleDateString('en-US', { day: '2-digit' }) : '--'
            const month = validDate ? selectedDate.toLocaleDateString('en-US', { month: 'short' }) : 'TBA'
            const rowStatus = String(registration.status || 'pending').toLowerCase()
            return (
              <ScrollReveal className="registration-row-reveal" delay={Math.min(index * 70, 280)} key={registration.id || `${registration.event?.name || registration.eventNameSnapshot}-${registration.selectedDate}-${index}`}>
                <article className={`registration-row row-status-${rowStatus}`}>
                  <div className="registration-date"><strong>{day}</strong><span>{month}</span></div>
                  <div className="registration-main"><h2>{registration.event?.name || registration.eventNameSnapshot || 'Deleted event'}</h2><p>{registration.publicId ? `${registration.publicId} · ` : ''}{registration.pass?.name || registration.passNameSnapshot || 'Deleted pass'}{(registration.pass?.price ?? registration.passPriceSnapshot) != null && ` · ${formatPrice(registration.pass?.price ?? registration.passPriceSnapshot)} per person`} · {registration.quantity} {registration.quantity === 1 ? 'attendee' : 'attendees'}{registration.attendeeName ? ` · ${registration.attendeeName}` : ''}{registration.slotStartTime && ` · ${String(registration.slotStartTime).slice(0, 5)}–${String(registration.slotEndTime).slice(0, 5)}`}</p></div>
                  <div className="registration-payment"><strong>{formatPrice(registration.amount)}</strong><span>Reservation total</span></div>
                  <div className="registration-status-block">
                    <span className={`registration-status status-${rowStatus}`}><i aria-hidden="true" />{registration.status || 'pending'}</span>
                    {rowStatus === 'pending' && <>
                      <div className="registration-row-quick-actions">
                        <button className="registration-pay-button" onClick={() => visitor.startDemoPayment(registration)}>Confirm payment</button>
                        <button className="registration-cancel-button" disabled={visitor.submitting} onClick={() => visitor.cancelPendingRegistration(registration)}>Cancel</button>
                      </div>
                      {registration.holdExpiresAt && <small className="registration-hold-expiry">Hold until {formatDate(registration.holdExpiresAt, true)}</small>}
                    </>}
                  </div>
                  <button className="visitor-secondary-button row-edit-button registration-view-button" onClick={() => visitor.viewRegistration(registration)} aria-label={`View registration ${formatEntityRef(registration.publicId, registration.id)}`}><Icon name="eye" /> View</button>
                </article>
              </ScrollReveal>
            )
          })}
        </div>
      ) : (
        <ScrollReveal className="account-state"><span className="state-symbol">✳</span><h2>Your calendar is clear.</h2><p>When you reserve a spot, the details will show up here.</p><button className="primary-button" onClick={() => visitor.openPage('discover')}>Discover events <span aria-hidden="true">→</span></button></ScrollReveal>
      )}
    </section>
  )
}

function RegistrationDetailsPage({ visitor }) {
  const qrCodeRef = useRef(null)
  const copyTimerRef = useRef(null)
  const [downloadingTicket, setDownloadingTicket] = useState(false)
  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const [downloadingReceipt, setDownloadingReceipt] = useState(false)
  const [downloadingCalendar, setDownloadingCalendar] = useState(false)
  const [resendingEmail, setResendingEmail] = useState(false)
  const [emailStatusMsg, setEmailStatusMsg] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [copiedToken, setCopiedToken] = useState('')
  const [copyError, setCopyError] = useState('')

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
  }, [])

  if (visitor.myEventsDetailsLoading) {
    return (
      <section className="account-page">
        <div className="account-state">
          <span className="loading-indicator" />
          <p>Loading registration details…</p>
        </div>
      </section>
    )
  }

  if (visitor.myEventsDetailsError) {
    return (
      <section className="account-page">
        <ScrollReveal className="account-state">
          <span className="state-symbol">!</span>

          <h2>Unable to load registration.</h2>

          <p>{visitor.myEventsDetailsError}</p>

          <button
            className="secondary-button"
            onClick={() => visitor.openPage('my-events')}
          >
            ← Back to my events
          </button>
        </ScrollReveal>
      </section>
    )
  }

  const registration = visitor.myEventsDetails

  if (!registration) {
    return (
      <section className="account-page">
        <ScrollReveal className="account-state">
          <span className="state-symbol">!</span>

          <h2>Registration not found.</h2>

          <button
            className="secondary-button"
            onClick={() => visitor.openPage('my-events')}
          >
            ← Back to my events
          </button>
        </ScrollReveal>
      </section>
    )
  }

  const status = String(registration.status || 'pending').toLowerCase()
  const isConfirmed = status === 'confirmed'
  const isPending = status === 'pending'
  const isCancelled = status === 'cancelled'
  const hasQrToken = isConfirmed && Boolean(registration.qrToken)
  const tokenCopied = hasQrToken && copiedToken === registration.qrToken
  const eventName = registration.event?.name || registration.eventNameSnapshot || 'Deleted event'
  const eventLocation = registration.event?.location || ''
  const passName = registration.pass?.name || registration.passNameSnapshot || 'Deleted pass'
  const passPrice = registration.pass?.price ?? registration.passPriceSnapshot
  const visitTime = registration.slotStartTime
    ? `${String(registration.slotStartTime).slice(0, 5)}–${String(registration.slotEndTime || '').slice(0, 5)}`
    : ''
  const attendeeName = registration.attendeeName || 'Visitor'
  const attendeeInitials = attendeeName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'V'
  const quantity = Number(registration.quantity ?? 1)
  const statusLabel = isConfirmed
    ? 'Payment confirmed'
    : isPending
      ? 'Payment pending'
      : isCancelled
        ? 'Cancelled'
        : (registration.status || 'Unknown')

  const registrationApiId = registration.publicId || registration.id

  async function handleDownloadTicketPdf() {
    if (!hasQrToken || downloadingPdf) return
    setDownloadError('')
    setDownloadingPdf(true)
    try {
      await visitorModel.downloadTicketPdf(registrationApiId, visitor.token)
    } catch (error) {
      setDownloadError(error.message || 'Unable to download your PDF ticket.')
    } finally {
      setDownloadingPdf(false)
    }
  }

  async function handleDownloadReceiptPdf() {
    if (!isConfirmed || downloadingReceipt) return
    setDownloadError('')
    setDownloadingReceipt(true)
    try {
      await visitorModel.downloadReceiptPdf(registrationApiId, visitor.token)
    } catch (error) {
      setDownloadError(error.message || 'Unable to download your payment receipt.')
    } finally {
      setDownloadingReceipt(false)
    }
  }

  async function handleDownloadCalendarIcs() {
    if (isCancelled || downloadingCalendar) return
    setDownloadError('')
    setDownloadingCalendar(true)
    try {
      await visitorModel.downloadCalendarIcs(registrationApiId, visitor.token)
    } catch (error) {
      setDownloadError(error.message || 'Unable to download the calendar invite.')
    } finally {
      setDownloadingCalendar(false)
    }
  }

  async function handleResendEmail() {
    if (!isConfirmed || resendingEmail) return
    setDownloadError('')
    setEmailStatusMsg('')
    setResendingEmail(true)
    try {
      const result = await visitorModel.resendBookingEmail(registrationApiId, visitor.token)
      setEmailStatusMsg(result?.message || 'Confirmation email processed.')
    } catch (error) {
      setDownloadError(error.message || 'Unable to resend confirmation email.')
    } finally {
      setResendingEmail(false)
    }
  }

  async function handleDownloadTicket() {
    if (!hasQrToken || downloadingTicket) return
    setDownloadError('')
    setDownloadingTicket(true)
    try {
      const qrSvgElement = qrCodeRef.current?.querySelector('svg')
      await downloadEventTicket({ registration, qrSvgElement })
    } catch (error) {
      setDownloadError(error.message || 'Unable to download your ticket. Please try again.')
    } finally {
      setDownloadingTicket(false)
    }
  }

  async function handleCopyToken() {
    if (!hasQrToken) return
    setCopyError('')
    try {
      await copyTextToClipboard(registration.qrToken)
      setCopiedToken(registration.qrToken)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedToken('')
      }, 2400)
    } catch (error) {
      setCopyError(error.message || 'Unable to copy token. Please select and copy it manually.')
    }
  }

  return (
    <section className="account-page visitor-registration-page">
      <ScrollReveal className="account-page-heading visitor-reg-heading">
        <div className="visitor-reg-title-group">
          <div className="visitor-reg-eyebrow-row">
            <p className="eyebrow">YOUR RESERVATION</p>
            <span className="visitor-reg-ref">{formatEntityRef(registration.publicId, registration.id)}</span>
          </div>
          <h1>{eventName}</h1>
          <div className="visitor-reg-subtitle">
            <span className={`visitor-status-pill status-${status}`}>
              <i aria-hidden="true" />
              {statusLabel}
            </span>
            {eventLocation && (
              <span className="visitor-reg-location">
                <Icon name="pin" className="visitor-inline-icon" />
                {eventLocation}
              </span>
            )}
          </div>
        </div>
        <button
          className="secondary-button visitor-reg-back"
          onClick={() => visitor.openPage('my-events')}
        >
          ← My events
        </button>
      </ScrollReveal>

      <div className="visitor-reg-grid">
        <ScrollReveal className="registration-detail-reveal">
          <article className="visitor-reg-card visitor-reg-details-card">
            <div className="visitor-reg-attendee-bar">
              <span className="visitor-reg-avatar" aria-hidden="true">{attendeeInitials}</span>
              <div className="visitor-reg-attendee-copy">
                <span className="visitor-kicker">ATTENDEE</span>
                <h2>{attendeeName}</h2>
                {(registration.email || registration.phone) && (
                  <p>{[registration.email, registration.phone].filter(Boolean).join(' · ')}</p>
                )}
              </div>
            </div>

            <div className="visitor-reg-section-label">RESERVATION SUMMARY</div>
            <dl className="visitor-reg-dl">
              <div><dt>Booking ID</dt><dd>{formatEntityRef(registration.publicId, registration.id)}</dd></div>
              <div><dt>Event</dt><dd>{eventName}</dd></div>
              {eventLocation && <div><dt>Venue</dt><dd>{eventLocation}</dd></div>}
              <div><dt>Email</dt><dd>{registration.email || 'Not provided'}</dd></div>
              <div><dt>Phone</dt><dd>{registration.phone || 'Not provided'}</dd></div>
              <div><dt>Pass</dt><dd>{passName}</dd></div>
              {passPrice != null && (
                <div>
                  <dt>Pass price</dt>
                  <dd>
                    {formatPrice(passPrice)} per person
                    {Number(registration.priceIncreasePercentSnapshot) > 0
                      ? ` (includes ${registration.priceIncreasePercentSnapshot}% capacity increase)`
                      : ''}
                  </dd>
                </div>
              )}
              <div><dt>Visit date</dt><dd>{formatDate(registration.selectedDate)}</dd></div>
              {visitTime && <div><dt>Visit time</dt><dd>{visitTime}</dd></div>}
              <div><dt>Registered on</dt><dd>{formatDate(registration.createdAt, true)}</dd></div>
              <div><dt>Quantity</dt><dd>{quantity}</dd></div>
              <div><dt>Total paid / due</dt><dd>{formatMoney(registration.amount)}</dd></div>
              <div>
                <dt>Payment status</dt>
                <dd><strong>{statusLabel}</strong></dd>
              </div>
            </dl>

            {isPending && (
              <div className="visitor-reg-pending-box">
                <div className="visitor-reg-pending-copy">
                  <strong>Complete payment to unlock your entry pass</strong>
                  {registration.holdExpiresAt && (
                    <small>Places held until {formatDate(registration.holdExpiresAt, true)}.</small>
                  )}
                </div>
                <div className="visitor-reg-pending-actions">
                  <button
                    type="button"
                    className="primary-button visitor-reg-pay-cta"
                    disabled={visitor.submitting}
                    onClick={() => visitor.startDemoPayment(registration)}
                  >
                    Confirm payment
                  </button>
                  <button
                    type="button"
                    className="secondary-button visitor-reg-cancel-cta"
                    disabled={visitor.submitting}
                    onClick={() => visitor.cancelPendingRegistration(registration)}
                  >
                    Cancel reservation
                  </button>
                </div>
              </div>
            )}
          </article>
        </ScrollReveal>

        <ScrollReveal className="registration-detail-reveal visitor-pass-reveal" delay={100}>
          <article className={`visitor-reg-card visitor-reg-pass-card${hasQrToken ? ' is-confirmed' : ''}`}>
            <div className="visitor-pass-header">
              <div>
                <span className="visitor-kicker">DIGITAL ENTRY PASS</span>
                <h2>
                  {hasQrToken
                    ? 'Show this QR code at entry'
                    : isPending
                      ? 'Entry pass pending payment'
                      : 'Entry pass unavailable'}
                </h2>
              </div>
              <span className="visitor-pass-id">{formatEntityRef(registration.publicId, registration.id)}</span>
            </div>

            <div className="visitor-pass-body">
              <div className="registration-qr-code visitor-qr-frame">
                <div ref={qrCodeRef} className={!hasQrToken ? 'qr-blurred' : ''}>
                  <QRCodeSVG
                    value={hasQrToken ? registration.qrToken : 'LOCKED-QR-PREVIEW'}
                    size={240}
                    level="H"
                    style={{
                      width: '100%',
                      maxWidth: '240px',
                      height: 'auto',
                      display: 'block',
                    }}
                  />
                </div>

                {!hasQrToken && (
                  <div className="qr-error-overlay">
                    <div className={`qr-error-content${isPending ? ' is-pending' : ''}`}>
                      <span className="qr-error-icon" aria-hidden="true">
                        {isPending ? <Icon name="lock" className="visitor-lock-icon" /> : '!'}
                      </span>
                      <strong>
                        {isPending
                          ? 'Payment required'
                          : isCancelled
                            ? 'Reservation cancelled'
                            : 'QR unavailable'}
                      </strong>
                      <span>
                        {isPending
                          ? 'Confirm your payment to activate your QR code and entry token.'
                          : isCancelled
                            ? 'This registration is inactive and cannot be used for entry.'
                            : 'Unable to generate your QR code right now.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {hasQrToken && (
                <>
                  <div className="visitor-token-box">
                    <div className="visitor-token-header">
                      <span className="visitor-token-label">QR ENTRY TOKEN</span>
                      <span className="visitor-token-badge">Manual verification</span>
                    </div>
                    <div className="visitor-token-row">
                      <code className="visitor-token-value" title={registration.qrToken}>
                        {registration.qrToken}
                      </code>
                      <button
                        type="button"
                        className={`visitor-token-copy${tokenCopied ? ' is-copied' : ''}`}
                        onClick={handleCopyToken}
                        aria-label={tokenCopied ? 'QR token copied' : 'Copy QR token'}
                      >
                        <Icon name={tokenCopied ? 'check' : 'copy'} className="visitor-token-copy-icon" />
                        <span>{tokenCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    {copyError ? (
                      <p className="form-error visitor-token-error" role="alert">{copyError}</p>
                    ) : (
                      <p className="visitor-token-caption" role="status" aria-live="polite">
                        {tokenCopied
                          ? 'Token copied to clipboard. Share it at check-in for manual entry verification.'
                          : 'Copy this token if scanning the QR code is not possible at entry.'}
                      </p>
                    )}
                  </div>

                  <div className="registration-qr-actions">
                    <button
                      type="button"
                      className="primary-button registration-download-button"
                      onClick={handleDownloadTicketPdf}
                      disabled={downloadingPdf}
                    >
                      <Icon name="download" className="download-ticket-icon" />
                      <span>{downloadingPdf ? 'Generating PDF…' : 'Download PDF ticket'}</span>
                    </button>

                    <div className="registration-action-grid">
                      <button
                        type="button"
                        className="secondary-button registration-secondary-action"
                        onClick={handleDownloadReceiptPdf}
                        disabled={downloadingReceipt}
                      >
                        <span>{downloadingReceipt ? 'Preparing…' : 'Tax receipt (PDF)'}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-button registration-secondary-action"
                        onClick={handleDownloadCalendarIcs}
                        disabled={downloadingCalendar}
                      >
                        <span>{downloadingCalendar ? 'Preparing…' : 'Add to calendar (.ics)'}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-button registration-secondary-action"
                        onClick={handleDownloadTicket}
                        disabled={downloadingTicket}
                      >
                        <span>{downloadingTicket ? 'Saving…' : 'Save pass image (PNG)'}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-button registration-secondary-action"
                        onClick={handleResendEmail}
                        disabled={resendingEmail}
                      >
                        <span>{resendingEmail ? 'Sending…' : 'Email ticket & receipt'}</span>
                      </button>
                    </div>

                    {emailStatusMsg && (
                      <p className="registration-email-status" role="status">
                        {emailStatusMsg}
                      </p>
                    )}
                    {downloadError && <p className="form-error" role="alert">{downloadError}</p>}
                  </div>
                </>
              )}

              {isPending && (
                <div className="registration-qr-actions">
                  <button
                    type="button"
                    className="primary-button registration-download-button"
                    onClick={() => visitor.startDemoPayment(registration)}
                    disabled={visitor.submitting}
                  >
                    <span>{visitor.submitting ? 'Processing…' : 'Confirm payment to unlock'}</span>
                  </button>
                </div>
              )}
            </div>
          </article>
        </ScrollReveal>
      </div>
    </section>
  )
}

function ChangePasswordDialog({ open, onSubmit, onClose }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return undefined
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, saving, onClose])

  if (!open) return null

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')

    if (!currentPassword) {
      setError('Please enter your current password.')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.')
      return
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your current password.')
      return
    }

    setSaving(true)
    try {
      const result = await onSubmit({
        currentPassword,
        newPassword,
        confirmPassword,
      })
      if (result.ok) {
        onClose()
      } else {
        setError(result.message || 'Unable to update your password.')
      }
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="modal-backdrop modal-top"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose()
      }}
    >
      <section
        className="dialog password-change-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-password-dialog-title"
      >
        <button
          type="button"
          className="dialog-close"
          onClick={onClose}
          disabled={saving}
          aria-label="Close change password dialog"
        >
          ×
        </button>

        <div className="password-dialog-header">
          <span className="password-dialog-icon" aria-hidden="true">
            <Icon name="lock" className="profile-edit-icon" />
          </span>
          <div>
            <p className="eyebrow">ACCOUNT SECURITY</p>
            <h2 id="change-password-dialog-title">Change password</h2>
            <p className="password-dialog-subtitle">
              Verify your current password and choose a new password with at least 8 characters.
            </p>
          </div>
        </div>

        <form className="password-dialog-form" onSubmit={handleSubmit}>
          <label>
            Current password
            <div className="profile-password-wrap">
              <input
                type={showCurrentPw ? 'text' : 'password'}
                name="currentPassword"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value)
                  if (error) setError('')
                }}
                autoComplete="current-password"
                placeholder="Enter your current password"
                autoFocus
                disabled={saving}
                required
              />
              <button
                type="button"
                className="profile-password-toggle"
                onClick={() => setShowCurrentPw((prev) => !prev)}
                tabIndex={-1}
              >
                {showCurrentPw ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          <label>
            New password
            <div className="profile-password-wrap">
              <input
                type={showNewPw ? 'text' : 'password'}
                name="newPassword"
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value)
                  if (error) setError('')
                }}
                autoComplete="new-password"
                minLength="8"
                maxLength="100"
                placeholder="At least 8 characters"
                disabled={saving}
                required
              />
              <button
                type="button"
                className="profile-password-toggle"
                onClick={() => setShowNewPw((prev) => !prev)}
                tabIndex={-1}
              >
                {showNewPw ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          <label>
            Confirm new password
            <div className="profile-password-wrap">
              <input
                type={showConfirmPw ? 'text' : 'password'}
                name="confirmPassword"
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value)
                  if (error) setError('')
                }}
                autoComplete="new-password"
                minLength="8"
                maxLength="100"
                placeholder="Re-enter new password"
                disabled={saving}
                required
              />
              <button
                type="button"
                className="profile-password-toggle"
                onClick={() => setShowConfirmPw((prev) => !prev)}
                tabIndex={-1}
              >
                {showConfirmPw ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="password-dialog-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary-button password-dialog-submit"
              disabled={!currentPassword || !newPassword || !confirmPassword || saving}
            >
              {saving ? 'Updating…' : 'Update password'} <span aria-hidden="true">→</span>
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

function ProfilePage({ visitor }) {
  const profile = visitor.profile
  const savedDetails = {
    firstName: sanitizeName(profile?.firstName || ''),
    lastName: sanitizeName(profile?.lastName || ''),
    gender: profile?.gender || '',
    city: profile?.city || '',
    company: profile?.company || '',
  }
  const [profileDraft, setProfileDraft] = useState(() => ({
    profile,
    details: savedDetails,
  }))
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [signOutAllConfirmOpen, setSignOutAllConfirmOpen] = useState(false)

  const draftDetails = profileDraft.profile === profile
    ? profileDraft.details
    : savedDetails

  function updateDraft(field, value) {
    setProfileDraft({
      profile,
      details: { ...draftDetails, [field]: value },
    })
  }

  if (visitor.profileLoading) {
    return <section className="account-page"><div className="account-state"><span className="loading-indicator" /><p>Loading your profile…</p></div></section>
  }

  if (!visitor.profile) {
    return (
      <section className="account-page">
        <div className="account-page-heading"><div><p className="eyebrow">YOUR GATHER ACCOUNT</p><h1>Profile</h1></div></div>
        <ScrollReveal className="account-state"><span className="state-symbol">!</span><h2>Profile unavailable.</h2><p>{visitor.profileError || 'We could not load your account details.'}</p><button className="secondary-button" onClick={() => visitor.openPage('profile')}>Try again</button></ScrollReveal>
      </section>
    )
  }

  const initials = `${profile.firstName?.[0] || ''}${profile.lastName?.[0] || ''}`.toUpperCase() || 'G'
  const hasChanges = (
    sanitizeName(draftDetails.firstName).trim() !== sanitizeName(savedDetails.firstName).trim()
    || sanitizeName(draftDetails.lastName).trim() !== sanitizeName(savedDetails.lastName).trim()
    || draftDetails.gender !== savedDetails.gender
    || draftDetails.city.trim() !== savedDetails.city.trim()
    || draftDetails.company.trim() !== savedDetails.company.trim()
  )
  const isProfileValid = Boolean(
    sanitizeName(draftDetails.firstName).trim().length >= 2
    && sanitizeName(draftDetails.lastName).trim().length >= 2
    && draftDetails.gender
    && draftDetails.city.trim().length >= 2,
  )

  async function handleSubmit(event) {
    event.preventDefault()
    await visitor.saveProfile({
      ...draftDetails,
      firstName: sanitizeName(draftDetails.firstName),
      lastName: sanitizeName(draftDetails.lastName),
      company: draftDetails.company.trim(),
    })
  }

  return (
    <section className="account-page profile-page">
      <ScrollReveal className="account-page-heading">
        <div>
          <p className="eyebrow"><span className="eyebrow-dot" /> YOUR GATHER ACCOUNT</p>
          <h1>Profile</h1>
          <p>Keep your account details and security settings up to date.</p>
        </div>
      </ScrollReveal>
      <ScrollReveal className="profile-layout">
        <aside className="profile-identity">
          <div className="profile-identity-top">
            <span className="profile-avatar">{initials}</span>
            <div className="profile-identity-copy">
              <strong>{[profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Gather visitor'}</strong>
              <span className="profile-identity-email">{profile.email}</span>
            </div>
          </div>
          <span className="profile-verified-badge">
            <Icon name="shield" className="profile-badge-icon" />
            Verified account
          </span>
          {(profile.publicId || profile.city || profile.company || profile.phone) && (
            <div className="profile-identity-facts">
              {profile.publicId && <div><span>Account ID</span><strong>{profile.publicId}</strong></div>}
              {profile.phone && <div><span>Phone</span><strong>{profile.phone}</strong></div>}
              {profile.city && <div><span>City</span><strong>{profile.city}</strong></div>}
              {profile.company && <div><span>Company</span><strong>{profile.company}</strong></div>}
            </div>
          )}
          <div className="profile-identity-security">
            <div className="profile-security-actions">
              <button
                type="button"
                className="profile-change-pw-button"
                onClick={() => setPasswordModalOpen(true)}
              >
                <span className="profile-change-pw-left">
                  <Icon name="lock" className="profile-badge-icon" />
                  <span>Change password</span>
                </span>
                <span className="profile-change-pw-arrow" aria-hidden="true">→</span>
              </button>
              <button
                type="button"
                className="profile-signout-all-btn"
                disabled={visitor.submitting}
                onClick={() => setSignOutAllConfirmOpen(true)}
              >
                <span>Sign out all devices</span>
                <span aria-hidden="true">↗</span>
              </button>
            </div>
          </div>
        </aside>
        <form className="profile-form" onSubmit={handleSubmit}>
          <div className="profile-form-heading">
            <div><h2>Personal details</h2><p>Email and phone are verified account identifiers and cannot be edited.</p></div>
            <span className={`edit-mark${hasChanges ? ' is-dirty' : ''}`}>
              <Icon name="edit" className="profile-edit-icon" />
              {hasChanges ? 'Unsaved changes' : 'Editable'}
            </span>
          </div>
          <div className="profile-field-grid">
            <label>First name<NameInput name="firstName" value={draftDetails.firstName} onChange={(event) => updateDraft('firstName', event.target.value)} autoComplete="given-name" required minLength="2" maxLength="50" /></label>
            <label>Last name<NameInput name="lastName" value={draftDetails.lastName} onChange={(event) => updateDraft('lastName', event.target.value)} autoComplete="family-name" required minLength="2" maxLength="50" /></label>
            <label className="is-locked-field">Email address<input value={profile.email || ''} disabled aria-readonly="true" tabIndex={-1} /></label>
            <label className="is-locked-field">Phone number<input value={profile.phone || ''} disabled aria-readonly="true" tabIndex={-1} /></label>
            <label>Gender<select name="gender" value={draftDetails.gender} onChange={(event) => updateDraft('gender', event.target.value)} required>
              <option value="" disabled>Select gender</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Non-binary">Non-binary</option>
              <option value="Other">Other</option>
              <option value="Prefer not to say">Prefer not to say</option>
            </select></label>
            <label>City<input name="city" value={draftDetails.city} onChange={(event) => updateDraft('city', event.target.value)} autoComplete="address-level2" required minLength="2" maxLength="100" /></label>
            <label className="company-field">Company (optional)<input name="company" value={draftDetails.company} onChange={(event) => updateDraft('company', event.target.value)} autoComplete="organization" maxLength="150" placeholder="Optional — leave blank if not applicable" /></label>
          </div>
          {visitor.profileError && <p className="form-error" role="alert">{visitor.profileError}</p>}
          <div className="profile-form-actions">
            <span>Only name, gender, city, and optional company can be edited.</span>
            <div className="profile-form-buttons">
              {hasChanges && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={visitor.profileSaving}
                  onClick={() => setProfileDraft({ profile, details: savedDetails })}
                >
                  Cancel
                </button>
              )}
              <button
                className="primary-button profile-save-button"
                disabled={!hasChanges || !isProfileValid || visitor.profileSaving}
                title={!hasChanges ? 'Make a change before saving' : undefined}
              >
                {visitor.profileSaving ? 'Saving…' : 'Save changes'} <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </form>
      </ScrollReveal>
      {passwordModalOpen && (
        <ChangePasswordDialog
          open
          onSubmit={visitor.changePassword}
          onClose={() => setPasswordModalOpen(false)}
        />
      )}
      {signOutAllConfirmOpen && createPortal(
        <div
          className="modal-backdrop modal-top"
          role="dialog"
          aria-modal="true"
          aria-labelledby="signout-all-title"
          onClick={() => !visitor.submitting && setSignOutAllConfirmOpen(false)}
        >
          <div className="dialog password-dialog" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className="dialog-close"
              onClick={() => !visitor.submitting && setSignOutAllConfirmOpen(false)}
              aria-label="Close dialog"
            >
              ×
            </button>
            <div className="password-dialog-header">
              <span className="password-dialog-icon" aria-hidden="true">
                <Icon name="lock" className="profile-edit-icon" />
              </span>
              <div>
                <p className="eyebrow">SESSION SECURITY</p>
                <h2 id="signout-all-title">Sign out all devices?</h2>
                <p className="password-dialog-subtitle">
                  This immediately revokes every active session and refresh token on all browsers and phones, including this device.
                </p>
              </div>
            </div>
            <div className="password-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={visitor.submitting}
                onClick={() => setSignOutAllConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={visitor.submitting}
                onClick={async () => {
                  setSignOutAllConfirmOpen(false)
                  await visitor.signOutAllDevices()
                }}
              >
                {visitor.submitting ? 'Signing out…' : 'Sign out everywhere'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  )
}

function ScrollReveal({ children, className = '', delay = 0, ...rest }) {
  const revealRef = useRef(null)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    const element = revealRef.current
    if (!element || !('IntersectionObserver' in window)) {
      setIsVisible(true)
      return undefined
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setIsVisible(true)
        observer.unobserve(element)
      }
    }, { threshold: 0.15 })

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      {...rest}
      ref={revealRef}
      className={`scroll-reveal${isVisible ? ' is-visible' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--reveal-delay': `${delay}ms` }}
    >
      {children}
    </div>
  )
}

function VisitorPortal({ visitor }) {
  const [eventPagination, setEventPagination] = useState({
    page: 1,
    search: visitor.search,
    location: visitor.location,
    statusFilter: visitor.statusFilter,
  })
  const [headerScrolled, setHeaderScrolled] = useState(false)
  const [showBackToTop, setShowBackToTop] = useState(false)
  const [cookiePreferencesOpen, setCookiePreferencesOpen] = useState(false)
  const eventsSectionRef = useRef(null)
  const searchInputRef = useRef(null)
  const scrollProgressRef = useRef(null)
  const shouldScrollToEventsRef = useRef(false)
  const eventsPerPage = 9
  const eventPageCount = Math.ceil(visitor.filteredEvents.length / eventsPerPage)
  const eventPage = eventPagination.search === visitor.search
    && eventPagination.location === visitor.location
    && eventPagination.statusFilter === visitor.statusFilter
    ? eventPagination.page
    : 1
  const currentEventPage = Math.min(eventPage, Math.max(eventPageCount, 1))
  const firstEventIndex = (currentEventPage - 1) * eventsPerPage
  const visibleEvents = visitor.filteredEvents.slice(firstEventIndex, firstEventIndex + eventsPerPage)

  function changeEventPage(page) {
    if (page === currentEventPage) return
    shouldScrollToEventsRef.current = true
    setEventPagination({
      page,
      search: visitor.search,
      location: visitor.location,
      statusFilter: visitor.statusFilter,
    })
  }

  useEffect(() => {
    if (!shouldScrollToEventsRef.current) return
    shouldScrollToEventsRef.current = false
    eventsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [currentEventPage])

  useEffect(() => {
    let rafId = 0

    function updateScrollEffects() {
      rafId = 0
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0
      const scrollable = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        1,
      )
      const progress = Math.min(1, Math.max(0, scrollTop / scrollable))
      if (scrollProgressRef.current) {
        scrollProgressRef.current.style.transform = `scaleX(${progress})`
      }
      setHeaderScrolled(scrollTop > 18)
      setShowBackToTop(scrollTop > 320)
    }

    function onScroll() {
      if (!rafId) rafId = window.requestAnimationFrame(updateScrollEffects)
    }

    rafId = window.requestAnimationFrame(updateScrollEffects)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [visitor.activePage])

  useEffect(() => {
    if (visitor.activePage !== 'discover') return undefined

    function onKeyDown(event) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
      const active = document.activeElement
      const isEditable = active && (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)
        || active.isContentEditable
      )
      if (isEditable) return
      event.preventDefault()
      searchInputRef.current?.focus()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visitor.activePage])

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <>
    <div className="app-shell">
      <Header visitor={visitor} scrolled={headerScrolled} scrollProgressRef={scrollProgressRef} />
      <main>
        {visitor.activePage === 'event' ? (
          <EventDetails
            event={visitor.selectedEvent}
            loading={visitor.detailLoading}
            onClose={visitor.closeEvent}
            onReserve={visitor.beginReservation}
            isMaintenanceMode={visitor.isMaintenanceMode}
            maintenanceNotice={visitor.maintenanceNotice}
          />
        ) : visitor.activePage === 'my-events' ? (
          <MyEventsPage visitor={visitor} />
        ) : visitor.activePage === 'registration-details' ? (
          <RegistrationDetailsPage visitor={visitor} />
        ) : visitor.activePage === 'profile' ? (
          <ProfilePage visitor={visitor} />
        ) : visitor.activePage === 'terms' || visitor.activePage === 'privacy' || visitor.activePage === 'refund-policy' ? (
          <LegalDocumentPage docKey={visitor.activePage} onNavigate={visitor.openPage} />
        ) : visitor.activePage === 'faq' ? (
          <FaqPage onNavigate={visitor.openPage} />
        ) : visitor.activePage === 'contact' ? (
          <ContactPage visitor={visitor} onNavigate={visitor.openPage} />
        ) : visitor.activePage === 'not-found' ? (
          <NotFoundPage pathname={visitor.pathname} onNavigate={visitor.openPage} />
        ) : <>
            <Hero
              featuredEvent={visitor.featuredEvent}
              onExplore={() => document.getElementById('events')?.scrollIntoView({ behavior: 'smooth' })}
              onOpenFeatured={visitor.openEvent}
            />
            <section className="events-section" id="events" ref={eventsSectionRef}>
              <ScrollReveal className="section-heading">
                <div><p className="eyebrow">YOUR NEXT OUT-OF-OFFICE MOMENT</p><h2>Find your kind of event.</h2></div>
                <span className="event-count">{visitor.loading ? '…' : `${visitor.filteredEvents.length} ${visitor.filteredEvents.length === 1 ? 'event' : 'events'}`}</span>
              </ScrollReveal>
              <ScrollReveal className="event-toolbar">
                <label className="search-field">
                  <span className="search-icon" aria-hidden="true">⌕</span>
                  <input
                    ref={searchInputRef}
                    value={visitor.search}
                    onChange={(event) => visitor.setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        if (visitor.search) visitor.setSearch('')
                        event.currentTarget.blur()
                      }
                    }}
                    placeholder="Search events, places, organizers…"
                    aria-label="Search events"
                  />
                  {visitor.search ? (
                    <button
                      type="button"
                      className="search-clear-button"
                      onClick={() => visitor.setSearch('')}
                      aria-label="Clear search"
                    >
                      ×
                    </button>
                  ) : (
                    <kbd title="Press / to search">/</kbd>
                  )}
                </label>
                <label className="location-filter"><span>LOCATION</span><select value={visitor.location} onChange={(event) => visitor.setLocation(event.target.value)} aria-label="Filter by location"><option value="all">Everywhere</option>{visitor.locations.map((place) => <option key={place} value={place}>{place}</option>)}</select></label>
              </ScrollReveal>
              {!visitor.loading && !visitor.loadError && visitor.events.length > 0 && (
                <ScrollReveal className="event-status-pills" role="tablist" aria-label="Filter events by booking status">
                  {[
                    ['all', 'All', visitor.statusCounts.all],
                    ['active', 'Booking Open', visitor.statusCounts.active],
                    ['upcoming', 'Upcoming', visitor.statusCounts.upcoming],
                    ['closed', 'Closed & Ended', visitor.statusCounts.closed],
                  ].map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={visitor.statusFilter === key}
                      className={`event-status-pill${visitor.statusFilter === key ? ' is-active' : ''}`}
                      onClick={() => visitor.setStatusFilter(key)}
                    >
                      <span>{label}</span>
                      <b>{count}</b>
                    </button>
                  ))}
                </ScrollReveal>
              )}
              {visitor.loadError ? (
                <ScrollReveal className="state-panel error-panel"><span className="state-symbol">!</span><h3>Events aren’t loading</h3><p>{visitor.loadError}. Check that the event service is available, then try again.</p><button className="secondary-button" onClick={visitor.refreshEvents}>Try again</button></ScrollReveal>
              ) : visitor.loading ? (
                <div className="event-grid" aria-label="Loading events"><div className="skeleton-card" /><div className="skeleton-card" /><div className="skeleton-card" /></div>
              ) : visitor.filteredEvents.length ? (
                <>
                  <div className="event-grid">{visibleEvents.map((event, index) => <ScrollReveal className="event-card-reveal" delay={Math.min(index * 70, 280)} key={event.id}><EventCard event={event} index={firstEventIndex + index} onOpen={visitor.openEvent} isMaintenanceMode={visitor.isMaintenanceMode} /></ScrollReveal>)}</div>
                  {visitor.filteredEvents.length > eventsPerPage && <nav className="event-pagination" aria-label="Event pages">
                    <button type="button" className="pagination-direction" onClick={() => changeEventPage(currentEventPage - 1)} disabled={currentEventPage === 1} aria-label="Previous page">← <span>Previous</span></button>
                    <div className="pagination-pages">
                      {Array.from({ length: eventPageCount }, (_, index) => index + 1).map((page) => <button type="button" key={page} className={`pagination-page${currentEventPage === page ? ' is-active' : ''}`} onClick={() => changeEventPage(page)} aria-label={`Page ${page}`} aria-current={currentEventPage === page ? 'page' : undefined}>{page}</button>)}
                    </div>
                    <button type="button" className="pagination-direction" onClick={() => changeEventPage(currentEventPage + 1)} disabled={currentEventPage === eventPageCount} aria-label="Next page"><span>Next</span> →</button>
                  </nav>}
                </>
              ) : (
                <ScrollReveal className="state-panel"><span className="state-symbol">✳</span><h3>{visitor.events.length ? 'Nothing matches just yet.' : 'The calendar is taking a breath.'}</h3><p>{visitor.events.length ? 'Try another search, location, or booking filter.' : 'There are no events to show right now. Check back soon for something good.'}</p>{visitor.events.length > 0 && <button className="secondary-button" onClick={() => { visitor.setSearch(''); visitor.setLocation('all'); visitor.setStatusFilter('all') }}>Clear filters</button>}</ScrollReveal>
              )}
            </section>
            <div className="gather-marquee" role="img" aria-label="Discover, show up, and make a memory">
              <div className="gather-marquee-track" aria-hidden="true">
                {[0, 1].map((copy) => (
                  <span className="gather-marquee-copy" key={copy}>
                    <span className="marquee-word">FIND YOUR PEOPLE</span><i>✳</i>
                    <span className="marquee-word marquee-word-highlight">MAKE A DAY OF IT</span><i>✳</i>
                    <span className="marquee-word">GOOD THINGS HAPPEN TOGETHER</span><i>✳</i>
                    <span className="marquee-word marquee-word-highlight">SHOW UP FOR SOMETHING GOOD</span><i>✳</i>
                  </span>
                ))}
              </div>
            </div>
            <section className="about-section" id="about" aria-labelledby="about-heading">
              <ScrollReveal className="about-copy">
                <p className="eyebrow"><span className="eyebrow-dot" /> A LITTLE ABOUT GATHER</p>
                <h2 id="about-heading">Less scrolling.<br /><span>More living.</span></h2>
                <p className="about-description">Gather makes it easier to find experiences worth leaving home for. Discover something happening nearby, get the details you need, and save your spot—all in one place.</p>
                <a className="about-link" href="#events">Find your next good plan <span aria-hidden="true">↗</span></a>
              </ScrollReveal>
              <div className="about-features">
                <ScrollReveal className="about-feature" delay={80}>
                  <span className="feature-number">01</span>
                  <div><h3>Find your kind of event</h3><p>Search upcoming experiences and explore by location to find a plan that feels like you.</p></div>
                  <span className="feature-icon" aria-hidden="true">⌕</span>
                </ScrollReveal>
                <ScrollReveal className="about-feature" delay={160}>
                  <span className="feature-number">02</span>
                  <div><h3>Know before you go</h3><p>Check the schedule, venue, and pass details before deciding what’s next.</p></div>
                  <span className="feature-icon" aria-hidden="true">↗</span>
                </ScrollReveal>
                <ScrollReveal className="about-feature" delay={240}>
                  <span className="feature-number">03</span>
                  <div><h3>Keep your plans together</h3><p>Reserve your spot and find your registration details and entry QR when you need them.</p></div>
                  <span className="feature-icon" aria-hidden="true">✳</span>
                </ScrollReveal>
              </div>
            </section>
            <section className="reviews-section" aria-labelledby="reviews-heading">
              <ScrollReveal className="reviews-heading">
                <div><p className="eyebrow">THE GATHER FEELING</p><h2 id="reviews-heading">Good plans make<br />good stories.</h2></div>
                <p>From the first search to the last song, it’s all about making room for moments worth sharing.</p>
              </ScrollReveal>
              <div className="review-grid">
                <ScrollReveal className="review-card" delay={60}>
                  <div className="review-stars" aria-label="5 out of 5 stars">★★★★★</div>
                  <blockquote>“Found a new favorite spot and made a whole day out of it.”</blockquote>
                  <div className="review-author"><span className="review-avatar review-avatar-coral">S</span><span><strong>A day well spent</strong><small>For the curious ones</small></span></div>
                </ScrollReveal>
                <ScrollReveal className="review-card" delay={140}>
                  <div className="review-stars" aria-label="5 out of 5 stars">★★★★★</div>
                  <blockquote>“The best plans are the ones you almost stayed home for.”</blockquote>
                  <div className="review-author"><span className="review-avatar review-avatar-green">G</span><span><strong>A little nudge to go</strong><small>For the last-minute yes</small></span></div>
                </ScrollReveal>
                <ScrollReveal className="review-card" delay={220}>
                  <div className="review-stars" aria-label="5 out of 5 stars">★★★★★</div>
                  <blockquote>“One easy place to find the details, book a spot, and just enjoy.”</blockquote>
                  <div className="review-author"><span className="review-avatar review-avatar-gold">M</span><span><strong>More time in the moment</strong><small>For the plan-makers</small></span></div>
                </ScrollReveal>
              </div>
            </section>
            <ScrollReveal className="closing-band"><div><p className="eyebrow">MAKE A DAY OF IT</p><h2>Life is better on the calendar.</h2></div><a href="#events">Find your next plan <span aria-hidden="true">↗</span></a></ScrollReveal>
          </>}
      </main>
      <footer className="site-footer">
        <div className="footer-main">
          <ScrollReveal className="footer-about">
            <a className="brand footer-brand" href="/" aria-label="Gather home" onClick={(event) => {
              event.preventDefault()
              visitor.openPage('discover')
            }}>
              <span className="brand-mark" aria-hidden="true">g</span>
              <span>gather<span className="brand-period">.</span></span>
            </a>
            <p>Make room for something memorable. Find your next favorite thing, from the people making it happen.</p>
          </ScrollReveal>
          <ScrollReveal className="footer-links-reveal">
            <nav className="footer-links" aria-label="Explore">
              <h2>Explore</h2>
              <a href="/#events" onClick={(event) => {
                event.preventDefault()
                visitor.openHomeSection('events')
              }}>Upcoming events</a>
              <a href="/#about" onClick={(event) => {
                event.preventDefault()
                visitor.openHomeSection('about')
              }}>How Gather works</a>
              <button type="button" onClick={() => visitor.openPage('my-events')}>My events</button>
              <button type="button" onClick={() => visitor.openPage('faq')}>Help &amp; FAQ</button>
              <button type="button" onClick={() => visitor.openPage('contact')}>Contact us</button>
            </nav>
          </ScrollReveal>
          <ScrollReveal className="footer-links-reveal">
            <nav className="footer-links" aria-label="Legal">
              <h2>Trust &amp; Legal</h2>
              <button type="button" onClick={() => visitor.openPage('terms')}>Terms of Service</button>
              <button type="button" onClick={() => visitor.openPage('privacy')}>Privacy Policy</button>
              <button type="button" onClick={() => visitor.openPage('refund-policy')}>Refund Policy</button>
            </nav>
          </ScrollReveal>
          <ScrollReveal className="footer-social">
            <h2>Stay connected</h2>
            <p>Have a question or want to host events on Gather? Reach out to our team.</p>
            <div className="footer-social-links">
              <a href="/contact" onClick={(event) => { event.preventDefault(); visitor.openPage('contact') }} aria-label="Contact Gather on Facebook or Support">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.4 21v-8.2h2.8l.4-3.2h-3.2v-2c0-.9.3-1.6 1.6-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.2v3.2H10V21h3.4Z" /></svg>
              </a>
              <a href="/contact" onClick={(event) => { event.preventDefault(); visitor.openPage('contact') }} aria-label="Connect with Gather">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 8.2a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM4.9 9.7h3.2V20H4.9V9.7Zm5.2 0h3.1v1.4h.1a3.4 3.4 0 0 1 3.1-1.7c3.3 0 3.9 2.2 3.9 5V20H17v-5c0-1.2 0-2.8-1.7-2.8s-2 1.3-2 2.7V20h-3.2V9.7Z" /></svg>
              </a>
              <a href="/contact" onClick={(event) => { event.preventDefault(); visitor.openPage('contact') }} aria-label="Message Gather Support">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a8.7 8.7 0 0 0-7.5 13.1L3.3 21l5-1.3A8.7 8.7 0 1 0 12 3Zm0 15.8a7.1 7.1 0 0 1-3.6-1l-.3-.2-2.9.8.8-2.8-.2-.3A7.1 7.1 0 1 1 12 18.8Zm3.9-5.3c-.2-.1-1.3-.7-1.5-.8-.2-.1-.4-.1-.5.1-.2.2-.6.8-.8.9-.1.2-.3.2-.5.1-.3-.1-1-.4-1.8-1.1-.7-.6-1.1-1.3-1.2-1.5-.1-.2 0-.3.1-.5l.4-.4.2-.4c.1-.2 0-.3 0-.4l-.7-1.6c-.2-.4-.4-.4-.5-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 1.9s.8 2.1.9 2.2c.1.2 1.6 2.5 3.8 3.4.5.2.9.3 1.2.4.5.2 1 .1 1.4.1.4-.1 1.3-.5 1.5-1 .2-.5.2-1 .1-1.1 0-.1-.2-.2-.4-.3Z" /></svg>
              </a>
            </div>
          </ScrollReveal>
        </div>
        <ScrollReveal className="footer-bottom">
          <div className="footer-bottom-inner">
            <span>© {new Date().getFullYear()} Gather. All rights reserved.</span>
            <div className="footer-bottom-links">
              <button type="button" onClick={() => setCookiePreferencesOpen(true)}>
                Cookie preferences
              </button>
              <button type="button" onClick={() => visitor.openPage('privacy')}>
                Privacy
              </button>
              <button type="button" onClick={() => visitor.openPage('terms')}>
                Terms
              </button>
            </div>
          </div>
        </ScrollReveal>
      </footer>
      <CookieConsentBanner
        forceOpen={cookiePreferencesOpen}
        onCloseForce={() => setCookiePreferencesOpen(false)}
        onNavigate={visitor.openPage}
      />
      {visitor.notice && <div className={`notice notice-${visitor.notice.type}`} role="status"><span>{visitor.notice.message}</span><button onClick={visitor.dismissNotice} aria-label="Dismiss notification">×</button></div>}
      {visitor.authOpen && <AuthDialog open onClose={() => visitor.setAuthOpen(false)} onSubmit={visitor.signIn} onRequestCode={visitor.requestSignupCode} onCompleteSignup={visitor.completeSignup} onRequestPasswordReset={visitor.requestPasswordReset} onResetPassword={visitor.resetPassword} submitting={visitor.submitting} intent={visitor.pendingPage} />}
      <BookingDialog key={visitor.bookingOpen ? `${visitor.bookingEvent?.id}-${visitor.selectedPass?.id}` : 'closed'} visitor={visitor} />
      <DemoPaymentDialog visitor={visitor} />
    </div>
    <button
      className={`back-to-top${showBackToTop ? ' is-visible' : ''}`}
      type="button"
      onClick={scrollToTop}
      aria-label="Move to top"
      aria-hidden={!showBackToTop}
      tabIndex={showBackToTop ? 0 : -1}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-7 7 7-7 7 7" /></svg>
    </button>
    </>
  )
}

export default VisitorPortal;