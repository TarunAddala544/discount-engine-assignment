import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseCartCSV, parseRulesCSV } from '../src/engine/csvParser.js'

const sample = (name) => readFileSync(new URL('../sample-data/' + name, import.meta.url), 'utf8')

test('unsupported conditions cannot silently become broader discounts', () => {
  const result = parseRulesCSV(`rule_id,scope,applies_to,type,value,stackable,min_cart_value
A,brand,Acme,percentage,25,false,5000
B,cart,Flipkart,percentage,10,false,5000
C,cart,Entire cart,percentage,10,false,4000`)
  assert.equal(result.errors.length, 2)
  assert.deepEqual(result.data.map((rule) => rule.ruleId), ['C'])
})

test('duplicate rule IDs cannot apply twice and whitespace-only cart fields are missing', () => {
  const repeated = sample('rules.csv').trim().replaceAll('\r\n', '\n') + '\n RULE-03 ,platform,Flipkart,percentage,10,true'
  const rules = parseRulesCSV(repeated)
  assert.equal(rules.data.length, 3)
  assert.match(rules.errors[0], /duplicate rule_id/i)
  const invalid = parseCartCSV('item_id,product,brand,platform,base_price\nA,   ,  ,Noon,100')
  assert.deepEqual(invalid.data, [])
  assert.match(invalid.errors[0], /product, brand/)
})

test('a rules file in Cart Items gives one actionable error instead of one per rule', () => {
  for (const file of ['rules.csv', 'rules-with-cart.csv']) {
    const { data, errors } = parseCartCSV(sample(file))
    assert.deepEqual(data, [])
    assert.equal(errors.length, 1)
    assert.match(errors[0], /under Discount Rules.*cart\.csv or cart\.pdf/)
  }
})

test('a cart in Discount Rules directs the user to Cart Items', () => {
  const { data, errors } = parseRulesCSV(sample('cart.csv'))
  assert.deepEqual(data, [])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /under Cart Items/)
})

test('a missing column is reported once while missing cell values remain row errors', () => {
  const csv = 'Item ID,Product,Brand,Platform\nA,Sheet,Acme,Shop\nB,Table,Acme,Shop'
  assert.deepEqual(parseCartCSV(csv).errors, ['The cart CSV is missing columns: base_price.'])
  const partial = parseCartCSV('Item ID,Product,Brand,Platform,Base Price\nA,Sheet,,Shop,100\nB,Table,Acme,Shop,200')
  assert.equal(partial.data.length, 1)
  assert.match(partial.errors[0], /Row 2: missing fields.*brand/)
})
