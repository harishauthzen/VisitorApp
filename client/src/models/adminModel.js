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

  bulkCreateTimeSlots(eventId, details, token) {
    return request(`/events/${eventId}/slots/bulk`, {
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

  verifyQr(qrToken, token, options = {}) {
    return request('/events/registrations/verify-qr', {
      method: 'POST',
      token,
      signal: options.signal,
      body: JSON.stringify({
        qrToken,
        ...(options.expectedEventId ? { expectedEventId: options.expectedEventId } : {}),
        ...(options.verificationMethod ? { verificationMethod: options.verificationMethod } : {}),
        ...(options.strictScheduleCheck !== undefined
          ? { strictScheduleCheck: Boolean(options.strictScheduleCheck) }
          : {}),
        ...(options.earlyGraceMinutes !== undefined
          ? { earlyGraceMinutes: Number(options.earlyGraceMinutes) }
          : {}),
        ...(options.admitCount !== undefined
          ? { admitCount: Number(options.admitCount) }
          : {}),
        ...(options.previewOnly ? { previewOnly: true } : {}),
      }),
    })
  },

  undoQrCheckIn(scanId, token) {
    return request('/events/registrations/undo-checkin', {
      method: 'POST',
      token,
      body: JSON.stringify({ scanId }),
    })
  },

  getTotalScanCount(token, timeZone, eventId) {
    const params = new URLSearchParams()
    if (timeZone) params.set('timeZone', timeZone)
    if (eventId) params.set('eventId', String(eventId))
    const query = params.toString() ? `?${params.toString()}` : ''
    return request(`/events/registrations/scan-count${query}`, { token, cache: 'no-store' })
  },

  getCheckInProgress(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.eventId) params.set('eventId', String(filters.eventId))
    if (filters.date) params.set('date', filters.date)
    const query = params.toString() ? `?${params.toString()}` : ''
    return request(`/events/registrations/check-in-progress${query}`, {
      token,
      cache: 'no-store',
    })
  },

  async getScanHistory(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.search) params.set('search', filters.search)
    if (filters.eventId) params.set('eventId', String(filters.eventId))
    if (filters.organizerId) params.set('organizerId', String(filters.organizerId))
    if (filters.scannedByAdminId) params.set('scannedByAdminId', String(filters.scannedByAdminId))
    if (filters.result) params.set('result', filters.result)
    if (filters.method) params.set('method', filters.method)
    if (filters.date) params.set('date', filters.date)
    if (filters.fromDate) params.set('fromDate', filters.fromDate)
    if (filters.toDate) params.set('toDate', filters.toDate)
    if (filters.timeZone) params.set('timeZone', filters.timeZone)
    if (filters.page) params.set('page', String(filters.page))
    if (filters.limit) params.set('limit', String(filters.limit))
    if (filters.sortBy) params.set('sortBy', filters.sortBy)
    if (filters.sortDir) params.set('sortDir', filters.sortDir)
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
            rejectedScanCount: 0,
            filteredCount: 0,
          },
          facets: { scanners: [], organizers: [] },
          pagination: { page: 1, limit: filters.limit || 25, total: 0, pageCount: 1 },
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

  duplicateEvent(id, token) {
    return request(`/events/${id}/duplicate`, { token, method: 'POST' })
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

  reassignEventOrganizer(eventId, organizerId, token) {
    return request(`/events/${eventId}/reassign`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({ organizerId: Number(organizerId) }),
    })
  },

  getPlatformOverview(token) {
    return request('/admin/platform/overview', { token, cache: 'no-store' })
  },

  getPlatformSettings(token) {
    return request('/admin/platform/settings', { token, cache: 'no-store' })
  },

  updatePlatformSettings(payload, token) {
    return request('/admin/platform/settings', {
      token,
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  async getAuditLogs(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.action && filters.action !== 'all') params.set('action', filters.action)
    if (filters.dateRange && filters.dateRange !== 'all') params.set('dateRange', filters.dateRange)
    if (filters.search) params.set('search', filters.search)
    if (filters.page) params.set('page', String(filters.page))
    if (filters.limit) params.set('limit', String(filters.limit))
    const query = params.toString() ? `?${params.toString()}` : ''
    return request(`/admin/audit-logs${query}`, { token, cache: 'no-store' })
  },

  deleteAuditLog(id, token) {
    return request(`/admin/audit-logs/${id}`, { token, method: 'DELETE' })
  },

  bulkDeleteAuditLogs(ids, token) {
    return request('/admin/audit-logs/bulk-delete', {
      token,
      method: 'POST',
      body: JSON.stringify({ ids }),
    })
  },

  purgeAuditLogs(payload, token) {
    return request('/admin/audit-logs/purge', {
      token,
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async getOrganizers(token) {
    const result = await request('/admin/organizers', { token, cache: 'no-store' })
    return Array.isArray(result) ? result : []
  },

  createOrganizer(details, token) {
    return request('/admin/organizers', {
      token,
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  updateOrganizerProfile(organizerId, details, token) {
    return request(`/admin/organizers/${organizerId}`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(details),
    })
  },

  updateOrganizerPermissions(organizerId, permissions, token) {
    return request(`/admin/organizers/${organizerId}/permissions`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(permissions),
    })
  },

  async getUsers(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.role && filters.role !== 'all') params.set('role', filters.role)
    if (filters.search) params.set('search', filters.search)
    const search = params.toString()
    const result = await request(`/admin/users${search ? `?${search}` : ''}`, {
      token,
      cache: 'no-store',
    })
    return Array.isArray(result) ? result : []
  },

  updateUserRole(userId, payload, token) {
    return request(`/admin/users/${userId}/role`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  updateUserStatus(userId, isActive, token, options) {
    const opts = typeof options === 'string'
      ? { password: options }
      : (options && typeof options === 'object' ? options : {})
    return request(`/admin/users/${userId}/status`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({
        isActive,
        ...(opts.password !== undefined ? { password: opts.password } : {}),
        ...(opts.reactivateGateStaff !== undefined
          ? { reactivateGateStaff: Boolean(opts.reactivateGateStaff) }
          : {}),
      }),
    })
  },

  resetUserPassword(userId, payload, token) {
    return request(`/admin/users/${userId}/reset-password`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  uploadEventImages(eventId, { cardImage, bannerImage }, token) {
    const formData = new FormData()
    if (cardImage) formData.append('cardImage', cardImage)
    if (bannerImage) formData.append('bannerImage', bannerImage)
    return request(`/events/${eventId}/images`, {
      token,
      method: 'POST',
      body: formData,
    })
  },

  removeEventImage(eventId, slot, token) {
    return request(`/events/${eventId}/images/${slot}`, {
      token,
      method: 'DELETE',
    })
  },

  async getGateStaff(token) {
    const result = await request('/admin/gate-staff', { token, cache: 'no-store' })
    return Array.isArray(result) ? result : []
  },

  async getFormerGateTeam(token) {
    try {
      const result = await request('/admin/gate-staff/former', { token, cache: 'no-store' })
      return {
        previousOrganizer: result?.previousOrganizer || null,
        formerGateStaff: Array.isArray(result?.formerGateStaff) ? result.formerGateStaff : [],
      }
    } catch {
      return { previousOrganizer: null, formerGateStaff: [] }
    }
  },

  createGateStaff(details, token) {
    return request('/admin/gate-staff', {
      token,
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  updateGateStaff(staffId, details, token) {
    return request(`/admin/gate-staff/${staffId}`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(details),
    })
  },

  demoteGateStaff(staffId, token) {
    return request(`/admin/gate-staff/${staffId}/demote`, {
      token,
      method: 'PATCH',
    })
  },

  restoreGateStaff(userId, token) {
    return request(`/admin/gate-staff/${userId}/restore-staff`, {
      token,
      method: 'POST',
    })
  },

  resetGateStaffPassword(staffId, details, token) {
    return request(`/admin/gate-staff/${staffId}/reset-password`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(details),
    })
  },

  transferOrganizership(staffId, details, token) {
    return request(`/admin/gate-staff/${staffId}/transfer-ownership`, {
      token,
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  verifyHighlightsPassword(password, token) {
    return request('/events/highlights/verify-password', {
      token,
      method: 'POST',
      body: JSON.stringify({ password }),
    })
  },

  toggleEventHighlightsFeature(eventId, { enabled, password }, token) {
    return request(`/events/${eventId}/highlights-feature`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({
        enabled: Boolean(enabled),
        ...(password !== undefined ? { password } : {}),
      }),
    })
  },

  getEventHighlights(eventId, token) {
    return request(`/events/${eventId}/highlights`, {
      token,
      cache: 'no-store',
    })
  },

  createEventHighlight(eventId, details, token) {
    return request(`/events/${eventId}/highlights`, {
      token,
      method: 'POST',
      body: JSON.stringify(details),
    })
  },

  updateEventHighlight(eventId, highlightId, details, token) {
    return request(`/events/${eventId}/highlights/${highlightId}`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(details),
    })
  },

  uploadEventHighlightImage(eventId, highlightId, file, token) {
    const formData = new FormData()
    formData.append('image', file)
    return request(`/events/${eventId}/highlights/${highlightId}/image`, {
      token,
      method: 'POST',
      body: formData,
    })
  },

  removeEventHighlightImage(eventId, highlightId, token) {
    return request(`/events/${eventId}/highlights/${highlightId}/image`, {
      token,
      method: 'DELETE',
    })
  },

  deleteEventHighlight(eventId, highlightId, token) {
    return request(`/events/${eventId}/highlights/${highlightId}`, {
      token,
      method: 'DELETE',
    })
  },

  async getApprovals(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.search) params.set('search', filters.search)
    if (filters.organizerId && filters.organizerId !== 'all') {
      params.set('organizerId', String(filters.organizerId))
    }
    const query = params.toString() ? `?${params.toString()}` : ''
    return request(`/admin/approvals${query}`, { token, cache: 'no-store' })
  },

  reviewQuotaRequest(requestId, payload, token) {
    return request(`/admin/quota-requests/${requestId}/review`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  createQuotaRequest(payload, token) {
    return request('/admin/quota-requests', {
      token,
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async getMyQuotaRequests(token) {
    try {
      const rows = await request('/admin/quota-requests/mine', { token, cache: 'no-store' })
      return Array.isArray(rows) ? rows : []
    } catch {
      return []
    }
  },

  cancelMyQuotaRequest(requestId, token) {
    return request(`/admin/quota-requests/${requestId}`, {
      token,
      method: 'DELETE',
    })
  },

  async getSupportSummary(token) {
    try {
      return await request('/support/summary', { token, cache: 'no-store' })
    } catch {
      return {
        total: 0,
        open: 0,
        inProgress: 0,
        waitingOnRequester: 0,
        resolved: 0,
        closed: 0,
        urgentOpen: 0,
        unreadCount: 0,
        teamCount: 0,
        needsAttentionCount: 0,
      }
    }
  },

  async getSupportContextEvents(token) {
    try {
      const rows = await request('/support/context-events', { token, cache: 'no-store' })
      return Array.isArray(rows) ? rows : []
    } catch {
      return []
    }
  },

  async getSupportTickets(token, filters = {}) {
    const params = new URLSearchParams()
    if (filters.status && filters.status !== 'all') params.set('status', filters.status)
    if (filters.priority && filters.priority !== 'all') params.set('priority', filters.priority)
    if (filters.category && filters.category !== 'all') params.set('category', filters.category)
    if (filters.role && filters.role !== 'all') params.set('role', filters.role)
    if (filters.scope && filters.scope !== 'all') params.set('scope', filters.scope)
    if (filters.search) params.set('search', filters.search)
    if (filters.sortBy) params.set('sortBy', filters.sortBy)
    if (filters.sortDir) params.set('sortDir', filters.sortDir)
    const query = params.toString() ? `?${params.toString()}` : ''
    return request(`/support/tickets${query}`, { token, cache: 'no-store' })
  },

  getSupportTicket(id, token) {
    return request(`/support/tickets/${id}`, { token, cache: 'no-store' })
  },

  createSupportTicket(payload, attachmentFile, token) {
    const formData = new FormData()
    formData.append('subject', payload.subject)
    formData.append('description', payload.description)
    if (payload.category) formData.append('category', payload.category)
    if (payload.priority) formData.append('priority', payload.priority)
    if (payload.relatedEventId) formData.append('relatedEventId', String(payload.relatedEventId))
    if (payload.relatedRef) formData.append('relatedRef', payload.relatedRef)
    if (payload.requestedPermission) formData.append('requestedPermission', payload.requestedPermission)
    if (attachmentFile) formData.append('attachment', attachmentFile)
    return request('/support/tickets', {
      token,
      method: 'POST',
      body: formData,
    })
  },

  replySupportTicket(id, payload, attachmentFile, token) {
    const formData = new FormData()
    if (payload.body) formData.append('body', payload.body)
    if (payload.isInternal) formData.append('isInternal', 'true')
    if (payload.replyToMessageId) formData.append('replyToMessageId', String(payload.replyToMessageId))
    if (attachmentFile) formData.append('attachment', attachmentFile)
    return request(`/support/tickets/${id}/messages`, {
      token,
      method: 'POST',
      body: formData,
    })
  },

  updateSupportTicket(id, payload, token) {
    return request(`/support/tickets/${id}`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  deleteSupportTicket(id, token) {
    return request(`/support/tickets/${id}`, {
      token,
      method: 'DELETE',
    })
  },

  bulkDeleteSupportTickets(ids, token) {
    return request('/support/tickets/bulk-delete', {
      token,
      method: 'POST',
      body: JSON.stringify({ ids }),
    })
  },

  purgeClosedSupportTickets(olderThanDays, token) {
    return request('/support/tickets/purge-closed', {
      token,
      method: 'POST',
      body: JSON.stringify(
        olderThanDays !== undefined && olderThanDays !== null && olderThanDays !== ''
          ? { olderThanDays: Number(olderThanDays) }
          : {},
      ),
    })
  },

  sendPlatformTestEmail(to, token) {
    return request('/admin/platform/mail-test', {
      token,
      method: 'POST',
      body: JSON.stringify(to ? { to } : {}),
    })
  },

  async getContactInquiries(token, status) {
    const query = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : ''
    try {
      const result = await request(`/public/inquiries${query}`, { token, cache: 'no-store' })
      return Array.isArray(result) ? result : []
    } catch {
      return []
    }
  },

  updateContactInquiryStatus(id, status, token) {
    return request(`/public/inquiries/${id}/status`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({ status }),
    })
  },

  deleteContactInquiry(id, token) {
    return request(`/public/inquiries/${id}`, {
      token,
      method: 'DELETE',
    })
  },
}