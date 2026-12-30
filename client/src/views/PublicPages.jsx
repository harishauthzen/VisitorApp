import { useMemo, useState } from 'react'
import { visitorModel } from '../models/visitorModel.js'
import './PublicPages.css'

const LEGAL_DOCUMENTS = {
  terms: {
    kicker: 'LEGAL & PLATFORM GOVERNANCE',
    title: 'Terms of Service',
    subtitle:
      'These terms govern your access to Gather as a visitor, ticket holder, event organizer, or gate operations staff member.',
    updated: 'Last updated: December 30, 2026',
    sections: [
      {
        id: 'scope',
        heading: '1. Platform Role & Scope',
        body: [
          'Gather provides an online event discovery, registration, pass ticketing, and on-ground QR check-in platform connecting independent Event Organizers with attendees ("Visitors").',
          'Unless explicitly labeled as hosted by Gather, each event is created, priced, scheduled, and operated solely by its listed Organizer. Gather provides the booking infrastructure, digital pass issuance, and verification tools.',
        ],
      },
      {
        id: 'accounts',
        heading: '2. Accounts, Roles & Security',
        body: [
          'You must provide accurate email, mobile number, and identity details when creating an account. You are responsible for safeguarding your password and active sessions.',
          'Organizer and Gate Staff workspaces are governed by role-based access controls. Attempting to bypass permissions, share unauthorized credentials, or tamper with QR tokens or booking locks may result in immediate account suspension.',
        ],
      },
      {
        id: 'bookings',
        heading: '3. Reservations, Holds & Digital QR Passes',
        body: [
          'When you initiate a reservation, selected seats or time-slot capacity are temporarily held for the hold window shown at checkout. Unpaid pending holds automatically expire and return to public inventory.',
          'Once payment is confirmed, Gather issues a cryptographically signed QR pass tied to your registration reference (REG-XXXXXX). For multi-person group passes, check-ins are tracked accurately up to your confirmed headcount.',
        ],
      },
      {
        id: 'organizers',
        heading: '4. Organizer Responsibilities',
        body: [
          'Organizers represent that their event listings, schedules, pass pricing, sponsors/guests, and venue permits are truthful and compliant with applicable local laws.',
          'Organizers must honor all confirmed Gather passes for their published events and communicate any schedule or venue changes promptly.',
        ],
      },
      {
        id: 'conduct',
        heading: '5. Acceptable Use & Platform Integrity',
        body: [
          'Automated scraping, abusive booking holds, fraudulent disputes, spam inquiries, or attempts to circumvent rate limits and platform maintenance safeguards are strictly prohibited.',
          'Gather may pause bookings platform-wide during scheduled maintenance or emergencies while preserving access to already-confirmed QR passes.',
        ],
      },
      {
        id: 'liability',
        heading: '6. Disclaimers & Limitation of Liability',
        body: [
          'Gather is provided on an "as available" basis. While we maintain high availability and audit trails, Gather is not liable for event cancellations, venue conditions, or third-party organizer performance beyond fees collected directly by Gather where required by law.',
        ],
      },
    ],
  },
  privacy: {
    kicker: 'DATA PROTECTION & TRANSPARENCY',
    title: 'Privacy Policy',
    subtitle:
      'How Gather collects, uses, secures, and lets you control your personal information across bookings, profiles, and gate check-ins.',
    updated: 'Last updated: December 30, 2026',
    sections: [
      {
        id: 'collected',
        heading: '1. Information We Collect',
        body: [
          'Account Data: Name, verified email address, mobile number, city, gender, and optional organization/company name.',
          'Booking & Entry Data: Selected events, pass tiers, time slots, attendee names, payment confirmation status, and timestamped QR scan check-in logs.',
          'Technical & Security Data: Session metadata (user-agent, IP address for rate limiting and session revocation), audit logs for administrative actions, and support or contact inquiry submissions.',
        ],
      },
      {
        id: 'usage',
        heading: '2. How We Use Your Data',
        body: [
          'To issue and validate digital QR passes, enforce seat/time-slot holds, display your upcoming plans in My Events, and send essential booking and operational notifications.',
          'To prevent fraud, abuse, duplicate QR entry, and unauthorized account access through token versioning and rate-limiting protections.',
        ],
      },
      {
        id: 'sharing',
        heading: '3. Sharing with Event Organizers',
        body: [
          'When you book an event, your attendee name, email, phone number, pass selection, and check-in status are shared strictly with the Organizer (and their authorized Gate Staff for entry verification) of that specific event.',
          'Gather never sells your personal data to third-party data brokers or unrelated advertisers.',
        ],
      },
      {
        id: 'storage',
        heading: '4. Cookies & Local Storage',
        body: [
          'Gather uses essential browser storage strictly to maintain authenticated sessions, refresh tokens safely, remember your cookie preference, and support progressive web app caching for smooth navigation.',
          'You can review or update your cookie preference at any time using the "Cookie preferences" link in the site footer.',
        ],
      },
      {
        id: 'security',
        heading: '5. Security & Session Control',
        body: [
          'Passwords are hashed with bcrypt, refresh tokens are stored as SHA-256 hashes with automatic rotation, and changing your password or using "Sign out all devices" immediately revokes all active sessions across every device.',
        ],
      },
      {
        id: 'rights',
        heading: '6. Your Rights & Data Requests',
        body: [
          'You can view and update your profile details directly inside your Profile page. For account deletion, data export, or privacy inquiries, submit a Privacy Request via our Contact page and reference your account email.',
        ],
      },
    ],
  },
  'refund-policy': {
    kicker: 'TICKETING & CANCELLATIONS',
    title: 'Refund & Cancellation Policy',
    subtitle:
      'Clear rules covering pending reservation holds, confirmed ticket cancellations, rescheduled events, and support escalations.',
    updated: 'Last updated: December 30, 2026',
    sections: [
      {
        id: 'pending-holds',
        heading: '1. Pending Reservations (Before Payment)',
        body: [
          'You may cancel any unpaid pending reservation at any time before payment confirmation from your My Events or Registration Details page. Cancelled holds immediately release seats back to the event.',
          'If a pending hold is not confirmed within the countdown window, it expires automatically with zero charge.',
        ],
      },
      {
        id: 'confirmed-bookings',
        heading: '2. Confirmed Registrations & Organizer Policies',
        body: [
          'Because each event is hosted by an independent Organizer with venue and capacity commitments, refund eligibility after payment confirmation depends on the specific event’s published policy and cutoff window.',
          'Once a pass (or any portion of a group pass) has been scanned and checked in at the venue gate, it is no longer eligible for a refund.',
        ],
      },
      {
        id: 'event-changes',
        heading: '3. Cancelled or Rescheduled Events',
        body: [
          'If an Organizer cancels an event outright, confirmed ticket holders are entitled to a full refund of the ticket amount paid through Gather.',
          'If an event is significantly rescheduled and you can no longer attend, contact the Organizer directly using the details on the Event page or submit a Booking Help inquiry with your REG-XXXXXX reference.',
        ],
      },
      {
        id: 'duplicate-charges',
        heading: '4. Duplicate Charges & Failed Confirmations',
        body: [
          'If a payment succeeds with your bank or gateway while your booking remains pending or expired due to a network interruption, Gather reconciles the transaction and either confirms your pass (if capacity permits) or refunds the duplicate debit within 5–7 business days.',
        ],
      },
      {
        id: 'how-to-request',
        heading: '5. How to Request Assistance',
        body: [
          'Have your registration ID (e.g., REG-7K4M2P) and registered email ready. Reach out to the Event Organizer first via the Event Details page, or contact Gather Platform Support via our Contact Us page for escalation.',
        ],
      },
    ],
  },
}

const FAQ_ITEMS = [
  {
    id: 'booking-hold',
    category: 'Booking & Tickets',
    question: 'Why does my reservation have a countdown timer before payment?',
    answer:
      'While you complete checkout, Gather temporarily locks your chosen seats or time-slot capacity so nobody else can book them out from under you. If you leave checkout without confirming, you can still confirm from My Events before the timer expires—or cancel to release the seats right away.',
  },
  {
    id: 'group-booking',
    category: 'Booking & Tickets',
    question: 'I booked 5 tickets in one order. Can my friends arrive separately?',
    answer:
      'Yes! Gather supports partial group check-in. When part of your group arrives, Gate Staff scan your QR code and admit the exact number of guests arriving right now (for example, 2 of 5). The remaining 3 entries stay valid on the same pass until everyone has entered.',
  },
  {
    id: 'find-qr',
    category: 'QR Entry & Check-In',
    question: 'Where do I find my QR pass on event day?',
    answer:
      'Sign in and open "My events" from the account menu or footer, then click any confirmed booking to open your Registration Details page. Your scannable QR code and a one-click Download Ticket button are available right there.',
  },
  {
    id: 'time-slot-window',
    category: 'QR Entry & Check-In',
    question: 'What happens if I arrive early or late for a timed-entry slot?',
    answer:
      'If an event uses timed slots, Gate Staff verify your pass against your selected date and entry window (with a small early arrival grace period). If you arrive outside your slot, speak with the gate coordinator—organizers can review your booking details directly.',
  },
  {
    id: 'maintenance-mode',
    category: 'QR Entry & Check-In',
    question: 'If Gather is in Maintenance Mode, will my existing QR pass still work?',
    answer:
      'Yes. Platform maintenance only pauses new bookings temporarily while upgrades are applied. Already-confirmed registrations and their entry QR passes remain valid.',
  },
  {
    id: 'security-sessions',
    category: 'Accounts & Security',
    question: 'How do I sign out if I logged in on a shared phone or computer?',
    answer:
      'Go to your Profile page and click "Sign out all devices" under Account Security. Gather immediately invalidates every active session and refresh token across all browsers and phones.',
  },
  {
    id: 'change-email-phone',
    category: 'Accounts & Security',
    question: 'Why can’t I edit my email address or mobile number on my Profile?',
    answer:
      'Your email and phone number are verified account identifiers tied to your booking history and OTP recovery. If you need an ownership or identifier update, submit a request through our Contact Us page.',
  },
  {
    id: 'become-organizer',
    category: 'For Organizers',
    question: 'How can my team host events and manage Gate Staff on Gather?',
    answer:
      'Gather provides dedicated Organizer workspaces with pass tiers, bulk time-slot generators, dynamic capacity pricing, Sponsors & Guests showcases, Gate Staff accounts, and built-in Support Desk tooling. Submit an "Organizer Onboarding" inquiry on our Contact page and our team will activate your workspace.',
  },
  {
    id: 'organizer-quota',
    category: 'For Organizers',
    question: 'How do organizer event quotas and draft approvals work?',
    answer:
      'Each Organizer workspace has a clear active-event quota plus draft allowance. Ended events no longer consume your active quota. If you need more simultaneous live events, you can request a quota increase directly from your Organizer dashboard.',
  },
]

const FAQ_CATEGORIES = [
  'All',
  'Booking & Tickets',
  'QR Entry & Check-In',
  'Accounts & Security',
  'For Organizers',
]

const CONTACT_CATEGORIES = [
  { value: 'general', label: 'General Question' },
  { value: 'booking', label: 'Booking / Ticket Help' },
  { value: 'organizer', label: 'Host on Gather (Organizer)' },
  { value: 'technical', label: 'Report a Bug / Issue' },
  { value: 'privacy', label: 'Privacy & Data Request' },
]

export function LegalDocumentPage({ docKey, onNavigate }) {
  const doc = LEGAL_DOCUMENTS[docKey] || LEGAL_DOCUMENTS.terms

  return (
    <section className="public-page legal-page">
      <div className="public-hero">
        <div className="public-hero-inner">
          <div className="public-breadcrumb">
            <button type="button" onClick={() => onNavigate('discover')}>
              ← Back to Gather
            </button>
          </div>
          <p className="public-eyebrow">{doc.kicker}</p>
          <h1>{doc.title}</h1>
          <p className="public-subtitle">{doc.subtitle}</p>
          <div className="public-hero-meta">
            <span className="public-meta-badge">{doc.updated}</span>
            <div className="legal-doc-switcher" role="navigation" aria-label="Legal documents">
              {[
                ['terms', 'Terms of Service'],
                ['privacy', 'Privacy Policy'],
                ['refund-policy', 'Refund Policy'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={docKey === key ? 'is-active' : ''}
                  onClick={() => onNavigate(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="legal-layout">
        <aside className="legal-toc" aria-label="On this page">
          <span className="legal-toc-label">ON THIS PAGE</span>
          <nav>
            {doc.sections.map((section) => (
              <a key={section.id} href={`#${section.id}`}>
                {section.heading}
              </a>
            ))}
          </nav>
          <div className="legal-toc-help">
            <strong>Questions about this policy?</strong>
            <p>Reach our trust &amp; support team anytime.</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => onNavigate('contact')}
            >
              Contact us →
            </button>
          </div>
        </aside>

        <article className="legal-article">
          {doc.sections.map((section) => (
            <section className="legal-section" id={section.id} key={section.id}>
              <h2>{section.heading}</h2>
              {section.body.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </section>
          ))}

          <div className="public-bottom-cta">
            <div>
              <strong>Still have questions?</strong>
              <p>Browse quick answers in our FAQ or send a direct message to our team.</p>
            </div>
            <div className="public-bottom-cta-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => onNavigate('faq')}
              >
                Browse FAQ
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => onNavigate('contact')}
              >
                Contact Support →
              </button>
            </div>
          </div>
        </article>
      </div>
    </section>
  )
}

export function FaqPage({ onNavigate }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [openId, setOpenId] = useState(FAQ_ITEMS[0].id)

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return FAQ_ITEMS.filter((item) => {
      const matchesCat = category === 'All' || item.category === category
      const matchesQuery = !q
        || item.question.toLowerCase().includes(q)
        || item.answer.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
      return matchesCat && matchesQuery
    })
  }, [query, category])

  return (
    <section className="public-page faq-page">
      <div className="public-hero">
        <div className="public-hero-inner">
          <div className="public-breadcrumb">
            <button type="button" onClick={() => onNavigate('discover')}>
              ← Back to Gather
            </button>
          </div>
          <p className="public-eyebrow">HELP CENTER</p>
          <h1>Frequently Asked Questions</h1>
          <p className="public-subtitle">
            Quick answers about reservations, QR group check-in, account security, and hosting events on Gather.
          </p>

          <div className="faq-search-bar">
            <span className="faq-search-icon" aria-hidden="true">⌕</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search questions (e.g. QR pass, group check-in, refunds, organizer)…"
              aria-label="Search frequently asked questions"
            />
            {query && (
              <button
                type="button"
                className="faq-search-clear"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="public-container">
        <div className="faq-categories" role="tablist" aria-label="FAQ categories">
          {FAQ_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={category === cat}
              className={`faq-cat-pill${category === cat ? ' is-active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        {filteredItems.length > 0 ? (
          <div className="faq-list">
            {filteredItems.map((item) => {
              const isOpen = openId === item.id
              return (
                <div className={`faq-item${isOpen ? ' is-open' : ''}`} key={item.id}>
                  <button
                    type="button"
                    className="faq-question"
                    aria-expanded={isOpen}
                    onClick={() => setOpenId(isOpen ? '' : item.id)}
                  >
                    <div className="faq-question-main">
                      <span className="faq-item-cat">{item.category}</span>
                      <strong>{item.question}</strong>
                    </div>
                    <span className="faq-chevron" aria-hidden="true">
                      {isOpen ? '−' : '+'}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="faq-answer">
                      <p>{item.answer}</p>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="public-empty-box">
            <strong>No matching questions found.</strong>
            <p>Try a different keyword or reach out directly to our team.</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => { setQuery(''); setCategory('All') }}
            >
              Reset search
            </button>
          </div>
        )}

        <div className="public-bottom-cta">
          <div>
            <strong>Can’t find what you’re looking for?</strong>
            <p>Send us a message with your event or booking ID and we’ll help you out.</p>
          </div>
          <div className="public-bottom-cta-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => onNavigate('refund-policy')}
            >
              Refund Policy
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => onNavigate('contact')}
            >
              Contact Support →
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

export function ContactPage({ visitor, onNavigate }) {
  const defaultName = [visitor?.profile?.firstName, visitor?.profile?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim()

  const [form, setForm] = useState({
    name: null,
    email: null,
    phone: null,
    category: 'general',
    referenceCode: '',
    subject: '',
    message: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(null)

  const nameValue = form.name ?? defaultName
  const emailValue = form.email ?? visitor?.email ?? ''
  const phoneValue = form.phone ?? visitor?.phone ?? ''

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }))
    if (error) setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return

    const trimmedName = nameValue.trim()
    const trimmedEmail = emailValue.trim()
    const trimmedPhone = phoneValue.trim()
    const trimmedSubject = form.subject.trim()
    const trimmedMessage = form.message.trim()

    if (trimmedName.length < 2) {
      setError('Please enter your full name (at least 2 characters).')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address so we can reply.')
      return
    }
    if (trimmedSubject.length < 4) {
      setError('Please add a brief subject (at least 4 characters).')
      return
    }
    if (trimmedMessage.length < 12) {
      setError('Please provide a few more details in your message (at least 12 characters).')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const result = await visitorModel.submitContactInquiry({
        name: trimmedName,
        email: trimmedEmail,
        ...(trimmedPhone ? { phone: trimmedPhone } : {}),
        category: form.category,
        subject: trimmedSubject,
        message: trimmedMessage,
        ...(form.referenceCode.trim() ? { referenceCode: form.referenceCode.trim() } : {}),
      })
      setSubmitted(result)
      setForm((prev) => ({
        ...prev,
        referenceCode: '',
        subject: '',
        message: '',
      }))
    } catch (err) {
      setError(err?.message || 'Unable to submit your message right now. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="public-page contact-page">
      <div className="public-hero">
        <div className="public-hero-inner">
          <div className="public-breadcrumb">
            <button type="button" onClick={() => onNavigate('discover')}>
              ← Back to Gather
            </button>
          </div>
          <p className="public-eyebrow">GET IN TOUCH</p>
          <h1>Contact Gather Support</h1>
          <p className="public-subtitle">
            Need help with a booking, interested in hosting events on Gather, or have a privacy question? Send us a note and our team will respond promptly.
          </p>
        </div>
      </div>

      <div className="public-container contact-grid">
        <div className="contact-sidebar">
          <div className="contact-info-card">
            <span className="contact-info-kicker">BOOKING &amp; ATTENDEE HELP</span>
            <h3>Have a registration ID?</h3>
            <p>
              Include your reference code (such as <code>REG-7K4M2P</code> or <code>EVT-9T2N6B</code>) so we can locate your booking immediately.
            </p>
          </div>

          <div className="contact-info-card">
            <span className="contact-info-kicker">HOSTING ON GATHER</span>
            <h3>Event Organizer Onboarding</h3>
            <p>
              Planning a festival, conference, expo, or workshop? Select <strong>Host on Gather</strong> and share your event details to get an Organizer workspace set up.
            </p>
          </div>

          <div className="contact-info-card">
            <span className="contact-info-kicker">QUICK SELF-SERVICE</span>
            <h3>Helpful Resources</h3>
            <div className="contact-quick-links">
              <button type="button" onClick={() => onNavigate('faq')}>
                Browse Help &amp; FAQ →
              </button>
              <button type="button" onClick={() => onNavigate('refund-policy')}>
                Refund &amp; Cancellation Policy →
              </button>
              <button type="button" onClick={() => onNavigate('privacy')}>
                Privacy &amp; Data Protection →
              </button>
            </div>
          </div>
        </div>

        <div className="contact-form-card">
          {submitted ? (
            <div className="contact-success-state" role="status">
              <span className="contact-success-badge" aria-hidden="true">✓</span>
              <p className="public-eyebrow">MESSAGE RECEIVED</p>
              <h2>We’ve got your inquiry.</h2>
              <p>
                {submitted.message || 'Our team has received your message and will follow up by email.'}
              </p>
              {submitted.referenceId && (
                <div className="contact-ref-box">
                  <span>INQUIRY REFERENCE</span>
                  <strong>{submitted.referenceId}</strong>
                </div>
              )}
              <div className="contact-success-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setSubmitted(null)}
                >
                  Send another message
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => onNavigate('discover')}
                >
                  Explore events →
                </button>
              </div>
            </div>
          ) : (
            <form className="contact-form" onSubmit={handleSubmit} noValidate>
              <div className="contact-form-header">
                <h2>Send us a message</h2>
                <p>Fields marked with * are required.</p>
              </div>

              <div className="contact-cat-group">
                <span className="contact-field-label">Topic *</span>
                <div className="contact-cat-pills" role="radiogroup" aria-label="Inquiry topic">
                  {CONTACT_CATEGORIES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={form.category === item.value}
                      className={`contact-cat-pill${form.category === item.value ? ' is-active' : ''}`}
                      onClick={() => updateField('category', item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="contact-field-row">
                <label>
                  Full name *
                  <input
                    type="text"
                    value={nameValue}
                    onChange={(event) => updateField('name', event.target.value)}
                    placeholder="Your full name"
                    maxLength={120}
                    required
                  />
                </label>
                <label>
                  Email address *
                  <input
                    type="email"
                    value={emailValue}
                    onChange={(event) => updateField('email', event.target.value)}
                    placeholder="you@example.com"
                    maxLength={180}
                    required
                  />
                </label>
              </div>

              <div className="contact-field-row">
                <label>
                  Phone number (optional)
                  <input
                    type="tel"
                    value={phoneValue}
                    onChange={(event) => updateField('phone', event.target.value)}
                    placeholder="+91 98765 43210"
                    maxLength={32}
                  />
                </label>
                <label>
                  Booking / Event ID (optional)
                  <input
                    type="text"
                    value={form.referenceCode}
                    onChange={(event) => updateField('referenceCode', event.target.value)}
                    placeholder="e.g. REG-7K4M2P or EVT-9T2N6B"
                    maxLength={64}
                  />
                </label>
              </div>

              <label>
                Subject *
                <input
                  type="text"
                  value={form.subject}
                  onChange={(event) => updateField('subject', event.target.value)}
                  placeholder="Brief summary of how we can help"
                  maxLength={160}
                  required
                />
              </label>

              <label>
                <span className="contact-textarea-head">
                  <span>Message *</span>
                  <small>{form.message.length} / 3000</small>
                </span>
                <textarea
                  rows={5}
                  value={form.message}
                  onChange={(event) => updateField('message', event.target.value)}
                  placeholder="Share all helpful details so we can resolve your request quickly…"
                  maxLength={3000}
                  required
                />
              </label>

              {error && (
                <p className="contact-form-error" role="alert">
                  {error}
                </p>
              )}

              <div className="contact-form-footer">
                <p className="contact-privacy-note">
                  Protected by Gather’s{' '}
                  <button type="button" onClick={() => onNavigate('privacy')}>
                    Privacy Policy
                  </button>
                  .
                </p>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={submitting}
                >
                  {submitting ? 'Sending message…' : 'Send message →'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}

export function NotFoundPage({ pathname, onNavigate }) {
  return (
    <section className="public-page not-found-page">
      <div className="not-found-card">
        <span className="not-found-code" aria-hidden="true">404</span>
        <p className="public-eyebrow">PAGE NOT FOUND</p>
        <h1>This page isn’t on the calendar.</h1>
        <p className="not-found-desc">
          We couldn’t find anything at{' '}
          <code className="not-found-path">{pathname || '/'}</code>. The event may have moved, or the link might have a typo.
        </p>
        <div className="not-found-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => onNavigate('discover')}
          >
            Explore events →
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => onNavigate('faq')}
          >
            Help &amp; FAQ
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => window.history.length > 1 ? window.history.back() : onNavigate('discover')}
          >
            ← Go back
          </button>
        </div>
      </div>
    </section>
  )
}

const COOKIE_CONSENT_KEY = 'gather_cookie_consent_v1'

export function CookieConsentBanner({ forceOpen, onCloseForce, onNavigate }) {
  const [savedChoice, setSavedChoice] = useState(() => {
    try {
      return localStorage.getItem(COOKIE_CONSENT_KEY) || ''
    } catch {
      return ''
    }
  })

  const visible = forceOpen || !savedChoice

  if (!visible) return null

  function choose(level) {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, level)
    } catch {
      // Ignore storage quota issues
    }
    setSavedChoice(level)
    if (forceOpen && onCloseForce) onCloseForce()
  }

  return (
    <aside className="cookie-banner" role="dialog" aria-label="Cookie and storage preferences">
      <div className="cookie-banner-copy">
        <strong>Your privacy on Gather</strong>
        <p>
          We use essential storage for secure login sessions and booking holds, plus optional preferences to improve your experience.{' '}
          <button type="button" className="cookie-policy-link" onClick={() => onNavigate('privacy')}>
            Read Privacy Policy
          </button>
        </p>
      </div>
      <div className="cookie-banner-actions">
        <button
          type="button"
          className="cookie-btn-essential"
          onClick={() => choose('essential')}
        >
          Essential only
        </button>
        <button
          type="button"
          className="cookie-btn-accept"
          onClick={() => choose('all')}
        >
          Accept all
        </button>
      </div>
    </aside>
  )
}
