import { useEffect, useState } from 'react'
import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { ChevronLeft, ChevronRight, History, RefreshCw } from 'lucide-react'
import { Select } from '@/components/fields'
import { EmptyState, ErrorState, Loading, PageHeader, Panel } from '@/components/page'
import { fetchAudit } from '@/lib/api'
import { ACTION_LABELS, ENTITY_LABELS, actionTone, auditChanges, auditSubject, entityLabel, entryActionLabel, prettyJson } from '@/lib/audit'
import type { AuditItem } from '@/lib/types'

const PAGE_SIZE = 15

const when = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function formatWhen(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : when.format(d)
}

/** "Khoản thu–chi · Nhập hàng Tết", or the server's sentence when the payload names nothing. */
function headline(item: AuditItem): string {
  const subject = auditSubject(item)
  if (!subject) return item.summary
  // A stock document's name already says which kind of phiếu it is.
  return item.entityType === 'stock-document' ? subject : `${entityLabel(item.entityType)} · ${subject}`
}

export function AuditHistoryScreen() {
  const [page, setPage] = useState(1)
  const [entityType, setEntityType] = useState('')
  const [action, setAction] = useState('')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<AuditItem | null>(null)
  // The last answer and the query it answered; "loading" is simply "the current query has no answer yet".
  const [settled, setSettled] = useState<{ query: string; items: AuditItem[]; total: number; error: string | null } | null>(null)
  const query = JSON.stringify({ page, entityType, action, reload })

  useEffect(() => {
    const c = new AbortController()
    fetchAudit({ page, pageSize: PAGE_SIZE, entityType: entityType || undefined, action: action || undefined }, c.signal).then(
      (res) => setSettled({ query, items: res.items, total: res.total, error: null }),
      (e: unknown) => {
        if (c.signal.aborted) return
        setSettled({ query, items: [], total: 0, error: e instanceof Error ? e.message : 'Không tải được lịch sử thay đổi.' })
      },
    )
    return () => c.abort()
  }, [query, page, entityType, action])

  const loading = settled?.query !== query
  const items = settled?.items ?? []
  const total = settled?.total ?? 0
  const error = loading ? null : (settled?.error ?? null)
  const load = () => setReload((n) => n + 1)

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const filtered = Boolean(entityType || action)

  const filters = (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
      <Select
        aria-label="Lọc theo loại"
        value={entityType}
        onChange={(e) => {
          setEntityType(e.target.value)
          setPage(1)
        }}
        className="min-w-0 sm:w-auto"
      >
        <option value="">Mọi loại</option>
        {Object.entries(ENTITY_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Lọc theo thao tác"
        value={action}
        onChange={(e) => {
          setAction(e.target.value)
          setPage(1)
        }}
        className="min-w-0 sm:w-auto"
      >
        <option value="">Mọi thao tác</option>
        {Object.entries(ACTION_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      {filtered && (
        <Button
          size="sm"
          variant="ghost"
          className="col-span-2 justify-self-start"
          label="Bỏ lọc"
          onClick={() => {
            setEntityType('')
            setAction('')
            setPage(1)
          }}
        />
      )}
    </div>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Lịch sử thay đổi"
        actions={<Button variant="secondary" size="sm" icon={<Icon icon={RefreshCw} />} label="Làm mới" onClick={load} />}
      />

      {error ? (
        <ErrorState title="Chưa tải được lịch sử" description={error} onRetry={load} />
      ) : (
        <Panel flush title={loading ? 'Nhật ký' : `Nhật ký · ${total} thay đổi`} action={filters}>
          {loading ? (
            <Loading>Đang tải nhật ký thay đổi…</Loading>
          ) : items.length === 0 ? (
            <EmptyState
              bare
              className="py-10"
              icon={<Icon icon={History} />}
              title={filtered ? 'Không có thay đổi nào khớp bộ lọc' : 'Mỗi lần sửa số dư, khoản thu–chi, kịch bản, kho hay nhập file sẽ hiện ở đây'}
            />
          ) : (
            <>
              <ol aria-label="Các thay đổi" className="divide-y border-t">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-accent-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)] sm:px-5"
                    >
                      <span className="grid min-w-0 gap-1">
                        <span className="break-words font-semibold text-primary">{headline(item)}</span>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                          <Badge variant={actionTone(item.action)} label={entryActionLabel(item)} />
                          <span className="num">{formatWhen(item.occurredAt)}</span>
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-secondary">
                        <span className="sr-only sm:not-sr-only">Xem thay đổi</span>
                        <Icon icon={ChevronRight} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-5">
                  <p className="text-xs text-secondary">
                    Trang <span className="font-semibold text-primary">{page}</span> / {totalPages}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Trang trước"
                      icon={<Icon icon={ChevronLeft} />}
                      isDisabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Trang sau"
                      icon={<Icon icon={ChevronRight} />}
                      isDisabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </Panel>
      )}

      <AuditDetail item={selected} onClose={() => setSelected(null)} />
    </div>
  )
}

function AuditDetail({ item, onClose }: { item: AuditItem | null; onClose: () => void }) {
  const [rawOpen, setRawOpen] = useState(false)
  const changes = item ? auditChanges(item) : []
  const before = item ? prettyJson(item.beforeJson) : null
  const after = item ? prettyJson(item.afterJson) : null

  return (
    <Dialog
      isOpen={item !== null}
      onOpenChange={(open) => {
        if (!open) {
          setRawOpen(false)
          onClose()
        }
      }}
      width={560}
    >
      {item && (
        <>
          <DialogHeader title={headline(item)} subtitle={`${entryActionLabel(item)} · ${formatWhen(item.occurredAt)}`} onOpenChange={() => onClose()} />
          <div className="grid gap-4 p-4 sm:p-5">
            {changes.length > 0 ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-secondary">
                    <th scope="col" className="pb-2 font-medium">
                      Mục
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Trước
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      Sau
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {changes.map((c) => (
                    <tr key={c.label} className="align-top">
                      <th scope="row" className="py-2 pr-3 text-left font-medium text-secondary">
                        {c.label}
                      </th>
                      <td className="num break-words py-2 pr-3 text-secondary">{c.before}</td>
                      <td className="num break-words py-2 font-semibold text-primary">{c.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-secondary">Không có thông tin nào thay đổi mà ứng dụng hiển thị được. Xem dữ liệu gốc bên dưới.</p>
            )}

            <Collapsible
              isOpen={rawOpen}
              onOpenChange={setRawOpen}
              chevronPosition="start"
              trigger={<span className="text-sm font-semibold text-secondary">Dữ liệu gốc</span>}
            >
              <div className="grid gap-3 pt-2">
                {before && (
                  <pre className="max-h-48 overflow-auto rounded bg-muted p-3 text-xs text-primary" aria-label="Trước thay đổi">
                    {before}
                  </pre>
                )}
                {after && (
                  <pre className="max-h-48 overflow-auto rounded bg-muted p-3 text-xs text-primary" aria-label="Sau thay đổi">
                    {after}
                  </pre>
                )}
              </div>
            </Collapsible>
          </div>
        </>
      )}
    </Dialog>
  )
}
