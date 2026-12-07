import { beforeEach, expect, test, vi } from 'vitest'
import { handOffAdvice, takeAdviceDraft } from './advice'
import type { AdviceOption } from './advice'

let storage: Map<string, string>

beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  })
})

const option: AdviceOption = {
  title: 'Chia “Nhập hàng Tết” làm 2 đợt',
  reason: 'Trả trước 20 triệu.',
  resolvesShortage: true,
  outcome: { lowestBalance: '5000000', lowestBalanceDate: '2026-11-09', firstShortageDate: null, maxShortage: '0' },
  adjustments: [
    { kind: 'split', id: 's', targetId: 'buy', parts: [{ id: 'p1', amount: '20000000', date: '2026-11-02' }, { id: 'p2', amount: '10000000', date: '2026-11-17' }] },
    { kind: 'shift', id: 'h', targetId: 'pay', date: '2026-11-17' },
  ],
}

test('an option reaches the scenario builder once, with the same changes under fresh ids', () => {
  handOffAdvice(option)
  const draft = takeAdviceDraft()!
  expect(draft.name).toBe(option.title)
  expect(draft.adjustments.map((a) => a.kind)).toEqual(['split', 'shift'])
  const [split, shift] = draft.adjustments
  expect(split.kind === 'split' && split.parts.map((p) => [p.amount, p.date])).toEqual([['20000000', '2026-11-02'], ['10000000', '2026-11-17']])
  expect(split.kind === 'split' && split.parts.some((p) => p.id === 'p1')).toBe(false)
  expect(shift.id).not.toBe('h')
  expect(takeAdviceDraft()).toBeNull()
})

test('a damaged hand-off is ignored', () => {
  storage.set('finpilot:advice-scenario', '{oops')
  expect(takeAdviceDraft()).toBeNull()
})
