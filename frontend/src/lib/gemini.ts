/**
 * Asks Gemini from the owner's browser. Google refuses calls from the app's server location ("User location is not
 * supported"), but answers the owner where they are. The server prepares the request and checks whatever comes back.
 */

export interface AdviceRelay {
  /** The owner's own key, sent only to them. */
  apiKey: string
  endpoint: string
  /** Tried in order: the next one only when the previous is overloaded, slow, out of calls or gone. */
  models: string[]
  timeoutSeconds: number
  request: unknown
}

/** What goes back to the server: Gemini's answer text, or why there is none. */
export interface BrowserAiAnswer {
  text?: string
  failure?: string
  rateLimited?: boolean
  keyRejected?: boolean
}

const BUSY = new Set([404, 429, 500, 503, 504])

async function googleError(response: Response): Promise<{ text: string; keyInvalid: boolean }> {
  const raw = await response.text().catch(() => '')
  try {
    const error = (JSON.parse(raw) as { error?: { status?: string; message?: string } }).error
    const text = `${error?.status ?? ''} ${error?.message ?? ''}`.trim()
    return { text: text.length > 160 ? `${text.slice(0, 160)}…` : text, keyInvalid: raw.includes('API_KEY_INVALID') || /API key not valid/i.test(raw) }
  } catch {
    return { text: '', keyInvalid: false }
  }
}

function answerText(body: unknown): string {
  const parts = (body as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] })?.candidates?.[0]?.content?.parts ?? []
  return parts.filter((p) => p.thought !== true).map((p) => p.text ?? '').join('')
}

export async function askGemini(relay: AdviceRelay, signal?: AbortSignal): Promise<BrowserAiAnswer> {
  const failures: string[] = []
  let allRateLimited = true
  for (const model of relay.models) {
    const timeout = AbortSignal.timeout(relay.timeoutSeconds * 1000)
    const both = signal ? AbortSignal.any([signal, timeout]) : timeout
    let response: Response
    try {
      response = await fetch(`${relay.endpoint}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': relay.apiKey },
        body: JSON.stringify(relay.request),
        signal: both,
      })
    } catch (e) {
      if (signal?.aborted) throw e
      if (timeout.aborted) {
        failures.push(`${model}: timeout`)
        allRateLimited = false
        continue
      }
      return { failure: [...failures, `${model}: network ${e instanceof Error ? e.message : String(e)}`].join('; ') }
    }

    if (response.ok) {
      const text = answerText(await response.json().catch(() => null))
      if (text.trim()) return { text }
      return { failure: [...failures, `${model}: empty answer`].join('; ') }
    }
    const error = await googleError(response)
    if (response.status === 401 || response.status === 403 || (response.status === 400 && error.keyInvalid))
      return { failure: `${model}: key rejected`, keyRejected: true }
    failures.push(`${model}: HTTP ${response.status} ${error.text}`.trim())
    if (!BUSY.has(response.status)) return { failure: failures.join('; ') }
    if (response.status !== 429) allRateLimited = false
  }
  return { failure: failures.join('; ') || 'no model to ask', rateLimited: failures.length > 0 && allRateLimited }
}
