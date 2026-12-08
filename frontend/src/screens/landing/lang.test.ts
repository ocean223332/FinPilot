import { expect, test } from 'vitest'
import { initialLang } from './lang'

test('a first visit opens in Vietnamese whatever the browser language; a saved choice is kept', () => {
  expect(initialLang(null)).toBe('vi')
  expect(initialLang('vi')).toBe('vi')
  expect(initialLang('en')).toBe('en')
  expect(initialLang('fr')).toBe('vi')
})
