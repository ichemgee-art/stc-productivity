import { expect, test } from '@playwright/test'

test('public login screen is healthy and branded as STC Productivity', async ({ page }) => {
  await page.goto('/login')

  await expect(page).toHaveTitle(/STC Productivity/i)
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
  await expect(page.locator('#login-email')).toBeVisible()
  await expect(page.locator('#login-password')).toBeVisible()
  await expect(page.getByRole('button', { name: 'دخول للنظام' })).toBeDisabled()
  const visibleLogo = page.locator('img[alt="STC Productivity"]:visible').first()
  await expect(visibleLogo).toBeVisible()
  await expect(visibleLogo).toHaveAttribute('src', '/productivity-logo.png')
  await expect.poll(() => visibleLogo.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
  const companyLogo = page.locator('img[alt="STC Specialized Trading & Construction"]:visible').first()
  await expect(companyLogo).toBeVisible()
  await expect(companyLogo).toHaveAttribute('src', '/stc-logo-clean.png')
  await expect.poll(() => companyLogo.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
  await expect(companyLogo).toHaveCSS('padding-top', '0px')
  await expect(companyLogo).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/productivity-favicon.png')
  expect((await page.request.get('/productivity-favicon.png')).ok()).toBeTruthy()
})

test('signed-out users cannot open protected routes', async ({ page }) => {
  await page.goto('/project-progress')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
})
