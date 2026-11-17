import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { checkDarkTextContrast } from './theme-contrast-check';

async function checkDarkBackgrounds(page: Page) {
  const lightSurfaces = await page.evaluate(() => {
    const results: { element: string; background: string }[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('html, body, body *')) {
      if (element.closest('svg, .brand-icon, .avatar, .banner-art, .pipeline-bar, .legend-dot'))
        continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.width < 20 || bounds.height < 20 || !element.checkVisibility()) continue;
      const background = getComputedStyle(element).backgroundColor;
      const channels = background.match(/[\d.]+/g)?.map(Number);
      if (!channels || channels.length < 3 || (channels[3] ?? 1) < 0.9) continue;
      if (channels.slice(0, 3).every((channel) => channel > 210)) {
        results.push({
          element: `${element.tagName.toLowerCase()}.${element.className}`,
          background,
        });
      }
    }
    return results;
  });
  assert.deepEqual(lightSurfaces, [], `Light backgrounds in dark mode at ${page.url()}`);
  await checkDarkTextContrast(page);
}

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
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(19, 27, 24)');
  await expect(page.locator('.app-shell')).toHaveCSS('background-color', 'rgb(19, 27, 24)');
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
  let releaseStyles!: () => void;
  const styleGate = new Promise<void>((resolve) => {
    releaseStyles = resolve;
  });
  await fresh.route('**/*.css', async (route) => {
    await styleGate;
    await route.continue();
  });
  await fresh.route('**/api/auth/session', async (route) => {
    await sessionGate;
    await route.continue();
  });
  try {
    await fresh.goto(`${origin}/settings`, { waitUntil: 'commit' });
    await expect(fresh.locator('html')).toHaveAttribute('data-theme', 'dark');
    // The saved theme paints before the main styles and React arrive.
    await expect(fresh.locator('html')).toHaveCSS('background-color', 'rgb(19, 27, 24)');
    releaseStyles();
    release();
    await expect(fresh.getByLabel('Appearance', { exact: true })).toHaveValue('dark');
  } finally {
    releaseStyles();
    release();
    await fresh.close();
  }

  // A dark system preference also paints while the initialization script is still loading.
  const startupContext = await page.context().browser()!.newContext({ colorScheme: 'dark' });
  const startup = await startupContext.newPage();
  let releaseInit!: () => void;
  const initGate = new Promise<void>((resolve) => {
    releaseInit = resolve;
  });
  await startup.route('**/theme-init.js', async (route) => {
    await initGate;
    await route.continue();
  });
  try {
    await startup.goto(origin, { waitUntil: 'commit' });
    await expect(startup.locator('html')).toHaveCSS('background-color', 'rgb(19, 27, 24)');
    releaseInit();
    await expect(startup.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await checkDarkBackgrounds(startup);
  } finally {
    releaseInit();
    await startupContext.close();
  }

  for (const path of [
    '',
    'candidates',
    'interviews',
    'calendar',
    'jobs',
    'users',
    'interview-steps',
    'settings',
  ]) {
    await page.goto(`${origin}/${path}`);
    await expect(page.locator('.app-shell')).toBeVisible();
    await expect(page.locator('.loading')).toHaveCount(0);
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await checkDarkBackgrounds(page);
    for (const select of await page.locator('select').all()) {
      await expect(select).toHaveCSS('color-scheme', 'dark');
      const textColor = (await select.isDisabled()) ? 'rgb(192, 205, 194)' : 'rgb(229, 236, 230)';
      await expect(select).toHaveCSS('color', textColor);
      await expect(select).toHaveCSS('-webkit-text-fill-color', textColor);
      await expect(select.locator('option').first()).toHaveCSS(
        'background-color',
        'rgb(28, 38, 33)',
      );
    }
    await page.screenshot({
      path: `.tmp/browser/theme/${path || 'overview'}-dark.png`,
      fullPage: true,
    });
    if (path === 'candidates') {
      await page.getByRole('button', { name: 'Add candidate', exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(28, 38, 33)');
      await checkDarkBackgrounds(page);
      await page.screenshot({ path: '.tmp/browser/theme/candidate-dialog-dark.png' });
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    if (path === 'calendar') {
      await page.locator('.week-event').first().click();
      await expect(page.locator('.interview-details')).toBeVisible();
      await checkDarkTextContrast(page);
      await page.screenshot({ path: '.tmp/browser/theme/calendar-details-dark.png' });
      await page.keyboard.press('Escape');
      for (const view of ['Month', 'Agenda']) {
        await page.getByRole('button', { name: view, exact: true }).click();
        await expect(page.locator('.loading')).toHaveCount(0);
        await checkDarkBackgrounds(page);
      }
    }
    if (path === 'jobs' || path === 'users' || path === 'interview-steps') {
      const label =
        path === 'jobs' ? 'Add job' : path === 'users' ? 'Add team member' : 'Add interview step';
      await page.getByRole('button', { name: label, exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await checkDarkBackgrounds(page);
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
  }

  for (const width of [800, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('button', { name: 'Appearance: Dark', exact: true })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.getByRole('button', { name: 'Appearance: Dark', exact: true }).click();
    const menu = page.getByRole('group', { name: 'Appearance', exact: true });
    await expect(menu).toBeVisible();
    await checkDarkTextContrast(page);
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
