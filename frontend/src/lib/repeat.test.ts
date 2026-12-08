import { expect, test } from 'vitest'
import { MAX_REPEATS, repeatDates } from './repeat'
import { parseTypedDate } from './date'

test('weekly and fortnightly lines step by 7 and 14 days up to the end date, inclusive', () => {
  expect(repeatDates('2026-12-08', 'weekly', '2026-12-29')).toEqual(['2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29'])
  expect(repeatDates('2026-12-08', 'biweekly', '2027-01-04')).toEqual(['2026-12-08', '2026-12-22'])
})

test('monthly lines keep the day of the month, landing on the last day of a shorter month', () => {
  expect(repeatDates('2026-12-31', 'monthly', '2027-04-30')).toEqual(['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  expect(repeatDates('2026-12-05', 'monthly', '2027-02-04')).toEqual(['2026-12-05', '2027-01-05'])
})

test('no repeat, or an end date before the start, is just the one line; a far end date is capped', () => {
  expect(repeatDates('2026-12-08', 'none', '2027-12-08')).toEqual(['2026-12-08'])
  expect(repeatDates('2026-12-08', 'weekly', '2026-12-01')).toEqual(['2026-12-08'])
  expect(repeatDates('2026-12-08', 'weekly', '2099-01-01')).toHaveLength(MAX_REPEATS)
})

test('typed dates are read day first, the way Vietnamese writes them', () => {
  const today = '2026-12-08'
  expect(parseTypedDate('25/12/2026', today)).toBe('2026-12-25')
  expect(parseTypedDate(' 5/1/27 ', today)).toBe('2027-01-05')
  expect(parseTypedDate('25/12', today)).toBe('2026-12-25')
  expect(parseTypedDate('25.12.2026', today)).toBe('2026-12-25')
  expect(parseTypedDate('25-12-2026', today)).toBe('2026-12-25')
  expect(parseTypedDate('25122026', today)).toBe('2026-12-25')
  expect(parseTypedDate('2512', today)).toBe('2026-12-25')
  expect(parseTypedDate('2026-12-25', today)).toBe('2026-12-25')
  expect(parseTypedDate('31/02/2027', today)).toBeNull()
  expect(parseTypedDate('12/25/2026', today)).toBeNull()
  expect(parseTypedDate('', today)).toBeNull()
  expect(parseTypedDate('25/12/202', today)).toBeNull()
})
