import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { PASSWORD, email } from './helpers';

/** A company signing up, working, running out of trial; and the operator looking after it. Real API and database. */
const db = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL } } });
test.afterAll(() => db.$disconnect());

// The e2e database is seeded afresh for every run, so fixed names are unique (and survive a worker restart).
const stamp = 'e2e';
const owner = { company: `Kaveri Constructions ${stamp}`, name: 'Lakshmi Raman', email: `lakshmi.${stamp}@kaveri.example`, password: 'Strong-Pass-123' };

async function signInAs(page: Page, mail: string, password: string, expectIn = true) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(mail);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (expectIn) await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe.serial('a company on its own', () => {
  test('signs up from the sign-in page and lands in its own, empty workspace on a trial', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('Cost Control').first()).toBeVisible();
    await page.getByRole('link', { name: 'Create a company account' }).click();
    await expect(page.getByRole('heading', { name: 'Create your company account' })).toBeVisible();
    await page.getByLabel('Company name').fill(owner.company);
    await page.getByLabel('Your name').fill(owner.name);
    await page.getByLabel('Work email').fill(owner.email);
    await page.getByLabel('Phone (optional)').fill('+91 98400 12345');
    await page.getByLabel(/^Password/).fill(owner.password);
    await page.getByLabel('Confirm password').fill('Different-Pass-1');
    await expect(page.getByText('Passwords do not match')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create company account' })).toBeDisabled();
    await page.getByLabel('Confirm password').fill(owner.password);
    await page.getByRole('button', { name: 'Create company account' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByText(/Free trial: 14 days left/)).toBeVisible();
    await expect(page.getByText(owner.company).first()).toBeVisible();
    await expect(page.getByText('No projects')).toBeVisible();
    // Nothing of the other companies is visible.
    await expect(page.getByText('Riverside Heights')).toHaveCount(0);
  });

  test('creates its first project and invites a site engineer', async ({ page }) => {
    await signInAs(page, owner.email, owner.password);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'New project' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Project code').fill('KAV1');
    await dialog.getByLabel('Project name').fill('Kaveri Towers');
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'Kaveri Towers' })).toBeVisible();

    await page.goto('/admin/users');
    await page.getByRole('button', { name: 'Invite user' }).click();
    const inv = page.getByRole('dialog');
    await inv.getByLabel('Full name').fill('Suresh Site');
    await inv.getByLabel('Email').fill(`suresh.${stamp}@kaveri.example`);
    await inv.getByRole('button', { name: 'Create invitation' }).click();
    await expect(page.getByText(`suresh.${stamp}@kaveri.example`).first()).toBeVisible();
  });

  test('sees its plan and usage, and works in Hindi', async ({ page }) => {
    await signInAs(page, owner.email, owner.password);
    await expect(page.getByText(/Free trial: \d+ days left/)).toBeVisible();
    await page.getByRole('link', { name: 'Choose a plan' }).click();
    await expect(page.getByRole('heading', { name: 'Plan & billing' })).toBeVisible();
    await expect(page.getByText('2 / 20')).toBeVisible(); // users: the owner and the invited engineer
    await expect(page.getByText('1 / 10')).toBeVisible(); // live projects
    await expect(page.getByText(/Online payment is not set up yet/)).toBeVisible();
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: /हिन्दी/ }).click();
    await expect(page.getByRole('heading', { name: 'प्लान और बिलिंग' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  });

  test('after the trial: can still look and download, but cannot add records', async ({ page }) => {
    await db.organisation.updateMany({ where: { name: owner.company }, data: { trialEndsAt: new Date(Date.now() - 60_000) } });
    await signInAs(page, owner.email, owner.password);
    await expect(page.getByText(/Your free trial has ended/).first()).toBeVisible();
    await page.goto('/projects');
    await expect(page.getByRole('cell', { name: 'Kaveri Towers' })).toBeVisible();
    await page.getByRole('button', { name: 'New project' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Project code').fill('KAV2');
    await dialog.getByLabel('Project name').fill('Blocked project');
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await expect(page.getByText(/choose a plan to add or change records/).first()).toBeVisible();
  });
});

test.describe.serial('the operator', () => {
  test('finds the company in the platform console, gives more trial time, suspends and reactivates it', async ({ page, browser }) => {
    await signInAs(page, email('admin'), PASSWORD);
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Platform console' }).click();
    await expect(page.getByRole('heading', { name: 'Platform console' })).toBeVisible();
    await page.getByLabel('Search company name or code').fill(stamp);
    await page.getByRole('link', { name: owner.company }).click();
    await expect(page.getByText(owner.email).first()).toBeVisible();

    await page.getByRole('button', { name: 'Set plan' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Plan').selectOption('TRIAL');
    await d.getByLabel('Trial ends on').fill(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
    await d.getByRole('button', { name: 'Save plan' }).click();
    await expect(page.getByText('On trial').first()).toBeVisible();

    await page.getByRole('button', { name: 'Suspend' }).click();
    const s = page.getByRole('dialog');
    await s.getByRole('textbox').fill('Checking the account');
    await s.getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByText(/Nobody in this company can sign in/)).toBeVisible();

    const other = await browser.newPage();
    await signInAs(other, owner.email, owner.password, false);
    await expect(other.getByRole('alert')).toContainText(/suspended/);

    await page.getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText(/Nobody in this company can sign in/)).toHaveCount(0);
    await signInAs(other, owner.email, owner.password);
    await expect(other).not.toHaveURL(/\/login/);
    await other.close();
  });

  test('the console is hidden from company administrators', async ({ page }) => {
    await signInAs(page, owner.email, owner.password);
    await page.goto('/platform');
    await expect(page.getByText('Page not found')).toBeVisible();
  });
});
