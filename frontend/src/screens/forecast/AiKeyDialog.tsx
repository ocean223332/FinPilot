import { useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { TextField } from '@/components/fields'
import { removeAiKey, saveAiKey } from '@/lib/advice'
import type { AdviceUsage } from '@/lib/advice'
import { ApiError } from '@/lib/api'

function errorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 400) return e.message
  if (e instanceof ApiError && e.status === 0) return 'Không kết nối được máy chủ. Thử lại sau.'
  return 'Chưa lưu được key. Thử lại sau.'
}

/**
 * The owner's own Gemini key: free from Google AI Studio, checked with Google before it is saved, stored encrypted on the server
 * and never shown again (only "…AB12").
 */
export function AiKeyDialog({ open, usage, onClose, onChange }: { open: boolean; usage: AdviceUsage | null; onClose: () => void; onChange: (usage: AdviceUsage) => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const own = usage?.keySource === 'shop'

  function close() {
    setKey('')
    setError(null)
    onClose()
  }

  async function run(action: 'save' | 'remove') {
    setBusy(action)
    setError(null)
    try {
      onChange(action === 'save' ? await saveAiKey(key) : await removeAiKey())
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog isOpen={open} onOpenChange={(o) => !o && close()} width={520}>
      <DialogHeader title="Dùng key Gemini của bạn" subtitle={own ? `Đang dùng key ${usage?.keyHint ?? ''}` : 'Miễn phí, khoảng 2 phút'} onOpenChange={() => close()} />
      <form
        className="grid gap-4 p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (key.trim()) void run('save')
        }}
      >
        <ol className="grid list-decimal gap-1 pl-5 text-sm">
          <li>
            Mở{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
              Google AI Studio
            </a>{' '}
            và đăng nhập bằng tài khoản Google.
          </li>
          <li>Bấm “Create API key”, rồi copy key (thường bắt đầu bằng AIza hoặc AQ.).</li>
          <li>Dán vào ô dưới đây và bấm Lưu.</li>
        </ol>

        <TextField
          id="ai-key"
          label={own ? 'Key mới' : 'API key'}
          type="password"
          autoComplete="off"
          placeholder="AIza… hoặc AQ.…"
          maxLength={300}
          value={key}
          onChange={setKey}
          error={error ?? undefined}
        />

        <p className="text-xs text-secondary">
          FinPilot hỏi Google xem key có dùng được không rồi mới lưu. Key được mã hóa trên máy chủ, chỉ dùng cho gợi ý của shop này và không hiện lại.
          Khi gợi ý, tên khoản, số tiền, ngày và số liệu kho được gửi tới Google Gemini. Với gói miễn phí, Google có thể dùng dữ liệu đó để cải thiện
          sản phẩm.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {own ? (
            <Button variant="ghost" label="Xóa key" isLoading={busy === 'remove'} isDisabled={busy !== null} onClick={() => void run('remove')} />
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" label="Hủy" onClick={close} isDisabled={busy !== null} />
            <Button variant="primary" type="submit" label="Lưu key" isLoading={busy === 'save'} isDisabled={!key.trim() || busy !== null} />
          </div>
        </div>
      </form>
    </Dialog>
  )
}
