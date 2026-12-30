import {
  clearStoredSessionTokens,
  getStoredRefreshToken,
  setStoredSessionTokens,
} from '../utils/sessionStorage.js'

const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '')

let activeRefreshPromise = null

export function resolveMediaUrl(url) {
  if (!url) return ''
  const trimmed = String(url).trim()
  if (!trimmed) return ''
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/')) {
    return `${API_BASE_URL}${trimmed}`
  }
  return `${API_BASE_URL}/${trimmed}`
}

export async function refreshStoredSession() {
  if (activeRefreshPromise) return activeRefreshPromise

  const refreshToken = getStoredRefreshToken()
  if (!refreshToken) return null

  activeRefreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      })

      if (!response.ok) {
        clearStoredSessionTokens()
        return null
      }

      const data = await response.json()
      if (!data?.success || !data?.token) {
        clearStoredSessionTokens()
        return null
      }

      setStoredSessionTokens(data.token, data.refreshToken || refreshToken)
      window.dispatchEvent(
        new CustomEvent('gather:session-refreshed', {
          detail: {
            token: data.token,
            refreshToken: data.refreshToken || refreshToken,
            role: data.role,
            permissions: data.permissions ?? null,
          },
        }),
      )
      return data
    } catch {
      return null
    } finally {
      activeRefreshPromise = null
    }
  })()

  return activeRefreshPromise
}

export async function request(path, { token, _retried = false, ...options } = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  })

  if (
    response.status === 401
    && token
    && !_retried
    && !path.startsWith('/auth/refresh')
    && !path.startsWith('/auth/login')
    && !path.startsWith('/auth/logout')
  ) {
    const refreshed = await refreshStoredSession()
    if (refreshed?.token) {
      return request(path, {
        ...options,
        token: refreshed.token,
        _retried: true,
      })
    }
    window.dispatchEvent(new CustomEvent('gather:session-expired'))
  } else if (response.status === 401 && token) {
    window.dispatchEvent(new CustomEvent('gather:session-expired'))
  }

  const text = await response.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = { message: text }
    }
  }

  if (!response.ok) {
    const message = Array.isArray(payload?.message)
      ? payload.message.join('. ')
      : payload?.message || `Request failed (${response.status})`
    const error = new Error(message)
    error.status = response.status
    throw error
  }

  return payload
}

export async function downloadAuthorizedFile(path, token, fallbackFilename, _retried = false) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })

  if (response.status === 401 && token && !_retried) {
    const refreshed = await refreshStoredSession()
    if (refreshed?.token) {
      return downloadAuthorizedFile(path, refreshed.token, fallbackFilename, true)
    }
    window.dispatchEvent(new CustomEvent('gather:session-expired'))
    throw new Error('Your session has expired. Please sign in again.')
  }

  if (!response.ok) {
    let message = `Download failed (${response.status})`
    try {
      const data = await response.json()
      if (data?.message) {
        message = Array.isArray(data.message) ? data.message.join('. ') : data.message
      }
    } catch {
      // keep default message
    }
    const err = new Error(message)
    err.status = response.status
    throw err
  }

  const disposition = response.headers.get('content-disposition') || ''
  const fileMatch = /filename="?([^";]+)"?/i.exec(disposition)
  const filename = fileMatch?.[1] || fallbackFilename

  const blob = await response.blob()
  const blobUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = blobUrl
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500)
  return filename
}

export const visitorModel = {
  async getEvents() {
    try {
      return await request('/events')
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  async getPlatformStatus() {
    try {
      const result = await request('/events/platform-status', { cache: 'no-store' })
      return {
        bookingsPaused: Boolean(result?.bookingsPaused),
        maintenanceNotice: typeof result?.maintenanceNotice === 'string' ? result.maintenanceNotice : '',
      }
    } catch {
      return { bookingsPaused: false, maintenanceNotice: '' }
    }
  },

  getEvent(id) {
    return request(`/events/${id}`)
  },

  getEventTimeSlots(id, date, passId) {
    const params = new URLSearchParams()
    if (date) params.set('date', date)
    if (passId) params.set('passId', passId)
    const search = params.toString()
    const query = search ? `?${search}` : ''
    return request(`/events/${id}/slots${query}`)
  },

  async login(email, password) {
    const result = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })

    if (!result?.success || !result.token) {
      throw new Error(result?.message || 'Unable to sign in. Please check your details.')
    }

    return result
  },

  refreshSession() {
    return refreshStoredSession()
  },

  async logout(refreshToken) {
    try {
      await request('/auth/logout', {
        method: 'POST',
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      })
    } catch {
      // Best-effort server revocation
    }
  },

  logoutAll(token) {
    return request('/auth/logout-all', {
      method: 'POST',
      token,
    })
  },

  getMe(token) {
    return request('/auth/me', { token, cache: 'no-store' })
  },

  requestPasswordReset(email) {
    return request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
  },

  resetPassword(details) {
    return request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  sendSignupCode(email, phone) {
    return request('/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email, phone }),
    })
  },

  verifySignupCode(details) {
    return request('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  completeSignup(profile, registerToken) {
    return request('/auth/register', {
      method: 'POST',
      token: registerToken,
      body: JSON.stringify(profile),
    })
  },

  getRegisteredEvents(token) {
    return request('/user/registered-events', { token })
  },

  getRegisteredEventsDetails(id, token) {
    return request(`/user/registered-events/${id}`, { token })
  },

  downloadTicketPdf(id, token) {
    return downloadAuthorizedFile(
      `/user/registered-events/${id}/ticket.pdf`,
      token,
      `gather-ticket-${id}.pdf`,
    )
  },

  downloadReceiptPdf(id, token) {
    return downloadAuthorizedFile(
      `/user/registered-events/${id}/receipt.pdf`,
      token,
      `gather-receipt-${id}.pdf`,
    )
  },

  downloadCalendarIcs(id, token) {
    return downloadAuthorizedFile(
      `/user/registered-events/${id}/calendar.ics`,
      token,
      `gather-event-${id}.ics`,
    )
  },

  resendBookingEmail(id, token) {
    return request(`/user/registered-events/${id}/resend-email`, {
      method: 'POST',
      token,
    })
  },

  verifyQr(qrToken, token) {
    return request('/events/verify-qr', {
      method: 'POST',
      token,
      body: JSON.stringify({
        qrToken,
      }),
    })
  },

  getProfile(token) {
    return request('/user/profile', { token })
  },

  updateProfile(profile, token) {
    return request('/user/details', {
      method: 'PATCH',
      token,
      body: JSON.stringify(profile),
    })
  },

  changePassword(payload, token) {
    return request('/user/change-password', {
      method: 'PATCH',
      token,
      body: JSON.stringify(payload),
    })
  },

  createRegistration(eventId, registration, token) {
    return request(`/events/${eventId}/register`, {
      method: 'POST',
      token,
      body: JSON.stringify(registration),
    })
  },

  confirmDemoPayment(payment, token) {
    return request('/payment', {
      method: 'POST',
      token,
      body: JSON.stringify(payment),
    })
  },

  cancelPendingRegistration(id, token) {
    return request(`/events/registrations/${id}/cancel`, {
      method: 'PATCH',
      token,
    })
  },

  submitContactInquiry(payload) {
    return request('/public/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async getNotifications(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.filter && filters.filter !== 'all') params.set('filter', filters.filter)
    if (filters.category && filters.category !== 'all') params.set('category', filters.category)
    if (filters.limit) params.set('limit', String(filters.limit))
    const query = params.toString() ? `?${params.toString()}` : ''
    try {
      return await request(`/notifications${query}`, { token, cache: 'no-store' })
    } catch {
      return { notifications: [], unreadCount: 0, total: 0 }
    }
  },

  async getUnreadNotificationCount(token) {
    try {
      const res = await request('/notifications/unread-count', { token, cache: 'no-store' })
      return Number(res?.unreadCount || 0)
    } catch {
      return 0
    }
  },

  markNotificationRead(id, token) {
    return request(`/notifications/${id}/read`, {
      method: 'PATCH',
      token,
    })
  },

  markAllNotificationsRead(token) {
    return request('/notifications/read-all', {
      method: 'PATCH',
      token,
    })
  },

  deleteNotification(id, token) {
    return request(`/notifications/${id}`, {
      method: 'DELETE',
      token,
    })
  },

  clearReadNotifications(token) {
    return request('/notifications/clear-read', {
      method: 'DELETE',
      token,
    })
  },
}
