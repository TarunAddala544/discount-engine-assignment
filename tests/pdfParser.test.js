import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCartPages, parseCartPDF } from '../src/engine/pdfParser.js'
import { parseCartCSV, parseRulesCSV } from '../src/engine/csvParser.js'
import { applyCartDiscounts, processCart } from '../src/engine/discountEngine.js'

const sample = (name) => readFileSync(new URL('../sample-data/' + name, import.meta.url))
const fragment = (str, x, y, width = str.length * 5) => ({ str, transform: [10, 0, 0, 10, x, y], width })
const fields = (values, y) => values.map((str, i) => fragment(str, [30, 190, 320, 460][i], y))
const header = fields(['Product', 'Brand', 'Platform', 'Base Price'], 600)
const row = (price = '₹1,299', y = 555) => fields(['Cushion Cover', 'Natura Casa', 'Amazon India', price], y)

test('a missing cell in a product named Total Care is not silently skipped as a footer', () => {
  const bad = fields(['Total Care', '', 'Flipkart', '250'], 510)
  const result = parseCartPages([[...header, ...row(), ...bad]])
  assert.deepEqual(result.data, [])
  assert.match(result.errors[0], /row 2.*Brand/)
  const total = fields(['Grand Total', '', '', '1,299'], 510)
  assert.equal(parseCartPages([[...header, ...row(), ...total]]).data.length, 1)
})

test('two-page PDF matches the original cart CSV and both discount totals', async () => {
  const result = await parseCartPDF(sample('cart.pdf'))
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.data, parseCartCSV(sample('cart.csv').toString()).data)
  assert.equal(new Set(result.data.map((item) => item.itemId)).size, 6)
  const rules = parseRulesCSV(sample('rules-with-cart.csv').toString()).data
  const summary = applyCartDiscounts(processCart(result.data, rules), rules)
  assert.equal(summary.subtotal, 5932)
  assert.equal(summary.finalTotal, 5339)
})

test('out-of-order fragments, split headers, small baseline offsets and multi-word cells', () => {
  const page = [
    fragment('Order #ABC  |  Date: 12 May 2025', 30, 680),
    ...header.slice(0, 3), fragment('Base', 460, 600), fragment('Price', 490, 600),
    fragment('Sheet Set', 50, 549), fragment('Bed ', 30, 550),
    fragment('Casa', 231, 550), fragment('Natura', 190, 551),
    fragment('Amazon', 320, 550), fragment('India', 365, 549),
    fragment('Rs.', 452, 550), fragment('1,299.50', 477, 550),
    fragment('Page 1 of 1', 460, 10),
  ]
  const result = parseCartPages([page.reverse()])
  assert.deepEqual(result.data, [{
    itemId: 'ITEM-01', product: 'Bed Sheet Set', brand: 'Natura Casa',
    platform: 'Amazon India', basePrice: 1300,
  }])
})

test('a continuation page can reuse the same columns, including a zero price', () => {
  const result = parseCartPages([
    [...header, ...row('INR 1,23,456.49')],
    [fragment('Order #42', 30, 700), ...row('Rs. 0'), ...row('2,345,678', 530)],
  ])
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.data.map((r) => r.basePrice), [123456, 0, 2345678])
  assert.deepEqual(result.data.map((r) => r.itemId), ['ITEM-01', 'ITEM-02', 'ITEM-03'])
})

test('a malformed row on a later page rejects the full replacement and identifies each missing column', () => {
  for (const [index, name] of ['Product', 'Brand', 'Platform', 'Base Price'].entries()) {
    const bad = row('600', 515).filter((_, i) => i !== index)
    const result = parseCartPages([[...header, ...row()], [...header, ...row(), ...bad]])
    assert.deepEqual(result.data, [])
    assert.match(result.errors[0], new RegExp('Page 2, row 2.*' + name))
  }
})

test('negative, non-finite, malformed, and partially numeric prices are rejected', () => {
  for (const price of ['-5', '₹-1', 'NaN', 'Infinity', '9'.repeat(400), 'Rs. 5abc', '12,34', '100 200']) {
    const result = parseCartPages([[...header, ...row(price)]])
    assert.deepEqual(result.data, [])
    assert.match(result.errors[0], /invalid Base Price/)
  }
})

test('empty files, scanned pages, unsupported formats and empty tables give specific guidance', async () => {
  assert.match((await parseCartPDF(new ArrayBuffer(0))).errors[0], /empty/)
  assert.match((await parseCartPDF(new TextEncoder().encode('spreadsheet'))).errors[0], /not a PDF/)
  assert.match(parseCartPages([[]]).errors[0], /scanned/)
  assert.match(parseCartPages([[fragment('Invoice', 20, 600)]]).errors[0], /Product, Brand, Platform/)
  assert.match(parseCartPages([header]).errors[0], /no cart items/)
  assert.deepEqual(parseCartPages([[...header, ...row()], []]).data, [])
})
