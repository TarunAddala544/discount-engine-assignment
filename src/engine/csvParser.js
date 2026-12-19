/**
 * csvParser.js
 *
 * Converts raw CSV text into the typed objects the discount engine expects.
 * Uses papaparse for reliable CSV parsing, then maps column names to the
 * internal data shapes.
 *
 * Expected rules.csv columns:
 *   rule_id, scope, applies_to, type, value, stackable, min_cart_value (cart only)
 *
 * Expected cart.csv columns:
 *   item_id, product, brand, platform, base_price
 */

import Papa from 'papaparse'
import { isValidDiscountValue } from './discountEngine.js'

// Reject partial numbers like "10abc" and blank thresholds.
function parseDecimal(text) {
  const value = text?.trim()
  return /^(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : NaN
}

// Only require columns shared by every row. Rule targets and cart minimums
// still depend on the scope of each rule.
const requiredColumns = {
  rules: ['rule_id', 'scope', 'type', 'value', 'stackable'],
  cart: ['item_id', 'product', 'brand', 'platform', 'base_price'],
}

function readCSV(csvText, kind) {
  const { data, errors, meta } = Papa.parse(csvText.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
  })

  const fields = meta.fields ?? []
  const missing = requiredColumns[kind].filter((name) => !fields.includes(name))
  if (missing.length) {
    const other = kind === 'cart' ? 'rules' : 'cart'
    if (requiredColumns[other].every((name) => fields.includes(name))) {
      const message = kind === 'cart'
        ? 'This CSV contains discount rules. Upload it under Discount Rules, then choose cart.csv or cart.pdf here.'
        : 'This CSV contains cart items. Upload it under Cart Items, then choose a rules CSV here.'
      return { data: [], errors: [message] }
    }
    return { data: [], errors: [`The ${kind} CSV is missing columns: ${missing.join(', ')}.`] }
  }
  if (errors.length) return { data: [], errors: errors.map((e) => e.message) }
  return { data, errors: [] }
}

export function parseRulesCSV(csvText) {
  const parsed = readCSV(csvText, 'rules')
  if (parsed.errors.length) return parsed
  const rows = parsed.data

  const data = []
  const errors = []
  const seenIds = new Set()

  rows.forEach((row, i) => {
    const rowNum = i + 2 // account for header row
    const missing = []
    const scope = row.scope?.trim().toLowerCase()

    if (!row.rule_id?.trim()) missing.push('rule_id')
    if (!scope) missing.push('scope')
    if (scope !== 'cart' && !row.applies_to?.trim()) missing.push('applies_to')
    if (scope === 'cart' && !row.min_cart_value?.trim()) missing.push('min_cart_value')
    if (!row.type) missing.push('type')
    if (row.value === undefined || row.value === '') missing.push('value')
    if (row.stackable === undefined || row.stackable === '') missing.push('stackable')

    if (missing.length > 0) {
      errors.push(`Row ${rowNum}: missing fields — ${missing.join(', ')}`)
      return
    }

    if (!['brand', 'platform', 'cart'].includes(scope)) {
      errors.push(`Row ${rowNum}: scope must be "brand", "platform" or "cart", got "${row.scope}"`)
      return
    }

    const type = row.type.trim().toLowerCase()
    if (type !== 'percentage' && type !== 'flat') {
      errors.push(`Row ${rowNum}: type must be "percentage" or "flat", got "${row.type}"`)
      return
    }

    const value = parseDecimal(row.value)
    if (!isValidDiscountValue(type, value)) {
      errors.push(`Row ${rowNum}: value must be positive and percentages cannot exceed 100, got "${row.value}"`)
      return
    }

    const minCartValue = parseDecimal(row.min_cart_value)
    if (scope !== 'cart' && row.min_cart_value?.trim()) {
      errors.push(`Row ${rowNum}: min_cart_value is supported only on cart rules`)
      return
    }
    if (scope === 'cart') {
      if (row.applies_to?.trim() && !/^(?:all|entire cart|\*)$/i.test(row.applies_to.trim())) {
        errors.push(`Row ${rowNum}: cart rules cannot target a specific brand or platform`)
        return
      }
      if (type !== 'percentage') {
        errors.push(`Row ${rowNum}: cart rules must use "percentage"`)
        return
      }
      if (!Number.isFinite(minCartValue) || minCartValue < 0) {
        errors.push(`Row ${rowNum}: min_cart_value must be a non-negative number`)
        return
      }
    }

    const stackableStr = row.stackable.trim().toLowerCase()
    if (!['true', '1', 'yes', 'false', '0', 'no'].includes(stackableStr)) {
      errors.push(`Row ${rowNum}: stackable must be true or false, got "${row.stackable}"`)
      return
    }
    const stackable = stackableStr === 'true' || stackableStr === '1' || stackableStr === 'yes'
    const ruleId = row.rule_id.trim()
    if (seenIds.has(ruleId)) {
      errors.push(`Row ${rowNum}: duplicate rule_id "${ruleId}". The first valid rule was kept.`)
      return
    }
    seenIds.add(ruleId)

    data.push({
      ruleId,
      scope,
      appliesTo: scope === 'cart' ? '' : row.applies_to.trim(),
      type,
      value,
      stackable,
      ...(scope === 'cart' && { minCartValue }),
    })
  })

  return { data, errors }
}

/**
 * Parses the raw text of cart.csv into an array of CartItem objects.
 * Returns { data, errors } where errors is an array of row-level issues.
 */
export function parseCartCSV(csvText) {
  const parsed = readCSV(csvText, 'cart')
  if (parsed.errors.length) return parsed
  const rows = parsed.data

  const data = []
  const errors = []

  rows.forEach((row, i) => {
    const rowNum = i + 2
    const missing = []

    if (!row.item_id?.trim()) missing.push('item_id')
    if (!row.product?.trim()) missing.push('product')
    if (!row.brand?.trim()) missing.push('brand')
    if (!row.platform?.trim()) missing.push('platform')
    if (row.base_price === undefined || row.base_price === '') missing.push('base_price')

    if (missing.length > 0) {
      errors.push(`Row ${rowNum}: missing fields — ${missing.join(', ')}`)
      return
    }

    const basePrice = Math.round(parseDecimal(row.base_price))
    if (!Number.isSafeInteger(basePrice) || basePrice <= 0) {
      errors.push(`Row ${rowNum}: base_price must round to a positive whole rupee amount, got "${row.base_price}"`)
      return
    }

    data.push({
      itemId: row.item_id.trim(),
      product: row.product.trim(),
      brand: row.brand.trim(),
      platform: row.platform.trim(),
      basePrice,
    })
  })

  return { data, errors }
}
