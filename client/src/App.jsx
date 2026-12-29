import { useLayoutEffect, useRef } from 'react'
import VisitorPortal from './views/VisitorPortal.jsx'
import AdminPanel from './views/AdminPanel.jsx'
import { useVisitorController } from './controllers/useVisitorController.js'
import { isStaffRole } from './utils/rbac.js'
import {
  EVENT_ID_PATTERN,
  EVENT_ID_REGEX,
  REGISTRATION_ID_PATTERN,
  REGISTRATION_ID_REGEX,
  SUPPORT_TICKET_ID_PATTERN,
} from './utils/publicId.js'
import { Navigate, useLocation } from 'react-router-dom'
import './App.css'
import './views/VisitorPortal.css'
import './views/AdminPanel.css'
import './views/AdminQrScanner.css'

function scrollWindowToTopInstant() {
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  document.documentElement.scrollTop = 0
  document.body.scrollTop = 0
}

function App() {
  const visitor = useVisitorController()
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const previousRouteRef = useRef({ pathname: location.pathname, hash: location.hash })

  useLayoutEffect(() => {
    const prev = previousRouteRef.current
    const pathnameChanged = prev.pathname !== location.pathname
    const hashChanged = prev.hash !== location.hash
    previousRouteRef.current = { pathname: location.pathname, hash: location.hash }

    if (location.state?.preserveScroll) return undefined
    if (!pathnameChanged && !hashChanged) return undefined

    if (location.hash) {
      const targetId = decodeURIComponent(location.hash.slice(1))
      const immediateTarget = targetId ? document.getElementById(targetId) : null
      if (immediateTarget) {
        immediateTarget.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return undefined
      }

      let rafId = 0
      let attempts = 0
      const scrollWhenReady = () => {
        const target = targetId ? document.getElementById(targetId) : null
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' })
          return
        }
        attempts += 1
        if (attempts < 10) {
          rafId = window.requestAnimationFrame(scrollWhenReady)
        } else {
          scrollWindowToTopInstant()
        }
      }
      rafId = window.requestAnimationFrame(scrollWhenReady)
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId)
      }
    }

    scrollWindowToTopInstant()
    return undefined
  }, [location.pathname, location.hash, location.state])

  if (location.pathname === '/' && params.has('page')) {
    const page = params.get('page')
    const section = params.get('section')
    const eventId = params.get('eventId')
    const registrationId = params.get('registrationId')
    const visitorMode = params.get('mode') === 'admin' ? '?mode=admin' : ''

    if (page === 'event' && EVENT_ID_REGEX.test(eventId || '')) {
      return <Navigate replace to={`/events/${eventId}${visitorMode}`} />
    }
    if (page === 'registration-details' && REGISTRATION_ID_REGEX.test(registrationId || '')) {
      return <Navigate replace to={`/registrations/${registrationId}${visitorMode}`} />
    }
    if (page === 'admin') {
      const normalizedSection = section === 'platform' ? 'overview' : section
      const validSection = ['events', 'highlights', 'registrations', 'trash', 'scanner', 'scan-history', 'gate-staff', 'support', 'approvals', 'organizers', 'users', 'audit-logs', 'settings'].includes(normalizedSection)
      const destination = registrationId
        && REGISTRATION_ID_REGEX.test(registrationId)
        ? `/admin/registrations/${registrationId}`
        : eventId && EVENT_ID_REGEX.test(eventId) && normalizedSection === 'registrations'
          ? `/admin/events/${eventId}/registrations`
          : validSection
            ? `/admin/${normalizedSection}`
            : '/admin'
      return <Navigate replace to={destination} />
    }
    if (page === 'my-events' || page === 'profile') {
      return <Navigate replace to={`/${page}${visitorMode}`} />
    }
  }

  const eventRouteRegex = new RegExp(`^/events/${EVENT_ID_PATTERN}$`, 'i')
  const registrationRouteRegex = new RegExp(`^/registrations/${REGISTRATION_ID_PATTERN}$`, 'i')
  const adminRegistrationRouteRegex = new RegExp(`^/admin/registrations/${REGISTRATION_ID_PATTERN}$`, 'i')
  const adminEventSubRouteRegex = new RegExp(`^/admin/events/${EVENT_ID_PATTERN}/(registrations|manage)$`, 'i')
  const adminSupportTicketRouteRegex = new RegExp(`^/admin/support/${SUPPORT_TICKET_ID_PATTERN}$`, 'i')

  if (location.pathname === '/admin/platform') {
    return <Navigate replace to="/admin" />
  }

  if (!['/', '/my-events', '/profile'].includes(location.pathname) &&
      !eventRouteRegex.test(location.pathname) &&
      !registrationRouteRegex.test(location.pathname) &&
      !['/admin', '/admin/events', '/admin/events/new', '/admin/highlights', '/admin/registrations', '/admin/trash', '/admin/scanner', '/admin/scan-history', '/admin/gate-staff', '/admin/support', '/admin/approvals', '/admin/organizers', '/admin/users', '/admin/audit-logs', '/admin/settings'].includes(location.pathname) &&
      !adminRegistrationRouteRegex.test(location.pathname) &&
      !adminEventSubRouteRegex.test(location.pathname) &&
      !adminSupportTicketRouteRegex.test(location.pathname)) {
    return <Navigate replace to="/" />
  }

  if (location.pathname.startsWith('/admin') && isStaffRole(visitor.role) && visitor.token) {
    return <AdminPanel visitor={visitor} />
  }
  return <VisitorPortal visitor={visitor} />
}

export default App
