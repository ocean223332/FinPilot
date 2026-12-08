import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, KeyRound, Lightbulb, X } from 'lucide-react'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { useShop } from '@/app/use-shop'
import { TextField } from '@/components/fields'
import { Panel } from '@/components/page'
import { ADVICE_SCENARIO_HREF, adviseOn, fetchAdviceUsage, handOffAdvice } from '@/lib/advice'
import type { AdviceOption, AdviceResponse, AdviceUsage } from '@/lib/advice'
import { ApiError } from '@/lib/api'
import { formatDayMonth } from '@/lib/date'
import { formatVnd } from '@/lib/money'
import type { CashEvent } from '@/lib/types'
import { describeAdjustment } from '../scenarios/describe'
import { AiKeyDialog } from './AiKeyDialog'

function errorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 0) return 'Không kết nối được máy chủ. Thử lại sau.'
  return 'Chưa lấy được gợi ý. Thử lại sau.'
}

/** "Hết thiếu tiền · thấp nhất 3.200.000 ₫ ngày 14/01" — numbers from the engine, never from the model. */
function OutcomeLine({ option }: { option: AdviceOption }) {
  const { outcome } = option
  return option.resolvesShortage ? (
    <p className="text-sm font-semibold text-ok">
      Hết thiếu tiền · thấp nhất <span className="num">{formatVnd(outcome.lowestBalance)}</span> ngày {formatDayMonth(outcome.lowestBalanceDate)}
    </p>
  ) : (
    <p className="text-sm font-semibold text-shortage">
      Đỡ hơn nhưng vẫn thiếu <span className="num">{formatVnd(outcome.maxShortage)}</span>
      {outcome.firstShortageDate && ` từ ${formatDayMonth(outcome.firstShortageDate)}`}
    </p>
  )
}

/**
 * Ways out of the coming shortage. Gemini is asked (by the owner's browser with their own key, else by the server) or the app's
 * own rules are used; the server checks every change against the real schedule
 * and recomputes each option with the forecast engine. Opening one makes a scenario draft; the real schedule never changes here.
 */
export function AdvicePanel() {
  const { baseline, baselineFingerprint } = useShop()
  const [usage, setUsage] = useState<AdviceUsage | null>(null)
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answer, setAnswer] = useState<{ fingerprint: string; note: string; response: AdviceResponse } | null>(null)
  const [dismissed, setDismissed] = useState<Set<number>>(() => new Set())
  const [keyOpen, setKeyOpen] = useState(false)

  useEffect(() => {
    const c = new AbortController()
    fetchAdviceUsage(c.signal).then(setUsage, () => {})
    return () => c.abort()
  }, [])

  const byId = useMemo(() => new Map<string, CashEvent>((baseline?.events ?? []).map((e) => [e.id, e])), [baseline])
  // Advice is about the schedule it was computed from; after an edit it is stale and hidden.
  const stale = answer !== null && answer.fingerprint !== baselineFingerprint
  const response = answer && !stale ? answer.response : null
  const options = response?.options.filter((_, i) => !dismissed.has(i)) ?? []

  async function ask() {
    setLoading(true)
    setError(null)
    try {
      const result = await adviseOn(note)
      setAnswer({ fingerprint: baselineFingerprint, note: note.trim(), response: result })
      setUsage(result.usage)
      setDismissed(new Set())
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }

  const ai = usage?.aiEnabled ?? false
  const spent = ai && usage!.remainingToday === 0

  return (
    <Panel
      title="Gợi ý xử lý thiếu tiền"
      titleId="advice-title"
      action={response && <Badge variant={response.source === 'ai' ? 'success' : 'neutral'} label={response.source === 'ai' ? 'AI · Gemini' : 'Gợi ý cơ bản'} />}
      bodyClassName="grid gap-4"
    >
      <p className="text-sm text-secondary">
        FinPilot đề xuất vài cách để không bị âm tiền và tự tính lại từng cách. Lịch thu–chi không bị sửa: bạn chọn một cách để mở thành kịch bản rồi
        mới quyết định.
      </p>

      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <TextField
          id="advice-note"
          label="Điều kiện thêm"
          isOptional
          placeholder="Ví dụ: không dời lương nhân viên"
          maxLength={300}
          value={note}
          onChange={setNote}
        />
        <Button
          variant="primary"
          size="lg"
          label={response ? 'Gợi ý lại' : 'Gợi ý cách xử lý'}
          icon={<Icon icon={Lightbulb} />}
          isLoading={loading}
          onClick={() => void ask()}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-64 text-xs text-secondary">
          {ai
            ? `${usage!.keySource === 'shop' ? `Đang dùng key Gemini của bạn (${usage!.keyHint ?? ''}). ` : ''}Tên khoản, số tiền, ngày và số liệu kho được gửi tới Google Gemini để tạo gợi ý; không gửi email hay tài khoản. ${
                spent ? 'Hôm nay đã hết lượt AI, ứng dụng sẽ dùng gợi ý cơ bản.' : `Còn ${usage!.remainingToday}/${usage!.dailyLimit} lượt AI hôm nay.`
              }`
            : 'Chưa bật AI: ứng dụng dùng gợi ý cơ bản, tính trên máy chủ, không gửi dữ liệu ra ngoài. Có key Gemini (miễn phí) thì gợi ý sẽ do AI đề xuất.'}
        </p>
        {usage && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Icon icon={KeyRound} />}
            label={usage.keySource === 'shop' ? 'Đổi key Gemini' : 'Dùng key Gemini của bạn'}
            onClick={() => setKeyOpen(true)}
          />
        )}
      </div>
      <AiKeyDialog open={keyOpen} usage={usage} onClose={() => setKeyOpen(false)} onChange={setUsage} />

      <div aria-live="polite" className="grid gap-4">
        {error && <p className="text-sm font-medium text-shortage">{error}</p>}
        {stale && <p className="text-sm text-secondary">Lịch thu–chi vừa thay đổi, gợi ý cũ không còn đúng. Bấm “Gợi ý cách xử lý” để tính lại.</p>}
        {response?.notice && <Banner status="info" collapsible={false} title={response.notice} />}
        {response?.source === 'rules' && answer?.note && (
          <p className="text-sm text-secondary">
            Gợi ý cơ bản chưa đọc “Điều kiện thêm” (“{answer.note}”), nên có thể đề xuất điều bạn không muốn. Dùng key Gemini để AI làm theo
            điều kiện.
          </p>
        )}
        {response?.status === 'no-shortage' && <p className="text-sm text-secondary">Lịch hiện tại không bị thiếu tiền, không cần xử lý.</p>}
        {response?.status === 'no-options' && (
          <p className="text-sm text-secondary">
            Chưa tìm được cách nào đủ chắc chắn.{' '}
            <a href="#kich-ban" className="font-semibold underline underline-offset-4">
              Tự thử một kịch bản
            </a>
            .
          </p>
        )}

        {options.length > 0 && (
          <ol aria-label="Các phương án" className="grid gap-3 xl:grid-cols-3">
            {response!.options.map((option, i) =>
              dismissed.has(i) ? null : (
                <li key={i} className="min-w-0">
                  <Card padding={0} className="grid h-full content-start gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 break-words font-bold">{option.title}</h3>
                      <IconButton
                        variant="ghost"
                        size="sm"
                        label={`Bỏ qua phương án “${option.title}”`}
                        icon={<Icon icon={X} />}
                        onClick={() => setDismissed(new Set(dismissed).add(i))}
                      />
                    </div>
                    <OutcomeLine option={option} />
                    <ul className="grid list-disc gap-1 pl-5 text-sm">
                      {option.adjustments.map((a) => (
                        <li key={a.id}>{describeAdjustment(a, byId)}</li>
                      ))}
                    </ul>
                    {option.reason && <p className="text-sm text-secondary">{option.reason}</p>}
                    <Button
                      className="justify-self-start"
                      variant="secondary"
                      size="sm"
                      label="Mở thành kịch bản"
                      endContent={<Icon icon={ArrowRight} />}
                      onClick={() => {
                        handOffAdvice(option)
                        window.location.hash = ADVICE_SCENARIO_HREF
                      }}
                    />
                  </Card>
                </li>
              ),
            )}
          </ol>
        )}
      </div>
    </Panel>
  )
}
