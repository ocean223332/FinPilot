import { useSyncExternalStore } from 'react'

/*
 * The landing page's language: the visitor's last choice on this browser, else Vietnamese. FinPilot is for shops in Vietnam,
 * many of whose owners browse with an English-language browser; English stays one tap away. The app itself is Vietnamese only.
 */

export type Lang = 'vi' | 'en'

const KEY = 'fp-landing-lang'

/** A saved choice wins; anything else (first visit, storage blocked, a stale value) opens in Vietnamese. */
export function initialLang(saved: string | null): Lang {
  return saved === 'en' ? 'en' : 'vi'
}

function initial(): Lang {
  try {
    return initialLang(localStorage.getItem(KEY))
  } catch {
    return initialLang(null)
  }
}

let lang: Lang | null = null
const listeners = new Set<() => void>()

function current(): Lang {
  lang ??= initial()
  return lang
}

export function setLang(next: Lang) {
  lang = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // Not remembered, but still switched for this visit.
  }
  listeners.forEach((l) => l())
}

export function useLang(): Lang {
  return useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, current)
}
