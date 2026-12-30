import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { visitorModel } from '../models/visitorModel.js'
import { compareEventsByBookingState, getEventStateMeta } from '../utils/eventState.js'
import {
  getEffectivePermissions,
  isStaffRole,
  isSuperAdminRole,
  normalizeClientRole,
} from '../utils/rbac.js'
import {
  EVENT_ID_PATTERN,
  getEntityRouteId,
  REGISTRATION_ID_PATTERN,
} from '../utils/publicId.js'
import {
  clearStoredSessionTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  setStoredSessionTokens,
} from '../utils/sessionStorage.js'

const PUBLIC_PAGES = new Set([
  'discover',
  'event',
  'terms',
  'privacy',
  'refund-policy',
  'faq',
  'contact',
  'not-found',
])

function getTokenClaims(token) {
  if (!token) return {}
  try {
    const encodedPayload = token.split('.')[1]
    if (!encodedPayload) return {}
    const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return {}
  }
}

function getSessionFromToken(token) {
  const claims = getTokenClaims(token)
  const role = normalizeClientRole(claims.role, claims.type)
  return {
    id: claims.id ?? null,
    token,
    email: typeof claims.email === 'string' ? claims.email : '',
    role,
  }
}

function normalizePhone10(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10) return digits
  if (digits.length > 10) return digits.slice(-10)
  return digits
}

function setStoredToken(token, refreshToken) {
  if (token) {
    setStoredSessionTokens(token, refreshToken)
  } else {
    clearStoredSessionTokens()
  }
}

const VISITOR_EVENT_ROUTE_REGEX = new RegExp(`^/events/(${EVENT_ID_PATTERN})$`, 'i')
const VISITOR_REG_ROUTE_REGEX = new RegExp(`^/registrations/(${REGISTRATION_ID_PATTERN})$`, 'i')

function getRouteInfo(pathname) {
  if (pathname === '/') return { page: 'discover' }
  if (pathname === '/my-events') return { page: 'my-events' }
  if (pathname === '/profile') return { page: 'profile' }
  if (pathname === '/terms') return { page: 'terms' }
  if (pathname === '/privacy') return { page: 'privacy' }
  if (pathname === '/refund-policy') return { page: 'refund-policy' }
  if (pathname === '/faq') return { page: 'faq' }
  if (pathname === '/contact') return { page: 'contact' }
  const event = pathname.match(VISITOR_EVENT_ROUTE_REGEX)
  if (event) return { page: 'event', eventId: event[1] }
  const registration = pathname.match(VISITOR_REG_ROUTE_REGEX)
  if (registration) return { page: 'registration-details', registrationId: registration[1] }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return { page: 'admin' }
  return { page: 'not-found' }
}


function getStoredSession() {
  const token = getStoredAccessToken()
  if (token) setStoredSessionTokens(token)
  return getSessionFromToken(token)
}

function getPathForPage(page) {
  if (page === 'my-events') return '/my-events'
  if (page === 'profile') return '/profile'
  if (page === 'admin') return '/admin'
  if (page === 'terms') return '/terms'
  if (page === 'privacy') return '/privacy'
  if (page === 'refund-policy') return '/refund-policy'
  if (page === 'faq') return '/faq'
  if (page === 'contact') return '/contact'
  return '/'
}

export function useVisitorController() {
  const routerLocation = useLocation()
  const navigate = useNavigate()
  const route = getRouteInfo(routerLocation.pathname)
  const { page: routePage, eventId: routeEventId, registrationId: routeRegistrationId } = route
  const params = new URLSearchParams(routerLocation.search)
  const [storedSession] = useState(() => getStoredSession())
  const [events, setEvents] = useState([])
  const [platformStatus, setPlatformStatus] = useState({
    bookingsPaused: false,
    maintenanceNotice: '',
  })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [location, setLocation] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedEvent, setSelectedEvent] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [bookingEvent, setBookingEvent] = useState(null)
  const [selectedPass, setSelectedPass] = useState(null)
  const [token, setToken] = useState(storedSession.token)
  const [userId, setUserId] = useState(storedSession.id)
  const [email, setEmail] = useState(storedSession.email)
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState(storedSession.role)
  const [permissions, setPermissions] = useState(() =>
    getEffectivePermissions(storedSession.role, null),
  )
  const initialPage = route.page === 'admin' && token && !isStaffRole(role) ? 'discover' : route.page
  const activePage = initialPage
  const needsAuthentication = !token && !PUBLIC_PAGES.has(route.page)
  const [pendingPageOverride, setPendingPageOverride] = useState(null)
  const pendingPage = needsAuthentication ? route.page : pendingPageOverride
  const [myEvents, setMyEvents] = useState([])
  const [myEventsDetails, setMyEventsDetails] = useState(null)
  const [myEventsDetailsLoading, setMyEventsDetailsLoading] = useState(false)
  const [myEventsDetailsError, setMyEventsDetailsError] = useState('')
  const [myEventsLoading, setMyEventsLoading] = useState(() => Boolean(token && initialPage === 'my-events'))
  const [myEventsError, setMyEventsError] = useState('')
  const [profile, setProfile] = useState(null)
  const [profileLoading, setProfileLoading] = useState(() => Boolean(token && initialPage === 'profile'))
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const authOpen = authModalOpen || needsAuthentication
  const [bookingOpen, setBookingOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [pendingPayment, setPendingPayment] = useState(null)
  const [paymentOriginPage, setPaymentOriginPage] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState(null)
  const [notifRefreshSignal, setNotifRefreshSignal] = useState(0)
  const routeNotice = routerLocation.state?.routeNotice
  const visibleNotice = notice || routeNotice
  const loadedEventPublicIdRef = useRef('')
  const loadedRegPublicIdRef = useRef('')

  useEffect(() => {
    if (!notice && !routeNotice) return undefined
    const timeout = window.setTimeout(() => {
      if (notice) setNotice(null)
      if (routeNotice) {
        navigate(`${routerLocation.pathname}${routerLocation.search}`, {
          replace: true,
          state: { preserveScroll: true },
        })
      }
    }, 10000)
    return () => window.clearTimeout(timeout)
  }, [notice, routeNotice, navigate, routerLocation.pathname, routerLocation.search])

  const refreshPlatformStatus = useCallback(async () => {
    const status = await visitorModel.getPlatformStatus()
    setPlatformStatus(status)
    if (status.bookingsPaused) {
      setBookingOpen(false)
    }
    return status
  }, [setPlatformStatus, setBookingOpen])

  const loadEventDetails = useCallback(async (eventId) => {
    void refreshPlatformStatus()
    if (loadedEventPublicIdRef.current && loadedEventPublicIdRef.current === eventId) {
      return
    }
    setDetailLoading(true)
    setSelectedEvent(null)
    try {
      const event = await visitorModel.getEvent(eventId)
      setSelectedEvent(event)
      loadedEventPublicIdRef.current = event?.publicId || ''
      if (event?.publicId && event.publicId !== eventId) {
        navigate(`/events/${event.publicId}${routerLocation.search}`, {
          replace: true,
          state: { preserveScroll: true },
        })
      }
    } catch (error) {
      loadedEventPublicIdRef.current = ''
      setNotice({ type: 'error', message: error.message || 'Unable to open this event.' })
    } finally {
      setDetailLoading(false)
    }
  }, [navigate, routerLocation.search, setDetailLoading, setSelectedEvent, setNotice, refreshPlatformStatus])

  async function refreshEvents() {
    setLoading(true)
    setLoadError('')
    try {
      const [result] = await Promise.all([
        visitorModel.getEvents(),
        refreshPlatformStatus(),
      ])
      setEvents(Array.isArray(result) ? result : [])
    } catch (error) {
      setLoadError(error.message || 'We could not load events right now.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.all([
      visitorModel.getEvents(),
      visitorModel.getPlatformStatus(),
    ])
      .then(([result, status]) => {
        if (!active) return
        setEvents(Array.isArray(result) ? result : [])
        setPlatformStatus(status)
        if (status.bookingsPaused) setBookingOpen(false)
      })
      .catch((error) => {
        if (active) setLoadError(error.message || 'We could not load events right now.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    function handleWindowFocus() {
      void refreshPlatformStatus()
    }
    window.addEventListener('focus', handleWindowFocus)

    return () => {
      active = false
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [refreshPlatformStatus])

  useEffect(() => {
    let active = true
    let eventTimeout
    const page = routePage
    const eventId = routeEventId
    const registrationId = routeRegistrationId
    if (page === 'admin' && token && !isStaffRole(role)) {
      navigate('/', {
        replace: true,
        state: {
          routeNotice: {
            type: 'error',
            message: 'This account does not have organizer or admin access.',
          },
        },
      })
      return () => { active = false }
    }

    if (!token && !PUBLIC_PAGES.has(page)) {
      return () => { active = false }
    }

    if (page !== 'event') {
      loadedEventPublicIdRef.current = ''
    }
    if (page !== 'registration-details') {
      loadedRegPublicIdRef.current = ''
    }

    if (page === 'event' && eventId) {
      eventTimeout = window.setTimeout(() => void loadEventDetails(eventId), 0)
    }

    async function loadPrivatePageData() {
      if (page === 'my-events' && token) {
        setMyEventsLoading(true)
        setMyEventsError('')
        try {
          const result = await visitorModel.getRegisteredEvents(token)
          if (active) setMyEvents(Array.isArray(result) ? result : [])
        } catch (error) {
          if (active) {
            setMyEventsError(error.message || 'Unable to load your events.')
            setMyEvents([])
          }
        } finally {
          if (active) setMyEventsLoading(false)
        }
      }

      if (page === 'profile' && token) {
        setProfileLoading(true)
        setProfileError('')
        try {
          const result = await visitorModel.getProfile(token)
          if (!result || result.success === false) throw new Error(result?.message || 'Unable to load your profile.')
          if (active) {
            setProfile(result)
            if (result.phone) setPhone(normalizePhone10(result.phone))
          }
        } catch (error) {
          if (active) setProfileError(error.message || 'Unable to load your profile.')
        } finally {
          if (active) setProfileLoading(false)
        }
      }

      if (page === 'registration-details' && token && registrationId) {
        if (loadedRegPublicIdRef.current && loadedRegPublicIdRef.current === registrationId) {
          return
        }
        setMyEventsDetailsLoading(true)
        setMyEventsDetailsError('')
        setMyEventsDetails(null)
        try {
          const result = await visitorModel.getRegisteredEventsDetails(registrationId, token)
          if (!result || result.success === false) throw new Error(result?.message || 'Registration not found.')
          if (active) {
            setMyEventsDetails(result)
            loadedRegPublicIdRef.current = result.publicId || ''
            if (result.publicId && result.publicId !== registrationId) {
              navigate(`/registrations/${result.publicId}${routerLocation.search}`, {
                replace: true,
                state: { preserveScroll: true },
              })
            }
          }
        } catch (error) {
          if (active) {
            loadedRegPublicIdRef.current = ''
            setMyEventsDetailsError(error.message || 'Unable to load registration details.')
          }
        } finally {
          if (active) setMyEventsDetailsLoading(false)
        }
      }
    }
    void loadPrivatePageData()

    return () => {
      active = false
      if (eventTimeout) window.clearTimeout(eventTimeout)
    }
  }, [routerLocation.pathname, routerLocation.search, token, role, navigate, routePage, routeEventId, routeRegistrationId, loadEventDetails])

  useEffect(() => {
    if (!token) return undefined
    let active = true
    visitorModel.getMe(token)
      .then((me) => {
        if (!active || !me) return
        const liveRole = normalizeClientRole(me.role)
        if (liveRole) {
          setRole(liveRole)
          setPermissions(getEffectivePermissions(liveRole, me.permissions))
        }
        if (me.id != null) setUserId(me.id)
        if (typeof me.email === 'string' && me.email) setEmail(me.email)
        if (typeof me.phone === 'string' && me.phone) setPhone(normalizePhone10(me.phone))
      })
      .catch(() => {
        // 401 is handled globally via gather:session-expired
      })

    visitorModel.getProfile(token)
      .then((result) => {
        if (!active || !result || result.success === false) return
        setProfile((current) => current || result)
        if (typeof result.phone === 'string' && result.phone) {
          setPhone(normalizePhone10(result.phone))
        }
        if (typeof result.email === 'string' && result.email) {
          setEmail((current) => current || result.email)
        }
      })
      .catch(() => {
        // Profile may not exist for non-visitor/legacy accounts; keep silent.
      })

    return () => { active = false }
  }, [token])

  const handleExpiredSession = useCallback(() => {
    setStoredToken('')
    setToken('')
    setUserId(null)
    setEmail('')
    setPhone('')
    setRole('')
    setPermissions(null)
    setProfile(null)
    setMyEvents([])
    setMyEventsDetails(null)
    setMyEventsError('')
    setProfileError('')
    setBookingOpen(false)
    setPaymentOpen(false)
    setPendingPayment(null)
    const loginPage = isStaffRole(role) ? 'admin' : activePage
    navigate('/', { replace: true })
    setPendingPageOverride(loginPage === 'discover' ? null : loginPage)
    setAuthModalOpen(true)
    setNotice({
      type: 'error',
      message: 'Your session has expired. Please sign in again.',
    })
  }, [
    activePage,
    navigate,
    role,
    setToken,
    setUserId,
    setEmail,
    setPhone,
    setRole,
    setPermissions,
    setProfile,
    setMyEvents,
    setMyEventsDetails,
    setMyEventsError,
    setProfileError,
    setBookingOpen,
    setPaymentOpen,
    setPendingPayment,
    setPendingPageOverride,
    setAuthModalOpen,
    setNotice,
  ])

  useEffect(() => {
    if (!token) return undefined

    function handleSessionExpired() {
      handleExpiredSession()
    }

    function handleSessionRefreshed(event) {
      const detail = event?.detail
      if (!detail?.token) return
      const session = getSessionFromToken(detail.token)
      const liveRole = normalizeClientRole(detail.role) || session.role
      setToken(detail.token)
      if (session.id != null) setUserId(session.id)
      if (session.email) setEmail(session.email)
      if (liveRole) {
        setRole(liveRole)
        setPermissions(getEffectivePermissions(liveRole, detail.permissions))
      }
    }

    window.addEventListener('gather:session-expired', handleSessionExpired)
    window.addEventListener('gather:session-refreshed', handleSessionRefreshed)

    const claims = getTokenClaims(token)
    let timeoutId

    if (typeof claims.exp === 'number') {
      const remainingMs = claims.exp * 1000 - Date.now()
      const hasRefresh = Boolean(getStoredRefreshToken())

      if (hasRefresh) {
        // Proactively refresh 2 minutes before access token expiry
        const refreshDelay = Math.max(remainingMs - 120_000, 0)
        timeoutId = window.setTimeout(async () => {
          const refreshed = await visitorModel.refreshSession()
          if (!refreshed?.token) {
            handleExpiredSession()
          }
        }, refreshDelay)
      } else if (remainingMs <= 0) {
        timeoutId = window.setTimeout(handleExpiredSession, 0)
      } else {
        timeoutId = window.setTimeout(handleExpiredSession, remainingMs)
      }
    }

    return () => {
      window.removeEventListener('gather:session-expired', handleSessionExpired)
      window.removeEventListener('gather:session-refreshed', handleSessionRefreshed)
      if (timeoutId) window.clearTimeout(timeoutId)
    }
  }, [token, handleExpiredSession])

  async function openEvent(event) {
    setNotice(null);
    const visitorMode = isStaffRole(role) && params.get('mode') === 'admin' ? '?mode=admin' : ''
    const targetId = getEntityRouteId(event)
    if (!targetId) return
    navigate(`/events/${targetId}${visitorMode}`)
  }


  function closeEvent() {
    loadedEventPublicIdRef.current = ''
    setSelectedEvent(null)
    navigate(params.get('mode') === 'admin' ? '/?mode=admin' : '/')
  }

  async function loadMyEvents(accessToken = token) {
    setMyEventsLoading(true)
    setMyEventsError('')
    try {
      const result = await visitorModel.getRegisteredEvents(accessToken)
      setMyEvents(Array.isArray(result) ? result : [])
    } catch (error) {
      setMyEventsError(error.message || 'Unable to load your events.')
      setMyEvents([])
    } finally {
      setMyEventsLoading(false)
    }
  }

  async function openPage(page) {
    const visitorMode = params.get('mode') === 'admin' ? '?mode=admin' : ''
    if (page === 'discover') {
      const alreadyOnDiscover = routerLocation.pathname === '/'
      navigate(`/${visitorMode}`)
      setPendingPageOverride(null)
      setAuthModalOpen(false)
      if (alreadyOnDiscover) {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
      }
      return
    }
    const targetPath = getPathForPage(page)
    if (PUBLIC_PAGES.has(page)) {
      const alreadyOnTarget = routerLocation.pathname === targetPath
      navigate(`${targetPath}${visitorMode}`)
      setPendingPageOverride(null)
      setAuthModalOpen(false)
      if (alreadyOnTarget) {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
      }
      return
    }
    if (!token) {
      navigate(targetPath)
      setPendingPageOverride(page)
      setAuthModalOpen(true)
      return
    }
    if (page === 'admin' && !isStaffRole(role)) {
      setNotice({ type: 'error', message: 'This account does not have organizer or admin access.' })
      return
    }
    const alreadyOnTarget = routerLocation.pathname === targetPath
    navigate(`${targetPath}${page !== 'admin' ? visitorMode : ''}`)
    if (alreadyOnTarget) {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
    }
  }

  function openHomeSection(sectionId) {
    const visitorMode = params.get('mode') === 'admin' ? '?mode=admin' : ''
    if (routerLocation.pathname === '/') {
      const target = document.getElementById(sectionId)
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
    }
    navigate(`/${visitorMode}#${sectionId}`)
  }

  function viewAsVisitor() {
    if (!isStaffRole(role)) return
    navigate('/?mode=admin')
    setPendingPageOverride(null)
    setAuthModalOpen(false)
  }

  function returnToAdmin() {
    if (!isStaffRole(role)) return
    navigate(role === 'gate_staff' ? '/admin/scanner' : '/admin')
    setPendingPageOverride(null)
    setAuthModalOpen(false)
  }

  async function saveProfile(details) {
    if (!token) return
    setProfileSaving(true)
    setProfileError('')
    try {
      await visitorModel.updateProfile({
        firstName: details.firstName,
        lastName: details.lastName,
        gender: details.gender,
        city: details.city,
        company: typeof details.company === 'string' ? details.company.trim() : '',
      }, token)
      const result = await visitorModel.getProfile(token)
      setProfile(result)
      setNotice({ type: 'success', message: 'Your profile has been updated.' })
    } catch (error) {
      setProfileError(error.message || 'Unable to save your profile.')
    } finally {
      setProfileSaving(false)
    }
  }

  async function changePassword(details) {
    if (!token) return { ok: false, message: 'You must be signed in to change your password.' }
    try {
      const result = await visitorModel.changePassword(details, token)
      if (result?.token) {
        setStoredToken(result.token, result.refreshToken || '')
        setToken(result.token)
      }
      setNotice({ type: 'success', message: result?.message || 'Your password has been updated.' })
      return { ok: true, message: result?.message || 'Your password has been updated.' }
    } catch (error) {
      return { ok: false, message: error.message || 'Unable to change your password.' }
    }
  }

  function beginReservation(pass) {
    if (!selectedEvent) return
    if (platformStatus.bookingsPaused) return
    const meta = getEventStateMeta(selectedEvent)
    if (!meta.canBook) return
    setBookingEvent(selectedEvent)
    setSelectedPass(pass)
    if (token) setBookingOpen(true)
    else setAuthModalOpen(true)
  }

  async function signIn(credentials) {
    setSubmitting(true)
    try {
      const result = await visitorModel.login(credentials.email, credentials.password)
      const session = getSessionFromToken(result.token)
      const resolvedRole = normalizeClientRole(result.role) || session.role
      if (!resolvedRole) throw new Error('Unable to read account information from the access token.')
      if (pendingPage === 'admin' && !isStaffRole(resolvedRole)) {
        throw new Error('This account does not have organizer or admin access.')
      }
      setStoredToken(result.token, result.refreshToken || '')
      setToken(result.token)
      setUserId(session.id)
      setEmail(session.email)
      setRole(resolvedRole)
      setPermissions(getEffectivePermissions(resolvedRole, result.permissions))
      setAuthModalOpen(false)
      setNotice({
        type: 'success',
        message: resolvedRole === 'super_admin'
          ? 'Super Admin access granted.'
          : resolvedRole === 'organizer'
            ? 'Organizer access granted.'
            : resolvedRole === 'gate_staff'
              ? 'Gate Staff check-in access granted.'
              : 'You are signed in and ready to reserve.',
      })
      if (bookingEvent && selectedPass && !isStaffRole(resolvedRole) && !platformStatus.bookingsPaused) {
        setBookingOpen(true)
      }
      if (isStaffRole(resolvedRole)) {
        setPendingPageOverride(null)
        navigate(resolvedRole === 'gate_staff' ? '/admin/scanner' : '/admin', { replace: true })
      } else if (pendingPage) {
        setPendingPageOverride(null)
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function requestSignupCode(details) {
    const result = await visitorModel.sendSignupCode(details.email, details.phone)
    if (!result?.success) throw new Error(result?.message || 'Unable to send a verification code.')
    return result
  }

  async function requestPasswordReset(emailAddress) {
    setSubmitting(true)
    try {
      const result = await visitorModel.requestPasswordReset(emailAddress)
      if (!result?.success) throw new Error(result?.message || 'Unable to send a reset code.')
      return result
    } finally {
      setSubmitting(false)
    }
  }

  async function resetPassword(details) {
    setSubmitting(true)
    try {
      const result = await visitorModel.resetPassword(details)
      if (!result?.success) throw new Error(result?.message || 'Unable to reset your password.')
      return result
    } finally {
      setSubmitting(false)
    }
  }

  async function completeSignup(details) {
    setSubmitting(true)
    try {
      const verification = await visitorModel.verifySignupCode({
        email: details.email,
        phone: details.phone,
        otp: details.otp,
        password: details.password,
        confirmPassword: details.confirmPassword,
      })
      if (!verification?.success || !verification.registerToken) {
        throw new Error(verification?.message || 'Unable to verify your details.')
      }

      const trimmedCompany = typeof details.company === 'string' ? details.company.trim() : ''
      const profile = await visitorModel.completeSignup({
        firstName: details.firstName,
        lastName: details.lastName,
        gender: details.gender,
        city: details.city,
        ...(trimmedCompany ? { company: trimmedCompany } : {}),
      }, verification.registerToken)
      if (!profile?.success) throw new Error(profile?.message || 'Unable to complete your account.')

      const result = await visitorModel.login(details.email, details.password)
      const session = getSessionFromToken(result.token)
      if (session.role !== 'user') throw new Error('Unable to read user information from the access token.')
      setStoredToken(result.token, result.refreshToken || '')
      setToken(result.token)
      setUserId(session.id)
      setEmail(session.email)
      if (details.phone) setPhone(normalizePhone10(details.phone))
      setRole(session.role)
      setPermissions(null)
      setAuthModalOpen(false)
      setNotice({ type: 'success', message: 'Your account is ready. You are signed in.' })
      if (bookingEvent && selectedPass) setBookingOpen(true)
      if (pendingPage) {
        setPendingPageOverride(null)
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function submitReservation(details) {
    if (!bookingEvent || !selectedPass || !token) return
    setSubmitting(true)
    try {
      const eventIdentifier = bookingEvent.publicId || bookingEvent.id
      const registration = await visitorModel.createRegistration(eventIdentifier, {
        ...details,
        passId: Number(selectedPass.id),
        quantity: Number(details.quantity),
      }, token)
      setBookingOpen(false)
      setPendingPayment(registration)
      setPaymentOriginPage(activePage)
      setPaymentOpen(true)
      setNotifRefreshSignal((n) => n + 1)
      setNotice({
        type: 'success',
        message: 'Your reservation is recorded as pending. Confirm the demo payment to finish registration.',
      })
      try {
        const updatedEvent = await visitorModel.getEvent(eventIdentifier)
        setSelectedEvent(updatedEvent)
        setBookingEvent(updatedEvent)
        setSelectedPass(
          updatedEvent.passes?.find((pass) => Number(pass.id) === Number(selectedPass.id))
            || selectedPass,
        )
      } catch (refreshError) {
        setNotice({
          type: 'error',
          message: `Reservation recorded, but event availability could not be refreshed: ${refreshError.message || 'try again later.'}`,
        })
      }
      await refreshEvents()
    } catch (error) {
      setNotice({ type: 'error', message: error.message || 'Reservation could not be completed.' })
      throw error
    } finally {
      setSubmitting(false)
    }
  }

  async function cancelPendingRegistration(registrationOrId) {
    if (!token) return
    const targetApiId = getEntityRouteId(registrationOrId)
    if (!targetApiId) return
    const matchTarget = (item) =>
      String(item?.id) === String(targetApiId)
      || (item?.publicId && String(item.publicId) === String(targetApiId))
    setSubmitting(true)
    try {
      await visitorModel.cancelPendingRegistration(targetApiId, token)
      setMyEvents((current) => current.map((registration) =>
        matchTarget(registration)
          ? { ...registration, status: 'cancelled' }
          : registration,
      ))
      setMyEventsDetails((current) => matchTarget(current)
        ? { ...current, status: 'cancelled' }
        : current)
      setNotice({ type: 'success', message: 'Your pending reservation has been cancelled and its places released.' })
      setNotifRefreshSignal((n) => n + 1)
      await loadMyEvents()
    } catch (error) {
      setNotice({ type: 'error', message: error.message || 'Unable to cancel this reservation.' })
    } finally {
      setSubmitting(false)
    }
  }

  const getEventTimeSlots = useCallback(
    (eventId, date, passId) => visitorModel.getEventTimeSlots(eventId, date, passId),
    [],
  )

  function startDemoPayment(registration) {
    setPendingPayment(registration)
    setPaymentOriginPage(activePage)
    setPaymentOpen(true)
  }

  function deferDemoPayment() {
    setPaymentOpen(false)
    setPendingPayment(null)
    setPaymentOriginPage(null)
    setNotice({
      type: 'info',
      message: 'Your reservation remains pending. You can confirm payment later',
    })
  }

  async function confirmDemoPayment() {
    if (!pendingPayment || !token) return
    const originPage = paymentOriginPage
    const confirmedId = Number(pendingPayment.id)
    setSubmitting(true)
    try {
      const payment = {
        id: confirmedId,
        userId: Number(pendingPayment.userId),
        amount: Number(pendingPayment.amount),
        status: pendingPayment.status || 'pending',
      }
      await visitorModel.confirmDemoPayment(payment, token)
      setPaymentOpen(false)
      setPendingPayment(null)
      setPaymentOriginPage(null)
      setNotifRefreshSignal((n) => n + 1)
      setNotice({ type: 'success', message: 'Demo payment confirmed. Your registration is complete.' })
      if (originPage === 'my-events') {
        await loadMyEvents()
      } else if (originPage === 'registration-details' || myEventsDetails?.id === confirmedId) {
        try {
          const updatedDetails = await visitorModel.getRegisteredEventsDetails(
            pendingPayment.publicId || confirmedId,
            token,
          )
          setMyEventsDetails(updatedDetails)
        } catch (refreshError) {
          setMyEventsDetailsError(refreshError.message || 'Unable to refresh registration details.')
        }
      }
    } catch (error) {
      setNotice({ type: 'error', message: error.message || 'Demo payment could not be confirmed.' })
      if (/expired|no longer payable|already ended|already passed|no longer available/i.test(error.message || '')) {
        setPaymentOpen(false)
        setPendingPayment(null)
        setPaymentOriginPage(null)
        if (originPage === 'my-events') {
          await loadMyEvents()
        } else if (originPage === 'registration-details' && pendingPayment?.id) {
          try {
            const result = await visitorModel.getRegisteredEventsDetails(
              pendingPayment.publicId || pendingPayment.id,
              token,
            )
            setMyEventsDetails(result)
          } catch (refreshError) {
            setMyEventsDetailsError(refreshError.message || 'Unable to refresh registration details.')
          }
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  function viewRegistration(registrationOrId) {
    const targetId = getEntityRouteId(registrationOrId)
    if (!targetId) return
    navigate(`/registrations/${targetId}${params.get('mode') === 'admin' ? '?mode=admin' : ''}`)
    if (!token) {
      setPendingPageOverride('registration-details')
      setAuthModalOpen(true)
      return
    }
  }



  function signOut(customMessage) {
    const refreshToken = getStoredRefreshToken()
    if (refreshToken) {
      void visitorModel.logout(refreshToken)
    }
    navigate('/', { replace: true })
    setStoredToken('')
    setToken('')
    setUserId(null)
    setEmail('')
    setPhone('')
    setRole('')
    setPermissions(null)
    setPendingPageOverride(null)
    setProfile(null)
    setNotice({
      type: 'success',
      message: typeof customMessage === 'string' && customMessage.trim()
        ? customMessage
        : 'You have signed out.',
    })
  }

  async function signOutAllDevices() {
    if (!token) return
    setSubmitting(true)
    try {
      await visitorModel.logoutAll(token)
      signOut('Signed out of all devices. Please sign in again.')
    } catch (error) {
      setNotice({
        type: 'error',
        message: error.message || 'Unable to sign out other devices right now.',
      })
    } finally {
      setSubmitting(false)
    }
  }

  function setAuthOpen(open) {
    setAuthModalOpen(open)
    if (!open && needsAuthentication) {
      setPendingPageOverride(null)
      navigate('/', { replace: true })
    }
  }

  const locations = [...new Set(events.map((event) => event.location).filter(Boolean))]
  const orderedEvents = [...events].sort(compareEventsByBookingState)
  const featuredEvent = orderedEvents.find((event) => getEventStateMeta(event).bookingState === 'active')
    || orderedEvents.find((event) => getEventStateMeta(event).bookingState === 'upcoming')
    || orderedEvents[0]
  const statusCounts = orderedEvents.reduce((counts, event) => {
    const state = getEventStateMeta(event).bookingState
    counts.all += 1
    if (state === 'active') counts.active += 1
    else if (state === 'upcoming') counts.upcoming += 1
    else counts.closed += 1
    return counts
  }, { all: 0, active: 0, upcoming: 0, closed: 0 })
  const filteredEvents = orderedEvents.filter((event) => {
    const matchesSearch = `${event.publicId || ''} ${event.name} ${event.description || ''} ${event.location || ''} ${event.organizer?.name || ''} ${event.organizer?.company || ''}`
      .toLowerCase()
      .includes(search.trim().toLowerCase())
    const matchesLocation = location === 'all' || event.location === location
    const state = getEventStateMeta(event).bookingState
    const matchesStatus = statusFilter === 'all'
      || (statusFilter === 'active' && state === 'active')
      || (statusFilter === 'upcoming' && state === 'upcoming')
      || (statusFilter === 'closed' && ['closed', 'sold_out', 'ended'].includes(state))
    return matchesSearch && matchesLocation && matchesStatus
  })

  return {
    events,
    featuredEvent,
    filteredEvents,
    locations,
    statusFilter,
    setStatusFilter,
    statusCounts,
    loading,
    loadError,
    search,
    setSearch,
    location,
    setLocation,
    selectedEvent,
    detailLoading,
    openEvent,
    closeEvent,
    selectedPass,
    bookingEvent,
    authOpen,
    setAuthOpen,
    bookingOpen,
    setBookingOpen,
    beginReservation,
    signIn,
    requestSignupCode,
    completeSignup,
    requestPasswordReset,
    resetPassword,
    submitReservation,
    cancelPendingRegistration,
    getEventTimeSlots,
    paymentOpen,
    pendingPayment,
    startDemoPayment,
    confirmDemoPayment,
    deferDemoPayment,
    myEventsDetails,
    myEventsDetailsLoading,
    myEventsDetailsError,
    viewRegistration,
    submitting,
    notifRefreshSignal,
    token,
    userId,
    email,
    phone: normalizePhone10(phone || profile?.phone || ''),
    role,
    permissions,
    isStaff: isStaffRole(role),
    isSuperAdmin: isSuperAdminRole(role),
    isMaintenanceMode: Boolean(platformStatus.bookingsPaused),
    maintenanceNotice:
      platformStatus.maintenanceNotice
      || 'Ticket bookings are temporarily paused while we perform platform maintenance. Existing confirmed QR passes remain valid.',
    activePage,
    pendingPage,
    openPage,
    openHomeSection,
    viewAsVisitor,
    returnToAdmin,
    myEvents,
    myEventsLoading,
    myEventsError,
    loadMyEvents,
    profile,
    profileLoading,
    profileSaving,
    profileError,
    saveProfile,
    changePassword,
    signOut,
    signOutAllDevices,
    pathname: routerLocation.pathname,
    notice: visibleNotice,
    dismissNotice: () => {
      setNotice(null)
      if (routeNotice) {
        navigate(`${routerLocation.pathname}${routerLocation.search}`, {
          replace: true,
          state: { preserveScroll: true },
        })
      }
    },
    refreshEvents,
  }
}