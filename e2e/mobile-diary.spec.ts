import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

/** A site engineer on a phone writes the day's site diary, submits it, and finds it in the list. */
test('site engineer writes and submits the site diary from a phone', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, 'karthik.s');
  // A day without a diary yet (the demo has some): walk back from today until saving works.
  let saved = false;
  for (let back = 0; back < 10 && !saved; back++) {
    await page.goto('/site-diary/new');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/New/);
    const d = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    await page.getByRole('textbox', { name: 'Date', exact: true }).fill(`${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`);
    await page.getByLabel('Weather').selectOption('CLEAR');
    await page.getByLabel('Activities performed & quantities').fill('Tower A L9 slab shuttering 120 sqm; block work L6 45 sqm');
    await page.getByLabel('Next-day plan').fill('Reinforcement for L9 slab');
    await page.getByRole('button', { name: 'Save draft' }).click();
    saved = await expect(page.getByRole('heading', { level: 1 })).toContainText(/RH-DPR-\d{4}/, { timeout: 8000 }).then(() => true, () => false);
  }
  expect(saved, 'a diary could be saved for one of the last 10 days').toBe(true);
  const number = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').match(/RH-DPR-\d{4}/)![0];
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling on the record page').toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Submitted');
  await page.goto('/site-diary');
  await expect(page.getByText(number).first()).toBeVisible();
});
