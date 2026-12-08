import { afterEach, expect, test, vi } from 'vitest'
import { askGemini } from './gemini'
import type { AdviceRelay } from './gemini'

const relay: AdviceRelay = {
  apiKey: 'AQ.owner-key-0123456789',
  endpoint: 'https://gemini.test/v1beta',
  models: ['lite', 'flash'],
  timeoutSeconds: 5,
  request: { contents: [] },
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const answer = { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: '{"options":[]}' }] } }] }
const overloaded = { error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand.' } }

afterEach(() => vi.unstubAllGlobals())

test('the prepared request goes to the first model with the owner key, and thoughts are left out of the answer', async () => {
  const fetch = vi.fn().mockResolvedValue(reply(200, answer))
  vi.stubGlobal('fetch', fetch)

  expect(await askGemini(relay)).toEqual({ text: '{"options":[]}' })
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('https://gemini.test/v1beta/models/lite:generateContent')
  expect(init.headers['x-goog-api-key']).toBe(relay.apiKey)
  expect(JSON.parse(init.body)).toEqual(relay.request)
})

test('a busy model hands over to the next one', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(reply(503, overloaded)).mockResolvedValueOnce(reply(200, answer))
  vi.stubGlobal('fetch', fetch)

  expect(await askGemini(relay)).toEqual({ text: '{"options":[]}' })
  expect(fetch.mock.calls.map((c) => c[0])).toEqual([
    'https://gemini.test/v1beta/models/lite:generateContent',
    'https://gemini.test/v1beta/models/flash:generateContent',
  ])
})

test('failures say why, a refused location is not retried, and a wrong key is flagged', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => reply(503, overloaded)))
  expect(await askGemini(relay)).toEqual({
    failure: 'lite: HTTP 503 UNAVAILABLE This model is currently experiencing high demand.; flash: HTTP 503 UNAVAILABLE This model is currently experiencing high demand.',
    rateLimited: false,
  })

  const location = vi.fn().mockResolvedValue(reply(400, { error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } }))
  vi.stubGlobal('fetch', location)
  expect(await askGemini(relay)).toEqual({ failure: 'lite: HTTP 400 FAILED_PRECONDITION User location is not supported for the API use.' })
  expect(location).toHaveBeenCalledTimes(1)

  vi.stubGlobal('fetch', vi.fn(async () => reply(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } })))
  expect(await askGemini(relay)).toEqual({ failure: 'lite: key rejected', keyRejected: true })

  vi.stubGlobal('fetch', vi.fn(async () => reply(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } })))
  expect((await askGemini(relay)).rateLimited).toBe(true)

  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  expect(await askGemini(relay)).toEqual({ failure: 'lite: network Failed to fetch' })
})
