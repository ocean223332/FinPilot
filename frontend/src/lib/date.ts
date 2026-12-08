import type { IsoDate } from './types'

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy']
const DAY_MS = 86_400_000

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function toUtc(iso: IsoDate): number {
  const m = ISO_DATE.exec(iso)
  if (!m) return NaN
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

/** Real calendar date in `YYYY-MM-DD` form (rejects 2026-02-31 etc.). */
export function isValidIsoDate(iso: string): boolean {
  const t = toUtc(iso)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso
}

/** Today in the user's local time zone (not UTC: `toISOString` would give yesterday in Vietnam before 07:00). */
export function todayIso(): IsoDate {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  return new Date(toUtc(iso) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function diffDays(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS)
}

/** `2026-10-06` → `06/10/2026` */
export function formatDate(iso: IsoDate): string {
  const m = ISO_DATE.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

/** `2026-10-06` → `06/10` */
export function formatDayMonth(iso: IsoDate): string {
  const m = ISO_DATE.exec(iso)
  return m ? `${m[3]}/${m[2]}` : iso
}

/** `2026-10-06` → `Thứ Ba` */
export function formatWeekday(iso: IsoDate): string {
  const t = toUtc(iso)
  return Number.isNaN(t) ? '' : WEEKDAYS[new Date(t).getUTCDay()]
}

/** Monday of the week containing `iso` (weeks run Monday to Sunday, as on a Vietnamese wall calendar). */
export function startOfWeek(iso: IsoDate): IsoDate {
  const weekday = (new Date(toUtc(iso)).getUTCDay() + 6) % 7
  return addDays(iso, -weekday)
}

/** First day of the month containing `iso`; `offset` moves whole months (-1 = the month before). */
export function startOfMonth(iso: IsoDate, offset = 0): IsoDate {
  const d = new Date(toUtc(iso))
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 10)
}

/** Last day of the month containing `iso`. */
export function endOfMonth(iso: IsoDate): IsoDate {
  return addDays(startOfMonth(iso, 1), -1)
}

/** `2026-10-06` → `10/2026` */
export function formatMonthYear(iso: IsoDate): string {
  const m = ISO_DATE.exec(iso)
  return m ? `${m[2]}/${m[1]}` : iso
}

const TYPED_DATE = /^(\d{1,2})[/.,\- ]+(\d{1,2})(?:[/.,\- ]+(\d{2}|\d{4}))?$/

/**
 * What an owner types in a date box, read day first as Vietnamese writes it: `25/12/2026`, `25/12/26`, `25/12` (this year),
 * `25.12.2026`, `25122026`, `2512`, and also `2026-12-25`. Returns an ISO date, or null when it is not a real date.
 */
export function parseTypedDate(text: string, today: IsoDate): IsoDate | null {
  const t = text.trim()
  if (isValidIsoDate(t)) return t
  const year = today.slice(0, 4)
  let d: string, m: string, y: string | undefined
  const typed = TYPED_DATE.exec(t)
  if (typed) [, d, m, y] = typed
  else if (/^\d{8}$/.test(t)) [d, m, y] = [t.slice(0, 2), t.slice(2, 4), t.slice(4)]
  else if (/^\d{4}$/.test(t)) [d, m] = [t.slice(0, 2), t.slice(2)]
  else return null
  const fullYear = y === undefined ? year : y.length === 2 ? `20${y}` : y
  const iso = `${fullYear}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  return isValidIsoDate(iso) ? iso : null
}
