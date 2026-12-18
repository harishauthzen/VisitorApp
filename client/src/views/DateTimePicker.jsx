import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './DateTimePicker.css'

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const HOURS_12 = Array.from({ length: 12 }, (_, index) => index + 1)
const MINUTES = Array.from({ length: 60 }, (_, index) => index)

function pad2(number) {
  return String(number).padStart(2, '0')
}

function parseDateString(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() + 1 !== month
    || check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

function formatDateString(year, month, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

function parseTimeString(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(String(value || '').trim())
  if (!match) return null
  return {
    hours: Number(match[1]),
    minutes: Number(match[2]),
  }
}

function formatTimeString(hours, minutes) {
  return `${pad2(hours)}:${pad2(minutes)}`
}

function timeToMinutes(timeStr) {
  const parsed = parseTimeString(timeStr)
  if (!parsed) return null
  return parsed.hours * 60 + parsed.minutes
}

function minutesToTime(totalMinutes) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, totalMinutes))
  return formatTimeString(Math.floor(safe / 60), safe % 60)
}

function to12Hour(hours24) {
  return {
    period: hours24 >= 12 ? 'PM' : 'AM',
    hour12: hours24 % 12 === 0 ? 12 : hours24 % 12,
  }
}

function to24Hour(hour12, period) {
  if (period === 'AM') return hour12 === 12 ? 0 : hour12
  return hour12 === 12 ? 12 : hour12 + 12
}

function parseDateTimeValue(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return { date: '', time: '' }
  const dateTimeMatch = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)/.exec(trimmed)
  if (dateTimeMatch) {
    return {
      date: parseDateString(dateTimeMatch[1]) ? dateTimeMatch[1] : '',
      time: `${dateTimeMatch[2]}:${dateTimeMatch[3]}`,
    }
  }
  if (parseDateString(trimmed)) {
    return { date: trimmed, time: '' }
  }
  const timeParsed = parseTimeString(trimmed)
  if (timeParsed) {
    return { date: '', time: formatTimeString(timeParsed.hours, timeParsed.minutes) }
  }
  return { date: '', time: '' }
}

function getLocalTodayString() {
  const now = new Date()
  return formatDateString(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

function getLocalNextHourTime() {
  const now = new Date()
  const nextHour = (now.getHours() + 1) % 24
  return formatTimeString(nextHour, 0)
}

function clampDate(dateStr, minDate, maxDate) {
  if (minDate && maxDate && minDate > maxDate) return dateStr
  if (minDate && dateStr < minDate) return minDate
  if (maxDate && dateStr > maxDate) return maxDate
  return dateStr
}

function clampTime(timeStr, minTime, maxTime) {
  const value = timeToMinutes(timeStr)
  if (value === null) return timeStr
  const minM = minTime ? timeToMinutes(minTime) : 0
  const maxM = maxTime ? timeToMinutes(maxTime) : 23 * 60 + 59
  if (minM === null || maxM === null || minM > maxM) return timeStr
  if (value < minM) return minutesToTime(minM)
  if (value > maxM) return minutesToTime(maxM)
  return timeStr
}

function formatDisplayDate(dateStr) {
  const parsed = parseDateString(dateStr)
  if (!parsed) return ''
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12))
    .toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
}

function formatDisplayTime(timeStr) {
  const parsed = parseTimeString(timeStr)
  if (!parsed) return ''
  const { hour12, period } = to12Hour(parsed.hours)
  return `${pad2(hour12)}:${pad2(parsed.minutes)} ${period}`
}

function formatTriggerValue(type, value) {
  if (!value) return ''
  if (type === 'date') return formatDisplayDate(value)
  if (type === 'time') return formatDisplayTime(value)
  const parts = parseDateTimeValue(value)
  if (!parts.date || !parts.time) return ''
  return `${formatDisplayDate(parts.date)}, ${formatDisplayTime(parts.time)}`
}

function buildCalendarDays(year, month) {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const prevMonthDays = new Date(Date.UTC(year, month - 1, 0)).getUTCDate()

  const cells = []
  for (let i = firstWeekday - 1; i >= 0; i -= 1) {
    const prevMonth = month === 1 ? 12 : month - 1
    const prevYear = month === 1 ? year - 1 : year
    const day = prevMonthDays - i
    cells.push({
      date: formatDateString(prevYear, prevMonth, day),
      day,
      inMonth: false,
    })
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      date: formatDateString(year, month, day),
      day,
      inMonth: true,
    })
  }

  const trailingCount = (7 - (cells.length % 7)) % 7
  for (let day = 1; day <= trailingCount; day += 1) {
    const nextMonth = month === 12 ? 1 : month + 1
    const nextYear = month === 12 ? year + 1 : year
    cells.push({
      date: formatDateString(nextYear, nextMonth, day),
      day,
      inMonth: false,
    })
  }

  return cells
}

function PickerIcon({ type }) {
  if (type === 'time') {
    return (
      <svg className="dtp-trigger-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    )
  }
  return (
    <svg className="dtp-trigger-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  )
}

export default function DateTimePicker({
  type = 'date',
  name,
  value,
  defaultValue = '',
  onChange,
  min,
  max,
  today,
  required = false,
  disabled = false,
  placeholder,
  label,
  initialFocusValue,
  className = '',
}) {
  const isControlled = value !== undefined
  const [internalValue, setInternalValue] = useState(defaultValue)
  const currentValue = isControlled ? (value ?? '') : internalValue

  const [open, setOpen] = useState(false)
  const [draftDate, setDraftDate] = useState('')
  const [draftTime, setDraftTime] = useState('09:00')
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth() + 1)

  const titleId = useId()
  const triggerRef = useRef(null)
  const hourListRef = useRef(null)
  const minuteListRef = useRef(null)

  const showDate = type === 'date' || type === 'datetime'
  const showTime = type === 'time' || type === 'datetime'

  const minBounds = useMemo(() => {
    if (!min) return { date: '', time: '' }
    if (type === 'date') return { date: parseDateString(min) ? min : '', time: '' }
    if (type === 'time') {
      const parsed = parseTimeString(min)
      return { date: '', time: parsed ? formatTimeString(parsed.hours, parsed.minutes) : '' }
    }
    return parseDateTimeValue(min)
  }, [min, type])

  const maxBounds = useMemo(() => {
    if (!max) return { date: '', time: '' }
    if (type === 'date') return { date: parseDateString(max) ? max : '', time: '' }
    if (type === 'time') {
      const parsed = parseTimeString(max)
      return { date: '', time: parsed ? formatTimeString(parsed.hours, parsed.minutes) : '' }
    }
    return parseDateTimeValue(max)
  }, [max, type])

  const effectiveMinTime = type === 'time'
    ? minBounds.time
    : (minBounds.date && draftDate === minBounds.date ? minBounds.time : '')
  const effectiveMaxTime = type === 'time'
    ? maxBounds.time
    : (maxBounds.date && draftDate === maxBounds.date ? maxBounds.time : '')

  const minMinutes = effectiveMinTime ? (timeToMinutes(effectiveMinTime) ?? 0) : 0
  const maxMinutes = effectiveMaxTime ? (timeToMinutes(effectiveMaxTime) ?? (23 * 60 + 59)) : (23 * 60 + 59)

  const parsedDraftTime = parseTimeString(draftTime) || { hours: 9, minutes: 0 }
  const { hour12: draftHour12, period: draftPeriod } = to12Hour(parsedDraftTime.hours)
  const draftMinute = parsedDraftTime.minutes

  const todayStr = parseDateString(today) ? today : getLocalTodayString()
  const calendarDays = useMemo(() => buildCalendarDays(viewYear, viewMonth), [viewYear, viewMonth])

  const yearOptions = useMemo(() => {
    const nowYear = new Date().getFullYear()
    const minYear = parseDateString(minBounds.date)?.year
    const maxYear = parseDateString(maxBounds.date)?.year
    const startYear = minYear && maxYear
      ? Math.min(minYear, viewYear)
      : Math.min(nowYear - 2, minYear ?? nowYear, viewYear)
    const endYear = minYear && maxYear
      ? Math.max(maxYear, viewYear)
      : Math.max(nowYear + 10, maxYear ?? nowYear + 10, viewYear)
    const years = []
    for (let y = startYear; y <= endYear; y += 1) {
      years.push(y)
    }
    return years
  }, [minBounds.date, maxBounds.date, viewYear])

  function openPicker() {
    if (disabled) return

    const currentParts = parseDateTimeValue(currentValue)
    const focusParts = parseDateTimeValue(initialFocusValue)

    if (showDate) {
      let nextDate = currentParts.date || focusParts.date || todayStr
      nextDate = clampDate(nextDate, minBounds.date, maxBounds.date)
      const parsed = parseDateString(nextDate) || parseDateString(todayStr)
      setDraftDate(nextDate)
      setViewYear(parsed.year)
      setViewMonth(parsed.month)

      if (showTime) {
        const minT = minBounds.date && nextDate === minBounds.date ? minBounds.time : ''
        const maxT = maxBounds.date && nextDate === maxBounds.date ? maxBounds.time : ''
        const baseTime = currentParts.time || focusParts.time || getLocalNextHourTime()
        setDraftTime(clampTime(baseTime, minT, maxT))
      }
    } else if (showTime) {
      const baseTime = currentParts.time || focusParts.time || minBounds.time || '09:00'
      setDraftTime(clampTime(baseTime, minBounds.time, maxBounds.time))
    }

    setOpen(true)
  }

  function closeAndCancel() {
    setOpen(false)
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus()
    })
  }

  function commitSelection() {
    if (!canSelect) return
    const nextValue = type === 'date'
      ? draftDate
      : type === 'time'
        ? draftTime
        : `${draftDate}T${draftTime}`

    if (!isControlled) {
      setInternalValue(nextValue)
    }
    onChange?.(nextValue)
    setOpen(false)
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus()
    })
  }

  useEffect(() => {
    if (!open) return undefined

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus()
        })
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [open])

  useEffect(() => {
    if (!open || !showTime) return undefined
    const frame = window.requestAnimationFrame(() => {
      hourListRef.current?.querySelector('.is-selected')?.scrollIntoView({ block: 'center' })
      minuteListRef.current?.querySelector('.is-selected')?.scrollIntoView({ block: 'center' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, showTime])

  function handleSelectDay(dateStr) {
    if (minBounds.date && dateStr < minBounds.date) return
    if (maxBounds.date && dateStr > maxBounds.date) return
    setDraftDate(dateStr)
    const parsed = parseDateString(dateStr)
    if (parsed) {
      setViewYear(parsed.year)
      setViewMonth(parsed.month)
    }
    if (showTime) {
      const nextMinT = minBounds.date && dateStr === minBounds.date ? minBounds.time : ''
      const nextMaxT = maxBounds.date && dateStr === maxBounds.date ? maxBounds.time : ''
      setDraftTime((prev) => clampTime(prev, nextMinT, nextMaxT))
    }
  }

  function handlePrevMonth() {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1)
      setViewMonth(12)
    } else {
      setViewMonth((m) => m - 1)
    }
  }

  function handleNextMonth() {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1)
      setViewMonth(1)
    } else {
      setViewMonth((m) => m + 1)
    }
  }

  function isPeriodAllowed(period) {
    if (minMinutes > maxMinutes) return false
    const start = period === 'AM' ? 0 : 12 * 60
    const end = period === 'AM' ? 12 * 60 - 1 : 23 * 60 + 59
    return end >= minMinutes && start <= maxMinutes
  }

  function isHourAllowed(hour12, period) {
    if (minMinutes > maxMinutes) return false
    const h24 = to24Hour(hour12, period)
    const start = h24 * 60
    const end = h24 * 60 + 59
    return end >= minMinutes && start <= maxMinutes
  }

  function isMinuteAllowed(minute, hour12, period) {
    if (minMinutes > maxMinutes) return false
    const total = to24Hour(hour12, period) * 60 + minute
    return total >= minMinutes && total <= maxMinutes
  }

  function handleSelectPeriod(nextPeriod) {
    if (!isPeriodAllowed(nextPeriod)) return
    const periodStart = nextPeriod === 'AM' ? 0 : 12 * 60
    const periodEnd = nextPeriod === 'AM' ? 12 * 60 - 1 : 23 * 60 + 59
    const lower = Math.max(periodStart, minMinutes)
    const upper = Math.min(periodEnd, maxMinutes)
    const target = to24Hour(draftHour12, nextPeriod) * 60 + draftMinute
    const clamped = Math.max(lower, Math.min(upper, target))
    setDraftTime(minutesToTime(clamped))
  }

  function handleSelectHour(nextHour12) {
    if (!isHourAllowed(nextHour12, draftPeriod)) return
    const h24 = to24Hour(nextHour12, draftPeriod)
    const lower = Math.max(h24 * 60, minMinutes)
    const upper = Math.min(h24 * 60 + 59, maxMinutes)
    const target = h24 * 60 + draftMinute
    const clamped = Math.max(lower, Math.min(upper, target))
    setDraftTime(minutesToTime(clamped))
  }

  function handleSelectMinute(nextMinute) {
    if (!isMinuteAllowed(nextMinute, draftHour12, draftPeriod)) return
    const h24 = to24Hour(draftHour12, draftPeriod)
    setDraftTime(formatTimeString(h24, nextMinute))
  }

  const isDraftDateValid = !showDate || (
    Boolean(parseDateString(draftDate))
    && (!minBounds.date || draftDate >= minBounds.date)
    && (!maxBounds.date || draftDate <= maxBounds.date)
  )

  const draftTotalMinutes = timeToMinutes(draftTime)
  const isDraftTimeValid = !showTime || (
    draftTotalMinutes !== null
    && minMinutes <= maxMinutes
    && draftTotalMinutes >= minMinutes
    && draftTotalMinutes <= maxMinutes
  )

  const canSelect = isDraftDateValid && isDraftTimeValid

  const todayAllowed = showDate
    && (!minBounds.date || todayStr >= minBounds.date)
    && (!maxBounds.date || todayStr <= maxBounds.date)

  const displayText = formatTriggerValue(type, currentValue)
  const defaultPlaceholder = type === 'date'
    ? 'Select date'
    : type === 'time'
      ? 'Select time'
      : 'Select date & time'

  const popupTitle = label || (
    type === 'date'
      ? 'Select date'
      : type === 'time'
        ? 'Select time'
        : 'Select date & time'
  )

  const previewText = type === 'date'
    ? (formatDisplayDate(draftDate) || 'No date selected')
    : type === 'time'
      ? (draftTime ? `${formatDisplayTime(draftTime)} (${draftTime})` : 'No time selected')
      : `${formatDisplayDate(draftDate) || '—'} · ${draftTime ? `${formatDisplayTime(draftTime)} (${draftTime})` : '—'}`

  return (
    <span className={`dtp-field ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`dtp-trigger${displayText ? '' : ' is-placeholder'}`}
        onClick={openPicker}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="dtp-trigger-value">{displayText || placeholder || defaultPlaceholder}</span>
        <PickerIcon type={type} />
      </button>
      <input
        className="dtp-validity-input"
        type="text"
        name={name}
        value={currentValue}
        onChange={() => {}}
        required={required}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
      />
      {open && createPortal(
        <div
          className="dtp-backdrop"
          onMouseDown={(event) => {
            event.stopPropagation()
            if (event.target === event.currentTarget) closeAndCancel()
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <section
            className={`dtp-popup dtp-mode-${type}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <header className="dtp-header">
              <div>
                <span className="dtp-kicker">{popupTitle}</span>
                <strong id={titleId} className="dtp-preview">{previewText}</strong>
              </div>
              <button
                type="button"
                className="dtp-close"
                onClick={closeAndCancel}
                aria-label="Cancel selection"
              >
                ×
              </button>
            </header>

            <div className="dtp-body">
              {showDate && (
                <div className="dtp-calendar-panel">
                  <div className="dtp-calendar-nav">
                    <button
                      type="button"
                      className="dtp-nav-btn"
                      onClick={handlePrevMonth}
                      aria-label="Previous month"
                    >
                      ‹
                    </button>
                    <div className="dtp-month-year">
                      <select
                        aria-label="Month"
                        value={viewMonth}
                        onChange={(event) => setViewMonth(Number(event.target.value))}
                      >
                        {MONTHS.map((monthName, index) => (
                          <option key={monthName} value={index + 1}>{monthName}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Year"
                        value={viewYear}
                        onChange={(event) => setViewYear(Number(event.target.value))}
                      >
                        {yearOptions.map((yearOption) => (
                          <option key={yearOption} value={yearOption}>{yearOption}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="dtp-nav-btn"
                      onClick={handleNextMonth}
                      aria-label="Next month"
                    >
                      ›
                    </button>
                  </div>

                  <div className="dtp-weekdays" aria-hidden="true">
                    {WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}
                  </div>

                  <div className="dtp-days-grid">
                    {calendarDays.map((cell) => {
                      const isDisabled = Boolean(
                        (minBounds.date && cell.date < minBounds.date)
                        || (maxBounds.date && cell.date > maxBounds.date),
                      )
                      const isSelected = cell.date === draftDate
                      const isToday = cell.date === todayStr
                      return (
                        <button
                          key={cell.date}
                          type="button"
                          className={`dtp-day${cell.inMonth ? '' : ' is-outside'}${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}`}
                          onClick={() => handleSelectDay(cell.date)}
                          disabled={isDisabled}
                          aria-pressed={isSelected}
                        >
                          {cell.day}
                        </button>
                      )
                    })}
                  </div>

                  {todayAllowed && (
                    <div className="dtp-calendar-tools">
                      <button
                        type="button"
                        className="dtp-today-btn"
                        onClick={() => handleSelectDay(todayStr)}
                      >
                        Today
                      </button>
                    </div>
                  )}
                </div>
              )}

              {showTime && (
                <div className="dtp-time-panel">
                  <div className="dtp-time-columns">
                    <div className="dtp-time-column">
                      <span className="dtp-time-col-label">HR</span>
                      <div className="dtp-time-list" ref={hourListRef}>
                        {HOURS_12.map((hour12) => {
                          const allowed = isHourAllowed(hour12, draftPeriod)
                          const selected = hour12 === draftHour12
                          return (
                            <button
                              key={hour12}
                              type="button"
                              className={`dtp-time-option${selected ? ' is-selected' : ''}`}
                              onClick={() => handleSelectHour(hour12)}
                              disabled={!allowed}
                              aria-pressed={selected}
                            >
                              {pad2(hour12)}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="dtp-time-column">
                      <span className="dtp-time-col-label">MIN</span>
                      <div className="dtp-time-list" ref={minuteListRef}>
                        {MINUTES.map((minute) => {
                          const allowed = isMinuteAllowed(minute, draftHour12, draftPeriod)
                          const selected = minute === draftMinute
                          return (
                            <button
                              key={minute}
                              type="button"
                              className={`dtp-time-option${selected ? ' is-selected' : ''}`}
                              onClick={() => handleSelectMinute(minute)}
                              disabled={!allowed}
                              aria-pressed={selected}
                            >
                              {pad2(minute)}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="dtp-time-column dtp-period-column">
                      <span className="dtp-time-col-label">AM/PM</span>
                      <div className="dtp-time-list dtp-period-list">
                        {['AM', 'PM'].map((period) => {
                          const allowed = isPeriodAllowed(period)
                          const selected = period === draftPeriod
                          return (
                            <button
                              key={period}
                              type="button"
                              className={`dtp-time-option${selected ? ' is-selected' : ''}`}
                              onClick={() => handleSelectPeriod(period)}
                              disabled={!allowed}
                              aria-pressed={selected}
                            >
                              {period}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                  {(effectiveMinTime || effectiveMaxTime) && (
                    <p className="dtp-bounds-note">
                      Allowed: {effectiveMinTime ? formatDisplayTime(effectiveMinTime) : '12:00 AM'} – {effectiveMaxTime ? formatDisplayTime(effectiveMaxTime) : '11:59 PM'}
                    </p>
                  )}
                </div>
              )}
            </div>

            <footer className="dtp-footer">
              <button
                type="button"
                className="dtp-btn dtp-btn-cancel"
                onClick={closeAndCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dtp-btn dtp-btn-select"
                onClick={commitSelection}
                disabled={!canSelect}
              >
                Select
              </button>
            </footer>
          </section>
        </div>,
        document.body,
      )}
    </span>
  )
}
