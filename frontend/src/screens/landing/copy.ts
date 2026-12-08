import type { IsoDate } from '@/lib/types'
import { VI } from './copy.vi'
import { useLang } from './lang'
import type { Lang } from './lang'
import { HORIZON, OPENING, PAYROLL, RENT, at, culprit, tapeDay } from './model'
import type { Flight, FlowName } from './model'

/*
 * Every word on the landing page, in English here and in Vietnamese in copy.vi.ts, with the way each language writes
 * money and dates. The figures themselves live in model.ts and the components; only the words differ.
 */

/** A headline with its highlighted words: before, highlight, after. */
export type Marked = [string, string, string]
/** One line of the case-file tape in words: source, text. Its time and money are in BlackBox.tsx. */
export type TapeWords = [string, string]

/**
 * Planned offers, shared across languages. Billing and plan limits are not implemented in the app.
 * `year` is the rate per month when twelve months are paid up front, 10% below `month`. Fleet is that yearly
 * plan of Pro, so it is only ever sold by the year and its `month` is the Pro rate it is measured against.
 */
export const PLANS = [
  { name: 'Glider', cls: 'Y', price: { month: 99_000, year: 89_100 }, annualOnly: false },
  { name: 'Pilot', cls: 'J', price: { month: 199_000, year: 179_100 }, annualOnly: false },
  { name: 'Fleet', cls: 'F', price: { month: 199_000, year: 179_100 }, annualOnly: true },
] as const

const grouped = new Intl.NumberFormat('en-US')
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `₫45,000,000` */
const vnd = (v: number) => `${v < 0 ? '−' : ''}₫${grouped.format(Math.abs(Math.round(v)))}`
/** `₫12.8M` */
const m = (v: number) => `${v < 0 ? '−' : ''}₫${(Math.abs(v) / 1e6).toFixed(1)}M`
/** `16 Nov` */
const date = (today: IsoDate, day: number) => {
  const d = at(today, day)
  return `${d.getUTCDate()} ${MO[d.getUTCMonth()]}`
}
/** `Mon 16 Nov` */
const dayName = (today: IsoDate, day: number) => `${WD[at(today, day).getUTCDay()]} ${date(today, day)}`

const NAMES: Record<FlowName, string> = {
  payout: 'Marketplace payout',
  cod: 'COD remittance',
  clay: 'Clay & glaze',
  payroll: 'Payroll',
  rent: 'Workshop rent',
  utilities: 'Utilities',
  packaging: 'Packaging',
  ads: 'Ads & shipping',
  restock: 'Restock order',
  restock1: 'Restock 1/2',
  restock2: 'Restock 2/2',
  sales: 'New-stock sales',
}
const VERDICT = { short: 'Short of cash', clear: 'Enough cash' }

export const EN = {
  vnd,
  m,
  date,
  dayName,
  names: NAMES,

  skip: 'Skip to content',
  home: 'FinPilot home',
  nav: { board: 'Bills due', checklist: 'How it works', case: 'Example', pricing: 'Pricing', faq: 'FAQ' },
  navPrimary: 'Primary',
  navSections: 'Sections',
  navFooter: 'Footer',
  sound: { label: 'Sound effects', on: 'Sound on', off: 'Sound off' },
  signIn: 'Sign in',
  start: 'Start free',
  menu: { open: 'Open menu', close: 'Close menu' },

  hero: {
    eyebrow: 'Cash-flow forecasting for online shops',
    title: ['See your cash ', 'before', ' you restock.'] as Marked,
    lede: 'FinPilot draws your shop’s cash day by day for the next 56 days. Before you pay the supplier, you know whether there is still enough for payroll, rent and every other bill.',
    fares: 'See pricing',
    preflight: 'See the 4 checks',
    facts: ['56-day horizon', 'Every đồng, no rounding', 'Made for VND sellers'],
  },

  plan: {
    eyebrow: 'Try it',
    shop: 'handmade ceramics',
    tag: 'Fictional demo shop',
    today: 'Today',
    days: 'days',
    restock: 'Restock order, paid today',
    paid: (split: boolean): string => (split ? 'split 50/50' : 'paid upfront'),
    mark: (millions: number): string => (millions === 0 ? '₫0' : `₫${millions}M`),
    pay: 'Pay supplier',
    upfront: 'Upfront',
    split: '50/50 split',
    lowest: 'Lowest point',
    on: 'On',
    verdict: 'Verdict',
    chartShort: (today: IsoDate, day: number) => `SHORT FROM ${date(today, day).toUpperCase()}`,
  },
  verdict: VERDICT,
  inDays: (n: number): string => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`),
  /** The verdict as one sentence; its alarm phrase is the part drawn on the white highlight. */
  sentence(f: Flight, today: IsoDate): { alarm: string; rest: string } {
    if (!f.short) return { alarm: '', rest: `Enough for payroll, rent and suppliers. Lowest point ${vnd(f.min)} on ${dayName(today, f.minDay)}.` }
    const c = culprit(f, f.firstShort)
    return {
      alarm: `Short ${vnd(-f.balances[f.firstShort])} on ${dayName(today, f.firstShort)}`,
      rest: `${c ? `, when ${NAMES[c.name].toLowerCase()} (${m(-c.amount)}) is due` : ''}.${f.split ? ' Try a smaller order.' : ' Try splitting the payment.'}`,
    }
  },

  ticker(f: Flight, today: IsoDate, hour: number) {
    return {
      label: 'Forecast summary',
      head: 'FORECAST FNPL',
      stamp: `${today.slice(8, 10)}${String(hour).padStart(2, '0')}00L`,
      items: [
        ['CASH', m(OPENING)],
        ['RESTOCK', `${m(f.restock)} ${f.split ? 'SPLIT 50/50' : 'UPFRONT'}`],
        ['PAYROLL', `D+12 ${m(PAYROLL)}`],
        ['RENT', `D+19 ${m(RENT)}`],
        ['LOW', `${m(f.min)} D+${f.minDay}`],
        ['AHEAD', `${HORIZON}D`],
      ] as [string, string][],
      tail: 'FICTIONAL DEMO SHOP',
    }
  },

  board: {
    eyebrow: 'Bills due',
    title: ['One question, answered ', 'before', ' you pay.'] as Marked,
    lede: 'Every big bill in the next 56 days, and the money left after each one. Move the restock slider above and the table updates at once.',
    heading: 'OBLIGATIONS · 56 DAYS',
    local: 'LOCAL',
    columns: ['Due', 'Obligation', 'Amount', 'Balance after', 'Status'],
    list: 'Upcoming obligations for the fictional demo shop, with the balance after each one',
    note: 'Figures belong to a fictional shop.',
    adjust: 'Adjust the restock order ↑',
    empty: 'Empty slot',
    noRestock: { label: 'NO RESTOCK', said: 'Today: no restock order.' },
    status: { clear: 'CLEAR', short: 'SHORT' },
    /** The due-date tiles: six wide. */
    due: (today: IsoDate, day: number): string => (day === 0 ? 'TODAY' : date(today, day).toUpperCase().padStart(6, '0')),
    /** Millions with one decimal, at most seven tiles. */
    amount: (v: number) => `${(v / 1e6).toFixed(1)}M`,
    said: (today: IsoDate, day: number, name: string, amount: number, balance: number, short: boolean) =>
      `${dayName(today, day)}: ${name.toLowerCase()}, ${vnd(amount)}. Balance after ${vnd(balance)}, ${short ? 'short' : 'clear'}.`,
  },

  checklist: {
    eyebrow: 'How it works',
    title: ['A ', 'two-minute', ' check before you restock.'] as Marked,
    lede: 'About to send ₫80 million to a supplier? Don’t go on memory. Tick these four checks: they are the same four FinPilot does for you.',
    head: 'Before you restock',
    count: (n: number, total: number): string => (n === total ? `${total} of ${total}, safe to restock` : `${n} of ${total} checks`),
    progress: 'Checks done',
    checks: [
      {
        title: 'Confirmed cash',
        response: 'Entered',
        text: 'Start from money you can spend today. Not pending payouts, not “should arrive Friday” — the number you’d stake payroll on.',
      },
      {
        title: 'Money in & out',
        response: 'Logged',
        text: 'Marketplace payouts, COD remittances, payroll, rent, supplier invoices — each with the date it actually lands.',
      },
      {
        title: 'Restock scenario',
        response: 'Plotted',
        text: 'Add the order you’re weighing — upfront or split — and the 56-day line redraws before a single đồng leaves the account.',
      },
      {
        title: 'Low point',
        response: 'Clear',
        text: 'If the line dips below zero, FinPilot names the day, the amount and the bill that tips it — so you can delay, split or resize first.',
      },
    ],
  },

  caseFile: {
    eyebrow: 'Case file FP-26-029',
    title: ['The month payroll ', 'bounced', '.'] as Marked,
    lede: 'A fictional pottery shop, a very ordinary month, shown twice: once as it happened, and once with FinPilot checking the numbers first.',
    findings: [
      { k: 'Finding 1 · Warning time', v: '24 days', text: 'between the restock payment and the bounced payroll. The forecast sees it on day one.' },
      { k: 'Finding 2 · The gap', v: '₫12.8M', text: 'short on payroll day. Less than one week of sales, and invisible without a forecast.' },
      { k: 'Finding 3 · The fix', v: '1 split', text: 'Paying the supplier in two halves. No loan, nobody paid late.' },
    ],
  },

  blackBox: {
    recorder: 'Cash log',
    unit: '₫M',
    day: (n: number) => `Day ${n}`,
    fictional: 'fictional',
    channel: 'Playback channel',
    channels: { a: 'As it happened', b: 'With FinPilot' },
    replay: 'Play again',
    transcript: 'What was said, and what the books show',
    time: (day: number, hhmm: string) => {
      const d = tapeDay(day)
      return `${String(d.getUTCDate()).padStart(2, '0')} ${MO[d.getUTCMonth()].toUpperCase()} ${hhmm}`
    },
    rejected: 'Rejected',
    sent: 'Sent',
    /** The balance column of the tape. */
    balance: m,
    short: (v: number) => `Short ${m(v)}`,
    endOfTape: 'End of month',
    tapes: {
      a: [
        ['Ledger', 'Opening balance'],
        ['Supplier', '“Pay the full ₫72M today and we take 2% off.”'],
        ['Owner', '“Deal. Send all of it.”'],
        ['Bank', 'Restock order, paid in full'],
        ['Shopee', 'Marketplace payout'],
        ['Ads', 'Ads & shipping'],
        ['Landlord', 'Workshop rent'],
        ['Shopee', 'Marketplace payout'],
        ['COD', 'Cash on delivery, new glaze line'],
        ['Owner', '“Run payroll.”'],
        ['Bank', 'Payroll for 9 staff'],
        ['Owner', '“Borrow ₫15M at 4% a month. Pay everyone tomorrow.”'],
      ] as TapeWords[],
      b: [
        ['Ledger', 'Opening balance'],
        ['Supplier', '“Pay the full ₫72M today and we take 2% off.”'],
        ['FinPilot', 'Plotted paid in full: payroll on 26 Sep comes up ₫12.8M short.'],
        ['FinPilot', 'Plotted 36 + 36, second half on 3 Oct: payroll clears, lowest point ₫6.8M.'],
        ['Owner', '“Half now, half on the 3rd. We can live without the 2%.”'],
        ['Bank', 'Restock order, first half'],
        ['Shopee', 'Marketplace payout'],
        ['Ads', 'Ads & shipping'],
        ['Landlord', 'Workshop rent'],
        ['Shopee', 'Marketplace payout'],
        ['COD', 'Cash on delivery, new glaze line'],
        ['Bank', 'Payroll for 9 staff'],
        ['Shopee', 'Marketplace payout'],
        ['Bank', 'Restock order, second half'],
      ] as TapeWords[],
    },
    end: {
      a: {
        stamp: 'Payroll bounced',
        sub: 'Probable cause found',
        label: 'Probable cause',
        text: 'The whole ₫72M left 24 days before payroll, and nothing showed what the rest of the month looked like. Now play channel B.',
      },
      b: {
        stamp: 'Payroll cleared',
        sub: 'No loan · nobody paid late',
        label: 'Outcome',
        text: 'Same month, same sales. FinPilot saw the gap 24 days early, and one split payment kept every salary on time.',
      },
    },
  },

  pricing: {
    eyebrow: 'Pricing',
    title: ['Pick the plan ', 'that fits your shop', '.'] as Marked,
    lede: 'Pro is free for 7 days, once per account. Then pick the plan that fits your shop — and change it any month you like.',
    period: 'Billing period',
    monthly: 'Monthly',
    yearly: 'Yearly',
    tag: 'Indicative launch pricing · not on sale yet',
    note: 'Prices in VND, VAT included. Nothing on this page charges or sends anything.',
    /** The monthly price: its digits, and the currency sign before or after them. */
    number: (n: number) => grouped.format(n),
    currencyFirst: true,
    perMonth: '/ month',
    billedMonthly: 'Billed monthly · cancel any time',
    billedYearly: (total: number, save: number) => `${vnd(total)} billed yearly · save ${vnd(save)}`,
    fares: [
      {
        tier: 'Basic',
        level: 'Getting started',
        for: 'For one shop finding its feet.',
        list: ['Cash in and cash out, tracked', 'Your financial records in one place', 'Basic reports', 'A capped number of product categories'],
        cta: 'Choose Glider',
      },
      {
        tier: 'Pro',
        level: 'Growing',
        for: 'For shops that restock every month.',
        list: ['Everything in Glider', 'Cash-flow forecast', 'Financial what-if simulation', 'Results by day, week or month'],
        cta: 'Choose Pilot',
        badge: 'Most popular',
      },
      {
        tier: 'Pro · yearly',
        level: 'Steady',
        for: 'For shops that want to see further ahead.',
        list: ['Everything in Pilot', 'Forecast 1–2 months ahead', 'Risk alerts', 'One payment, the whole year'],
        cta: 'Choose Fleet',
      },
    ] as { tier: string; level: string; for: string; list: string[]; cta: string; badge?: string }[],
  },

  faq: {
    eyebrow: 'Questions',
    title: ['Common ', 'questions', '.'] as Marked,
    radio: 'ASK US ANYTHING',
    tower: 'A',
    questions: [
      {
        q: 'Does FinPilot connect to my bank or marketplace?',
        a: 'No. You enter the cash you’ve confirmed — on purpose, so the forecast starts from a number you trust. Your list of bills and payouts can come in from an Excel or CSV file.',
      },
      {
        q: 'Is this accounting software?',
        a: 'No. It won’t do bookkeeping or taxes, and it never moves money. It answers one forward-looking question: will the cash be there on the day each bill is due?',
      },
      {
        q: 'Why stop at 56 days?',
        a: 'Eight weeks catches two payroll cycles and two rent dates. Further out, guesses start to outnumber facts, so the forecast stops where it can still be honest.',
      },
      {
        q: 'Which currency does it use?',
        a: 'Vietnamese đồng, in whole numbers. No decimals to invent and no rounding to hide — ₫50,000,001 stays exactly that.',
      },
      {
        q: 'What happens when the line dips below zero?',
        a: 'FinPilot names the first day you’d be short, by how much, and which bill is due — while there’s still time to delay, split or resize the order.',
      },
    ],
  },

  footer: {
    about: 'Cash-flow forecasts for online shops in Vietnam. It never moves money and isn’t financial advice.',
    legal: '© 2026 FinPilot · Shops and figures on this page are fictional · No trackers.',
    top: 'Back to top ↑',
  },
}

export type Copy = typeof EN

const COPY: Record<Lang, Copy> = { en: EN, vi: VI }

/** The landing page's words in the visitor's language. */
export function useCopy(): Copy {
  return COPY[useLang()]
}
