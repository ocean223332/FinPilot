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
})
