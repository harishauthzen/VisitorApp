import { request } from './visitorModel.js'

export const adminModel = {
  async getEvents(token) {
    try {
      const events = await request('/events/admin/all', { token, cache: 'no-store' })
      return Array.isArray(events) ? events : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  getSummary(token) {
    return request('/events/dashboard/summary', { token, cache: 'no-store' })
  },

  async getRegistrations(token) {
    try {
      const registrations = await request('/events/registrations', { token, cache: 'no-store' });
      return Array.isArray(registrations) ? registrations : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  async getDeletedEvents(token) {
    try {
      const events = await request('/events/deleted', { token, cache: 'no-store' })
      return Array.isArray(events) ? events : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  async getDeletedPasses(token) {
    try {
      const passes = await request('/events/passes/deleted', { token, cache: 'no-store' })
      return Array.isArray(passes) ? passes : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  async getDeletedRegistrations(token) {
    try {
      const registrations = await request('/events/registrations/deleted', { token, cache: 'no-store' })
      return Array.isArray(registrations) ? registrations : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  getRegistration(id, token) {
    return request(`/events/registrations/${id}`, { token, cache: 'no-store' })
  },


  async getRegistrationsByEvent(eventId, token) {
    try {
      const registrations = await request(
        `/events/${eventId}/registrations`,
        { token, cache: 'no-store' },
      );

      return Array.isArray(registrations) ? registrations : [];
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
  },


  getEvent(id, token) {
    return request(`/events/admin/${id}`, { token, cache: 'no-store' })
  },

  createTimeSlot(eventId, details, token) {
    return request(`/events/${eventId}/slots`, {
      token,
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  updateTimeSlot(eventId, slotId, details, token) {
    return request(`/events/${eventId}/slots/${slotId}`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(details),
    })
  },

  deleteTimeSlot(eventId, slotId, token) {
    return request(`/events/${eventId}/slots/${slotId}`, {
      token,
      method: 'DELETE',
    })
  },

  verifyQr(qrToken, token) {
    return request('/events/registrations/verify-qr', {
      method: 'POST',
      token,
      body: JSON.stringify({
        qrToken,
      }),
    })
  },

  getTotalScanCount(token, timeZone) {
    const query = timeZone ? `?timeZone=${encodeURIComponent(timeZone)}` : ''
    return request(`/events/registrations/scan-count${query}`, { token, cache: 'no-store' })
  },

  async getScanHistory(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.search) params.set('search', filters.search)
    if (filters.eventId) params.set('eventId', String(filters.eventId))
    if (filters.result) params.set('result', filters.result)
    if (filters.date) params.set('date', filters.date)
    if (filters.fromDate) params.set('fromDate', filters.fromDate)
    if (filters.toDate) params.set('toDate', filters.toDate)
    if (filters.timeZone) params.set('timeZone', filters.timeZone)
    const search = params.toString()
    const query = search ? `?${search}` : ''
    try {
      return await request(`/events/registrations/scan-history${query}`, { token, cache: 'no-store' })
    } catch (error) {
      if (error.status === 404) {
        return {
          records: [],
          summary: {
            totalScanCount: 0,
            todayScanCount: 0,
            allowedScanCount: 0,
            repeatedScanCount: 0,
            filteredCount: 0,
          },
        }
      }
      throw error
    }
  },

  async getDeletedScanHistory(token) {
    try {
      const records = await request('/events/registrations/scan-history/deleted', { token, cache: 'no-store' })
      return Array.isArray(records) ? records : []
    } catch (error) {
      if (error.status === 404) return []
      throw error
    }
  },

  deleteScanHistoryRecord(scanId, token) {
    return request(`/events/registrations/scan-history/${scanId}`, { token, method: 'DELETE' })
  },

  restoreScanHistoryRecord(scanId, token) {
    return request(`/events/registrations/scan-history/${scanId}/restore`, { token, method: 'PATCH' })
  },

  permanentlyDeleteScanHistoryRecord(scanId, token) {
    return request(`/events/registrations/scan-history/${scanId}/permanent`, { token, method: 'DELETE' })
  },

  createEvent(details, token) {
    return request('/events', { token, method: 'POST', body: JSON.stringify(details) })
  },

  updateEvent(id, details, token) {
    return request(`/events/${id}`, { token, method: 'PATCH', body: JSON.stringify(details) })
  },

  deleteEvent(id, token) {
    return request(`/events/${id}`, { token, method: 'DELETE' })
  },

  restoreEvent(id, token) {
    return request(`/events/${id}/restore`, { token, method: 'PATCH' })
  },

  permanentlyDeleteEvent(id, token) {
    return request(`/events/${id}/permanent`, { token, method: 'DELETE' })
  },

  createPass(eventId, details, token) {
    return request(`/events/${eventId}/passes`, { token, method: 'POST', body: JSON.stringify(details) })
  },

  updatePass(eventId, passId, details, token) {
    return request(`/events/${eventId}/passes/${passId}`, { token, method: 'PATCH', body: JSON.stringify(details) })
  },

  deletePass(eventId, passId, token) {
    return request(`/events/${eventId}/passes/${passId}`, { token, method: 'DELETE' })
  },

  restorePass(eventId, passId, token) {
    return request(`/events/${eventId}/passes/${passId}/restore`, { token, method: 'PATCH' })
  },

  permanentlyDeletePass(eventId, passId, token) {
    return request(`/events/${eventId}/passes/${passId}/permanent`, { token, method: 'DELETE' })
  },

  deleteRegistration(id, token) {
    return request(`/events/registrations/${id}`, { token, method: 'DELETE' })
  },

  restoreRegistration(id, token) {
    return request(`/events/registrations/${id}/restore`, { token, method: 'PATCH' })
  },

  permanentlyDeleteRegistration(id, token) {
    return request(`/events/registrations/${id}/permanent`, { token, method: 'DELETE' })
  },
}