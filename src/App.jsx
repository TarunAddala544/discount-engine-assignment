/**
 * App.jsx
 *
 * Top-level component. Manages state for rules, cart items, and results.
 * Wires together file upload → parse → engine → display.
 */

import { useMemo, useState } from 'react'
import FileUploader from './components/FileUploader.jsx'
import RuleInput from './components/RuleInput.jsx'
import DataTable from './components/DataTable.jsx'
import ErrorBanner from './components/ErrorBanner.jsx'
import { parseRulesCSV, parseCartCSV } from './engine/csvParser.js'
import { processCart, applyCartDiscounts } from './engine/discountEngine.js'

// ── Column definitions ───────────────────────────────────────────

const RULES_COLUMNS = [
  { key: 'ruleId',    label: 'Rule ID' },
  { key: 'scope',     label: 'Scope',      render: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
  {
    key: 'appliesTo', label: 'Applies To',
    render: (v, row) => row.scope === 'cart' ? `Carts of Rs.${row.minCartValue.toLocaleString('en-IN')} or more` : v,
  },
  { key: 'type',      label: 'Type',       render: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
  {
    key: 'value',
    label: 'Value',
    render: (v, row) => row.type === 'percentage' ? `${v}% off` : `Rs.${v} off`,
  },
  { key: 'stackable', label: 'Stackable',  render: (v) => (v ? 'Yes' : 'No') },
]

const CART_COLUMNS = [
  { key: 'itemId',    label: 'Item' },
  { key: 'product',   label: 'Product' },
  { key: 'brand',     label: 'Brand' },
  { key: 'platform',  label: 'Platform' },
  { key: 'basePrice', label: 'Base Price', render: (v) => `Rs.${v.toLocaleString('en-IN')}` },
]

const RESULTS_COLUMNS = [
  { key: 'itemId',    label: 'Item' },
  { key: 'product',   label: 'Product' },
  { key: 'basePrice', label: 'Base Price',  render: (v) => `Rs.${v.toLocaleString('en-IN')}` },
  { key: 'finalPrice',label: 'Final Price',
    render: (v, row) => (
      <span style={{ fontWeight: 700, color: row.totalDiscount > 0 ? '#1e5c2c' : '#131A48' }}>
        Rs.{v.toLocaleString('en-IN')}
      </span>
    ),
  },
  {
    key: 'totalDiscount',
    label: 'You Save',
    render: (v) =>
      v > 0 ? (
        <span style={{ color: '#1e5c2c', fontWeight: 600 }}>Rs.{v.toLocaleString('en-IN')}</span>
      ) : (
        <span style={{ color: '#888' }}>—</span>
      ),
  },
  {
    key: 'reasoning',
    label: 'Offer Applied',
    render: (v) => (
      <span style={{ color: v === 'No offers available' ? '#888' : '#131A48', fontStyle: v === 'No offers available' ? 'italic' : 'normal' }}>
        {v}
      </span>
    ),
  },
]

// ── Styles ───────────────────────────────────────────────────────

const S = {
  page:    { minHeight: '100vh', background: '#f7f7f9', fontFamily: 'Arial, sans-serif' },
  header:  { background: '#131A48', padding: '0.85rem 2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  logoTxt: { fontFamily: 'Georgia, serif', fontSize: 17, fontWeight: 700, color: '#fff', letterSpacing: '-0.02em' },
  logoSpan:{ color: '#FF5800' },
  headerSub: { fontSize: 11, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: '0.07em' },
  main:    { maxWidth: 960, margin: '0 auto', padding: '1.8rem 1.5rem' },
  section: { background: '#fff', border: '1px solid #CECECE', borderRadius: 6, padding: '1.2rem 1.4rem', marginBottom: '1.2rem' },
  sectionTitle: { fontFamily: 'Georgia, serif', fontWeight: 700, fontSize: 14, color: '#131A48', marginBottom: '0.7rem', paddingBottom: 6, borderBottom: '2px solid #FF5800', display: 'inline-block' },
  grid2:   { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' },
  btn:     {
    background: '#FF5800', color: '#fff', border: 'none', borderRadius: 4,
    padding: '0.65rem 2rem', fontSize: 13, fontWeight: 700, cursor: 'pointer',
    letterSpacing: '0.04em', textTransform: 'uppercase',
  },
  btnDisabled: {
    background: '#CECECE', color: '#fff', border: 'none', borderRadius: 4,
    padding: '0.65rem 2rem', fontSize: 13, fontWeight: 700, cursor: 'not-allowed',
    letterSpacing: '0.04em', textTransform: 'uppercase',
  },
  totalRow: {
    display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
    gap: '1rem', marginTop: '0.75rem', paddingTop: '0.75rem',
    borderTop: '2px solid #131A48',
  },
  totalLabel: { fontWeight: 700, fontSize: 14, color: '#131A48' },
  totalValue: { fontWeight: 700, fontSize: 16, color: '#131A48' },
  tag: (color, bg) => ({
    display: 'inline-block', fontSize: 10, fontWeight: 700, padding: '1px 6px',
    borderRadius: 20, background: bg, color, textTransform: 'uppercase', letterSpacing: '0.04em',
  }),
}

// ── Component ────────────────────────────────────────────────────

export default function App() {
  const [rules, setRules]           = useState([])
  const [rulesErrors, setRulesErr]  = useState([])
  const [rulesFileName, setRulesFileName] = useState('')
  const [rulesUpload, setRulesUpload] = useState(0)

  const [cartItems, setCartItems]   = useState([])
  const [cartErrors, setCartErrors] = useState([])
  const [cartFileName, setCartFileName]   = useState('')

  const [showResults, setShowResults] = useState(false)
  // A PDF may finish loading after the user has changed the active rules.
  const results = useMemo(() => {
    if (!showResults) return null
    const items = processCart(cartItems, rules)
    return { items, ...applyCartDiscounts(items, rules) }
  }, [showResults, cartItems, rules])

  // ── Handlers ──

  async function handleRulesLoad(file) {
    const { data, errors } = parseRulesCSV(await file.text())
    if (!data.length) {
      setRulesErr(errors.length ? errors : ['No discount rules found in the file.'])
      return
    }
    setRules(data)
    setRulesErr(errors)
    setRulesFileName(file.name)
    // Invalidate drafts, pending parser responses and confirmations for the old CSV.
    setRulesUpload((version) => version + 1)
    setShowResults(false)
  }

  async function handleCartLoad(file) {
    const isPdf = file.name.toLowerCase().endsWith('.pdf')
    let parsed
    if (isPdf) {
      const { parseCartPDF } = await import('./engine/pdfParser.js')
      parsed = await parseCartPDF(await file.arrayBuffer())
    } else {
      parsed = parseCartCSV(await file.text())
    }
    const { data, errors } = parsed
    if (!data.length) {
      setCartErrors(errors.length ? errors : ['No cart items found in the file.'])
      return
    }
    setCartErrors(errors)
    setCartItems(data)
    setCartFileName(file.name)
    setShowResults(isPdf)
  }

  function handleConfirm(rule) {
    const nextRules = [...rules, rule]
    setRules(nextRules)
    if (cartItems.length) setShowResults(true)
  }

  const canCalculate = rules.length > 0 && cartItems.length > 0

  // ── Render ──

  return (
    <div style={S.page}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.logoTxt}>O<span style={S.logoSpan}>pp</span>tra</div>
        <div style={S.headerSub}>Discount Engine</div>
      </div>

      <div style={S.main}>

        <div style={S.section}>
          <div style={S.sectionTitle}>Add a Discount Rule</div>
          <RuleInput key={rulesUpload} rules={rules} columns={RULES_COLUMNS} onConfirm={handleConfirm} />
        </div>

        {/* Upload row */}
        <div style={S.grid2}>
          {/* Rules upload */}
          <div style={S.section}>
            <div style={S.sectionTitle}>Discount Rules</div>
            <FileUploader
              label="Rules CSV"
              accept=".csv"
              description={rules.length ? 'Upload a CSV to replace active rules' : 'rules.csv or rules-with-cart.csv'}
              onFile={handleRulesLoad}
              onError={setRulesErr}
              hasData={Boolean(rulesFileName) && rules.length > 0}
              fileName={rulesFileName}
            />
            <ErrorBanner errors={rulesErrors} />
            {rules.length > 0 && (
              <div style={{ marginTop: '0.75rem' }}>
                <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>
                  {rules.length} rule{rules.length > 1 ? 's' : ''} loaded
                </div>
                <DataTable columns={RULES_COLUMNS} rows={rules} />
              </div>
            )}
          </div>

          {/* Cart upload */}
          <div style={S.section}>
            <div style={S.sectionTitle}>Cart Items</div>
            <FileUploader
              label="Cart CSV or PDF"
              accept=".csv,.pdf"
              description="cart.csv or cart.pdf"
              onFile={handleCartLoad}
              onError={setCartErrors}
              hasData={cartItems.length > 0}
              fileName={cartFileName}
            />
            <ErrorBanner errors={cartErrors} />
            {cartItems.length > 0 && (
              <div style={{ marginTop: '0.75rem' }}>
                <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>
                  {cartItems.length} item{cartItems.length > 1 ? 's' : ''} loaded
                </div>
                <DataTable columns={CART_COLUMNS} rows={cartItems} />
              </div>
            )}
          </div>
        </div>

        {/* Calculate button */}
        <div style={{ textAlign: 'center', marginBottom: '1.2rem' }}>
          <button
            style={canCalculate ? S.btn : S.btnDisabled}
            onClick={() => setShowResults(true)}
            disabled={!canCalculate}
          >
            Calculate Discounts
          </button>
          {!canCalculate && (
            <div style={{ fontSize: 11, color: '#888', marginTop: 6 }}>
              Add a rule or upload rules, then load a cart to calculate
            </div>
          )}
        </div>

        {/* Results */}
        {results && (
          <div style={S.section}>
            <div style={S.sectionTitle}>Cart Summary</div>
            <DataTable columns={RESULTS_COLUMNS} rows={results.items} />
            {results.appliedRules.length > 0 && (
              <>
                <div style={S.totalRow}>
                  <span>Subtotal after item discounts</span>
                  <span>Rs.{results.subtotal.toLocaleString('en-IN')}</span>
                </div>
                <div style={{ ...S.totalRow, borderTop: 'none', marginTop: 0, color: '#1e5c2c' }}>
                  <span><strong>Cart discount</strong> · {results.reasoning}</span>
                  <strong>−Rs.{results.cartDiscount.toLocaleString('en-IN')}</strong>
                </div>
              </>
            )}
            <div style={S.totalRow}>
              <span style={S.totalLabel}>Final payable total</span>
              <span style={S.totalValue}>Rs.{results.finalTotal.toLocaleString('en-IN')}</span>
            </div>
          </div>
        )}

      </div>
    </div>
  )
}
