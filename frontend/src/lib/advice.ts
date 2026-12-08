import { request } from './api'
import { newId } from './id'
import type { Adjustment } from './shop'
import type { IsoDate, Money } from './types'

/** Numbers computed by the forecast engine for the real schedule or for one option. */
export interface AdviceOutcome {
  lowestBalance: Money
  lowestBalanceDate: IsoDate
  firstShortageDate: IsoDate | null
  maxShortage: Money
}

export interface AdviceOption {
  title: string
  reason: string
  adjustments: Adjustment[]
  outcome: AdviceOutcome
  resolvesShortage: boolean
}

export interface AdviceUsage {
  aiEnabled: boolean
  dailyLimit: number
  remainingToday: number
  /** shop = the owner's own Gemini key, server = the app's key, null = no AI (built-in suggestions only). */
  keySource: 'shop' | 'server' | null
  /** "…AB12" when the owner saved a key. The key itself never comes back. */
  keyHint: string | null
}

export interface AdviceResponse {
  status: 'ok' | 'no-balance' | 'no-shortage' | 'no-options'
  /** ai = Gemini proposed, the app checked; rules = the app's own suggestions; none = nothing was asked. */
  source: 'ai' | 'rules' | 'none'
  /** Why the answer is not from AI this time (allowance spent, provider busy…). */
  notice: string | null
  baseline: AdviceOutcome | null
  options: AdviceOption[]
  usage: AdviceUsage
}

function isUsage(body: unknown): body is AdviceUsage {
  return !!body && typeof body === 'object' && typeof (body as AdviceUsage).aiEnabled === 'boolean'
}

function isAdvice(body: unknown): body is AdviceResponse {
  if (!body || typeof body !== 'object') return false
  const b = body as AdviceResponse
  return typeof b.status === 'string' && Array.isArray(b.options) && isUsage(b.usage)
}

export function fetchAdviceUsage(signal?: AbortSignal): Promise<AdviceUsage> {
  return request('GET', '/api/shop/advice', { signal, expect: isUsage })
}

/** Saves the owner's own Gemini key; the server asks Google first and refuses a key Google rejects (400, `ai-key-rejected`). */
export function saveAiKey(apiKey: string): Promise<AdviceUsage> {
  return request('PUT', '/api/shop/ai-key', { json: { apiKey }, expect: isUsage })
}

export function removeAiKey(): Promise<AdviceUsage> {
  return request('DELETE', '/api/shop/ai-key', { expect: isUsage })
}

/** Asks for ways out of the coming shortage. Nothing in the shop changes. */
export function requestAdvice(note: string, signal?: AbortSignal): Promise<AdviceResponse> {
  return request('POST', '/api/shop/advice', { json: { note: note.trim() || null }, signal, expect: isAdvice })
}

const HANDOFF_KEY = 'finpilot:advice-scenario'

/** Where "Mở thành kịch bản" goes: the scenario builder picks the option up from session storage. */
export const ADVICE_SCENARIO_HREF = '#kich-ban?goi-y=1'

/** Copies an option into a scenario draft (fresh ids, so opening it twice makes two independent drafts). */
export function handOffAdvice(option: AdviceOption): void {
  const adjustments: Adjustment[] = option.adjustments.map((a) =>
    a.kind === 'split' ? { ...a, id: newId(), parts: a.parts.map((p) => ({ ...p, id: newId() })) } : { ...a, id: newId() },
  )
  sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ name: option.title.slice(0, 80), adjustments }))
}

/** The draft handed over by the forecast screen, once. */
export function takeAdviceDraft(): { name: string; adjustments: Adjustment[] } | null {
  const raw = sessionStorage.getItem(HANDOFF_KEY)
  sessionStorage.removeItem(HANDOFF_KEY)
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as { name?: unknown; adjustments?: unknown }
    return typeof value.name === 'string' && Array.isArray(value.adjustments) ? { name: value.name, adjustments: value.adjustments as Adjustment[] } : null
  } catch {
    return null
  }
}
