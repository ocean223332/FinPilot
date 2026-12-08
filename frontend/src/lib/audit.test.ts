import { expect, test } from 'vitest'
import { actionLabel, auditChanges, auditSubject, entityLabel, entryActionLabel } from './audit'

const obligation = (amount: string, status = 'open') => ({ label: 'Nhập hàng Tết', direction: 'Out', amount, date: '2027-01-06', status, payments: [], note: '' })

test('codes from the server read as Vietnamese, unknown ones pass through', () => {
  expect(actionLabel('upsert')).toBe('Thêm / sửa')
  expect(entityLabel('stock-document')).toBe('Phiếu kho')
  expect(actionLabel('archive')).toBe('archive')
})

test('the subject is the record name, taken from before when the record was removed', () => {
  expect(auditSubject({ beforeJson: null, afterJson: JSON.stringify({ obligation: obligation('40000000') }) })).toBe('Nhập hàng Tết')
  expect(auditSubject({ beforeJson: JSON.stringify({ scenario: { name: 'Chia đôi' } }), afterJson: JSON.stringify({ scenario: null }) })).toBe('Chia đôi')
  expect(auditSubject({ beforeJson: null, afterJson: JSON.stringify({ document: { kind: 'sale', party: 'Khách sỉ' } }) })).toBe('Phiếu bán · Khách sỉ')
  expect(auditSubject({ beforeJson: null, afterJson: '{"dataVersion":3}' })).toBeNull()
})

test('only changed fields are listed, formatted for people', () => {
  const changes = auditChanges({
    beforeJson: JSON.stringify({ dataVersion: 1, obligation: obligation('30000000'), obligationCount: 4 }),
    afterJson: JSON.stringify({ dataVersion: 2, obligation: obligation('40000000', 'paid'), obligationCount: 4 }),
  })
  expect(changes).toEqual([
    { label: 'Số tiền', before: '30.000.000 ₫', after: '40.000.000 ₫' },
    { label: 'Trạng thái', before: 'Chưa xong', after: 'Đã xong' },
  ])
})

test('a new record shows its fields against an empty before, and bad JSON does not throw', () => {
  const changes = auditChanges({ beforeJson: null, afterJson: JSON.stringify({ balance: { amount: '50000000', cutoff: '2026-12-06' } }) })
  expect(changes).toContainEqual({ label: 'Ngày chốt số dư', before: '—', after: '06/12/2026' })
  expect(auditChanges({ beforeJson: '{oops', afterJson: 'nope' })).toEqual([])
})

test('the AI key shows only its hint, as added then changed', () => {
  const item = { action: 'upsert', entityType: 'ai-key', beforeJson: '{"aiKey":null}', afterJson: '{"aiKey":{"hint":"…WXYZ"}}' }
  expect(entityLabel('ai-key')).toBe('Key Gemini')
  expect(entryActionLabel(item)).toBe('Thêm mới')
  expect(entryActionLabel({ ...item, beforeJson: '{"aiKey":{"hint":"…AB12"}}' })).toBe('Sửa')
  expect(auditChanges(item)).toEqual([{ label: 'Key (4 ký tự cuối)', before: '—', after: '…WXYZ' }])
})

test('an upsert reads as added or edited depending on whether the record existed before', () => {
  const after = JSON.stringify({ obligation: obligation('40000000') })
  expect(entryActionLabel({ action: 'upsert', entityType: 'obligation', beforeJson: JSON.stringify({ obligation: null }) })).toBe('Thêm mới')
  expect(entryActionLabel({ action: 'upsert', entityType: 'obligation', beforeJson: after })).toBe('Sửa')
  expect(entryActionLabel({ action: 'upsert', entityType: 'stock-document', beforeJson: null })).toBe('Thêm mới')
  expect(entryActionLabel({ action: 'remove', entityType: 'obligation', beforeJson: after })).toBe('Xóa')
})
