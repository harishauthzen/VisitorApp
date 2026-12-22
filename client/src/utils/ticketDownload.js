function formatDateOnly(value) {
  if (!value) return 'Not set'
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value).trim())
  if (isoDateMatch) {
    const [, year, month, day] = isoDateMatch.map(Number)
    return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not set'
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function slugifyFilePart(value) {
  const cleaned = String(value || 'event')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return cleaned || 'event'
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = typeof radius === 'number'
    ? { tl: radius, tr: radius, br: radius, bl: radius }
    : { tl: 0, tr: 0, br: 0, bl: 0, ...radius }

  ctx.beginPath()
  ctx.moveTo(x + r.tl, y)
  ctx.lineTo(x + width - r.tr, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r.tr)
  ctx.lineTo(x + width, y + height - r.br)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r.br, y + height)
  ctx.lineTo(x + r.bl, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r.bl)
  ctx.lineTo(x, y + r.tl)
  ctx.quadraticCurveTo(x, y, x + r.tl, y)
  ctx.closePath()
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const raw = String(text ?? '').trim()
  if (!raw) return ['—']

  const words = raw.split(/\s+/)
  const lines = []
  let current = ''

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
      continue
    }

    if (current) {
      lines.push(current)
      current = ''
      if (lines.length === maxLines) break
    }

    if (ctx.measureText(word).width <= maxWidth) {
      current = word
    } else {
      let chunk = ''
      for (const ch of word) {
        if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
          lines.push(chunk)
          chunk = ch
          if (lines.length === maxLines) break
        } else {
          chunk += ch
        }
      }
      if (lines.length === maxLines) {
        current = ''
        break
      }
      current = chunk
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current)
  }

  if (lines.length === maxLines) {
    const joinedWords = words.join(' ')
    const rendered = lines.join(' ')
    if (rendered.length < joinedWords.length) {
      let last = lines[maxLines - 1]
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1)
      }
      lines[maxLines - 1] = `${last}…`
    }
  }

  return lines.length ? lines : ['—']
}

function loadQrSvgAsImage(svgElement, size = 304) {
  return new Promise((resolve, reject) => {
    if (!svgElement) {
      reject(new Error('QR code is not ready for download.'))
      return
    }

    const clone = svgElement.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(size))
    clone.setAttribute('height', String(size))
    clone.setAttribute('shape-rendering', 'crispEdges')

    const markup = new XMLSerializer().serializeToString(clone)
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)

    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Unable to render QR code for the ticket image.'))
    }
    image.src = url
  })
}

async function waitForFonts() {
  if (!document.fonts?.ready) return
  await Promise.race([
    document.fonts.ready,
    new Promise((resolve) => window.setTimeout(resolve, 400)),
  ])
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Unable to generate ticket image.'))
      }, 'image/png')
      return
    }

    try {
      const dataUrl = canvas.toDataURL('image/png')
      const base64 = dataUrl.split(',')[1]
      const binary = window.atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i)
      }
      resolve(new Blob([bytes], { type: 'image/png' }))
    } catch (error) {
      reject(error)
    }
  })
}

export async function downloadEventTicket({ registration, qrSvgElement }) {
  if (!registration || String(registration.status || '').toLowerCase() !== 'confirmed' || !registration.qrToken) {
    throw new Error('Only confirmed registrations with an active QR code can be downloaded.')
  }

  await waitForFonts()
  const qrBoxSize = 336
  const qrPad = 24
  const qrDrawSize = qrBoxSize - qrPad * 2
  const qrImage = await loadQrSvgAsImage(qrSvgElement, qrDrawSize)

  const eventName = registration.event?.name || registration.eventNameSnapshot || 'Gather Event'
  const eventLocation = registration.event?.location || ''
  const passName = registration.pass?.name || registration.passNameSnapshot || 'Event Pass'
  const attendeeName = registration.attendeeName || 'Visitor'
  const phone = registration.phone || 'Not provided'
  const bookingRef = registration.publicId || `Reg #${registration.id}`
  const manualToken = String(registration.qrToken || '').trim()
  const visitDate = formatDateOnly(registration.selectedDate)
  const visitTime = registration.slotStartTime
    ? `${String(registration.slotStartTime).slice(0, 5)}–${String(registration.slotEndTime || '').slice(0, 5)}`
    : ''
  const quantity = Number(registration.quantity ?? 1)
  const quantityText = `${quantity} ${quantity === 1 ? 'Person' : 'People'}`

  const detailFields = [
    { label: 'ATTENDEE', value: attendeeName },
    { label: 'PHONE', value: phone },
    {
      label: visitTime ? 'DATE & TIME' : 'VISIT DATE',
      value: visitTime ? `${visitDate} · ${visitTime}` : visitDate,
    },
    { label: 'QUANTITY', value: quantityText },
  ]

  const width = 820
  const outerPad = 32
  const cardX = outerPad
  const cardY = outerPad
  const cardW = width - outerPad * 2
  const innerPad = 38
  const contentW = cardW - innerPad * 2

  const headerH = 100
  const colGap = 14
  const colW = (contentW - colGap) / 2
  const cellPadX = 16
  const cellPadY = 13
  const rowGap = 14

  const measureCanvas = document.createElement('canvas')
  const mctx = measureCanvas.getContext('2d')

  mctx.font = '700 28px "Manrope", "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const eventTitleLines = wrapLines(mctx, eventName, contentW, 2)
  const eventTopPad = 44
  const eventLineHeight = 36
  const locationGap = eventLocation ? 26 : 0
  const passPillH = 32
  const eventSectionH = eventTopPad + (eventTitleLines.length - 1) * eventLineHeight + locationGap + 18 + passPillH + 24

  mctx.font = '600 18px "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const measuredRows = []
  for (let i = 0; i < detailFields.length; i += 2) {
    const leftField = detailFields[i]
    const rightField = detailFields[i + 1]
    const leftLines = wrapLines(mctx, leftField.value, colW - cellPadX * 2, 2)
    const rightLines = rightField ? wrapLines(mctx, rightField.value, colW - cellPadX * 2, 2) : []
    const maxLineCount = Math.max(leftLines.length, rightLines.length, 1)
    const cellH = cellPadY * 2 + 20 + maxLineCount * 24
    measuredRows.push({
      left: { ...leftField, lines: leftLines },
      right: rightField ? { ...rightField, lines: rightLines } : null,
      height: cellH,
    })
  }

  const gridTotalH = measuredRows.reduce((sum, row) => sum + row.height, 0) + rowGap * Math.max(0, measuredRows.length - 1)
  const detailsSectionH = 22 + gridTotalH + 22
  const dividerH = 34

  const tokenBoxW = contentW
  const tokenBoxPadX = 20
  mctx.font = '700 17px "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'
  const tokenLines = wrapLines(mctx, manualToken, tokenBoxW - tokenBoxPadX * 2, 2)
  const tokenLineH = 24
  const tokenBoxH = 16 + 18 + tokenLines.length * tokenLineH + 24
  const qrSectionH = 34 + 20 + qrBoxSize + 28 + 20 + tokenBoxH + 28

  const cardH = headerH + eventSectionH + detailsSectionH + dividerH + qrSectionH
  const totalHeight = cardH + outerPad * 2

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = totalHeight
  const ctx = canvas.getContext('2d')

  // Outer backdrop
  ctx.fillStyle = '#eef3ef'
  ctx.fillRect(0, 0, width, totalHeight)

  // Card body with subtle shadow
  ctx.save()
  ctx.shadowColor = 'rgba(20, 48, 40, 0.11)'
  ctx.shadowBlur = 24
  ctx.shadowOffsetY = 8
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 18)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.restore()

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 18)
  ctx.strokeStyle = '#d8e3dc'
  ctx.lineWidth = 2
  ctx.stroke()

  // Header band
  drawRoundedRect(ctx, cardX, cardY, cardW, headerH, { tl: 18, tr: 18, br: 0, bl: 0 })
  ctx.fillStyle = '#173c36'
  ctx.fill()

  // Brand mark
  const markX = cardX + innerPad
  const markY = cardY + 29
  ctx.save()
  ctx.translate(markX + 20, markY + 20)
  ctx.rotate((-8 * Math.PI) / 180)
  drawRoundedRect(ctx, -20, -20, 40, 40, { tl: 20, tr: 20, br: 20, bl: 5 })
  ctx.fillStyle = '#34836b'
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 24px "Manrope", "DM Sans", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('g', 0, 1)
  ctx.restore()

  // Brand wordmark
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '800 25px "Manrope", "DM Sans", sans-serif'
  ctx.fillStyle = '#ffffff'
  ctx.fillText('gather', markX + 52, cardY + 50)
  const brandWidth = ctx.measureText('gather').width
  ctx.fillStyle = '#ec8a72'
  ctx.fillText('.', markX + 52 + brandWidth, cardY + 50)

  ctx.font = '700 11px "DM Sans", sans-serif'
  ctx.fillStyle = '#a8c2b6'
  ctx.fillText('ENTRY TICKET', markX + 52, cardY + 71)

  // Confirmed badge + Reg ID
  const badgeText = '✓  CONFIRMED'
  ctx.font = '700 12px "DM Sans", sans-serif'
  const badgeW = ctx.measureText(badgeText).width + 28
  const badgeH = 30
  const badgeX = cardX + cardW - innerPad - badgeW
  const badgeY = cardY + 22
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 15)
  ctx.fillStyle = '#207a62'
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1)

  ctx.textAlign = 'right'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '600 13px "DM Sans", sans-serif'
  ctx.fillStyle = '#c5d7ce'
  ctx.fillText(bookingRef, cardX + cardW - innerPad, cardY + 76)

  // Event + Pass band
  let cursorY = cardY + headerH + eventTopPad
  ctx.textAlign = 'left'
  ctx.font = '700 28px "Manrope", "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  ctx.fillStyle = '#173c36'
  for (let idx = 0; idx < eventTitleLines.length; idx += 1) {
    ctx.fillText(eventTitleLines[idx], cardX + innerPad, cursorY)
    if (idx < eventTitleLines.length - 1) cursorY += eventLineHeight
  }

  if (eventLocation) {
    cursorY += locationGap
    ctx.font = '500 15px "DM Sans", sans-serif'
    ctx.fillStyle = '#5a6f66'
    ctx.fillText(wrapLines(ctx, eventLocation, contentW, 1)[0], cardX + innerPad, cursorY)
  }

  // Pass badge
  cursorY += 18
  ctx.font = '700 13px "DM Sans", sans-serif'
  const passPillText = wrapLines(ctx, `PASS: ${passName}`, contentW - 28, 1)[0]
  const passPillW = ctx.measureText(passPillText).width + 26
  drawRoundedRect(ctx, cardX + innerPad, cursorY, passPillW, passPillH, 6)
  ctx.fillStyle = '#e9f3ed'
  ctx.fill()
  ctx.fillStyle = '#1b5d4a'
  ctx.textBaseline = 'middle'
  ctx.fillText(passPillText, cardX + innerPad + 13, cursorY + passPillH / 2 + 1)

  // Subtle rule below event band
  cursorY = cardY + headerH + eventSectionH
  ctx.beginPath()
  ctx.moveTo(cardX + innerPad, cursorY)
  ctx.lineTo(cardX + cardW - innerPad, cursorY)
  ctx.strokeStyle = '#e7eee9'
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Compact 2x2 verification details grid
  cursorY += 22
  ctx.textBaseline = 'alphabetic'
  for (const row of measuredRows) {
    const drawCell = (field, x) => {
      drawRoundedRect(ctx, x, cursorY, colW, row.height, 10)
      ctx.fillStyle = '#f8faf8'
      ctx.fill()
      ctx.strokeStyle = '#e4ece7'
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.font = '700 11px "DM Sans", sans-serif'
      ctx.fillStyle = '#73857d'
      ctx.fillText(field.label, x + cellPadX, cursorY + cellPadY + 10)

      ctx.font = '600 18px "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      ctx.fillStyle = '#1d3c34'
      let lineY = cursorY + cellPadY + 36
      for (const line of field.lines) {
        ctx.fillText(line, x + cellPadX, lineY)
        lineY += 24
      }
    }

    drawCell(row.left, cardX + innerPad)
    if (row.right) {
      drawCell(row.right, cardX + innerPad + colW + colGap)
    }

    cursorY += row.height + rowGap
  }

  // Perforated ticket divider with side notches
  const dividerY = cardY + headerH + eventSectionH + detailsSectionH + dividerH / 2

  drawRoundedRect(ctx, cardX + 1, dividerY, cardW - 2, cardY + cardH - dividerY - 1, { tl: 0, tr: 0, br: 17, bl: 17 })
  ctx.fillStyle = '#fafcfa'
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.setLineDash([8, 8])
  ctx.moveTo(cardX + 24, dividerY)
  ctx.lineTo(cardX + cardW - 24, dividerY)
  ctx.strokeStyle = '#c8d6ce'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  const notchRadius = 16
  for (const notchX of [cardX, cardX + cardW]) {
    ctx.beginPath()
    ctx.arc(notchX, dividerY, notchRadius, 0, Math.PI * 2)
    ctx.fillStyle = '#eef3ef'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(
      notchX,
      dividerY,
      notchRadius,
      notchX === cardX ? -Math.PI / 2 : Math.PI / 2,
      notchX === cardX ? Math.PI / 2 : (Math.PI * 3) / 2,
    )
    ctx.strokeStyle = '#d8e3dc'
    ctx.lineWidth = 2
    ctx.stroke()
  }

  // Entry QR Code section
  let qrCursorY = dividerY + 34
  ctx.textAlign = 'center'
  ctx.font = '700 16px "Manrope", "DM Sans", sans-serif'
  ctx.fillStyle = '#173c36'
  ctx.fillText('Show this QR code at entry', width / 2, qrCursorY)

  qrCursorY += 20
  const qrBoxX = (width - qrBoxSize) / 2
  drawRoundedRect(ctx, qrBoxX, qrCursorY, qrBoxSize, qrBoxSize, 14)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.strokeStyle = '#dce5df'
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(qrImage, qrBoxX + qrPad, qrCursorY + qrPad, qrDrawSize, qrDrawSize)
  ctx.restore()

  qrCursorY += qrBoxSize + 28
  ctx.font = '700 15px "Manrope", "DM Sans", sans-serif'
  ctx.fillStyle = '#476157'
  ctx.fillText(`Booking ID: ${bookingRef}`, width / 2, qrCursorY)

  // Manual verification token box
  qrCursorY += 20
  const tokenBoxX = cardX + innerPad
  drawRoundedRect(ctx, tokenBoxX, qrCursorY, tokenBoxW, tokenBoxH, 12)
  ctx.fillStyle = '#f3f7f4'
  ctx.fill()
  ctx.strokeStyle = '#d3e0d8'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '700 11px "DM Sans", sans-serif'
  ctx.fillStyle = '#5c7268'
  ctx.fillText('MANUAL VERIFICATION CODE', width / 2, qrCursorY + 24)

  ctx.font = '700 17px "JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'
  ctx.fillStyle = '#173c36'
  let tokenTextY = qrCursorY + 48
  for (const line of tokenLines) {
    ctx.fillText(line, width / 2, tokenTextY)
    tokenTextY += tokenLineH
  }

  ctx.font = '500 12px "DM Sans", sans-serif'
  ctx.fillStyle = '#6c7e76'
  ctx.fillText(
    'Provide this code at check-in if the QR cannot be scanned',
    width / 2,
    qrCursorY + tokenBoxH - 12,
  )

  // Trigger download
  const pngBlob = await canvasToBlob(canvas)
  const downloadUrl = URL.createObjectURL(pngBlob)
  const link = document.createElement('a')
  link.href = downloadUrl
  link.download = `gather-ticket-${slugifyFilePart(eventName)}-${registration.publicId || registration.id}.png`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500)
}
