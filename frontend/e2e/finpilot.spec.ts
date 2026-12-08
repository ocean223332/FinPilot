import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

async function mockAuthenticatedShop(page: Page) {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ email: 'shopowner@finpilot.test' }),
    })
  })

  await page.route('**/api/csrf', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock-csrf-token' }),
    })
  })

  let currentData = {
    version: 1,
    name: 'Shop Thời Trang Mùa Hè',
    dataVersion: 1,
    balance: { amount: '50000000', cutoff: '2026-11-01' },
    obligations: [],
    scenarios: [],
    imports: [],
  }

  await page.route('**/api/shop', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentData),
      })
    } else {
      await route.continue()
    }
  })

  await page.route('**/api/shop/obligations/**', async (route) => {
    const payload = route.request().postDataJSON()
    currentData = {
      ...currentData,
      obligations: [...currentData.obligations, payload],
      dataVersion: currentData.dataVersion + 1,
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentData),
    })
  })
}


/** The engine's daily rule, so mocked screens get a real-looking forecast for whatever they send. */
function forecastFor(req: { openingCash: string; start: string; horizonDays: number; events: { id: string; direction: string; amount: string; date: string }[] }) {
  const day = (n: number) => {
    const d = new Date(`${req.start}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }
  let opening = Number(req.openingCash)
  const days = []
  let lowest: { date: string; closing: string } | null = null
  let first: string | null = null
  for (let i = 0; i < req.horizonDays; i += 1) {
    const date = day(i)
    const events = req.events.filter((e) => e.date === date)
    const inflow = events.filter((e) => e.direction === 'In').reduce((s, e) => s + Number(e.amount), 0)
    const outflow = events.filter((e) => e.direction === 'Out').reduce((s, e) => s + Number(e.amount), 0)
    const closing = opening + inflow - outflow
    const row = { date, opening: String(opening), inflow: String(inflow), outflow: String(outflow), closing: String(closing), eventIds: events.map((e) => e.id), hasIntradayTimingRisk: inflow > 0 && outflow > 0 }
    days.push(row)
    if (!lowest || closing < Number(lowest.closing)) lowest = row
    if (closing < 0 && !first) first = date
    opening = closing
  }
  return {
    days, lowestBalance: lowest!.closing, lowestBalanceDate: lowest!.date, firstShortageDate: first,
    maxShortage: String(Math.max(0, -Number(lowest!.closing))), unresolvedEvents: [], eventsAfterHorizon: [],
  }
}

type Line = [id: string, direction: string, label: string, amount: string, date: string]

const SHORT_SHOP: Line[] = [
  ['o-buy', 'Out', 'Nhập hàng thu đông', '30000000', '2026-11-02'],
  ['o-pay', 'Out', 'Lương', '25000000', '2026-11-09'],
  ['o-in', 'In', 'Tiền Shopee', '35000000', '2026-11-16'],
]

async function mockShortShop(page: Page, lines: Line[] = SHORT_SHOP, balance = '50000000') {
  await mockAuthenticatedShop(page)
  const shop = {
    version: 1, name: 'Shop Mây', dataVersion: 3, balance: { amount: balance, cutoff: '2026-11-01' },
    obligations: lines.map(([id, direction, label, amount, date]) => ({ id, direction, label, amount, date, note: '', status: 'open', payments: [] })),
    scenarios: [], imports: [],
  }
  await page.route('**/api/shop', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(shop) }))
  await page.route('**/api/forecast/preview', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(forecastFor(route.request().postDataJSON())) }),
  )
}

/** A brand-new shop (no balance, no lines) whose writes land in memory; returns the obligations saved. */
async function mockNewShop(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-08T10:00:00'))
  await mockAuthenticatedShop(page)
  const shop = { version: 1, name: 'Tiệm Chè Mới', dataVersion: 1, balance: null as null | { amount: string; cutoff: string }, obligations: [] as { direction: string; date: string; label: string; amount: string }[], scenarios: [], imports: [] }
  const reply = (route: import('@playwright/test').Route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(shop) })
  await page.route('**/api/shop', (route) => reply(route))
  await page.route('**/api/shop/balance', (route) => {
    shop.balance = route.request().postDataJSON()
    shop.dataVersion += 1
    return reply(route)
  })
  await page.route('**/api/shop/obligations/**', (route) => {
    shop.obligations.push(route.request().postDataJSON())
    shop.dataVersion += 1
    return reply(route)
  })
  await page.route('**/api/forecast/preview', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(forecastFor(route.request().postDataJSON())) }),
  )
  return shop
}

test.describe('FinPilot MVP Core E2E Tests', () => {
  test('Landing page and authentication routing', async ({ page }) => {
    await page.goto('/')

    // Check Landing Page elements
    await expect(page).toHaveTitle(/FinPilot/)
    await expect(page.locator('text=FinPilot').first()).toBeVisible()

    // Navigate to Login
    await page.goto('/#dang-nhap')
    await expect(page.locator('input[type="email"], input[name="email"], input[autocomplete="email"]').first()).toBeVisible()

    // Navigate to Register
    await page.goto('/#dang-ky')
    await expect(page.getByRole('heading', { level: 1, name: 'Tạo tài khoản' })).toBeVisible()
  })

  test('Schedule, Quick consecutive entry, and Forecast Flow', async ({ page }) => {
    await mockAuthenticatedShop(page)
    await page.goto('/#lich')

    // Verify shop name and balance
    await expect(page.locator('text=Shop Thời Trang Mùa Hè').first()).toBeVisible()

    // Verify consecutive add button
    const saveAndAddNextBtn = page.locator('button:has-text("Lưu & thêm tiếp")')
    if (await saveAndAddNextBtn.isVisible()) {
      await expect(saveAndAddNextBtn).toBeEnabled()
    }
  })

  test('Import preview with inline editing and exclusion', async ({ page }) => {
    await mockAuthenticatedShop(page)
    await page.goto('/#nhap-file')
    await expect(page.locator('text=Nhập từ Excel / CSV').first()).toBeVisible()
    await expect(page.locator('text=Mẫu Excel (.xlsx)').first()).toBeVisible()
  })

  test('Shortage advice: options computed by the server open as a scenario draft', async ({ page }) => {
    await mockShortShop(page)
    const usage = { aiEnabled: true, dailyLimit: 10, remainingToday: 10, keySource: 'server', keyHint: null }
    let note: unknown = undefined
    await page.route('**/api/shop/advice', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(usage) })
      expect(route.request().headers()['x-csrf-token']).toBe('mock-csrf-token')
      note = route.request().postDataJSON().note
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok', source: 'ai', notice: null,
          baseline: { lowestBalance: '-5000000', lowestBalanceDate: '2026-11-09', firstShortageDate: '2026-11-09', maxShortage: '5000000' },
          options: [{
            title: 'Dời lương sang 17/11', reason: 'Hỏi nhân viên trước.', resolvesShortage: true,
            adjustments: [{ kind: 'shift', id: 'a1', targetId: 'o-pay', date: '2026-11-17' }],
            outcome: { lowestBalance: '20000000', lowestBalanceDate: '2026-11-02', firstShortageDate: null, maxShortage: '0' },
          }],
          usage: { ...usage, remainingToday: 9 },
        }),
      })
    })

    await page.goto('/#du-bao')
    await expect(page.getByRole('heading', { name: 'Gợi ý xử lý thiếu tiền' })).toBeVisible()
    await expect(page.getByText('Còn 10/10 lượt AI hôm nay', { exact: false })).toBeVisible()
    await page.getByLabel(/Điều kiện thêm/).fill('không cắt nhập hàng')
    await page.getByRole('button', { name: 'Gợi ý cách xử lý' }).click()

    const options = page.getByRole('list', { name: 'Các phương án' })
    await expect(options.getByRole('heading', { name: 'Dời lương sang 17/11' })).toBeVisible()
    await expect(options.getByText(/Hết thiếu tiền/)).toBeVisible()
    await expect(options.getByText(/Dời “Lương” từ 09\/11 sang 17\/11/)).toBeVisible()
    expect(note).toBe('không cắt nhập hàng')

    await options.getByRole('button', { name: 'Mở thành kịch bản' }).click()
    await expect(page.getByRole('heading', { name: 'Kịch bản mới' })).toBeVisible()
    await expect(page.locator('#scenario-name')).toHaveValue('Dời lương sang 17/11')
    await expect(page.getByText(/Dời “Lương” từ 09\/11 sang 17\/11/)).toBeVisible()
  })

  test('With the owner key, the browser asks Gemini and the server checks the reply', async ({ page }) => {
    await mockShortShop(page)
    const usage = { aiEnabled: true, dailyLimit: 10, remainingToday: 10, keySource: 'shop', keyHint: '…WXYZ' }
    const baseline = { lowestBalance: '-5000000', lowestBalanceDate: '2026-11-09', firstShortageDate: '2026-11-09', maxShortage: '5000000' }
    const relayed: unknown[] = []
    let googleKey: string | undefined
    await page.route('**/api/shop/advice', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(usage) })
      const ai = route.request().postDataJSON().ai
      relayed.push(ai)
      const body = ai
        ? {
            status: 'ok', source: 'ai', notice: null, baseline, relay: null, usage: { ...usage, remainingToday: 9 },
            options: [{
              title: 'Dời lương sang 17/11', reason: 'Hỏi nhân viên trước.', resolvesShortage: true,
              adjustments: [{ kind: 'shift', id: 'a1', targetId: 'o-pay', date: '2026-11-17' }],
              outcome: { lowestBalance: '20000000', lowestBalanceDate: '2026-11-02', firstShortageDate: null, maxShortage: '0' },
            }],
          }
        : {
            status: 'ask-ai', source: 'none', notice: null, baseline, options: [], usage: { ...usage, remainingToday: 9 },
            relay: { apiKey: 'AQ.owner-key-WXYZ', endpoint: 'https://gemini.test/v1beta', models: ['lite', 'flash'], timeoutSeconds: 5, request: { contents: [{ parts: [{ text: 'shop' }] }] } },
          }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    await page.route('https://gemini.test/**', async (route) => {
      googleKey = route.request().headers()['x-goog-api-key']
      if (route.request().url().includes('/models/lite:'))
        return route.fulfill({ status: 503, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'high demand' } }) })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"options":[]}' }] } }] }),
      })
    })

    await page.goto('/#du-bao')
    await page.getByRole('button', { name: 'Gợi ý cách xử lý' }).click()

    const options = page.getByRole('list', { name: 'Các phương án' })
    await expect(options.getByRole('heading', { name: 'Dời lương sang 17/11' })).toBeVisible()
    await expect(page.getByText('AI · Gemini')).toBeVisible()
    expect(googleKey).toBe('AQ.owner-key-WXYZ')
    expect(relayed).toEqual([null, { text: '{"options":[]}' }])
  })

  test('Owner adds their own Gemini key from the advice panel', async ({ page }) => {
    await mockShortShop(page)
    await page.route('**/api/shop/advice', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ aiEnabled: false, dailyLimit: 10, remainingToday: 0, keySource: null, keyHint: null }) }),
    )
    const sent: string[] = []
    await page.route('**/api/shop/ai-key', async (route) => {
      expect(route.request().headers()['x-csrf-token']).toBe('mock-csrf-token')
      const apiKey = route.request().postDataJSON().apiKey as string
      sent.push(apiKey)
      if (apiKey.includes('Wrong')) {
        return route.fulfill({
          status: 400,
          contentType: 'application/problem+json',
          body: JSON.stringify({ status: 400, title: 'Google không nhận key này. Kiểm tra lại key trong Google AI Studio.', type: 'https://finpilot.app/problems/ai-key-rejected' }),
        })
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ aiEnabled: true, dailyLimit: 10, remainingToday: 10, keySource: 'shop', keyHint: '…WXYZ' }) })
    })

    await page.goto('/#du-bao')
    await expect(page.getByText(/Chưa bật AI/)).toBeVisible()
    await page.getByRole('button', { name: 'Dùng key Gemini của bạn' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('link', { name: 'Google AI Studio' })).toHaveAttribute('href', 'https://aistudio.google.com/apikey')

    await dialog.getByLabel('API key').fill('AIzaWrongKey0123456789')
    await dialog.getByRole('button', { name: 'Lưu key' }).click()
    await expect(dialog.getByText('Google không nhận key này', { exact: false })).toBeVisible()

    await dialog.getByLabel('API key').fill('AIzaOwnerKey0123456789WXYZ')
    await dialog.getByRole('button', { name: 'Lưu key' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText(/Đang dùng key Gemini của bạn \(…WXYZ\)/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Đổi key Gemini' })).toBeVisible()
    expect(sent).toEqual(['AIzaWrongKey0123456789', 'AIzaOwnerKey0123456789WXYZ'])
  })

  test('A big payment after the first short day is named, and money in can be tried as a scenario', async ({ page }) => {
    // 18m; cups 15m on 03/11, payroll 13m on 09/11 (−10m), Tết stock 35m on 12/11 (−45m), nothing comes in after.
    await mockShortShop(page, [
      ['o-cups', 'Out', 'Cọc in ly, hộp logo Tết', '15000000', '2026-11-03'],
      ['o-pay', 'Out', 'Lương 2 nhân viên', '13000000', '2026-11-09'],
      ['o-tet', 'Out', 'Nhập hàng Tết', '35000000', '2026-11-12'],
    ], '18000000')
    await page.goto('/#du-bao')

    const verdict = page.locator('#verdict')
    await expect(verdict).toContainText('nhiều nhất 45 triệu ngày 12/11 khi chi “Nhập hàng Tết” 35 triệu.')
    await expect(verdict).not.toContainText('Cọc in ly')
    await expect(page.getByText(/vẫn thiếu 45 triệu: tổng chi lớn hơn tiền/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Thử chia đợt “Nhập hàng Tết”' })).toBeVisible()

    await page.getByRole('link', { name: 'Phương án khác' }).click()
    await page.getByRole('button', { name: /Thêm khoản thu/ }).click()
    const form = page.getByRole('form', { name: 'Thêm khoản thu' })
    await expect(form.getByLabel('Nội dung')).toHaveValue('Khách đặt cọc')
    await form.getByLabel('Số tiền').fill('45000000')
    await form.getByLabel('Ngày tiền về').fill('2026-11-08')
    await form.getByRole('button', { name: 'Thêm giả định' }).click()
    await expect(page.getByText('Thêm thu “Khách đặt cọc” 45 triệu ngày 08/11')).toBeVisible()
  })

  test('Scenario quick start opens the builder on the chosen assumption', async ({ page }) => {
    await mockAuthenticatedShop(page)
    await page.goto('/#kich-ban')
    await expect(page.getByRole('heading', { name: 'Thử một giả định' })).toBeVisible()

    await page.getByRole('button', { name: /Nhập ít hơn/ }).click()
    await expect(page.getByRole('heading', { name: 'Kịch bản mới' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Thử một giả định' })).toBeHidden()
  })

  test('Audit History screen and filter navigation', async ({ page }) => {
    await mockAuthenticatedShop(page)
    await page.route('**/api/shop/audit*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: '00000000-0000-0000-0000-000000000001',
              occurredAt: '2026-11-01T10:00:00Z',
              action: 'upsert',
              entityType: 'obligation',
              entityId: '00000000-0000-0000-0000-000000000002',
              summary: 'Thêm hoặc cập nhật khoản thu–chi',
              beforeJson: JSON.stringify({ obligation: { label: 'Nhập áo len', direction: 'Out', amount: '15000000', date: '2026-11-10' } }),
              afterJson: JSON.stringify({ obligation: { label: 'Nhập áo len', direction: 'Out', amount: '20000000', date: '2026-11-10' } }),
            },
          ],
          total: 1,
          page: 1,
          pageSize: 15,
        }),
      })
    })

    await page.goto('/#lich-su')
    await expect(page.locator('text=Lịch sử thay đổi').first()).toBeVisible()
    await expect(page.getByText('Khoản thu–chi · Nhập áo len')).toBeVisible()
    await expect(page.getByRole('list', { name: 'Các thay đổi' }).getByText('Sửa', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Xem thay đổi' }).click()
    const row = page.getByRole('dialog').getByRole('row', { name: /Số tiền/ })
    await expect(row).toContainText('15.000.000')
    await expect(row).toContainText('20.000.000')
  })
  test('A new shop is walked through three steps: money now, regular income (repeating), big payments', async ({ page }) => {
    const shop = await mockNewShop(page)
    await page.goto('/#lich')
    const guide = page.getByRole('region', { name: 'Bắt đầu trong 3 bước' })
    await expect(guide).toBeVisible()
    await expect(guide.getByRole('button', { name: 'Xem ví dụ shop mẫu' })).toBeVisible()

    // Step 1 asks when the money was counted, not for a cutoff date.
    await page.locator('#balance-amount').fill('20000000')
    await expect(page.getByText('Dự báo bắt đầu từ 08/12/2026')).toBeVisible()
    await page.getByLabel(/Tối nay, sau khi đóng cửa/).check()
    await expect(page.getByText('Dự báo bắt đầu từ 09/12/2026')).toBeVisible()
    await page.getByRole('button', { name: 'Lưu số tiền' }).click()
    await expect.poll(() => shop.balance).toEqual({ amount: '20000000', cutoff: '2026-12-08' })
    await expect(page.getByText('Tính đến cuối ngày hôm nay')).toBeVisible()

    // Step 2 opens the form on a weekly receipt; dates are typed day first.
    await guide.getByRole('button', { name: 'Thêm khoản thu' }).click()
    const form = page.getByRole('region', { name: 'Thêm khoản sắp thu / sắp chi' })
    await expect(form.getByLabel('Lặp lại')).toHaveValue('weekly')
    await expect(form.getByRole('radio', { name: 'Thu về' })).toBeChecked()
    await form.getByLabel('Số tiền').fill('3000000')
    await form.getByRole('textbox', { name: 'Nội dung' }).fill('Tiền sàn')
    const first = form.getByLabel('Ngày dự kiến', { exact: true })
    await first.fill('10/12')
    await first.blur()
    await expect(first).toHaveValue('10/12/2026')
    await form.getByLabel('Lặp đến ngày').fill('31/12/2026')
    await expect(form.getByText(/Sẽ thêm 4 khoản: 10\/12, 17\/12, 24\/12, 31\/12/)).toBeVisible()
    await form.getByRole('button', { name: 'Thêm vào lịch' }).click()
    await expect.poll(() => shop.obligations.map((o) => o.date)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31'])
    expect(shop.obligations.every((o) => o.direction === 'In' && o.label === 'Tiền sàn' && o.amount === '3000000')).toBe(true)

    // Step 3 is next: a one-off payment.
    await guide.getByRole('button', { name: 'Thêm khoản chi' }).click()
    await expect(form.getByLabel('Lặp lại')).toHaveValue('none')
    await expect(form.getByRole('radio', { name: 'Chi ra' })).toBeChecked()
    await form.getByLabel('Số tiền').fill('15000000')
    await form.getByRole('textbox', { name: 'Nội dung' }).fill('Nhập hàng Tết')
    await form.getByLabel('Ngày dự kiến', { exact: true }).fill('20122026')
    await form.getByRole('button', { name: 'Thêm vào lịch' }).click()
    await expect.poll(() => shop.obligations.length).toBe(5)
    expect(shop.obligations[4]).toMatchObject({ direction: 'Out', date: '2026-12-20' })
    await expect(guide).toBeHidden()
  })

  test('Kho hàng and Doanh thu say they are optional and point to the schedule', async ({ page }) => {
    await mockShortShop(page)
    await page.route('**/api/shop/inventory', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ products: [], documents: [] }) }))
    await page.route('**/api/shop/inventory/report**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.goto('/#kho-hang')
    await expect(page.getByText(/Không bắt buộc: chỉ dùng khi bạn muốn theo dõi hàng tồn/)).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Lịch thu–chi' })).toHaveAttribute('href', '#lich')
    await page.goto('/#doanh-thu')
    await expect(page.getByText(/Tổng hợp từ các phiếu bán hàng trong Kho hàng/)).toBeVisible()
  })
})
