import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseCartCSV, parseRulesCSV } from '../src/engine/csvParser.js'
import { applyCartDiscounts, processCart } from '../src/engine/discountEngine.js'

function sample(file, parse) {
  const text = readFileSync(new URL(`../sample-data/${file}`, import.meta.url), 'utf8')
  const { data, errors } = parse(text)
  assert.deepEqual(errors, [])
  return data
}

const items = sample('cart.csv', parseCartCSV)
const itemRules = sample('rules.csv', parseRulesCSV)
const results = processCart(items, itemRules)

function cartRule(ruleId, value, minCartValue, stackable = false) {
  return { ruleId, scope: 'cart', type: 'percentage', value, minCartValue, stackable }
}

test('original sample keeps all six item prices and has no cart offer', () => {
  assert.deepEqual(results.map((r) => r.finalPrice), [1104, 629, 509, 2499, 382, 809])
  assert.deepEqual(results[0].skippedRules, ['RULE-02'])
  assert.deepEqual(results[1].appliedRules, ['RULE-02', 'RULE-03'])
  assert.equal(results[3].reasoning, 'No offers available')
  assert.deepEqual(applyCartDiscounts(results, itemRules), {
    subtotal: 5932, cartDiscount: 0, finalTotal: 5932, appliedRules: [], reasoning: '',
  })
})

test('sample with a cart offer saves Rs.593 without changing the item results', () => {
  const rules = sample('rules-with-cart.csv', parseRulesCSV)
  const rows = processCart(items, rules)
  const summary = applyCartDiscounts(rows, rules)
  assert.deepEqual(rows, results)
  assert.equal(summary.subtotal, 5932)
  assert.equal(summary.cartDiscount, 593)
  assert.equal(summary.finalTotal, 5339)
  assert.deepEqual(summary.appliedRules, ['RULE-04'])
  assert.match(summary.reasoning, /10%.*4,000/)
})

test('assignment RULE-04 uses the Rs.4,000 minimum after item discounts', () => {
  const rules = sample('rules-with-cart.csv', parseRulesCSV)
  for (const [basePrice, subtotal, expected] of [[4149, 3999, 3999], [4150, 4000, 3600], [4151, 4001, 3601]]) {
    const rows = processCart([{ ...items[0], platform: 'Noon', basePrice }], rules)
    const summary = applyCartDiscounts(rows, rules)
    assert.equal(summary.subtotal, subtotal)
    assert.equal(summary.finalTotal, expected)
  }
})

test('decimal percentages at a half rupee round up for both items and cart', () => {
  const item = { ...items[0], basePrice: 250 }
  const rows = processCart([item], [{ ...itemRules[0], value: 64.6 }])
  assert.equal(rows[0].totalDiscount, 162)
  assert.equal(applyCartDiscounts([{ finalPrice: 250 }], [cartRule('half', 64.6, 0)]).cartDiscount, 162)
  assert.equal(applyCartDiscounts([{ finalPrice: 250 }], [cartRule('below', 64.599, 0)]).cartDiscount, 161)
})

test('stackable flat and percentage item rules use the outstanding balance in CSV order', () => {
  const item = { ...items[0], basePrice: 100 }
  const flat = { ...itemRules[1], stackable: true, value: 30 }
  const pct = { ...itemRules[0], stackable: true, value: 50 }
  assert.equal(processCart([item], [flat, pct])[0].finalPrice, 35)
  assert.equal(processCart([item], [pct, flat])[0].finalPrice, 20)
  const capped = processCart([item], [{ ...flat, value: 150 }, pct])[0]
  assert.equal(capped.reasoning, 'Brand offer: Rs.100 off')
  assert.deepEqual(capped.appliedRules, ['RULE-02'])
  assert.deepEqual(applyCartDiscounts([{ finalPrice: 1 }], [cartRule('tiny', 10, 0)]).appliedRules, [])
})

test('subtotal exactly at the minimum qualifies', () => {
  const summary = applyCartDiscounts(results, [cartRule('equal', 10, 5932)])
  assert.equal(summary.finalTotal, 5339)
})

test('one rupee below the minimum fails even though original prices total Rs.6,594', () => {
  const summary = applyCartDiscounts(results, [cartRule('above', 10, 5933)])
  assert.equal(summary.cartDiscount, 0)
  assert.equal(summary.finalTotal, 5932)
  assert.deepEqual(summary.appliedRules, [])
  assert.equal(summary.reasoning, '')
})

test('no eligible rule leaves the total alone, including stackable offers', () => {
  const rules = [cartRule('A', 10, 7000), cartRule('B', 15, 8000, true)]
  const summary = applyCartDiscounts(results, rules)
  assert.equal(summary.finalTotal, summary.subtotal)
  assert.deepEqual(summary.appliedRules, [])
})

test('pick the best single offer, break ties by input order, then stack on the balance', () => {
  const rules = [
    cartRule('stack-1', 10, 1000, true),
    cartRule('small', 5, 500),
    cartRule('best', 20, 1000),
    cartRule('tie', 20, 900),
    cartRule('stack-2', 5, 950, true),
    cartRule('ineligible', 90, 1001),
  ]
  const summary = applyCartDiscounts([{ finalPrice: 1000 }], rules)
  assert.deepEqual(summary.appliedRules, ['best', 'stack-1', 'stack-2'])
  // All thresholds use 1,000. The balances are 1,000 → 800 → 720 → 684.
  assert.equal(summary.cartDiscount, 316)
  assert.equal(summary.finalTotal, 684)
  assert.match(summary.reasoning, /20%.*10%.*5%/)
})

test('stackable-only offers round each saving, including half rupees, before subtracting', () => {
  const rules = [cartRule('A', 10, 0, true), cartRule('B', 50, 0, true)]
  // 105 - round(10.5) = 94, then 94 - 47 = 47.
  assert.equal(applyCartDiscounts([{ finalPrice: 105 }], rules).finalTotal, 47)
})

test('an oversized flat discount and stacked 100% discounts cannot make prices negative', () => {
  const flat = { ...itemRules[1], value: 2000 }
  const rows = processCart([items[0]], [flat])
  assert.equal(rows[0].finalPrice, 0)
  assert.equal(rows[0].totalDiscount, items[0].basePrice)
  const summary = applyCartDiscounts(results, [cartRule('A', 100, 0), cartRule('B', 100, 0, true)])
  assert.equal(summary.finalTotal, 0)
  assert.equal(summary.cartDiscount, summary.subtotal)
})

test('invalid rows report errors and leave valid rules available', () => {
  const { data, errors } = parseRulesCSV(`rule_id,scope,applies_to,type,value,stackable,min_cart_value
A,cart,,percentage,10,false,
B,cart,,percentage,10,false,-1
C,cart,,percentage,10,false,500abc
D,cart,,flat,10,false,500
E,cart,,percentage,101,false,500
F,brand,Acme,percentage,0,false,
G,platform,Shop,flat,-10,false,
H,cart,,percentage,10abc,false,500
I,cart,,percentage,Infinity,false,500
J,cart,,percentage,10,typo,500
K,cart,,percentage,12.5,true,0`)
  assert.equal(errors.length, 10)
  assert.deepEqual(data.map((r) => r.ruleId), ['K'])
  assert.equal(data[0].minCartValue, 0)
})

test('the engine ignores invalid discounts even when called without the CSV parser', () => {
  const invalid = [-1, 0, 101, NaN, Infinity].map((value) => cartRule('bad', value, 0))
  invalid.push(cartRule('missing', 10, undefined), cartRule('negative', 10, -1))
  assert.deepEqual(applyCartDiscounts(results, invalid).appliedRules, [])
  const rows = processCart([items[0]], [{ ...itemRules[0], value: 150 }])
  assert.equal(rows[0].finalPrice, items[0].basePrice)
})
