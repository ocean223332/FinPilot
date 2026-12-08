import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { useShop } from '@/app/use-shop'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@astryxdesign/core/Button'
import { Chip, DateInput, DirectionToggle, Field, FieldLabel, Select, TextField } from '@/components/fields'
import { addDays, formatDate, formatDayMonth, isValidIsoDate } from '@/lib/date'
import { HORIZON_DAYS } from '@/lib/shop'
import { MAX_REPEATS, REPEAT_LABELS, repeatDates } from '@/lib/repeat'
import type { Repeat } from '@/lib/repeat'
import { MAX_MONEY_DIGITS } from '@/lib/money'
import { validateDraft } from '@/lib/shop'
import type { ObligationDraft } from '@/lib/shop'

const NAME_CHIPS = {
  Out: ['Nhập hàng', 'Lương', 'Thuê mặt bằng', 'Quảng cáo', 'Phí ship'],
  In: ['Tiền sàn', 'COD', 'Khách trả nợ'],
} as const

/**
 * One obligation: direction, amount, what it is and when. Amount first, with a 000 key, name chips and date
 * shortcuts so a phone user rarely types more than digits. Missing fields are errors, never zero.
 * Lays out in one column when narrow (side panel) and two when wide (inline edit). With `allowRepeat` a line can repeat
 * (weekly, fortnightly, monthly) up to an end date: `onSubmit` then gets every date, one line to save per date.
 */
export function ObligationForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  minDate,
  allowContinue = false,
  allowRepeat = false,
  initialRepeat = 'none',
}: {
  initial: ObligationDraft
  submitLabel: string
  onSubmit: (draft: ObligationDraft, keepOpen: boolean, dates: string[]) => Promise<boolean>
  onCancel?: () => void
  /** Dates before this are flagged (they would land before the forecast starts). */
  minDate?: string
  allowContinue?: boolean
  allowRepeat?: boolean
  initialRepeat?: Repeat
}) {
  const { today } = useShop()
  const uid = useId()
  const [draft, setDraft] = useState(initial)
  const [showErrors, setShowErrors] = useState(false)
  const [lastSaved, setLastSaved] = useState<string | null>(null)
  const [repeat, setRepeat] = useState<Repeat>(initialRepeat)
  // Null means "to the end of the forecast": the end date follows the first date until the owner picks one.
  const [until, setUntil] = useState<string | null>(null)
  const repeating = allowRepeat && repeat !== 'none'
  const defaultUntil = isValidIsoDate(draft.date) ? addDays(draft.date, HORIZON_DAYS - 1) : ''
  const repeatUntil = until ?? defaultUntil
  const dates = repeating ? repeatDates(draft.date, repeat, repeatUntil) : [draft.date]
  const errors: Partial<Record<'direction' | 'label' | 'amount' | 'date' | 'until', string>> = validateDraft(draft)
  if (!errors.date && minDate && isValidIsoDate(draft.date) && draft.date < minDate) {
    errors.date = `Ngày này đã nằm trong số tiền đang có. Chọn từ ${formatDayMonth(minDate)} trở đi`
  }
  if (repeating && !errors.date) {
    if (!isValidIsoDate(repeatUntil)) errors.until = 'Chọn ngày lặp đến'
    else if (repeatUntil < draft.date) errors.until = 'Ngày lặp đến phải sau ngày đầu tiên'
  }
  const visible = showErrors ? errors : {}
  const id = (name: string) => `${uid}-${name}`
  const shortcuts = [
    { label: 'Hôm nay', date: today },
    { label: '+7 ngày', date: addDays(today, 7) },
    { label: '+14 ngày', date: addDays(today, 14) },
  ].filter((s) => !minDate || s.date >= minDate)
  const chips = draft.direction ? NAME_CHIPS[draft.direction] : []

  async function handleSave(keepOpen: boolean, formEl?: HTMLFormElement) {
    if (Object.keys(errors).length > 0) {
      setShowErrors(true)
      requestAnimationFrame(() => formEl?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    const savedLabel = draft.label.trim()
    const success = await onSubmit({ ...draft, label: savedLabel, note: draft.note.trim() }, keepOpen, dates)
    if (success) {
      if (keepOpen) {
        setLastSaved(dates.length > 1 ? `Đã lưu ${dates.length} lần “${savedLabel}”.` : `Đã lưu “${savedLabel}”.`)
        setDraft((prev) => ({
          ...prev,
          label: '',
          amount: '',
          note: '',
        }))
        setShowErrors(false)
        requestAnimationFrame(() => {
          document.getElementById(id('amount'))?.focus()
        })
      } else {
        setDraft(initial)
        setRepeat(initialRepeat)
        setUntil(null)
        setShowErrors(false)
        setLastSaved(null)
      }
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    await handleSave(false, e.currentTarget)
  }

  return (
    <form onSubmit={submit} noValidate className="@container">
      <div className="grid gap-4 @xl:grid-cols-2">
        <div className="@xl:col-span-2">
          <DirectionToggle
            name={id('direction')}
            legend="Loại khoản"
            value={draft.direction}
            onChange={(direction) => setDraft({ ...draft, direction })}
            error={visible.direction}
          />
        </div>

        <div className="min-w-0">
          <FieldLabel htmlFor={id('amount')}>Số tiền</FieldLabel>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <MoneyInput
                id={id('amount')}
                value={draft.amount}
                onValueChange={(amount) => setDraft({ ...draft, amount })}
                error={visible.amount}
                placeholder="0"
                className="fp-input-lg"
              />
            </div>
            <Button
              type="button"
              size="lg"
              label="000"
              tooltip="Thêm ba số 0"
              aria-label="Thêm ba số 0"
              isDisabled={!draft.amount || draft.amount.length + 3 > MAX_MONEY_DIGITS}
              onClick={() => setDraft({ ...draft, amount: `${draft.amount}000` })}
              className="num"
            />
          </div>
        </div>

        <div className="min-w-0">
          <TextField
            id={id('label')}
            label="Nội dung"
            value={draft.label}
            maxLength={200}
            autoComplete="off"
            placeholder="VD: Nhập hàng, lương, tiền sàn…"
            onChange={(label) => setDraft({ ...draft, label })}
            error={visible.label}
          />
          {chips.length > 0 && (
            <div role="group" aria-label="Gợi ý nội dung" className="mt-2 flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <Chip key={c} pressed={draft.label === c} onClick={() => setDraft({ ...draft, label: c })}>
                  {c}
                </Chip>
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0">
          <Field id={id('date')} label="Ngày dự kiến" error={visible.date}>
            <DateInput
              id={id('date')}
              value={draft.date}
              min={minDate}
              onValueChange={(v) => setDraft({ ...draft, date: v })}
              invalid={Boolean(visible.date)}
              describedBy={`${id('date')}-error`}
            />
          </Field>
          <div role="group" aria-label="Chọn nhanh ngày" className="mt-2 flex flex-wrap gap-1.5">
            {shortcuts.map((s) => (
              <Chip key={s.label} pressed={draft.date === s.date} onClick={() => setDraft({ ...draft, date: s.date })}>
                {s.label} <span className="num font-normal text-secondary">{formatDayMonth(s.date)}</span>
              </Chip>
            ))}
          </div>
        </div>

        {allowRepeat && (
          <div className="grid min-w-0 gap-3 @xl:col-span-2 @xl:grid-cols-2">
            <Field id={id('repeat')} label="Lặp lại">
              <Select id={id('repeat')} value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
                  <option key={r} value={r}>
                    {REPEAT_LABELS[r]}
                  </option>
                ))}
              </Select>
            </Field>
            {repeating && (
              <Field id={id('until')} label="Lặp đến ngày" error={visible.until}>
                <DateInput
                  id={id('until')}
                  value={repeatUntil}
                  min={isValidIsoDate(draft.date) ? draft.date : undefined}
                  onValueChange={(v) => setUntil(v)}
                  invalid={Boolean(visible.until)}
                  describedBy={`${id('until')}-error`}
                />
              </Field>
            )}
            {repeating && !errors.date && !errors.until && (
              <p className="text-sm text-secondary @xl:col-span-2" aria-live="polite">
                Sẽ thêm <strong className="num">{dates.length}</strong> khoản: {dates.slice(0, 4).map(formatDayMonth).join(', ')}
                {dates.length > 4 && ` … ${formatDate(dates[dates.length - 1])}`}
                {dates.length === MAX_REPEATS && ` (tối đa ${MAX_REPEATS} khoản một lần)`}. Mỗi khoản sửa hoặc xoá riêng được.
              </p>
            )}
          </div>
        )}

        <div className="min-w-0">
          <TextField id={id('note')} label="Ghi chú" isOptional value={draft.note} maxLength={500} autoComplete="off" onChange={(note) => setDraft({ ...draft, note })} />
        </div>

        {lastSaved && (
          <p role="status" className="text-sm font-semibold text-ok @xl:col-span-2">
            ✓ {lastSaved} Có thể nhập tiếp khoản mới bên dưới.
          </p>
        )}

        {showErrors && Object.keys(errors).length > 0 && (
          <p role="alert" className="text-sm font-medium text-shortage @xl:col-span-2">
            Còn {Object.keys(errors).length} ô cần điền đúng trước khi lưu.
          </p>
        )}

        <div className="flex flex-wrap gap-2 @xl:col-span-2 @xl:justify-end">
          {onCancel && <Button type="button" variant="secondary" size="lg" label="Hủy" onClick={onCancel} />}
          {allowContinue && (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              label="Lưu & thêm tiếp"
              onClick={(e) => void handleSave(true, e.currentTarget.closest('form') ?? undefined)}
            />
          )}
          <Button type="submit" variant="primary" size="lg" label={submitLabel} className="flex-1 @xl:flex-none" />
        </div>
      </div>
    </form>
  )
}
