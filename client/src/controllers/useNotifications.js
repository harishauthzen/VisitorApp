import { useCallback, useEffect, useRef, useState } from 'react'
import { visitorModel } from '../models/visitorModel.js'

const POLL_INTERVAL_MS = 25000

export function useNotifications(token, refreshSignal = 0) {
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ringPulse, setRingPulse] = useState(false)
  const prevUnreadRef = useRef(0)
  const pulseTimerRef = useRef(0)

  const triggerRingIfIncreased = useCallback((nextCount) => {
    if (nextCount > prevUnreadRef.current) {
      setRingPulse(true)
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = window.setTimeout(() => {
        setRingPulse(false)
      }, 950)
    }
    prevUnreadRef.current = nextCount
  }, [])

  const fetchUnreadCount = useCallback(async () => {
    if (!token) return 0
    const next = await visitorModel.getUnreadNotificationCount(token)
    setUnreadCount(next)
    triggerRingIfIncreased(next)
    return next
  }, [token, triggerRingIfIncreased])

  const loadNotifications = useCallback(async (filters = {}) => {
    if (!token) return null
    setLoading(true)
    try {
      const result = await visitorModel.getNotifications(token, {
        limit: 40,
        ...filters,
      })
      const list = Array.isArray(result?.notifications) ? result.notifications : []
      const nextUnread = Number(result?.unreadCount || 0)
      setNotifications(list)
      setUnreadCount(nextUnread)
      setTotal(Number(result?.total || list.length))
      prevUnreadRef.current = nextUnread
      return result
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    if (!token) {
      prevUnreadRef.current = 0
      return undefined
    }

    let active = true
    const syncCount = async () => {
      if (!active || document.visibilityState === 'hidden') return
      const next = await visitorModel.getUnreadNotificationCount(token)
      if (!active) return
      setUnreadCount(next)
      triggerRingIfIncreased(next)
    }

    void syncCount()
    const timer = window.setInterval(() => {
      void syncCount()
    }, POLL_INTERVAL_MS)

    const onFocus = () => {
      void syncCount()
    }
    window.addEventListener('focus', onFocus)

    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current)
    }
  }, [token, refreshSignal, triggerRingIfIncreased])

  const markRead = useCallback(async (id) => {
    if (!token || !id) return
    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isRead: true } : item)),
    )
    try {
      const res = await visitorModel.markNotificationRead(id, token)
      if (res && typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount)
        prevUnreadRef.current = res.unreadCount
      } else {
        setUnreadCount((c) => Math.max(0, c - 1))
      }
    } catch {
      void loadNotifications()
    }
  }, [token, loadNotifications])

  const markAllRead = useCallback(async () => {
    if (!token) return
    setBusy(true)
    try {
      await visitorModel.markAllNotificationsRead(token)
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })))
      setUnreadCount(0)
      prevUnreadRef.current = 0
    } finally {
      setBusy(false)
    }
  }, [token])

  const dismissNotification = useCallback(async (id) => {
    if (!token || !id) return
    setNotifications((prev) => prev.filter((item) => item.id !== id))
    setTotal((t) => Math.max(0, t - 1))
    try {
      const res = await visitorModel.deleteNotification(id, token)
      if (res && typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount)
        prevUnreadRef.current = res.unreadCount
      }
    } catch {
      void loadNotifications()
    }
  }, [token, loadNotifications])

  const clearRead = useCallback(async () => {
    if (!token) return
    setBusy(true)
    try {
      const res = await visitorModel.clearReadNotifications(token)
      setNotifications((prev) => prev.filter((item) => !item.isRead))
      if (res && typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount)
        prevUnreadRef.current = res.unreadCount
      }
    } finally {
      setBusy(false)
    }
  }, [token])

  return {
    notifications,
    unreadCount: token ? unreadCount : 0,
    total,
    loading,
    busy,
    ringPulse,
    loadNotifications,
    fetchUnreadCount,
    markRead,
    markAllRead,
    dismissNotification,
    clearRead,
  }
}
