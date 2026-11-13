import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

export async function checkAppearance(page: Page) {
  mkdirSync('.tmp/browser/theme', { recursive: true });
  const origin = new URL(page.url()).origin;
  const root = page.locator('html');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(`${origin}/settings`);
  const setting = page.getByLabel('Appearance', { exact: true });
  await expect(setting).toHaveValue('system');
  await expect(setting.locator('option')).toHaveText(['System default', 'Light', 'Dark']);
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await setting.selectOption('light');
  await expect(setting).toBeEnabled();
  await expect(root).toHaveAttribute('data-theme', 'light');

  // The topbar and Settings share a single saved preference.
  const trigger = page.getByRole('button', { name: 'Appearance: Light', exact: true });
  await trigger.click();
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(setting).toHaveValue('dark');
  await expect(setting).toBeEnabled();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(setting).toHaveValue('dark');
  await expect(root).toHaveAttribute('data-theme', 'dark');

  // Check the first paint while the session is still loading, then its saved value.
  const fresh = await page.context().newPage();
  await fresh.emulateMedia({ colorScheme: 'light' });
  let release!: () => void;
  const sessionGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await fresh.route('**/api/auth/session', async (route) => {
    await sessionGate;
    await route.continue();
  });
  try {
    await fresh.goto(`${origin}/settings`, { waitUntil: 'domcontentloaded' });
    await expect(fresh.locator('html')).toHaveAttribute('data-theme', 'dark');
    release();
    await expect(fresh.getByLabel('Appearance', { exact: true })).toHaveValue('dark');
  } finally {
    release();
    await fresh.close();
  }

  for (const path of ['', 'candidates', 'calendar', 'jobs', 'users', 'settings']) {
    await page.goto(`${origin}/${path}`);
    await expect(page.locator('.app-shell')).toBeVisible();
    await expect(page.locator('.loading')).toHaveCount(0);
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({
      path: `.tmp/browser/theme/${path || 'overview'}-dark.png`,
      fullPage: true,
    });
    if (path === 'candidates') {
      await page.getByRole('button', { name: 'Add candidate', exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(28, 38, 33)');
      await page.screenshot({ path: '.tmp/browser/theme/candidate-dialog-dark.png' });
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    if (path === 'calendar') {
      await page.locator('.week-event').first().click();
      await expect(page.locator('.interview-details')).toBeVisible();
      await page.screenshot({ path: '.tmp/browser/theme/calendar-details-dark.png' });
      await page.keyboard.press('Escape');
    }
  }

  for (const width of [800, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('button', { name: 'Appearance: Dark', exact: true })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByRole('button', { name: 'Appearance: Dark', exact: true }).click();
    const menu = page.getByRole('group', { name: 'Appearance', exact: true });
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.screenshot({
      path: `.tmp/browser/theme/settings-dark-${width}.png`,
      fullPage: true,
    });
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 1440, height: 1000 });

  // A failed save rolls back both controls and the rendered theme.
  await page.route('**/api/auth/preferences', async (route) => {
    await route.fulfill({ status: 500, json: { error: 'Appearance save failed for this check.' } });
  });
  await setting.selectOption('light');
  await expect(page.getByRole('status')).toContainText('Appearance save failed');
  await expect(setting).toHaveValue('dark');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.unroute('**/api/auth/preferences');
  await page.getByRole('button', { name: 'Dismiss notification' }).click();

  await setting.selectOption('system');
  await expect(setting).toBeEnabled();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: '.tmp/browser/theme/settings-light.png', fullPage: true });
}
