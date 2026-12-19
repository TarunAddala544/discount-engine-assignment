import { MAX_RULE_LENGTH } from '../src/rules/ruleDraft.js'
import { parseWithGemini } from '../server/gemini.js'

const MAX_BYTES = 4096

async function readBody(req) {
  // Vercel supplies a parsed body. Local Vite passes a Node request stream.
  if (req.body !== undefined) return req.body
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BYTES) throw new Error('Request too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function createHandler(apiKey) {
  return async (req, res) => {
    function send(status, body) {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(body))
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(405, { error: 'Use POST.' })
    }
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      return send(415, { error: 'Expected JSON.' })
    }
    if (Number(req.headers['content-length']) > MAX_BYTES) {
      return send(413, { error: 'Rule request too large.' })
    }

    let text
    try {
      const body = await readBody(req)
      text = body?.text?.trim()
    } catch {
      return send(400, { error: 'Expected a JSON object with rule text.' })
    }
    if (!text || text.length > MAX_RULE_LENGTH) {
      return send(400, { error: `Describe one rule in 1–${MAX_RULE_LENGTH} characters.` })
    }
    if (!apiKey) return send(503, { error: 'Gemini is not configured. Set the API key on the server.' })

    try {
      const { status, data, error } = await parseWithGemini(text, apiKey)
      if (status === 429) res.setHeader('Retry-After', '60')
      return send(status, data ?? { error })
    } catch (err) {
      if (err.name === 'TimeoutError') return send(504, { error: 'The parser timed out. Please retry.' })
      // Never return provider response bodies, credentials or exception details.
      return send(502, { error: 'Could not get a valid rule. Please rephrase it or retry.' })
    }
  }
}

export default createHandler(process.env.GEMINI_API_KEY?.trim())
