import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

/**
 * Automated accessibility check (axe, WCAG 2.1 A/AA rules) of the pages people use most.
 * Serious and critical findings fail the test; minor ones are listed in the report only.
 */
async function audit(page: Page, name: string) {
  // Let lazy-loaded pages and their data settle before checking.
  await page.waitForLoadState('networkidle');
  await expect(page.getByLabel('Loading')).toHaveCount(0);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = blocking.map((v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `${name}: accessibility problems`).toEqual([]);
}

test('sign-in page', async ({ page }) => {
  await page.goto('/login');
  await audit(page, 'Login');
});

test('daily pages of a project manager', async ({ page }) => {
  await signIn(page, 'rajesh.iyer');
  await audit(page, 'Dashboard');
  for (const [name, path] of [
    ['Today', '/today'],
    ['Approvals', '/approvals'],
    ['MR list', '/procurement/mr'],
    ['New MR', '/procurement/mr/new'],
    ['Budget', '/budget'],
    ['Daily labour report', '/manpower/daily'],
    ['Team', '/team'],
    ['Schedule', '/schedule'],
    ['Tender register', '/tenders'],
    ['Notifications', '/notifications'],
    ['My account', '/account'],
    ['Project closeout', '/closeout'],
  ] as const) {
    await page.goto(path);
    await audit(page, name);
  }
});

test('sign-in page in Tamil', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'தமிழ்' }).click();
  await expect(page.getByRole('heading', { name: 'உள்நுழை' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await audit(page, 'Login (Tamil)');
});

test('Arabic: right-to-left screens', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'العربية' }).click();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await audit(page, 'Login (Arabic)');
  await page.locator('#email').fill('rajesh.iyer@toprock.example');
  await page.locator('#password').fill(process.env.SEED_PASSWORD ?? 'Toprock@2025!');
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await expect(page.getByRole('navigation', { name: 'القائمة الرئيسية' })).toBeVisible();
  for (const path of ['/today', '/procurement/mr', '/site-diary/new']) {
    await page.goto(path);
    await audit(page, `Arabic ${path}`);
  }
  await expect(page.getByRole('heading', { level: 1 })).toContainText('يومية الموقع');
  // No sideways scrolling in right-to-left either.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
