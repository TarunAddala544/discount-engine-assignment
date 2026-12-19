/**
 * discountEngine.js
 *
 * Pure discount calculation logic. No UI, no side effects.
 * All functions take plain objects and return plain objects.
 *
 * Data shapes:
 *
 * DiscountRule {
 *   ruleId:    string       — e.g. "RULE-01"
 *   scope:     "brand" | "platform" | "cart"
 *   appliesTo: string       — brand or platform name, unused for cart rules
 *   type:      "percentage" | "flat" (cart rules are percentage only)
 *   value:     number       — percentage (15 = 15%), flat in rupees
 *   stackable: boolean
 *   minCartValue: number    — required only for cart rules
 * }
 *
 * CartItem {
 *   itemId:    string       — e.g. "ITEM-01"
 *   product:   string
 *   brand:     string
 *   platform:  string
 *   basePrice: number       — in rupees
 * }
 *
 * DiscountResult {
 *   itemId:        string
 *   product:       string
 *   brand:         string
 *   platform:      string
 *   basePrice:     number
 *   finalPrice:    number
 *   totalDiscount: number
 *   appliedRules:  string[]
 *   skippedRules:  string[]
 *   reasoning:     string   — customer-readable explanation
 * }
 */

/**
 * Returns true if the rule applies to this cart item.
 */
export function ruleMatchesItem(item, rule) {
  if (typeof rule.appliesTo !== 'string' || !rule.appliesTo.trim()) return false
  const normalise = (s) => s.trim().toLowerCase()
  if (rule.scope === 'brand') {
    return normalise(item.brand) === normalise(rule.appliesTo)
  }
  if (rule.scope === 'platform') {
    return normalise(item.platform) === normalise(rule.appliesTo)
  }
  return false
}

export function isValidDiscountValue(type, value) {
  return Number.isFinite(value) && value > 0 &&
    (type === 'flat' || (type === 'percentage' && value <= 100))
}

/**
 * Calculates the rupee discount a rule gives on a given price.
 * Uses the provided price, not the original base price — important for stacking.
 */
export function calculateDiscountAmount(price, rule) {
  if (!isValidDiscountValue(rule.type, rule.value) || price <= 0) return 0
  if (rule.type === 'percentage') {
    // For example, 64.6% of 250 can evaluate to 161.49999999999997.
    // Compensate for floating-point error without rounding to whole paise first.
    const saving = price * rule.value / 100
    const tolerance = Math.min(1e-9, Number.EPSILON * saving)
    return Math.min(price, Math.round(saving + tolerance))
  }
  return Math.min(price, rule.value)
}

/**
 * Builds the customer-facing reasoning string for an applied rule.
 */
function ruleToReasoning(rule) {
  const scopeLabel = rule.scope === 'brand' ? 'Brand' : 'Platform'
  if (rule.type === 'percentage') {
    return `${scopeLabel} offer: ${rule.value}% off`
  }
  if (rule.type === 'flat') {
    return `${scopeLabel} offer: Rs.${rule.value} off`
  }
  return `${scopeLabel} offer applied`
}

// Both levels pick the largest saving first (input order breaks ties),
// then apply stackable rules in input order to the remaining balance.
function applyMatchingRules(startPrice, matchingRules) {
  const valid = matchingRules.filter((r) =>
    typeof r.stackable === 'boolean' && isValidDiscountValue(r.type, r.value)
  )
  const [winner, ...skipped] = valid.filter((r) => !r.stackable).sort(
    (a, b) => calculateDiscountAmount(startPrice, b) - calculateDiscountAmount(startPrice, a)
  )
  const selected = valid.filter((r) => r.stackable)
  if (winner) selected.unshift(winner)

  const applied = []
  let price = startPrice
  for (const rule of selected) {
    const amount = calculateDiscountAmount(price, rule)
    if (amount === 0) continue
    price -= amount
    // A flat offer can exceed the remaining balance. Explain the actual saving.
    applied.push(rule.type === 'flat' ? { ...rule, value: amount } : rule)
  }
  const finalPrice = Math.round(price)
  return { finalPrice, applied: finalPrice === startPrice ? [] : applied, skipped }
}

export function applyDiscounts(item, rules) {
  const matchingRules = rules.filter((r) => ruleMatchesItem(item, r))
  const { finalPrice, applied, skipped } = applyMatchingRules(item.basePrice, matchingRules)

  return {
    itemId: item.itemId,
    product: item.product,
    brand: item.brand,
    platform: item.platform,
    basePrice: item.basePrice,
    finalPrice,
    totalDiscount: item.basePrice - finalPrice,
    appliedRules: applied.map((r) => r.ruleId),
    skippedRules: skipped.map((r) => r.ruleId),
    reasoning: applied.map(ruleToReasoning).join(' + ') || 'No offers available',
  }
}

/**
 * Runs applyDiscounts across every item in the cart.
 * Returns an array of DiscountResult objects.
 */
export function processCart(cartItems, rules) {
  return cartItems.map((item) => applyDiscounts(item, rules))
}

/**
 * Sums the final prices across all results.
 */
export function cartTotal(results) {
  return results.reduce((sum, r) => sum + r.finalPrice, 0)
}

// Check every threshold once, before any cart offer reduces the subtotal.
export function applyCartDiscounts(results, rules) {
  const subtotal = cartTotal(results)
  const eligible = rules.filter((r) =>
    r.scope === 'cart' && r.type === 'percentage' &&
    Number.isFinite(r.minCartValue) && r.minCartValue >= 0 && subtotal >= r.minCartValue
  )
  const { finalPrice, applied } = applyMatchingRules(subtotal, eligible)
  const reasoning = applied.map((rule, index) => {
    const amount = index === 0 ? 'the subtotal' : 'the remaining balance'
    const minimum = rule.minCartValue.toLocaleString('en-IN')
    return `${rule.value}% off ${amount} (minimum subtotal Rs.${minimum})`
  }).join(', then ')

  return {
    subtotal,
    cartDiscount: subtotal - finalPrice,
    finalTotal: finalPrice,
    appliedRules: applied.map((r) => r.ruleId),
    reasoning,
  }
}
