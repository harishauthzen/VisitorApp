import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../controllers/useNotifications.js'
import './NotificationBell.css'

function formatRelativeTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000)
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function NotifIcon({ name, className = '' }) {
  const paths = {
    bell: <><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>,
    support: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />,
    booking: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
    approval: <><path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></>,
    checkin: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><path d="m9 11 3 3L22 4" /></>,
    system: <><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>,
    checkAll: <><path d="M18 6 7 17l-5-5" /><path d="m22 10-7.5 7.5L13 16" /></>,
    check: <path d="M20 6 9 17l-5-5" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6" /></>,
  }
  return (
    <svg
      className={`notif-svg ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.system}
    </svg>
  )
}

export default function NotificationBell({
  token,
  variant = 'admin', // 'admin' | 'visitor'
  refreshSignal = 0,
}) {
  const navigate = useNavigate()
  const notif = useNotifications(token, refreshSignal)
  const [open, setOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('all')
  const [popoverCoords, setPopoverCoords] = useState(null)
  const triggerRef = useRef(null)
  const panelRef = useRef(null)

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const rightOffset = Math.max(12, window.innerWidth - rect.right)
    const topOffset = Math.max(12, Math.min(rect.bottom + 10, window.innerHeight - 220))
    setPopoverCoords({ top: topOffset, right: rightOffset })
  }, [])

  function handleToggle() {
    if (open) {
      setOpen(false)
      return
    }
    updatePopoverPosition()
    setOpen(true)
    void notif.loadNotifications()
  }

  useEffect(() => {
    if (!open) return undefined

    const handlePointerDown = (e) => {
      if (triggerRef.current?.contains(e.target)) return
      if (panelRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const handleReposition = () => updatePopoverPosition()

    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleReposition)
    window.addEventListener('scroll', handleReposition, true)

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleReposition)
      window.removeEventListener('scroll', handleReposition, true)
    }
  }, [open, updatePopoverPosition])

  const filteredList = useMemo(() => {
    const all = notif.notifications || []
    if (activeTab === 'unread') return all.filter((item) => !item.isRead)
    return all
  }, [notif.notifications, activeTab])

  const hasReadItems = useMemo(
    () => (notif.notifications || []).some((item) => item.isRead),
    [notif.notifications],
  )

  if (!token) return null

  function handleItemClick(item) {
    if (!item.isRead) {
      void notif.markRead(item.id)
    }
    setOpen(false)
    if (item.actionUrl) {
      let targetUrl = item.actionUrl
      if (item.type === 'visitor_contact_inquiry' && targetUrl === '/admin/support') {
        targetUrl = `/admin/support?tab=inquiries${item.entityRef ? `&inquiry=${encodeURIComponent(item.entityRef)}` : ''}`
      }
      navigate(targetUrl)
    }
  }

  const badgeText = notif.unreadCount > 99 ? '99+' : String(notif.unreadCount)

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`notif-bell-btn is-${variant}${open ? ' is-open' : ''}${notif.unreadCount > 0 ? ' has-unread' : ''}${notif.ringPulse ? ' is-ringing' : ''}`}
        onClick={handleToggle}
        aria-label={
          notif.unreadCount > 0
            ? `Notifications (${notif.unreadCount} unread)`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifications"
      >
        <NotifIcon name="bell" className="notif-bell-icon" />
        {notif.unreadCount > 0 && (
          <span className="notif-badge" aria-hidden="true">{badgeText}</span>
        )}
      </button>

      {open && createPortal(
        <div className="notif-portal-root">
          <div className="notif-mobile-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <section
            ref={panelRef}
            className="notif-popover"
            role="dialog"
            aria-label="Notification center"
            style={popoverCoords ? { top: `${popoverCoords.top}px`, right: `${popoverCoords.right}px` } : undefined}
          >
            <header className="notif-popover-header">
              <div className="notif-popover-title-row">
                <h2>Notifications</h2>
                {notif.unreadCount > 0 && (
                  <span className="notif-header-count">{notif.unreadCount} unread</span>
                )}
              </div>
              <div className="notif-header-actions">
                {notif.unreadCount > 0 && (
                  <button
                    type="button"
                    className="notif-text-action"
                    onClick={() => void notif.markAllRead()}
                    disabled={notif.busy}
                    title="Mark all as read"
                  >
                    <NotifIcon name="checkAll" />
                    <span>Mark all read</span>
                  </button>
                )}
                {hasReadItems && (
                  <button
                    type="button"
                    className="notif-icon-action"
                    onClick={() => void notif.clearRead()}
                    disabled={notif.busy}
                    title="Clear read notifications"
                    aria-label="Clear read notifications"
                  >
                    <NotifIcon name="trash" />
                  </button>
                )}
                <button
                  type="button"
                  className="notif-icon-action"
                  onClick={() => setOpen(false)}
                  aria-label="Close notifications"
                >
                  <NotifIcon name="close" />
                </button>
              </div>
            </header>

            <div className="notif-filter-tabs" role="tablist" aria-label="Filter notifications">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'all'}
                className={`notif-filter-tab${activeTab === 'all' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('all')}
              >
                <span>All</span>
                {notif.notifications.length > 0 && <b>{notif.notifications.length}</b>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'unread'}
                className={`notif-filter-tab${activeTab === 'unread' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('unread')}
              >
                <span>Unread</span>
                {notif.unreadCount > 0 && <b>{notif.unreadCount}</b>}
              </button>
            </div>

            <div className="notif-list">
              {notif.loading && notif.notifications.length === 0 ? (
                <div className="notif-skeleton-list" aria-label="Loading notifications">
                  <div className="notif-skeleton-item" />
                  <div className="notif-skeleton-item" />
                  <div className="notif-skeleton-item" />
                </div>
              ) : filteredList.length === 0 ? (
                <div className="notif-empty">
                  <span className="notif-empty-icon">
                    <NotifIcon name="bell" />
                  </span>
                  <strong>
                    {activeTab === 'unread' ? 'All caught up' : 'No notifications yet'}
                  </strong>
                  <p>
                    {activeTab === 'unread'
                      ? 'You have no unread notifications right now.'
                      : 'Important updates, bookings, approvals, and replies will appear here.'}
                  </p>
                </div>
              ) : (
                filteredList.map((item) => (
                  <article
                    key={item.id}
                    className={`notif-item${!item.isRead ? ' is-unread' : ''} severity-${item.severity || 'info'}`}
                  >
                    <button
                      type="button"
                      className="notif-item-main"
                      onClick={() => handleItemClick(item)}
                    >
                      <span className={`notif-cat-icon cat-${item.category || 'system'} sev-${item.severity || 'info'}`}>
                        <NotifIcon name={item.category || 'system'} />
                      </span>
                      <div className="notif-item-copy">
                        <strong>{item.title}</strong>
                        <p>{item.message}</p>
                        <time className="notif-item-time">{formatRelativeTime(item.createdAt)}</time>
                      </div>
                    </button>

                    <div className="notif-item-actions">
                      {!item.isRead && (
                        <button
                          type="button"
                          className="notif-mini-btn is-read-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            void notif.markRead(item.id)
                          }}
                          title="Mark as read"
                          aria-label="Mark notification as read"
                        >
                          <NotifIcon name="check" />
                        </button>
                      )}
                      <button
                        type="button"
                        className="notif-mini-btn is-dismiss"
                        onClick={(e) => {
                          e.stopPropagation()
                          void notif.dismissNotification(item.id)
                        }}
                        title="Remove notification"
                        aria-label="Remove notification"
                      >
                        <NotifIcon name="close" />
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  )
}
