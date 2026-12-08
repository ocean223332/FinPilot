import { formatDate } from './date'
import { formatVnd } from './money'
import type { AuditItem } from './types'

/** Server action codes in the owner's words. The filter offers the same list. */
export const ACTION_LABELS: Record<string, string> = {
  create: 'Tạo mới',
  upsert: 'Thêm / sửa',
  remove: 'Xóa',
  balance: 'Cập nhật số dư',
  import: 'Nhập file',
  replace: 'Thay dữ liệu',
}

/** Server entity types in the owner's words. */
export const ENTITY_LABELS: Record<string, string> = {
  obligation: 'Khoản thu–chi',
  snapshot: 'Số dư',
  scenario: 'Kịch bản',
  import: 'Nhập file',
  product: 'Sản phẩm',
  'stock-document': 'Phiếu kho',
  shop: 'Cửa hàng',
  'ai-key': 'Key Gemini',
}

export function actionLabel(action: string): string {
  return ACTION_LABELS[action.toLowerCase()] ?? action
}

/** Where each entity sits in the audit snapshot. */
const SNAPSHOT_KEY: Record<string, string> = { obligation: 'obligation', scenario: 'scenario', product: 'product', 'stock-document': 'document', 'ai-key': 'aiKey' }

/**
 * The badge for one entry. The server logs both a new record and an edit as "upsert"; the before snapshot tells them
 * apart (no record before = it was added).
 */
export function entryActionLabel(item: Pick<AuditItem, 'action' | 'entityType' | 'beforeJson'>): string {
  if (item.action.toLowerCase() !== 'upsert') return actionLabel(item.action)
  const key = SNAPSHOT_KEY[item.entityType.toLowerCase()]
  if (!key) return actionLabel(item.action)
  return obj(parse(item.beforeJson)?.[key]) ? 'Sửa' : 'Thêm mới'
}

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType.toLowerCase()] ?? entityType
}

export function actionTone(action: string): 'success' | 'warning' | 'error' | 'neutral' {
  switch (action.toLowerCase()) {
    case 'create':
    case 'upsert':
    case 'import':
      return 'success'
    case 'remove':
      return 'error'
    case 'balance':
    case 'replace':
      return 'warning'
    default:
      return 'neutral'
  }
}

const DOC_KINDS: Record<string, string> = { in: 'Phiếu nhập', sale: 'Phiếu bán', out: 'Phiếu xuất khác', count: 'Phiếu kiểm kê' }

type Json = Record<string, unknown>

function parse(text: string | null): Json | null {
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
  } catch {
    return null
  }
}

function obj(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** The record the entry is about, by name: "Nhập hàng Tết", "Phiếu bán · Khách sỉ Hà Nội". Null when the payload names nothing. */
export function auditSubject(item: Pick<AuditItem, 'beforeJson' | 'afterJson'>): string | null {
  for (const snapshot of [parse(item.afterJson), parse(item.beforeJson)]) {
    if (!snapshot) continue
    const named = str(obj(snapshot.obligation)?.label) ?? str(obj(snapshot.scenario)?.name) ?? str(obj(snapshot.product)?.name)
    if (named) return named
    const doc = obj(snapshot.document)
    if (doc) {
      const kind = DOC_KINDS[String(doc.kind)] ?? 'Phiếu kho'
      const party = str(doc.party)
      return party ? `${kind} · ${party}` : kind
    }
  }
  return null
}

/** Fields worth showing, in display order, with how to print them. Anything else stays in the raw data. */
const FIELDS: { path: string; label: string; format?: 'money' | 'date' | 'count' | 'direction' | 'status' | 'kind' | 'bool' }[] = [
  { path: 'balance.amount', label: 'Số dư', format: 'money' },
  { path: 'balance.cutoff', label: 'Ngày chốt số dư', format: 'date' },
  { path: 'obligation.label', label: 'Nội dung' },
  { path: 'obligation.direction', label: 'Loại', format: 'direction' },
  { path: 'obligation.amount', label: 'Số tiền', format: 'money' },
  { path: 'obligation.date', label: 'Ngày dự kiến', format: 'date' },
  { path: 'obligation.status', label: 'Trạng thái', format: 'status' },
  { path: 'obligation.payments', label: 'Số lần thanh toán', format: 'count' },
  { path: 'obligation.note', label: 'Ghi chú' },
  { path: 'scenario.name', label: 'Tên kịch bản' },
  { path: 'scenario.adjustments', label: 'Số thay đổi trong kịch bản', format: 'count' },
  { path: 'product.name', label: 'Tên sản phẩm' },
  { path: 'product.code', label: 'Mã' },
  { path: 'product.salePrice', label: 'Giá bán', format: 'money' },
  { path: 'product.costPrice', label: 'Giá vốn', format: 'money' },
  { path: 'product.lowStockAt', label: 'Báo sắp hết khi còn' },
  { path: 'product.onHand', label: 'Tồn kho' },
  { path: 'product.archived', label: 'Đã ẩn', format: 'bool' },
  { path: 'document.kind', label: 'Loại phiếu', format: 'kind' },
  { path: 'document.date', label: 'Ngày phiếu', format: 'date' },
  { path: 'document.party', label: 'Đối tác' },
  { path: 'document.lines', label: 'Số dòng hàng', format: 'count' },
  { path: 'document.total', label: 'Tổng tiền phiếu', format: 'money' },
  { path: 'document.cash.date', label: 'Ngày thu/chi tiền', format: 'date' },
  { path: 'document.cash.settled', label: 'Đã thu/chi xong', format: 'bool' },
  { path: 'aiKey.hint', label: 'Key (4 ký tự cuối)' },
  { path: 'obligationCount', label: 'Số khoản thu–chi', format: 'count' },
  { path: 'totalAmount', label: 'Tổng tiền các khoản', format: 'money' },
  { path: 'totalPaid', label: 'Tổng đã thanh toán', format: 'money' },
  { path: 'scenarioCount', label: 'Số kịch bản', format: 'count' },
  { path: 'importCount', label: 'Số lần nhập file', format: 'count' },
  { path: 'productCount', label: 'Số sản phẩm', format: 'count' },
  { path: 'documentCount', label: 'Số phiếu kho', format: 'count' },
]

function at(root: Json | null, path: string): unknown {
  let value: unknown = root
  for (const key of path.split('.')) value = obj(value)?.[key]
  return value
}

function show(value: unknown, format: (typeof FIELDS)[number]['format']): string {
  if (value === undefined || value === null || value === '') return '—'
  switch (format) {
    case 'money':
      return formatVnd(String(value))
    case 'date':
      return formatDate(String(value))
    case 'count':
      return String(Array.isArray(value) ? value.length : value)
    case 'direction':
      return value === 'In' ? 'Khoản thu' : value === 'Out' ? 'Khoản chi' : String(value)
    case 'status':
      return value === 'paid' ? 'Đã xong' : value === 'cancelled' ? 'Đã hủy' : value === 'open' ? 'Chưa xong' : String(value)
    case 'kind':
      return DOC_KINDS[String(value)] ?? String(value)
    case 'bool':
      return value === true ? 'Có' : value === false ? 'Không' : String(value)
    default:
      return String(value)
  }
}

export interface AuditChange {
  label: string
  before: string
  after: string
}

/** What changed between the two snapshots, as labelled before → after rows. A field that did not change is left out. */
export function auditChanges(item: Pick<AuditItem, 'beforeJson' | 'afterJson'>): AuditChange[] {
  const before = parse(item.beforeJson)
  const after = parse(item.afterJson)
  const changes: AuditChange[] = []
  for (const field of FIELDS) {
    const b = show(at(before, field.path), field.format)
    const a = show(at(after, field.path), field.format)
    if (b !== a) changes.push({ label: field.label, before: b, after: a })
  }
  return changes
}

/** Both snapshots, indented, for the "raw data" fold. Unparseable text is shown as it came. */
export function prettyJson(text: string | null): string | null {
  if (!text) return null
  const value = parse(text)
  return value ? JSON.stringify(value, null, 2) : text
}
