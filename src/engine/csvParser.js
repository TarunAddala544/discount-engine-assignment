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

/**
 * Parses the raw text of rules.csv into an array of DiscountRule objects.
 * Returns { data, errors } where errors is an array of row-level issues.
 */
export function parseRulesCSV(csvText) {
  const { data: rows, errors: parseErrors } = Papa.parse(csvText.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
  })

  if (parseErrors.length > 0) {
    return { data: [], errors: parseErrors.map((e) => e.message) }
  }

  const data = []
  const errors = []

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
    if (scope === 'cart') {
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

    data.push({
      ruleId: row.rule_id.trim(),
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
  const { data: rows, errors: parseErrors } = Papa.parse(csvText.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
  })

  if (parseErrors.length > 0) {
    return { data: [], errors: parseErrors.map((e) => e.message) }
  }

  const data = []
  const errors = []

  rows.forEach((row, i) => {
    const rowNum = i + 2
    const missing = []

    if (!row.item_id) missing.push('item_id')
    if (!row.product) missing.push('product')
    if (!row.brand) missing.push('brand')
    if (!row.platform) missing.push('platform')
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
