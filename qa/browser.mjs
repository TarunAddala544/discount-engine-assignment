// Run against the production build with npm run test:browser.
import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

test('cart replacement, confirmations, discard and failed imports in Chrome', async (t) => {
  const server = await preview({ preview: { host: '127.0.0.1' }, logLevel: 'error' })
  t.after(() => server.close())
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const rule = { scope: 'cart', appliesTo: null, type: 'percentage', value: 10, minCartValue: 5000, stackable: null }
  const requests = []
  await page.route('**/api/parse-rule', async (route) => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ json: { status: 'rule', clarification: null, rule } })
  })
  await page.goto(server.resolvedUrls.local[0])
  const rules = page.locator('input[accept=".csv"]')
  const cart = page.locator('input[accept=".csv,.pdf"]')
  const show = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const sentence = '10% off if cart value is more than Rs.5,000'
  const draft = async () => {
    await page.getByRole('textbox').fill(sentence)
    await click('Parse Rule')
    await show('Confirm & Add Rule')
  }

  await rules.setInputFiles('sample-data/rules.csv')
  await show('3 rules loaded')
  await cart.setInputFiles('sample-data/cart.csv')
  await click('Calculate Discounts')
  await show('Rs.5,932')
  await draft()
  await show('3 rules loaded')
  await click('Discard')
  await show('3 rules loaded')
  await show('Rs.5,932')
  assert.equal(await page.getByText('Cart discount').count(), 0)
  await draft()
  await click('Confirm & Add Rule')
  await show('4 rules loaded')
  await show('Rs.5,339')

  await cart.setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('bad') })
  await show('This file is not a PDF. Choose a text-based PDF or CSV.')
  await show('cart.csv')
  await show('Rs.5,339')
  await cart.setInputFiles('sample-data/cart.pdf')
  await show('cart.pdf')
  await show('Rs.5,339')
  assert.equal(await page.getByText('1 issue found').count(), 0)
  assert.deepEqual(requests, [{ text: sentence }, { text: sentence }])

  await rules.setInputFiles('sample-data/rules.csv')
  await show('3 rules loaded')
  assert.equal(await page.getByText('Final payable total').count(), 0)
  const staleMessages = await page.getByText(/Added NL-/).count()
  await draft()
  await rules.setInputFiles('sample-data/rules-with-cart.csv')
  await show('rules-with-cart.csv')
  assert.equal(await page.getByText('Confirm & Add Rule').count(), 0, 'a stale draft cannot be added to the new rules')
  assert.equal(staleMessages, 0, 'replacing rules clears the old success message')
  await click('Calculate Discounts')
  await show('Rs.5,339')
  assert.deepEqual(errors, [])
})
