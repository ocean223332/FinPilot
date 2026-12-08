import { addDays, isValidIsoDate } from './date'
import type { IsoDate } from './types'

export type Repeat = 'none' | 'weekly' | 'biweekly' | 'monthly'

export const REPEAT_LABELS: Record<Repeat, string> = {
  none: 'Không lặp',
  weekly: 'Hàng tuần',
  biweekly: '2 tuần một lần',
  monthly: 'Hàng tháng',
}

/** One save never adds more lines than this (a weekly line for a year is 53). */
export const MAX_REPEATS = 60

/** Same day of the month `months` later; the 31st falls on the last day of a shorter month. */
function addMonths(iso: IsoDate, months: number): IsoDate {
  const [y, m, d] = iso.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, last))
  return first.toISOString().slice(0, 10)
}

/**
 * Every date a repeating line falls on, from `first` up to and including `until`. Not repeating (or a bad range) gives just
 * `first`. Capped at MAX_REPEATS so a typo in the end year cannot flood the schedule.
 */
export function repeatDates(first: IsoDate, repeat: Repeat, until: IsoDate): IsoDate[] {
  if (repeat === 'none' || !isValidIsoDate(first) || !isValidIsoDate(until) || until < first) return [first]
  const dates: IsoDate[] = []
  for (let i = 0; dates.length < MAX_REPEATS; i++) {
    const next = repeat === 'monthly' ? addMonths(first, i) : addDays(first, i * (repeat === 'weekly' ? 7 : 14))
    if (next > until) break
    dates.push(next)
  }
  return dates
}
