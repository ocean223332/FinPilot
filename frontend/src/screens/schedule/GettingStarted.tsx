import { useState } from 'react'
import { Check, FileSpreadsheet, Sparkles } from 'lucide-react'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { useShop } from '@/app/use-shop'
import { Panel } from '@/components/page'
import { demoShop } from '@/lib/demo'
import type { Repeat } from '@/lib/repeat'
import type { Direction } from '@/lib/types'
import { cn } from '@/lib/utils'

const HIDDEN_KEY = 'fp-getting-started-hidden'

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

interface GettingStartedProgress {
  balance: boolean
  income: boolean
  payments: boolean
}

/** Which of the three first steps a shop has done; a step counts once anything of its kind was ever entered. */
function progressOf(data: { balance: unknown; obligations: { direction: Direction }[] }): GettingStartedProgress {
  return {
    balance: data.balance !== null,
    income: data.obligations.some((o) => o.direction === 'In'),
    payments: data.obligations.some((o) => o.direction === 'Out'),
  }
}

/**
 * The first visit in three steps: how much money there is now, the money that comes in regularly, the big payments
 * ahead. Each step opens the right form (receipts preset to repeat weekly); the sample shop is one tap away for an
 * owner who wants to look before typing. Gone once all three are done, or when the owner hides it after step 1.
 */
export function GettingStarted({ onAdd }: { onAdd: (direction: Direction, repeat: Repeat) => void }) {
  const { data, write, today } = useShop()
  const [hidden, setHidden] = useState(readHidden)
  if (!data) return null
  const done = progressOf(data)
  if (hidden || (done.balance && done.income && done.payments)) return null

  function hide() {
    setHidden(true)
    try {
      localStorage.setItem(HIDDEN_KEY, '1')
    } catch {
      // Hidden for this visit only.
    }
  }

  const steps = [
    {
      done: done.balance,
      title: 'Nhập số tiền đang có',
      text: 'Tiền trong tài khoản cộng tiền mặt. Ô nhập ngay bên dưới.',
      action: !done.balance && (
        <Button size="sm" variant="primary" label="Nhập ngay" onClick={() => document.getElementById('balance-amount')?.focus()} />
      ),
    },
    {
      done: done.income,
      title: 'Thêm các khoản thu đều đặn',
      text: 'Tiền sàn, COD, khách quen trả… Chọn “Lặp lại hàng tuần” để không phải nhập từng lần.',
      action: done.balance && !done.income && <Button size="sm" label="Thêm khoản thu" onClick={() => onAdd('In', 'weekly')} />,
    },
    {
      done: done.payments,
      title: 'Thêm các khoản chi lớn sắp tới',
      text: 'Nhập hàng, lương, tiền mặt bằng… Chỉ cần những khoản lớn trong 8 tuần tới.',
      action: done.balance && !done.payments && <Button size="sm" label="Thêm khoản chi" onClick={() => onAdd('Out', 'none')} />,
    },
  ]
  const next = steps.findIndex((s) => !s.done)

  return (
    <Panel title="Bắt đầu trong 3 bước" titleId="getting-started-title">
      <ol className="grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li
            key={s.title}
            aria-current={i === next ? 'step' : undefined}
            className={cn('flex gap-3 rounded-[var(--radius-container)] border p-3', i === next && 'border-accent bg-accent-muted', s.done && 'opacity-70')}
          >
            <span
              aria-hidden="true"
              className={cn('grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold', s.done ? 'bg-ok text-on-success' : i === next ? 'bg-accent text-on-accent' : 'bg-muted text-secondary')}
            >
              {s.done ? <Check className="size-4" /> : i + 1}
            </span>
            <div className="grid min-w-0 gap-1.5">
              <p className="font-semibold">
                {s.title}
                {s.done && <span className="sr-only"> (đã xong)</span>}
              </p>
              <p className="text-sm text-secondary">{s.text}</p>
              {s.action && <div>{s.action}</div>}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
        <span className="text-sm text-secondary">Chưa muốn nhập?</span>
        <Button size="sm" label="Xem ví dụ shop mẫu" icon={<Icon icon={Sparkles} />} onClick={() => void write((r) => r.replaceAll(demoShop(today)))} />
        <Button size="sm" label="Nhập từ file Excel/CSV" icon={<Icon icon={FileSpreadsheet} />} href="#nhap-file" />
        {done.balance && <Button size="sm" variant="ghost" label="Ẩn hướng dẫn" onClick={hide} className="ml-auto" />}
      </div>
    </Panel>
  )
}
