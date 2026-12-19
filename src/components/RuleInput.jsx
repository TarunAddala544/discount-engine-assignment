import { useState } from 'react'
import { MAX_RULE_LENGTH, toDiscountRule, validateOutput } from '../rules/ruleDraft.js'
import DataTable from './DataTable.jsx'

export default function RuleInput({ rules, columns, onConfirm }) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [draft, setDraft] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const preview = draft && toDiscountRule(draft, rules)

  async function parseRule(event) {
    event.preventDefault()
    if (!text.trim() || pending || draft) return
    setPending(true)
    setMessage('')
    setError('')
    try {
      const response = await fetch('/api/parse-rule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      if (response.status === 429) {
        setError('Too many requests. Wait a minute before trying again.')
        return
      }
      const body = await response.json()
      if (!response.ok) {
        setError(typeof body?.error === 'string' ? body.error : 'Parsing failed. Please try again.')
        return
      }
      const result = validateOutput(body, text.trim())
      if (result.status === 'clarification') {
        setMessage('Please clarify. ' + result.clarification)
      } else {
        setDraft(result.rule)
      }
    } catch (err) {
      setError(err.name === 'TimeoutError'
        ? 'The request timed out. Try again.'
        : 'Could not read a valid response. Check the connection or rephrase your rule.')
    } finally {
      setPending(false)
    }
  }

  function finish(confirmed) {
    if (confirmed) {
      onConfirm(preview)
      setText('')
    }
    setDraft(null)
    setMessage(confirmed ? `Added ${preview.ruleId} to the active rules.` : 'Draft discarded. Your rules are unchanged.')
  }

  return (
    <form className="rule-input" onSubmit={parseRule}>
      <label htmlFor="rule-text">Describe one discount offer</label>
      <div className="rule-actions">
        <textarea
          id="rule-text" rows={2} value={text} maxLength={MAX_RULE_LENGTH}
          placeholder="20% off for Natura Casa brand, stackable with other offers"
          readOnly={pending || Boolean(draft)}
          onChange={(event) => {
            setText(event.target.value)
            setMessage('')
            setError('')
          }}
        />
        {!draft && (
          <button type="submit" disabled={pending || !text.trim()}>
            {pending ? 'Parsing…' : 'Parse Rule'}
          </button>
        )}
      </div>
      <small>Only this text is sent to Google Gemini. Leave out personal details.</small>
      <div role="status">{message}</div>
      {error && <div role="alert">{error}</div>}
      {preview && (
        <div className="rule-preview">
          <strong>Review the offer before adding it</strong>
          <DataTable columns={columns} rows={[preview]} />
          {draft.stackable === null && <small>Stacking was unspecified, so the default is No.</small>}
          <div className="rule-actions">
            <button type="button" onClick={() => finish(true)}>Confirm &amp; Add Rule</button>
            <button type="button" className="discard" onClick={() => finish(false)}>Discard</button>
          </div>
        </div>
      )}
    </form>
  )
}
