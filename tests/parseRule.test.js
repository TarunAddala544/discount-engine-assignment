import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../api/parse-rule.js'
import { toDiscountRule, validateOutput } from '../src/rules/ruleDraft.js'
import { applyCartDiscounts, processCart } from '../src/engine/discountEngine.js'

const brand = { scope: 'brand', appliesTo: 'Natura Casa', type: 'percentage', value: 20, stackable: true, minCartValue: null }
const platform = { scope: 'platform', appliesTo: 'Flipkart', type: 'flat', value: 100, stackable: null, minCartValue: null }
const cart = { scope: 'cart', appliesTo: null, type: 'percentage', value: 10, stackable: null, minCartValue: 5000 }
const offer = (rule) => ({ status: 'rule', clarification: null, rule })
const brandText = '20% off for Natura Casa brand, stackable with other offers'
const platformText = 'Rs.100 flat discount on all Flipkart items'
const cartText = '10% off if cart value is more than Rs.5,000'

function completion(text, finishReason = 'STOP') {
  return Response.json({ candidates: [{ finishReason, content: { parts: [{ text }] } }] })
}

// Exercise the handler, outbound request and both validation passes. Only
// the provider is mocked. Tests never load an environment file or spend tokens.
async function request(text, key = 'unit-test-key') {
  const req = { method: 'POST', headers: { 'content-type': 'application/json' }, body: { text } }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(body) { this.body = JSON.parse(body) },
  }
  await createHandler(key)(req, res)
  return res
}

function mockModel(t, output) {
  return t.mock.method(globalThis, 'fetch', async () => completion(JSON.stringify(output)))
}

for (const [text, draft, expected] of [
  [brandText, brand, { scope: 'brand', appliesTo: 'Natura Casa', type: 'percentage', value: 20, stackable: true }],
  [platformText, platform, { scope: 'platform', appliesTo: 'Flipkart', type: 'flat', value: 100, stackable: false }],
  [cartText, cart, { scope: 'cart', appliesTo: '', type: 'percentage', value: 10, stackable: false, minCartValue: 5000 }],
]) {
  test(text, async (t) => {
    const provider = mockModel(t, offer(draft))
    const res = await request(text)
    assert.equal(res.statusCode, 200)
    const [url, options] = provider.mock.calls[0].arguments
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    assert.equal(options.headers['x-goog-api-key'], 'unit-test-key')
    assert.ok(!options.body.includes('unit-test-key'))
    const body = JSON.parse(options.body)
    assert.equal(body.generationConfig.responseMimeType, 'application/json')
    assert.equal(body.generationConfig.responseJsonSchema.additionalProperties, false)
    assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text }] }])
    const result = validateOutput(res.body, text)
    assert.equal(result.status, 'rule')
    const active = [{ ruleId: 'NL-2' }]
    const rule = toDiscountRule(result.rule, active)
    assert.deepEqual(rule, { ruleId: 'NL-3', ...expected })
    assert.deepEqual(active, [{ ruleId: 'NL-2' }])
    const items = [{ brand: 'Natura Casa', platform: 'Flipkart', basePrice: 5000 }]
    const rows = processCart(items, [rule])
    assert.equal(applyCartDiscounts(rows, [rule]).finalTotal, { brand: 4000, platform: 4900, cart: 4500 }[draft.scope])
  })
}

test('Give a discount for big orders', async (t) => {
  mockModel(t, { status: 'clarification', rule: null, clarification: 'What percentage and minimum subtotal should apply?' })
  const { body } = await request('Give a discount for big orders')
  assert.equal(body.status, 'clarification')
  assert.match(body.clarification, /percentage and minimum/)
  assert.equal(body.rule, null)
})

test('rejects invented scope, stacking, partial names and unsupported numeric conditions', () => {
  for (const [text, draft] of [
    ['20% off for Natura Casa brand', brand],
    ['20% off for Natura Casa brand, not stackable', brand],
    [brandText, { ...brand, stackable: null }],
    [brandText, { ...brand, appliesTo: 'atur' }],
    [brandText, { ...brand, appliesTo: 'Natura' }],
    [brandText, { ...brand, scope: 'platform' }],
    [platformText, { ...platform, scope: 'brand' }],
    ['20% off Natura Casa for orders above Rs.5000', { ...brand, stackable: false }],
    ['10% off if the cart contains 3 items', { ...cart, minCartValue: 3 }],
    ['10% off the cart on the 15th', { ...cart, minCartValue: 15 }],
    ['10% off orders under Rs.5000', cart],
    ['10% off if cart value exceeds -Rs.5,000', cart],
    ['10% off if cart value exceeds Rs.5,00,0', cart],
    ['-Rs.100 off Flipkart', platform],
  ]) {
    assert.equal(validateOutput(offer(draft), text).status, 'clarification', text)
  }
  assert.equal(validateOutput(offer({ ...brand, stackable: false }), '20% off Natura Casa brand, non-stackable').status, 'rule')
  assert.equal(validateOutput(offer(cart), '10% off carts of ₹5,000 or more').status, 'rule')
})

test('rejects fabricated amounts, missing details and invalid discount combinations', async (t) => {
  let draft
  t.mock.method(globalThis, 'fetch', async () => completion(JSON.stringify(offer(draft))))
  for (const [text, data] of [
    [brandText, { ...brand, value: -20 }],
    [brandText, { ...brand, value: 0 }],
    [brandText, { ...brand, value: 101 }],
    [brandText, { ...brand, appliesTo: '  ' }],
    [brandText, { ...brand, appliesTo: 'Unknown' }],
    [brandText, { ...brand, minCartValue: 10 }],
    [cartText, { ...cart, type: 'flat' }],
    [cartText, { ...cart, minCartValue: -1 }],
    [cartText, { ...cart, minCartValue: null }],
    [cartText, { ...cart, minCartValue: 6000 }],
    ['Give a discount for big orders', cart],
    ['10% off the cart', cart],
    ['20% off a brand', brand],
    ['100 off Flipkart', platform],
    ['-20% off Natura Casa', brand],
  ]) {
    draft = data
    const res = await request(text)
    assert.equal(res.body.status, 'clarification', JSON.stringify(data))
    assert.equal(res.body.rule, null)
  }
})

test('malformed or contradictory model responses cannot create a draft', async (t) => {
  let reply
  t.mock.method(globalThis, 'fetch', async () => reply)
  for (const value of [
    null, [], {}, { ...offer(brand), clarification: 'Which brand?' },
    { status: 'clarification', rule: null, clarification: ' ' },
    offer({ ...brand, ruleId: 'injected' }), offer({ ...brand, scope: 'product' }),
    offer({ ...brand, value: '20' }), offer({ ...brand, stackable: 'yes' }),
    offer({ ...brand, appliesTo: undefined }), offer({ ...cart, minCartValue: undefined }),
  ]) {
    reply = completion(JSON.stringify(value))
    assert.equal((await request(brandText)).statusCode, 502)
  }
  for (reply of [new Response('not json'), Response.json({ candidates: [] }), completion('{'),
    completion(JSON.stringify(offer(brand)), 'MAX_TOKENS'), completion('', 'SAFETY'),
    Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{}] } }] }),
    Response.json({ promptFeedback: { blockReason: 'SAFETY' } })]) {
    assert.equal((await request(brandText)).statusCode, 502)
  }
})

test('invalid requests and missing keys never contact the provider', async (t) => {
  const provider = mockModel(t, offer(brand))
  for (const input of ['', '   ', 12, 'x'.repeat(601)]) {
    assert.equal((await request(input)).statusCode, 400)
  }
  assert.equal((await request(brandText, '')).statusCode, 503)
  assert.equal(provider.mock.callCount(), 0)
})

test('handles rate limits, provider failures, timeouts and network errors without leaking details', async (t) => {
  let failure
  t.mock.method(globalThis, 'fetch', async () => {
    if (failure instanceof Error) throw failure
    return new Response('private provider details', { status: failure })
  })
  for (const [cause, code] of [[429, 429], [401, 502], [503, 502], [new Error('private'), 502],
    [new DOMException('private', 'TimeoutError'), 504]]) {
    failure = cause
    const res = await request(brandText)
    assert.equal(res.statusCode, code)
    if (code === 429) assert.equal(res.headers['Retry-After'], '60')
    assert.doesNotMatch(JSON.stringify(res.body), /private|unit-test-key/)
  }
})
