import { expect, test } from 'vitest'
import { addDays } from './date'
import { explainShortage } from './explain'
import type { CashEvent, Money } from './types'
import { DS_TODAY, sampleForecast, shortEvents } from '@/screens/design-system/fixtures'

const today = addDays(DS_TODAY, -1)
const ev = (id: string, day: number, direction: CashEvent['direction'], amount: Money, label: string): CashEvent => ({
  id, direction, amount, label, date: addDays(DS_TODAY, day),
})

/** A dessert shop before Tết: payroll tips it below zero, the Tết stock order a few days later makes the hole deep. */
const dessertShop = [
  ev('payout-1', 2, 'In', '9500000', 'Tiền ShopeeFood về'),
  ev('cups', 4, 'Out', '15000000', 'Cọc in ly, hộp logo Tết'),
  ev('payroll', 8, 'Out', '13000000', 'Lương 2 nhân viên'),
  ev('payout-2', 11, 'In', '9500000', 'Tiền ShopeeFood về'),
  ev('tet', 12, 'Out', '35000000', 'Nhập hàng Tết'),
  ev('payout-3', 18, 'In', '9500000', 'Tiền ShopeeFood về'),
]

test('a later, bigger payment that digs the hole deepest is named instead of an earlier one', () => {
  const result = sampleForecast('18000000', dessertShop)
  const story = explainShortage(result, dessertShop, today)!

  expect(story.lead?.id).toBe('cups')
  expect(story.culprit?.id).toBe('tet')
  expect(story.sentence).toBe(
    'Bạn dự kiến thiếu 500.000 ₫ ngày 30/10 (sau 9 ngày), nhiều nhất 26 triệu ngày 03/11 khi chi “Nhập hàng Tết” 35 triệu.',
  )
})

test('a culprit paid before the lowest day says when it was paid', () => {
  const later = dessertShop.map((e) => (e.id === 'payout-3' ? { ...e, date: addDays(DS_TODAY, 14) } : e))
  const shifted = [...later, ev('ingredients', 14, 'Out', '20000000', 'Nhập nguyên liệu')]
  const story = explainShortage(sampleForecast('18000000', shifted), shifted, today)!
  expect(story.culprit?.id).toBe('tet')
  expect(story.sentence).toContain('nhiều nhất 36,5 triệu ngày 05/11 sau khi chi “Nhập hàng Tết” 35 triệu ngày 03/11.')
})

test('when the payment before the first short day is the biggest, the sentence stays as it was', () => {
  const result = sampleForecast('25000000', shortEvents)
  const story = explainShortage(result, shortEvents, today)!

  expect(story.culprit).toBeNull()
  expect(story.sentence.startsWith('Nếu chi “Nhập hàng thu đông” 28 triệu')).toBe(true)
})

test('a shortage that lasts to the last day is reported, one that ends is not', () => {
  const deep = explainShortage(sampleForecast('18000000', dessertShop), dessertShop, today)!
  expect(deep.shortAtEnd).toEqual({ date: addDays(DS_TODAY, 20), shortage: '16500000' })

  const brief = explainShortage(sampleForecast('25000000', shortEvents), shortEvents, today)!
  expect(brief.shortAtEnd).toBeNull()
})
