import { z } from 'zod'
import { isValidDiscountValue } from '../engine/discountEngine.js'

export const MAX_RULE_LENGTH = 600

// Keep this schema compatible with strict JSON output. Fields that don't
// apply are explicitly null. No provider-supplied ID or extra properties.
export const outputSchema = z.strictObject({
  status: z.enum(['rule', 'clarification']),
  clarification: z.string().nullable(),
  rule: z.strictObject({
    scope: z.enum(['brand', 'platform', 'cart']),
    appliesTo: z.string().nullable(),
    type: z.enum(['percentage', 'flat']),
    value: z.number(),
    stackable: z.boolean().nullable(),
    minCartValue: z.number().nullable(),
  }).nullable(),
})

function clarify(clarification) {
  return { status: 'clarification', clarification, rule: null }
}

// A valid JSON shape alone doesn't show that the user supplied the values.
// Verify the numbers against the source, keeping percentages separate from money.
function checkSource(rule, text) {
  let source = text.toLowerCase()
  if (rule.scope !== 'cart') {
    const target = rule.appliesTo.toLowerCase()
    const words = (s) => ' ' + s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' '
    const namedTarget = source.match(/\boff\s+(?:(?:for|on|from|all|the)\s+)*([^,]+?)\s+(?:brand|platform)\b/)?.[1]
    if (!source.includes(target) || !words(source).includes(words(target)) || !/[\p{L}\p{N}]/u.test(target) ||
        (namedTarget && words(namedTarget) !== words(target))) {
      return 'Please specify the exact brand or platform name.'
    }
    // Exclude digits in a name from the evidence for a price or threshold.
    source = source.replace(target, ' ')
    const platform = /\b(?:platform|marketplace)\b/.test(source) || ['flipkart', 'amazon india', 'noon'].includes(target)
    if ((platform && rule.scope !== 'platform') || (/\bbrand\b/.test(source) && rule.scope !== 'brand')) {
      return 'Does this offer apply to a brand or a platform?'
    }
  }

  const noStack = /\b(?:non[- ]?stackable|(?:not|never|cannot|can't|no)\s+(?:be\s+)?(?:stack|combin)\w*)\b/.test(source)
  const stack = /\b(?:stack(?:s|able|ing|ed)?|combin(?:able|ed|e)|on top of)\b/.test(source)
  if (Boolean(rule.stackable) !== (stack && !noStack)) {
    return 'Should this discount stack with other offers? Please state stackable or non-stackable.'
  }

  if (/[-−]\s*(?:rs\.?|inr|₹)?\s*\d/.test(source)) return 'Please use non-negative amounts.'
  const numbers = [...source.matchAll(/(\d+(?:,\d+)*(?:\.\d+)?)\s*(%|per\s*cent\b)?/g)]
  if (numbers.some(([, n]) => !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(n))) {
    return 'Please check the digit grouping or write amounts without commas.'
  }
  const hasNumber = (value, percent) => numbers.some(([, n, unit]) =>
    Number(n.replaceAll(',', '')) === value && Boolean(unit) === percent)
  if (numbers.length !== (rule.scope === 'cart' ? 2 : 1)) {
    return rule.scope === 'cart'
      ? 'Please give one percentage and one minimum cart subtotal in rupees.'
      : 'Please give one discount amount. Item rules cannot include an extra threshold.'
  }
  if (!hasNumber(rule.value, rule.type === 'percentage')) {
    return 'Please give the exact discount in digits with % or Rs.'
  }
  if (rule.type === 'flat' && !/₹|\b(?:rs|inr|rupees?)\b|\bflat\b/.test(source.replace(/(\D)(\d)/g, '$1 $2'))) {
    return 'Is the discount a percentage or a flat amount in rupees?'
  }
  if (rule.scope === 'cart') {
    const minimum = /\b(?:minimum|min|above|over|more than|at least|exceeds?|spend|from|or more)\b|[>≥]|\d\s*\+/.test(source)
    const unsupported = /\b(?:under|below|less than|at most|up to|maximum)\b|\d\s*(?:st|nd|rd|th|items?|units?|products?)\b/.test(source)
    if (!minimum || unsupported || !hasNumber(rule.minCartValue, false) ||
        !/\b(?:carts?|orders?|subtotal|spend|purchases?)\b/.test(source)) {
      return 'What minimum cart subtotal in rupees should qualify?'
    }
  }
}

// Run on the server before responding and again before showing a preview.
export function validateOutput(data, text) {
  const result = outputSchema.parse(data)
  const { status, rule, clarification } = result
  if (status === 'clarification') {
    if (rule !== null || !clarification?.trim() || clarification.length > 300) {
      throw new Error('Invalid clarification')
    }
    return clarify(clarification.trim())
  }
  if (!rule || clarification !== null) throw new Error('Invalid rule response')
  if (!isValidDiscountValue(rule.type, rule.value)) {
    return clarify('Enter a positive discount. A percentage cannot exceed 100%.')
  }
  if (rule.scope === 'cart') {
    if (rule.type !== 'percentage' || rule.appliesTo !== null) {
      return clarify('Please specify a percentage discount for the entire cart.')
    }
    if (rule.minCartValue === null || rule.minCartValue < 0) {
      return clarify('What minimum cart subtotal in rupees should qualify?')
    }
  } else {
    if (!rule.appliesTo?.trim() || rule.appliesTo.length > 120) {
      return clarify('Which brand or platform should receive this offer?')
    }
    if (rule.minCartValue !== null) {
      return clarify('Only whole-cart offers support a minimum subtotal. Which scope do you want?')
    }
    rule.appliesTo = rule.appliesTo.trim()
  }
  const question = checkSource(rule, text)
  return question ? clarify(question) : result
}

// The assignment treats omitted stacking as "No". Show this default for review.
export function toDiscountRule(draft, rules) {
  let id = rules.length + 1
  const used = new Set(rules.map((r) => r.ruleId))
  while (used.has('NL-' + id)) id++
  return {
    ruleId: 'NL-' + id,
    scope: draft.scope,
    appliesTo: draft.appliesTo ?? '',
    type: draft.type,
    value: draft.value,
    stackable: draft.stackable ?? false,
    ...(draft.scope === 'cart' && { minCartValue: draft.minCartValue }),
  }
}
