import { useState } from 'react'
import type { FormEvent } from 'react'
import { PencilLine } from 'lucide-react'
import { useShop } from '@/app/use-shop'
import { MoneyInput } from '@/components/MoneyInput'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { DateInput, Field, FieldLabel } from '@/components/fields'
import { Panel } from '@/components/page'
import { StatGrid, StatTile } from '@/components/readout'
import { addDays, formatDate, isValidIsoDate } from '@/lib/date'
import { formatVnd, isNegative } from '@/lib/money'
import type { Money } from '@/lib/types'

type When = 'morning' | 'evening' | 'other'

/** The balance's cutoff in words: owners think "this morning" or "tonight", not "the end of yesterday". */
function cutoffWords(cutoff: string, today: string): string {
  if (cutoff === addDays(today, -1)) return 'Tính đến đầu ngày hôm nay'
  if (cutoff === today) return 'Tính đến cuối ngày hôm nay'
  return `Tính đến hết ngày ${formatDate(cutoff)}`
}

function whenOf(cutoff: string, today: string): When {
  return cutoff === addDays(today, -1) ? 'morning' : cutoff === today ? 'evening' : 'other'
}

/**
 * The confirmed closing balance next to what is still to come in and go out. Editing (or having no balance yet)
 * turns it into the balance form. The form asks when the amount was counted (this morning, tonight, another day)
 * rather than for a cutoff date: this morning means everything up to the end of yesterday.
 */
export function BalanceTicket({ totalIn, totalOut, countIn, countOut }: { totalIn: Money; totalOut: Money; countIn: number; countOut: number }) {
  const { data, write, today } = useShop()
  const balance = data?.balance ?? null
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState('')
  const [when, setWhen] = useState<When>('morning')
  const [otherDay, setOtherDay] = useState(() => addDays(today, -2))
  const [showErrors, setShowErrors] = useState(false)

  const open = editing || !balance
  const cutoff = when === 'morning' ? addDays(today, -1) : when === 'evening' ? today : otherDay
  const errors = {
    amount: /^\d+$/.test(amount) ? undefined : 'Nhập số tiền đang có (có thể là 0)',
    cutoff: !isValidIsoDate(cutoff) ? 'Chọn ngày' : cutoff > today ? 'Không chọn ngày sau hôm nay' : undefined,
  }

  function start() {
    setAmount(balance?.amount ?? '')
    const was = balance ? whenOf(balance.cutoff, today) : 'morning'
    setWhen(was)
    if (balance && was === 'other') setOtherDay(balance.cutoff)
    setShowErrors(false)
    setEditing(true)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (errors.amount || errors.cutoff) {
      setShowErrors(true)
      return
    }
    if (await write((r) => r.setBalance({ amount, cutoff }))) setEditing(false)
  }

  if (!open && balance) {
    return (
      <section aria-labelledby="balance-title">
        <h2 id="balance-title" className="sr-only">
          Số tiền đang có và các khoản sắp tới
        </h2>
        <StatGrid className="sm:grid-cols-3">
          <StatTile
            label="Số tiền đang có"
            value={formatVnd(balance.amount)}
            negative={isNegative(balance.amount)}
            sub={cutoffWords(balance.cutoff, today)}
            action={<Button variant="secondary" size="sm" label="Cập nhật số tiền" icon={<Icon icon={PencilLine} />} onClick={start} />}
          />
          <StatTile label="Sắp thu" value={countIn ? `+${formatVnd(totalIn)}` : formatVnd(totalIn)} sub={countIn > 0 && `${countIn} khoản chưa thu`} />
          <StatTile label="Sắp chi" value={countOut ? `−${formatVnd(totalOut)}` : formatVnd(totalOut)} sub={countOut > 0 && `${countOut} khoản chưa trả`} />
        </StatGrid>
      </section>
    )
  }

  const choices: { value: When; label: string; hint: string }[] = [
    { value: 'morning', label: 'Sáng nay, trước khi bán', hint: 'Chưa có khoản thu–chi nào của hôm nay' },
    { value: 'evening', label: 'Tối nay, sau khi đóng cửa', hint: 'Đã gồm hết thu–chi của hôm nay' },
    { value: 'other', label: 'Cuối một ngày khác', hint: 'Số đếm từ mấy hôm trước' },
  ]

  return (
    <Panel title={balance ? 'Cập nhật số tiền đang có' : 'Bạn đang có bao nhiêu tiền?'} titleId="balance-form-title">
      <form onSubmit={submit} noValidate className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0">
          <FieldLabel htmlFor="balance-amount">Số tiền đang có (tài khoản ngân hàng + tiền mặt)</FieldLabel>
          <MoneyInput
            id="balance-amount"
            value={amount}
            onValueChange={setAmount}
            error={showErrors ? errors.amount : undefined}
            placeholder="VD: 50.000.000"
            className="fp-input-lg"
          />
          <p className="mt-1.5 text-sm text-secondary">Cộng hết tiền trong các tài khoản và tiền mặt ở két. Không cần chính xác từng đồng.</p>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 block text-[length:var(--text-label-size)] font-medium text-secondary">Số tiền này đếm lúc nào?</legend>
          <div className="grid gap-1.5">
            {choices.map((c) => (
              <label key={c.value} className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-element)] border px-3 py-2 has-[:checked]:border-accent has-[:checked]:bg-accent-muted">
                <input type="radio" name="balance-when" value={c.value} checked={when === c.value} onChange={() => setWhen(c.value)} className="mt-1 accent-[var(--color-accent)]" />
                <span>
                  <span className="block font-semibold">{c.label}</span>
                  <span className="block text-sm text-secondary">{c.hint}</span>
                </span>
              </label>
            ))}
          </div>
          {when === 'other' && (
            <Field id="balance-cutoff" label="Số tiền cuối ngày" error={showErrors ? errors.cutoff : undefined} className="mt-3">
              <DateInput
                id="balance-cutoff"
                value={otherDay}
                max={today}
                onValueChange={setOtherDay}
                invalid={showErrors && Boolean(errors.cutoff)}
                describedBy="balance-cutoff-error"
              />
            </Field>
          )}
          {!errors.cutoff && (
            <p className="mt-2 text-sm text-secondary">
              Dự báo bắt đầu từ <strong className="num">{formatDate(addDays(cutoff, 1))}</strong>: các khoản thu–chi trước ngày này coi như đã nằm trong số tiền trên.
            </p>
          )}
        </fieldset>
        <div className="flex gap-2 lg:col-span-2 lg:justify-end">
          <Button type="submit" variant="primary" size="lg" label="Lưu số tiền" className="flex-1 sm:flex-none" />
          {balance && <Button type="button" variant="ghost" size="lg" label="Hủy" onClick={() => setEditing(false)} />}
        </div>
      </form>
    </Panel>
  )
}
