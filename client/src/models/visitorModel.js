const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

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

export async function request(path, { token, ...options } = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  })

  if (response.status === 401 && token) {
    window.dispatchEvent(new CustomEvent('gather:session-expired'));
  }

  const text = await response.text()
  const payload = text ? JSON.parse(text) : null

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
    return request(`/user/registered-events/${id}`, { token });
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