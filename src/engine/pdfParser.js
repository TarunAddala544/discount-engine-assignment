import { getDocument, GlobalWorkerOptions } from '#pdfjs'

const failure = (message) => ({ data: [], errors: [message] })

// PDF coordinates start at the bottom left. Sort visually, allowing a few
// points of baseline drift between different fonts on the same line.
function groupLines(items) {
  const fragments = items.filter((item) => item.str?.trim()).map((item) => ({
    text: item.str.trim(), x: item.transform[4], y: item.transform[5], width: item.width,
    spaceBefore: /^\s/.test(item.str), spaceAfter: /\s$/.test(item.str),
  }))
  fragments.sort((a, b) => b.y - a.y)
  const lines = []
  for (const fragment of fragments) {
    const last = lines.at(-1)
    if (!last || last[0].y - fragment.y > 2.5) lines.push([fragment])
    else last.push(fragment)
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x))
}

function isHeader(line) {
  return /^product brand platform base price$/i.test(line.map((part) => part.text).join(' ').replace(/\s+/g, ' '))
}

// Use the printed column starts, leaving extra room for right-aligned prices.
function columnBoundaries(header) {
  return header.slice(1, 4).map(({ x }, i) => {
    const gap = x - header[i].x
    return x - gap * (i === 2 ? 0.3 : 0.15)
  })
}

function readCells(line, boundaries) {
  const cells = ['', '', '', '']
  let previous
  for (const part of line) {
    const index = boundaries.filter((start) => part.x >= start).length
    // Adjacent glyphs sometimes arrive separately even inside one word.
    if (cells[index] && (part.spaceBefore || previous.spaceAfter || part.x - previous.x - previous.width > 0.8)) {
      cells[index] += ' '
    }
    cells[index] += part.text
    previous = part
  }
  return cells
}

function parsePrice(raw) {
  const amount = raw.replace(/^(?:₹|rs\.?|inr)\s*/i, '').replace(/\s*([,.])\s*/g, '$1')
  // Accept plain amounts and correctly grouped international or Indian amounts.
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(amount)) return null
  const price = Math.round(Number(amount.replaceAll(',', '')))
  return Number.isSafeInteger(price) ? price : null
}

export function parseCartPages(pages) {
  if (!pages.length) return failure('The PDF is empty.')
  const data = []
  const errors = []
  let boundaries

  for (const [page, items] of pages.entries()) {
    const lines = groupLines(items)
    if (!lines.length) {
      errors.push('Page ' + (page + 1) + ' has no selectable text. Use a text-based PDF instead of a blank or scanned page.')
      continue
    }

    // Skip document titles and order details above each header. A continuation
    // page can omit the header when it uses the preceding page's layout.
    const firstHeader = lines.findIndex(isHeader)
    if (firstHeader < 0 && !boundaries) {
      errors.push('Page ' + (page + 1) + ' needs separate Product, Brand, Platform and Base Price columns.')
      continue
    }
    let row = 0
    for (const line of lines.slice(Math.max(0, firstHeader))) {
      if (isHeader(line)) {
        if (!/^product$/i.test(line[0].text) || !/^brand$/i.test(line[1]?.text) ||
            !/^platform$/i.test(line[2]?.text)) {
          return failure('The PDF header needs four separately positioned columns.')
        }
        boundaries = columnBoundaries(line)
        continue
      }

      const text = line.map((part) => part.text).join(' ')
      if (/^[-─_=—\s]+$|^page \d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(text)) continue
      const cells = readCells(line, boundaries)
      const [product, brand, platform, price] = cells
      // A product such as "Total Care" with a missing brand is still a bad row.
      if (!brand && !platform && /^(?:grand |sub)?total\s*:?$/i.test(product)) continue
      if (!price && /^(?:order\s*(?:#|id\b|number\b|date\b)|date\s*:|cart items$)/i.test(text)) continue

      row++
      const location = 'Page ' + (page + 1) + ', row ' + row
      const missing = ['Product', 'Brand', 'Platform', 'Base Price'].filter((_, i) => !cells[i])
      if (missing.length) {
        errors.push(location + ' is missing ' + missing.join(', ') + '.')
        continue
      }
      const basePrice = parsePrice(price)
      if (basePrice === null) {
        errors.push(location + ' has an invalid Base Price "' + price + '". Enter a non-negative rupee amount.')
        continue
      }
      const itemId = 'ITEM-' + String(data.length + 1).padStart(2, '0')
      data.push({ itemId, product, brand, platform, basePrice })
    }
  }

  // Do not silently drop a malformed row and charge for a partial cart.
  if (errors.length) return { data: [], errors }
  if (!data.length) return failure('The PDF contains a header but no cart items.')
  return { data, errors: [] }
}

export async function parseCartPDF(buffer) {
  const data = new Uint8Array(buffer)
  if (!data.length) return failure('The PDF file is empty.')
  if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) {
    return failure('This file is not a PDF. Choose a text-based PDF or CSV.')
  }
  if (typeof window !== 'undefined') {
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    GlobalWorkerOptions.workerSrc = worker.default
  }

  const task = getDocument({ data, isEvalSupported: false, useSystemFonts: true })
  try {
    const pdf = await task.promise
    const pages = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const { items } = await page.getTextContent()
      pages.push(items)
      page.cleanup()
    }
    return parseCartPages(pages)
  } catch (error) {
    if (error.name === 'PasswordException') return failure('Unlock the password-protected PDF before uploading it.')
    return failure('Could not read the PDF. Check that it opens correctly and contains a text-based cart table.')
  } finally {
    await task.destroy()
  }
}
