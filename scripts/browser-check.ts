import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import pg from 'pg';
import { chromium, expect, type Browser, type Locator } from '@playwright/test';
import { dateInZone } from '../shared/time';
import { checkAppearance } from './theme-browser-check';
import { checkInterviewPerformance } from './interview-performance-check';
import { gifImage, gifData, largeSvgImage, largeSvgData } from '../tests/helpers/image-fixtures';

async function uploadTestAvatar(dialog: Locator) {
  const base64 = await dialog.page().evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#285e46';
    context.fillRect(0, 0, 96, 96);
    context.fillStyle = '#ffffff';
    context.font = 'bold 34px sans-serif';
    context.textAlign = 'center';
    context.fillText('AV', 48, 60);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await dialog.getByLabel('Upload avatar', { exact: true }).setInputFiles({
    name: 'avatar.png',
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  });
  await expect(dialog.locator('.member-avatar-upload img')).toBeVisible();
  await expect
    .poll(() =>
      dialog
        .locator('.member-avatar-upload img')
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

export async function runBrowserCheck() {
  if (!process.env.TEST_DATABASE_URL)
    throw new Error('Set TEST_DATABASE_URL to a dedicated workspace_test database.');
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['/workspace_test', '/cms_test'].includes(decodeURIComponent(url.pathname)))
    throw new Error('Browser checks only run in workspace_test.');
  const schema = `workspace_browser_${crypto.randomBytes(8).toString('hex')}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set('options', `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  process.env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.NODE_ENV = 'test';
  let browser: Browser | undefined;
  let server: Server | undefined;
  let db: pg.Pool | undefined;
  const password = 'Browser-only-test-password!';
  const errors: string[] = [];
  mkdirSync('.tmp/browser', { recursive: true });
  try {
    const { pool } = await import('../server/db');
    db = pool;
    const { deployTestMigrations } = await import('../tests/helpers/migrations');
    await deployTestMigrations(pool);
    const { ensureSuperAdmin } = await import('../server/bootstrap');
    await ensureSuperAdmin(pool, { email: 'first@example.com', password, name: 'First Owner' });
    const { createApp } = await import('../server/app');
    server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No test server address.');
    const origin = `http://127.0.0.1:${address.port}`;
    process.env.APP_ORIGIN = origin;
    server.on('request', createApp());
    const executable =
      process.env.BROWSER_PATH ||
      [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      ].find(existsSync);
    browser = await chromium.launch({
      headless: true,
      executablePath: executable,
      args: ['--disable-gpu-shader-disk-cache'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.locator('input')).toHaveCount(2);
    await expect(page.getByText('Create your workspace')).toHaveCount(0);
    await expect(page.getByLabel('Workspace setup token', { exact: false })).toHaveCount(0);
    await page.screenshot({ path: '.tmp/browser/login-desktop.png', fullPage: true });
    await page.getByLabel('Email address').fill('first@example.com');
    await page.getByLabel('Password', { exact: false }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, First.' })).toBeVisible();
    await page.locator('.sidebar').getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    // Reset only this disposable test schema after checking the provisioned owner login.
    await pool.query('DELETE FROM sessions');
    await pool.query('DELETE FROM users');
    const { seedDemo } = await import('../server/demo-data');
    const ids = await seedDemo(pool, password);
    await pool.query('UPDATE candidates SET discord_id=$1 WHERE id=$2', [
      'amelia.discord',
      ids.candidates[1],
    ]);
    await page.reload();
    await page.getByLabel('Email address').fill('superadmin@workspace.local');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, Alex.' })).toBeVisible();
    await expect(page.getByText('Jordan Lee', { exact: true })).toBeVisible();
    await checkAppearance(page);
    await page.getByRole('link', { name: 'Profiles', exact: true }).click();
    await page.getByRole('button', { name: 'Add profile', exact: true }).click();
    const profileDialog = page.getByRole('dialog', { name: 'Add profile', exact: true });
    await profileDialog.getByLabel('Profile name *', { exact: true }).fill('Alex Browser Profile');
    await profileDialog.getByLabel('Owner', { exact: true }).selectOption(ids.userA);
    await profileDialog.getByLabel('Address', { exact: true }).fill('123 Profile Avenue');
    await profileDialog.getByLabel('Date of birth', { exact: true }).fill('1991-05-14');
    await profileDialog.getByLabel('Origin DL', { exact: true }).selectOption('true');
    await profileDialog.getByLabel('Uses bidder', { exact: true }).selectOption('true');
    await profileDialog.getByLabel('Note', { exact: true }).fill('Browser profile note');
    await profileDialog.getByRole('button', { name: 'Add profile', exact: true }).click();
    await expect(profileDialog).not.toBeVisible();
    await page.getByRole('link', { name: 'Alex Browser Profile', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Alex Browser Profile', exact: true }),
    ).toBeVisible();
    const browserProfileId = new URL(page.url()).pathname.split('/').at(-1)!;
    await expect(page.locator('.profile-details')).toContainText('123 Profile Avenue');
    await expect(page.locator('.profile-details')).toContainText('May 14, 1991');
    await expect(page.locator('.profile-details .bidder-badge')).toHaveText('Uses bidder');
    await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
    await expect(page.getByRole('dialog').getByLabel('Uses bidder', { exact: true })).toHaveValue(
      'true',
    );
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('link', { name: 'Profiles', exact: true }).click();
    await page.getByRole('button', { name: 'Add profile', exact: true }).click();
    await profileDialog.getByLabel('Profile name *', { exact: true }).fill('Blake Browser Profile');
    await profileDialog.getByLabel('Owner', { exact: true }).selectOption(ids.userA);
    await expect(profileDialog.getByLabel('Uses bidder', { exact: true })).toHaveValue('false');
    await profileDialog.getByRole('button', { name: 'Add profile', exact: true }).click();
    await expect(profileDialog).not.toBeVisible();
    await page.getByRole('link', { name: 'Bids', exact: true }).click();
    const dailyBids = page.locator('.daily-bids');
    const bidReport = page.locator('.profile-analytics');
    await expect(dailyBids).toHaveCount(0);
    await expect(bidReport.getByLabel('Filter by bidder use', { exact: true })).toBeVisible();
    await expect(
      bidReport.getByText("Today's bid and interview counts.", { exact: true }),
    ).toBeVisible();
    await page.locator('.sidebar').getByRole('button', { name: 'Log out', exact: true }).click();
    await page.getByLabel('Email address').fill('nora@workspace.local');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Bids', exact: true }).click();
    await expect(
      dailyBids.getByRole('heading', { name: "Today's bids", exact: true }),
    ).toBeVisible();
    await expect(dailyBids.locator('.profile-owner')).toHaveCount(1);
    await expect(dailyBids.locator('.profile-branch .profile-value-negative')).toHaveText([
      '0',
      '0',
    ]);
    await expect(dailyBids.locator('.bid-not-entered')).toHaveCount(2);
    await expect(dailyBids.locator('.profile-tree-name .bidder-badge.with-bidder')).toHaveText(
      'Uses bidder',
    );
    await dailyBids.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await expect(dailyBids.locator('.profile-branch:visible')).toHaveCount(0);
    await dailyBids.locator('.profile-owner-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(dailyBids.locator('.profile-branch:visible')).toHaveCount(2);
    await page
      .getByRole('button', { name: 'Add bids for Alex Browser Profile', exact: true })
      .click();
    await page.getByRole('dialog').getByLabel('Bid count', { exact: true }).fill('25');
    await page.getByRole('dialog').getByRole('button', { name: 'Save bids', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(
      dailyBids
        .locator('.profile-branch')
        .filter({ hasText: 'Alex Browser Profile' })
        .locator('.profile-value-positive'),
    ).toContainText('25');
    await expect(
      dailyBids
        .locator('.profile-branch')
        .filter({ hasText: 'Alex Browser Profile' })
        .locator('.bid-entered'),
    ).toHaveText('Entered');
    await page
      .getByRole('button', { name: 'Add bids for Blake Browser Profile', exact: true })
      .click();
    await page.getByRole('dialog').getByLabel('Bid count', { exact: true }).fill('10');
    await page.getByRole('dialog').getByRole('button', { name: 'Save bids', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(dailyBids.locator('[data-bidder-use="true"]')).toContainText('25 bids');
    await expect(dailyBids.locator('[data-bidder-use="false"]')).toContainText('10 bids');
    await page.locator('.sidebar').getByRole('button', { name: 'Log out', exact: true }).click();
    await page.getByLabel('Email address').fill('superadmin@workspace.local');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('link', { name: 'Bids', exact: true }).click();
    await expect(dailyBids).toHaveCount(0);
    await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('false');
    await expect(bidReport).not.toContainText('Alex Browser Profile');
    await expect(bidReport).toContainText('Blake Browser Profile');
    await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('');
    await page.reload();
    await expect(
      bidReport.locator('.profile-branch').filter({ hasText: 'Alex Browser Profile' }),
    ).toContainText('25');
    await expect(
      bidReport.getByRole('list', { name: 'Bid and interview counts by owner', exact: true }),
    ).toBeVisible();
    await expect(bidReport.locator('.profile-branch .profile-value-negative')).toHaveCount(2);
    await bidReport.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await expect(bidReport.locator('.profile-branch:visible')).toHaveCount(0);
    await expect(dailyBids).toHaveCount(0);
    await bidReport.getByRole('button', { name: 'Expand all', exact: true }).click();
    await expect(bidReport.locator('.profile-branch:visible')).toHaveCount(2);
    await page.screenshot({ path: '.tmp/browser/bids-tree-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await page.screenshot({ path: '.tmp/browser/bids-tree-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('link', { name: 'Analytics', exact: true }).click();
    await expect(page.locator('.profile-metrics thead th')).toHaveText([
      'Profile',
      'Bid count',
      'Interview count',
    ]);
    for (const shortcut of ['Today', 'This week', 'This month']) {
      await page
        .getByRole('group', { name: 'Date range shortcuts' })
        .getByRole('button', { name: shortcut, exact: true })
        .click();
      await expect(
        page
          .locator('.profile-metrics tbody tr')
          .filter({ hasText: 'Alex Browser Profile' })
          .locator('td'),
      ).toHaveText(['25', '0']);
      await expect(
        page
          .locator('.profile-metrics tbody tr')
          .filter({ hasText: 'Blake Browser Profile' })
          .locator('td'),
      ).toHaveText(['10', '0']);
      await expect(page.locator('.profile-metrics tfoot td')).toHaveText(['35', '0']);
    }
    await expect(page.locator('.profile-analytics table')).toHaveCount(1);
    await expect(page.getByLabel('Group by', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Chart metric', { exact: true })).toHaveCount(0);
    await page.getByLabel('Filter by owner', { exact: true }).selectOption(ids.userB);
    await expect(page.locator('.profile-analytics')).not.toContainText('Alex Browser Profile');
    await page.getByLabel('Filter by owner', { exact: true }).selectOption('');
    await expect(page.locator('.profile-metrics tfoot td')).toHaveText(['35', '0']);
    await page.screenshot({ path: '.tmp/browser/profile-analytics-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    await page.screenshot({
      path: '.tmp/browser/profile-analytics-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Change avatar', exact: true }).click();
    const ownAvatar = page.getByRole('dialog', { name: 'Update avatar' });
    await ownAvatar.getByLabel('Upload avatar').setInputFiles({
      name: 'broken.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not an image'),
    });
    await expect(ownAvatar.getByRole('alert')).toContainText('Could not read');
    await ownAvatar.getByLabel('Upload avatar').setInputFiles({
      name: 'avatar.gif',
      mimeType: 'image/gif',
      buffer: gifImage,
    });
    await expect(ownAvatar.locator('.member-avatar-upload img')).toHaveAttribute('src', gifData);
    await ownAvatar.getByLabel('Upload avatar').setInputFiles({
      name: 'large.svg',
      mimeType: 'image/svg+xml',
      buffer: largeSvgImage,
    });
    await expect(ownAvatar.locator('.member-avatar-upload img')).toHaveAttribute(
      'src',
      largeSvgData,
    );
    await ownAvatar.getByRole('button', { name: 'Save avatar' }).click();
    await expect(ownAvatar).not.toBeVisible();
    await expect(page.locator('.topbar-account img')).toBeVisible();
    await expect(page.locator('.sidebar-profile img')).toBeVisible();
    await page.reload();
    await expect(page.locator('.account-card .avatar img')).toBeVisible();
    await expect(page.locator('.account-card .avatar img')).toHaveAttribute('src', largeSvgData);
    await page.screenshot({ path: '.tmp/browser/superadmin-avatar-settings.png', fullPage: true });
    await page.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Candidates', exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole('columnheader', { name: 'Interviews', exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole('columnheader', { name: 'Password', exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Reset password for Maya Chen', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Everyone 6', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Super admins 0', exact: true })).toBeVisible();
    await expect(
      page.getByRole('row').filter({ hasText: 'superadmin@workspace.local' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Change avatar for Maya Chen', exact: true }).click();
    await uploadTestAvatar(page.getByRole('dialog'));
    await page.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(
      page.getByRole('row').filter({ hasText: 'maya@workspace.local' }).locator('.avatar img'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Edit Nora Williams', exact: true }).click();
    await uploadTestAvatar(page.getByRole('dialog'));
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(
      page.getByRole('row').filter({ hasText: 'nora@workspace.local' }).locator('.avatar img'),
    ).toBeVisible();
    await page.screenshot({ path: '.tmp/browser/member-avatars-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Overview', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Bids & interviews by user', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', {
        name: /^(Candidate pipeline|Recent candidates|Up next|Bids & interviews by profile)$/,
      }),
    ).toHaveCount(0);
    await page.screenshot({ path: '.tmp/browser/overview-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Candidates', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your next great connection.' })).toBeVisible();
    await expect(page.getByLabel('Filter by verification').locator('option')).toHaveText([
      'All verification statuses',
      'Testing',
      'Verified',
      'Senior verified',
      'Expert verified',
    ]);
    await page.getByRole('button', { name: 'Add candidate', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Verification status').locator('option')).toHaveText([
      'Testing',
      'Verified',
      'Senior verified',
      'Expert verified',
    ]);
    await expect(dialog.getByLabel('Job status')).toHaveValue('IN_INTERVIEW');
    await expect(dialog.getByLabel('Job status').locator('option')).toHaveText([
      'In interview',
      'Hired',
    ]);
    await dialog.getByLabel('Full name *', { exact: true }).fill('Browser Candidate');
    await dialog.getByLabel('Position *', { exact: true }).fill('QA Engineer');
    await dialog.getByLabel('Location', { exact: true }).fill('New York, United States');
    await dialog.getByLabel('Owner', { exact: true }).selectOption(ids.userA);
    await dialog.getByLabel('Tech stacks', { exact: false }).fill('Playwright, TypeScript');
    await expect(dialog.getByLabel('Contact details', { exact: true })).toBeDisabled();
    await dialog
      .getByLabel('Communication app 1', { exact: true })
      .selectOption({ label: 'Discord' });
    await dialog.getByLabel('Discord username', { exact: true }).fill('browser.discord');
    await dialog.getByRole('button', { name: 'Add another contact', exact: true }).click();
    await dialog
      .getByLabel('Communication app 2', { exact: true })
      .selectOption({ label: 'Telegram' });
    await dialog.getByLabel('Telegram ID').fill('@browser.candidate');
    await dialog.getByRole('button', { name: 'Add another contact', exact: true }).click();
    await dialog
      .getByLabel('Communication app 3', { exact: true })
      .selectOption({ label: 'WhatsApp' });
    await dialog.getByLabel('WhatsApp number').fill('+1 202 555 0199');
    await expect(
      dialog
        .getByLabel('Communication app 3', { exact: true })
        .getByRole('option', { name: 'Discord', exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: 'Add another contact', exact: true }),
    ).toHaveCount(0);
    await dialog
      .locator('.candidate-communication')
      .screenshot({ path: '.tmp/browser/candidate-communication-desktop.png' });
    await dialog.getByLabel('Upload photo', { exact: true }).setInputFiles({
      name: 'large.svg',
      mimeType: 'image/svg+xml',
      buffer: largeSvgImage,
    });
    await expect(dialog.locator('.photo-upload img')).toHaveAttribute('src', largeSvgData);
    await dialog.getByRole('button', { name: 'Add availability', exact: true }).click();
    await dialog.getByLabel('Start time 1', { exact: true }).selectOption('540');
    await dialog.getByLabel('End time 1', { exact: true }).selectOption('1020');
    await dialog.getByLabel('Timezone 1', { exact: true }).selectOption('America/New_York');
    await dialog.getByLabel('Verification status').selectOption('VERIFIED');
    await dialog.getByRole('button', { name: 'Add candidate', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByText('Browser Candidate', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Browser Candidate' }).click();
    await expect(dialog.getByLabel('Job status')).toHaveValue('IN_INTERVIEW');
    await expect(dialog.getByLabel('Discord username', { exact: true })).toHaveValue(
      'browser.discord',
    );
    await expect(dialog.getByLabel('Telegram ID', { exact: true })).toHaveValue(
      '@browser.candidate',
    );
    await expect(dialog.getByLabel('WhatsApp number', { exact: true })).toHaveValue(
      '+1 202 555 0199',
    );
    await expect(page.getByRole('dialog').locator('.photo-upload img')).toHaveAttribute(
      'src',
      largeSvgData,
    );
    await page.getByRole('dialog').getByLabel('Upload photo', { exact: true }).setInputFiles({
      name: 'candidate.gif',
      mimeType: 'image/gif',
      buffer: gifImage,
    });
    await expect(page.getByRole('dialog').locator('.photo-upload img')).toHaveAttribute(
      'src',
      gifData,
    );
    await page.getByRole('dialog').getByLabel('Job status').selectOption('IN_INTERVIEW');
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.screenshot({ path: '.tmp/browser/candidates-desktop.png', fullPage: true });
    const contactSearch = page.getByPlaceholder('Search name, role, tech stack, or contact…');
    await contactSearch.fill('browser.discord');
    await expect(page.locator('.candidate-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.candidate-table tbody tr')).toContainText('Discord');
    const contactExport = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const exportedContacts = readFileSync((await (await contactExport).path())!, 'utf8');
    expect(exportedContacts).toContain('Discord');
    expect(exportedContacts).toContain('browser.discord');
    await contactSearch.fill('');
    // Deactivation persists, removes booking choices, and retains existing interview links.
    await page.getByRole('button', { name: 'Deactivate Jordan Lee', exact: true }).click();
    await expect(page.getByText('Jordan Lee', { exact: true })).toHaveCount(0);
    await page
      .locator('.tabs')
      .getByRole('button', { name: /^Deactivated/ })
      .click();
    await expect(
      page.getByRole('button', { name: 'Reactivate Jordan Lee', exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByText('Jordan Lee', { exact: true })).toHaveCount(0);
    await page
      .locator('.tabs')
      .getByRole('button', { name: /^Deactivated/ })
      .click();
    await expect(page.locator('.candidate-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.candidate-table tbody tr')).toContainText('Inactive');
    await page.screenshot({ path: '.tmp/browser/candidate-inactive-desktop.png', fullPage: true });
    await page.goto(`${origin}/calendar?ownerId=${ids.userA}`);
    await page.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    const activePicker = page.getByRole('dialog').getByLabel('Candidate', { exact: true });
    await expect(activePicker.locator(`option[value="${ids.candidates[0]}"]`)).toHaveCount(0);
    await expect(activePicker.locator(`option[value="${ids.candidates[1]}"]`)).toHaveCount(1);
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await page.goto(`${origin}/calendar?candidateId=${ids.candidates[0]}&view=agenda`);
    await page.locator('.agenda-row').filter({ hasText: 'Technical conversation' }).first().click();
    await page
      .getByRole('dialog', { name: 'Interview details', exact: true })
      .getByRole('button', { name: 'Edit interview', exact: true })
      .click();
    const inactiveHistory = page.getByRole('dialog', { name: 'Edit interview', exact: true });
    await expect(inactiveHistory.getByLabel('Candidate', { exact: true })).toHaveValue(
      ids.candidates[0],
    );
    await expect(
      inactiveHistory.getByLabel('Candidate', { exact: true }).locator('option:checked'),
    ).toBeDisabled();
    await expect(inactiveHistory.locator('.candidate-availability-note')).toContainText('9:00 AM');
    await inactiveHistory
      .getByLabel(/^Notes/)
      .fill('Historical notes remain editable after deactivation.');
    await inactiveHistory.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(inactiveHistory).not.toBeVisible();
    await page.goto(`${origin}/candidates`);
    await page
      .locator('.tabs')
      .getByRole('button', { name: /^Deactivated/ })
      .click();
    await page.getByRole('button', { name: 'Reactivate Jordan Lee', exact: true }).click();
    await expect(page.getByText('Jordan Lee', { exact: true })).toHaveCount(0);
    await page
      .locator('.tabs')
      .getByRole('button', { name: /^All candidates/ })
      .click();
    await expect(
      page.getByRole('button', { name: 'Deactivate Jordan Lee', exact: true }),
    ).toBeVisible();
    await page.goto(`${origin}/calendar?ownerId=${ids.userA}`);
    await page.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    await expect(
      page
        .getByRole('dialog')
        .getByLabel('Candidate', { exact: true })
        .locator(`option[value="${ids.candidates[0]}"]`),
    ).toHaveCount(1);
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await page.goto(`${origin}/candidates`);
    await page
      .getByRole('row')
      .filter({ hasText: 'Jordan Lee' })
      .getByRole('link', { name: 'View calendar' })
      .click();
    await expect(page).toHaveURL(new RegExp(`candidateId=${ids.candidates[0]}`));
    await expect(page.getByText('Jordan Lee’s calendar', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Filter by candidate', { exact: true })).toHaveValue(
      ids.candidates[0],
    );
    await expect(page.getByLabel('Filter by interview handler', { exact: true })).toHaveValue(
      'CANDIDATE',
    );
    for (const view of ['Week', 'Month', 'Agenda']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.getByText('Technical conversation', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Design portfolio review', { exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`candidateId=${ids.candidates[0]}`));
    }
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await page.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`candidateId=${ids.candidates[0]}`));
    await page.getByRole('button', { name: 'Previous week', exact: true }).click();
    await page.reload();
    await expect(page.getByText('Jordan Lee’s calendar', { exact: true })).toBeVisible();
    await expect(page.getByText('Design portfolio review', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: '.tmp/browser/candidate-calendar-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Clear calendar filter', exact: true }).click();
    await expect(page).not.toHaveURL(/candidateId=/);
    await expect(page.getByText('Design portfolio review', { exact: true }).first()).toBeVisible();
    // Calendar controls compose all four filters without requiring a candidate table link.
    const adminFilter = page.getByLabel('Filter by admin', { exact: true });
    const userFilter = page.getByLabel('Filter by member', { exact: true });
    const handlerFilter = page.getByLabel('Filter by interview handler', { exact: true });
    const candidateFilter = page.getByLabel('Filter by candidate', { exact: true });
    await adminFilter.selectOption(ids.adminA);
    await userFilter.selectOption(ids.userA);
    await expect(adminFilter).toHaveValue(ids.adminA);
    await expect(userFilter).toHaveValue(ids.userA);
    await expect(candidateFilter.locator(`option[value="${ids.candidates[1]}"]`)).toHaveCount(1);
    await expect(candidateFilter.locator(`option[value="${ids.candidates[3]}"]`)).toHaveCount(0);
    await candidateFilter.selectOption(ids.candidates[0]);
    await expect(handlerFilter).toHaveValue('CANDIDATE');
    await expect(userFilter).toHaveValue('');
    await expect(page).not.toHaveURL(/ownerId=/);
    await page.getByRole('button', { name: 'Agenda', exact: true }).click();
    await expect(page.locator('.calendar-scope .count-bubble')).toHaveText('2');
    await expect(page.getByText('Technical conversation', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('A new opportunity', { exact: true }).first()).toBeVisible();
    await expect(page.locator('.scope-note')).toContainText('across all schedulers');
    await page.screenshot({ path: '.tmp/browser/candidate-total-desktop.png', fullPage: true });
    await userFilter.selectOption(ids.userA2);
    await expect(page.locator('.calendar-scope .count-bubble')).toHaveText('1');
    await expect(page.getByText('A new opportunity', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Technical conversation', { exact: true })).toHaveCount(0);
    await userFilter.selectOption(ids.userA);

    const adminCalendar = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    adminCalendar.on('pageerror', (error) => errors.push(error.message));
    await adminCalendar.goto(origin);
    await adminCalendar.getByLabel('Email address').fill('maya@workspace.local');
    await adminCalendar.getByLabel('Password', { exact: true }).fill(password);
    await adminCalendar.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(adminCalendar.getByRole('heading', { name: 'Welcome back, Maya.' })).toBeVisible();
    await adminCalendar.goto(`${origin}/calendar?ownerId=${ids.userA}&view=agenda`);
    await expect(adminCalendar.getByLabel('Filter by admin', { exact: true })).toBeDisabled();
    await expect(adminCalendar.getByLabel('Filter by member', { exact: true })).toHaveValue(
      ids.userA,
    );
    await adminCalendar
      .getByLabel('Filter by candidate', { exact: true })
      .selectOption(ids.candidates[0]);
    await expect(adminCalendar.getByLabel('Filter by member', { exact: true })).toHaveValue('');
    await expect(adminCalendar.locator('.calendar-scope .count-bubble')).toHaveText('2');
    await expect(
      adminCalendar.getByText('Technical conversation', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      adminCalendar.getByText('A new opportunity', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      adminCalendar
        .getByLabel('Filter by candidate', { exact: true })
        .locator(`option[value="${ids.candidates[3]}"]`),
    ).toHaveCount(0);
    await adminCalendar.screenshot({
      path: '.tmp/browser/candidate-total-admin.png',
      fullPage: true,
    });
    for (const view of ['Week', 'Month', 'Agenda']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.getByText('Technical conversation', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Design portfolio review', { exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`handler=CANDIDATE`));
      await expect(adminFilter).toHaveValue(ids.adminA);
      await expect(userFilter).toHaveValue(ids.userA);
      await expect(candidateFilter).toHaveValue(ids.candidates[0]);
    }
    await page.reload();
    await expect(candidateFilter).toHaveValue(ids.candidates[0]);
    await page.screenshot({ path: '.tmp/browser/calendar-filters-desktop.png', fullPage: true });
    await handlerFilter.selectOption('');
    await expect(handlerFilter).toHaveValue('');
    await expect(candidateFilter).toHaveValue('');
    await candidateFilter.selectOption(ids.candidates[0]);
    await handlerFilter.selectOption('MEMBER');
    await expect(candidateFilter).toBeDisabled();
    await expect(candidateFilter).toHaveValue('');
    await expect(page).not.toHaveURL(/candidateId=/);
    await expect(page.locator('.agenda-row')).toHaveCount(0);
    await handlerFilter.selectOption('CANDIDATE');
    await candidateFilter.selectOption(ids.candidates[0]);
    await adminFilter.selectOption(ids.adminB);
    await expect(userFilter).toHaveValue('');
    await expect(candidateFilter).toHaveValue('');
    await expect(candidateFilter.locator(`option[value="${ids.candidates[0]}"]`)).toHaveCount(0);
    await expect(candidateFilter.locator(`option[value="${ids.candidates[3]}"]`)).toHaveCount(1);
    await page.getByRole('link', { name: 'Clear calendar filter', exact: true }).click();
    await expect(adminFilter).toHaveValue('');
    await expect(userFilter).toHaveValue('');
    await expect(handlerFilter).toHaveValue('');
    await expect(candidateFilter).toHaveValue('');
    await expect(page).not.toHaveURL(/adminId=|ownerId=|candidateId=|handler=/);
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await page.getByRole('link', { name: 'Candidates', exact: true }).click();
    await page
      .getByRole('row')
      .filter({ hasText: 'Browser Candidate' })
      .getByRole('link', { name: 'View calendar' })
      .click();
    await expect(page.getByText('Browser Candidate’s calendar', { exact: true })).toBeVisible();
    await expect(page.locator('.week-time-slots')).toHaveCount(7);
    await expect(page.locator('.week-event')).toHaveCount(0);
    // Admin links show every user under that admin; user links show the individual's interviews.
    await page.getByRole('link', { name: 'Members', exact: true }).click();
    let row = page.getByRole('row').filter({ hasText: 'maya@workspace.local' });
    await row.getByRole('link', { name: 'View calendar' }).click();
    await expect(page).toHaveURL(new RegExp(`adminId=${ids.adminA}`));
    await expect(page.getByText('Maya Chen’s team calendar', { exact: true })).toBeVisible();
    await expect(page.getByText('Backend screening', { exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Members', exact: true }).click();
    row = page.getByRole('row').filter({ hasText: 'eli@workspace.local' });
    await row.getByRole('link', { name: 'View calendar' }).click();
    await expect(page).toHaveURL(new RegExp(`ownerId=${ids.userA2}`));
    await expect(page.getByText('Eli Bennett’s calendar', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('region', { name: 'Week calendar' })).toBeVisible();
    await page.getByLabel('Timezone', { exact: true }).selectOption('America/New_York');
    await expect(page.getByLabel('Timezone', { exact: true })).toBeEnabled();
    await page.reload();
    await expect(page.getByLabel('Timezone', { exact: true })).toHaveValue('America/New_York');
    await page.getByRole('link', { name: 'Interview steps', exact: true }).click();
    for (const name of ['Temporary step', 'Portfolio draft']) {
      await page.getByRole('button', { name: 'Add interview step', exact: true }).click();
      await page.getByRole('dialog').getByLabel('Step name', { exact: true }).fill(name);
      await page.getByRole('dialog').getByRole('button', { name: 'Add step', exact: true }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible();
    }
    await page
      .getByRole('row')
      .filter({ hasText: 'Portfolio draft' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByLabel('Step name', { exact: true })
      .fill('Portfolio review');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Save changes', exact: true })
      .click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Portfolio review' })).toBeVisible();
    await page
      .getByRole('row')
      .filter({ hasText: 'Temporary step' })
      .getByRole('button', { name: 'Remove', exact: true })
      .click();
    await expect(page.getByRole('row').filter({ hasText: 'Temporary step' })).toHaveCount(0);
    await page.screenshot({ path: '.tmp/browser/interview-steps-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await page.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    await page.getByRole('dialog').getByLabel('Interview name *').fill('Browser team interview');
    await page.getByRole('dialog').getByLabel('Company name *').fill('Interview Company');
    await page.getByRole('dialog').getByLabel('Role *', { exact: true }).fill('Product designer');
    await page.getByRole('dialog').getByLabel('Scheduler', { exact: true }).selectOption(ids.userA);
    await page
      .getByRole('dialog')
      .getByLabel('Profile name', { exact: true })
      .selectOption(browserProfileId);
    await expect(
      page.getByRole('dialog').getByLabel('Interview handler', { exact: true }),
    ).toHaveValue('CANDIDATE');
    const stepPicker = page.getByRole('dialog').getByLabel('Interview step *');
    for (const step of ['Phone call', 'Intro', 'Tech', 'Final'])
      await expect(stepPicker.locator('option', { hasText: step })).toHaveCount(1);
    await expect(
      page.getByRole('dialog').getByRole('link', { name: 'Manage interview steps', exact: true }),
    ).toHaveAttribute('href', '/interview-steps');
    await stepPicker.selectOption('Portfolio review');
    await expect(stepPicker).toHaveValue('Portfolio review');
    const picker = page.getByRole('dialog').getByLabel('Candidate', { exact: true });
    await expect(picker.locator(`option[value="${ids.candidates[3]}"]`)).toHaveCount(0);
    await picker.selectOption(ids.candidates[1]);
    await page
      .getByRole('dialog')
      .getByLabel('Meeting URL')
      .fill('https://meet.example.com/browser');
    await page
      .getByRole('dialog')
      .getByLabel('Notes', { exact: true })
      .fill('A shared candidate within the same admin team.');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Schedule interview', exact: true })
      .click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByText('Browser team interview', { exact: true }).first()).toBeVisible();
    const calendarEvent = page
      .locator('.week-event')
      .filter({ hasText: 'Browser team interview' })
      .first();
    await calendarEvent.click();
    const details = page.getByRole('dialog', { name: 'Interview details', exact: true });
    await expect(details).toBeVisible();
    await expect(details.getByRole('heading', { name: 'Browser team interview' })).toBeVisible();
    await expect(details).toContainText('A shared candidate within the same admin team.');
    await expect(details).toContainText('Interview Company');
    await expect(details).toContainText('Product designer');
    await expect(details).toContainText('Scheduler');
    await expect(details).toContainText('Portfolio review');
    await expect(calendarEvent).toContainText('Profile: Alex Browser Profile');
    const linkedCalendarUrl = page.url();
    await details.getByRole('link', { name: 'Alex Browser Profile', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Alex Browser Profile', exact: true }),
    ).toBeVisible();
    await page
      .locator('.profile-details')
      .getByRole('link', { name: 'View calendar', exact: true })
      .click();
    await expect(page.getByLabel('Filter by profile', { exact: true })).toHaveValue(
      browserProfileId,
    );
    await expect(page.locator('.calendar-scope .count-bubble')).toHaveText('1');
    await page.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    await expect(page.getByRole('dialog').getByLabel('Profile name', { exact: true })).toHaveValue(
      browserProfileId,
    );
    await expect(page.getByRole('dialog').getByLabel('Scheduler', { exact: true })).toHaveValue(
      ids.userA,
    );
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.goto(linkedCalendarUrl);
    await calendarEvent.click();
    await expect(details.locator('input, select, textarea')).toHaveCount(0);
    await expect(details.getByRole('link', { name: 'Join meeting' })).toHaveAttribute(
      'href',
      'https://meet.example.com/browser',
    );
    await page.keyboard.press('Escape');
    await expect(details).not.toBeVisible();
    await calendarEvent.click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Interview actions' })
      .getByRole('menuitem', { name: 'Edit', exact: true })
      .click();
    await expect(page.getByRole('dialog', { name: 'Edit interview', exact: true })).toBeVisible();
    await expect(page.getByRole('dialog').getByLabel('Interview name *')).toHaveValue(
      'Browser team interview',
    );
    const interviewTime = page.getByRole('dialog').getByLabel('Date & time *', { exact: false });
    const scheduledTime = await interviewTime.inputValue();
    await interviewTime.fill(`${scheduledTime.slice(0, 10)}T20:00`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    const availabilityWarning = page.getByRole('alertdialog', {
      name: 'Outside candidate availability',
    });
    await expect(availabilityWarning).toBeVisible();
    await availabilityWarning.getByRole('button', { name: 'Change time' }).click();
    await expect(interviewTime).toHaveValue(`${scheduledTime.slice(0, 10)}T20:00`);
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await calendarEvent.click();
    await details.getByRole('button', { name: 'Mark as failed', exact: true }).click();
    await expect(details).not.toBeVisible();
    await expect(calendarEvent).toContainText('Failed');
    await expect(calendarEvent).toHaveClass(/event-failed/);
    await expect(calendarEvent).toHaveCSS('background-color', 'rgb(251, 233, 231)');
    await calendarEvent.click();
    await expect(details.getByText('Failed', { exact: true })).toBeVisible();
    await expect(details).toHaveCSS('background-color', 'rgb(251, 233, 231)');
    await expect(details.getByRole('button', { name: 'Mark as failed', exact: true })).toHaveCount(
      0,
    );
    await details.getByRole('button', { name: 'Edit interview', exact: true }).click();
    await expect(page.getByRole('dialog').getByLabel('Status', { exact: true })).toHaveValue(
      'FAILED',
    );
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await expect(
      page.locator('.day-interview').filter({ hasText: 'Browser team interview' }),
    ).toHaveCSS('background-color', 'rgb(251, 233, 231)');
    for (const [view, selector] of [
      ['Month', '.calendar-event'],
      ['Agenda', '.agenda-row'],
    ]) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(
        page.locator(selector).filter({ hasText: 'Browser team interview' }).first(),
      ).toContainText('Profile: Alex Browser Profile');
      await expect(
        page.locator(selector).filter({ hasText: 'Browser team interview' }).first(),
      ).toHaveCSS('background-color', 'rgb(251, 233, 231)');
    }
    await page.screenshot({ path: '.tmp/browser/failed-interview-agenda.png', fullPage: true });
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await page.screenshot({ path: '.tmp/browser/calendar-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Jobs', exact: true }).click();
    await page.getByRole('button', { name: 'Add job', exact: true }).first().click();
    const jobDialog = page.getByRole('dialog');
    await jobDialog.getByLabel('Company *').fill('Browser Company');
    await jobDialog.getByLabel('Upload job image', { exact: true }).setInputFiles({
      name: 'job.svg',
      mimeType: 'image/svg+xml',
      buffer: largeSvgImage,
    });
    await expect(jobDialog.locator('.photo-upload img')).toHaveAttribute('src', largeSvgData);
    await jobDialog.getByLabel('Role *', { exact: true }).fill('Frontend engineer');
    await jobDialog.getByLabel('Employment type', { exact: true }).selectOption('CONTRACT');
    await jobDialog.getByLabel('Owner', { exact: true }).selectOption(ids.userA);
    await jobDialog.getByLabel('Profile name', { exact: true }).selectOption(browserProfileId);
    await expect(jobDialog.getByLabel('Candidate', { exact: true })).toHaveValue('');
    await expect(jobDialog.getByLabel('Candidate', { exact: true })).not.toHaveAttribute(
      'required',
      '',
    );
    await jobDialog.getByLabel('Current laptop address').fill('123 Browser Avenue, New York, NY');
    await jobDialog.getByLabel('Pay frequency').selectOption('WEEKLY');
    const payday = dateInZone(new Date(), 'America/New_York');
    await jobDialog.getByLabel('Start date *').fill(payday);
    await jobDialog.getByLabel('First / reference pay date *', { exact: false }).fill(payday);
    await expect(
      jobDialog.getByText('Every 7 days from this date.', { exact: true }),
    ).toBeVisible();
    await expect(jobDialog.locator('.pay-preview strong')).toContainText('Next pay date:');
    await jobDialog.getByRole('button', { name: 'Add job', exact: true }).click();
    await expect(jobDialog).not.toBeVisible();
    const browserJob = page.getByRole('row').filter({ hasText: 'Browser Company' });
    await expect(browserJob.locator('.company-monogram img')).toHaveAttribute('src', largeSvgData);
    await expect(browserJob).toContainText('Alex Browser Profile');
    await browserJob.getByRole('link', { name: 'Alex Browser Profile', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Alex Browser Profile', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.profile-details')).toContainText('1 interviews');
    await expect(page.locator('.profile-details')).toContainText('1 jobs');
    await page
      .locator('.profile-details')
      .getByRole('link', { name: '1 jobs', exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`profileId=${browserProfileId}`));
    await expect(page.locator('.jobs-table tbody tr')).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear profile filter', exact: true }).click();
    await expect(browserJob).toContainText('Contract');
    await expect(browserJob).toContainText('Weekly');
    await expect(browserJob).toContainText('Payment today');
    await expect(
      page.locator('.payday-alert-item').filter({ hasText: 'Browser Company' }),
    ).toContainText('Alex Browser Profile');
    const jobSearch = page.getByRole('textbox', {
      name: 'Search jobs, profiles, employment type…',
    });
    await jobSearch.fill('Alex Browser Profile');
    await expect(page.locator('.jobs-table tbody tr')).toHaveCount(1);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const csvDownload = await downloadPromise;
    await csvDownload.saveAs('.tmp/browser/jobs.csv');
    const csv = readFileSync('.tmp/browser/jobs.csv', 'utf8');
    expect(csv).toContain('Profile name');
    expect(csv).toContain('Employment type');
    expect(csv).toContain('Alex Browser Profile');
    expect(csv).toContain('Contract');
    expect(csv).toContain('Weekly');
    await jobSearch.fill('contract');
    await expect(browserJob).toBeVisible();
    await jobSearch.fill('');
    await page.reload();
    await page.getByRole('button', { name: 'Edit Browser Company job' }).click();
    await expect(jobDialog.locator('.photo-upload img')).toHaveAttribute('src', largeSvgData);
    await jobDialog.getByLabel('Upload job image', { exact: true }).setInputFiles({
      name: 'job.gif',
      mimeType: 'image/gif',
      buffer: gifImage,
    });
    await expect(jobDialog.locator('.photo-upload img')).toHaveAttribute('src', gifData);
    await expect(jobDialog.getByLabel('Profile name')).toHaveValue(browserProfileId);
    await expect(jobDialog.getByLabel('Employment type')).toHaveValue('CONTRACT');
    await expect(jobDialog.getByLabel('Pay frequency')).toHaveValue('WEEKLY');
    await expect(
      jobDialog.getByLabel('First / reference pay date *', { exact: false }),
    ).toHaveValue(payday);
    await jobDialog.getByLabel('Employment type').selectOption('EMPLOYEE');
    await page.getByRole('dialog').getByLabel('Pay frequency').selectOption('MONTHLY');
    await page.getByRole('dialog').getByLabel('Pay day of month *').fill('31');
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(
      page
        .getByRole('row')
        .filter({ hasText: 'Browser Company' })
        .getByText('Monthly', { exact: true }),
    ).toBeVisible();
    await expect(browserJob).toContainText('Employee');
    await expect(browserJob.locator('.company-monogram img')).toHaveAttribute('src', gifData);
    await page.getByRole('button', { name: 'Edit Browser Company job' }).click();
    await jobDialog.getByRole('button', { name: 'Remove image', exact: true }).click();
    await jobDialog.getByLabel('Pay frequency').selectOption('WEEKLY');
    await jobDialog.getByLabel('First / reference pay date *', { exact: false }).fill(payday);
    await jobDialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(jobDialog).not.toBeVisible();
    await expect(browserJob).toContainText('Weekly');
    await expect(browserJob.locator('.company-monogram img')).toHaveCount(0);
    await page.screenshot({ path: '.tmp/browser/jobs-desktop.png', fullPage: true });
    const reminders = page.getByRole('region', { name: /^Payday reminders/ });
    const confirmedPayments = page.getByRole('region', { name: /^Confirmed payments/ });
    const currentPayment = reminders
      .locator('.payday-alert-item')
      .filter({ hasText: 'Browser Company' })
      .filter({ has: page.locator(`time[datetime="${payday}"]`) });
    await expect(currentPayment.locator('.payment-profile-badge')).toHaveText(
      'Alex Browser Profile',
    );
    await page.route(
      '**/api/jobs/*/payments/*',
      (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Payment status could not be saved.' }),
        }),
      { times: 1 },
    );
    await currentPayment.getByRole('button', { name: /^Reject payment/ }).click();
    await expect(page.getByRole('alert')).toHaveText('Payment status could not be saved.');
    await expect(currentPayment).not.toHaveClass(/payday-rejected/);
    await currentPayment.getByRole('button', { name: /^Reject payment/ }).click();
    await expect(currentPayment).toHaveClass(/payday-rejected/);
    await expect(currentPayment).toHaveCSS('background-color', 'rgb(255, 214, 206)');
    await expect(browserJob).toHaveClass(/payday-rejected/);
    await page.reload();
    await expect(currentPayment).toContainText('Payment failed');
    await currentPayment.getByRole('button', { name: /^Confirm payment/ }).click();
    await expect(currentPayment).toHaveCount(0);
    await expect(confirmedPayments.locator('.payment-profile-badge')).toHaveText(
      'Alex Browser Profile',
    );
    await expect(confirmedPayments.locator('.payday-confirmed')).toHaveCSS(
      'background-color',
      'rgb(227, 244, 231)',
    );
    await expect(confirmedPayments.locator(`time[datetime="${payday}"]`)).toHaveCount(1);
    await page.reload();
    await expect(confirmedPayments.getByText('Payment confirmed', { exact: true })).toBeVisible();
    // A correction returns the same payday to the failed reminders; it does not create duplicates.
    await confirmedPayments
      .getByRole('button', { name: /^Mark payment for Browser Company/ })
      .click();
    await expect(currentPayment).toHaveClass(/payday-rejected/);
    await expect(confirmedPayments).toHaveCount(0);
    await currentPayment.getByRole('button', { name: /^Confirm payment/ }).click();
    await expect(confirmedPayments).toBeVisible();
    const followingPayment = reminders
      .locator('.payday-alert-item')
      .filter({ hasText: 'Browser Company' });
    await expect(followingPayment).toContainText('Payment in 7 days');
    await adminCalendar.goto(`${origin}/jobs`);
    const adminReminders = adminCalendar.getByRole('region', { name: /^Payday reminders/ });
    await expect(
      adminCalendar.locator('.jobs-table').getByText('Browser Company', { exact: true }),
    ).toBeVisible();
    await expect(adminReminders).toHaveCount(0);
    await expect(adminCalendar.getByRole('region', { name: /^Confirmed payments/ })).toHaveCount(0);
    await expect(adminCalendar.locator('.payment-actions button, .payment-correction')).toHaveCount(
      0,
    );
    await followingPayment.getByRole('button', { name: /^Reject payment/ }).click();
    await expect(followingPayment).toHaveClass(/payday-rejected/);
    await adminCalendar.reload();
    await expect(
      adminCalendar.locator('.jobs-table').getByText('Browser Company', { exact: true }),
    ).toBeVisible();
    await expect(adminReminders).toHaveCount(0);
    await expect(adminCalendar.getByRole('region', { name: /^Confirmed payments/ })).toHaveCount(0);
    await expect(adminCalendar.locator('.payment-actions button, .payment-correction')).toHaveCount(
      0,
    );
    await adminCalendar.screenshot({
      path: '.tmp/browser/payment-hidden-admin.png',
      fullPage: true,
    });
    // An admin can create and edit their own candidate and link it to their own job.
    await adminCalendar.goto(`${origin}/candidates`);
    await adminCalendar.getByRole('button', { name: 'Add candidate', exact: true }).first().click();
    let adminDialog = adminCalendar.getByRole('dialog');
    await expect(adminDialog.getByLabel('Owner', { exact: true })).toHaveValue(ids.adminA);
    await adminDialog
      .getByLabel('Full name *', { exact: true })
      .fill('Admin-owned Browser Candidate');
    await adminDialog.getByLabel('Position *', { exact: true }).fill('Engineer');
    await adminDialog.getByRole('button', { name: 'Add candidate', exact: true }).click();
    await expect(adminDialog).toHaveCount(0);
    await adminCalendar.getByLabel('Filter by owner', { exact: true }).selectOption(ids.adminA);
    await expect(adminCalendar.locator('.candidate-table tbody tr')).toHaveCount(1);
    await adminCalendar.reload();
    await adminCalendar
      .getByRole('button', { name: 'Edit Admin-owned Browser Candidate', exact: true })
      .click();
    await expect(adminDialog.getByLabel('Owner', { exact: true })).toHaveValue(ids.adminA);
    await expect(
      adminDialog.getByLabel('Owner', { exact: true }).locator(`option[value="${ids.userA}"]`),
    ).toHaveCount(1);
    await adminDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    const ownCandidates = await (
      await adminCalendar.request.get(`${origin}/api/candidates?ownerId=${ids.adminA}`)
    ).json();
    const ownCandidateId = ownCandidates.find(
      (candidate: { name: string }) => candidate.name === 'Admin-owned Browser Candidate',
    ).id;
    await adminCalendar.goto(`${origin}/jobs`);
    await adminCalendar.getByRole('button', { name: 'Add job', exact: true }).first().click();
    adminDialog = adminCalendar.getByRole('dialog');
    await expect(adminDialog.getByLabel('Owner', { exact: true })).toHaveValue(ids.adminA);
    await adminDialog.getByLabel('Company *', { exact: true }).fill('Admin-owned Browser Job');
    await adminDialog.getByLabel('Role *', { exact: true }).fill('Engineer');
    await adminDialog.getByLabel('Candidate', { exact: true }).selectOption(ownCandidateId);
    const adminPayday = await adminDialog.getByLabel('Start date *').inputValue();
    await adminDialog.getByLabel('Pay frequency').selectOption('WEEKLY');
    await adminDialog
      .getByLabel('First / reference pay date *', { exact: false })
      .fill(adminPayday);
    await adminDialog.getByRole('button', { name: 'Add job', exact: true }).click();
    await expect(adminDialog).toHaveCount(0);
    await adminCalendar.getByLabel('Filter by owner', { exact: true }).selectOption(ids.adminA);
    await expect(adminCalendar.locator('.jobs-table tbody tr')).toHaveCount(1);
    await expect(adminCalendar.locator('.jobs-table a.person-cell')).toHaveAttribute(
      'href',
      '/settings',
    );
    await expect(
      adminReminders.getByText('Admin-owned Browser Job', { exact: true }),
    ).toBeVisible();
    await expect(adminCalendar.locator('.payment-actions button, .payment-correction')).toHaveCount(
      0,
    );
    await adminCalendar.reload();
    await adminCalendar
      .getByRole('button', { name: 'Edit Admin-owned Browser Job job', exact: true })
      .click();
    await expect(adminDialog.getByLabel('Owner', { exact: true })).toHaveValue(ids.adminA);
    await expect(adminDialog.getByLabel('Candidate', { exact: true })).toHaveValue(ownCandidateId);
    await adminDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await adminCalendar.screenshot({ path: '.tmp/browser/admin-owned-job.png', fullPage: true });
    const ownJobs = await (
      await adminCalendar.request.get(`${origin}/api/jobs?ownerId=${ids.adminA}`)
    ).json();
    const ownJobId = ownJobs.find(
      (job: { company: string }) => job.company === 'Admin-owned Browser Job',
    ).id;
    const adminSession = await (
      await adminCalendar.request.get(`${origin}/api/auth/session`)
    ).json();
    // Team jobs remain manageable, but only the admin's own jobs produce reminders.
    await adminCalendar.getByLabel('Filter by owner', { exact: true }).selectOption('');
    await expect(
      adminCalendar.locator('.jobs-table').getByText('Browser Company', { exact: true }),
    ).toBeVisible();
    await expect(
      adminReminders.getByText('Admin-owned Browser Job', { exact: true }),
    ).toBeVisible();
    await expect(adminReminders.getByText('Browser Company', { exact: true })).toHaveCount(0);
    const superSession = await (await page.request.get(`${origin}/api/auth/session`)).json();
    for (const [status, expectedStatus] of [
      ['REJECTED', 'PENDING'],
      ['CONFIRMED', 'REJECTED'],
    ]) {
      const response = await page.request.put(
        `${origin}/api/jobs/${ownJobId}/payments/${adminPayday}`,
        {
          headers: { 'X-CSRF-Token': superSession.csrfToken },
          data: { status, expectedStatus },
        },
      );
      expect(response.status()).toBe(200);
      await adminCalendar.reload();
      const section =
        status === 'CONFIRMED'
          ? adminCalendar.getByRole('region', { name: /^Confirmed payments/ })
          : adminReminders;
      await expect(section.getByText('Admin-owned Browser Job', { exact: true })).toBeVisible();
      await expect(
        adminCalendar.locator('.payment-sections').getByText('Browser Company', { exact: true }),
      ).toHaveCount(0);
      await expect(
        adminCalendar.locator('.payment-actions button, .payment-correction'),
      ).toHaveCount(0);
    }
    await adminCalendar.screenshot({
      path: '.tmp/browser/admin-own-payment-reminders.png',
      fullPage: true,
    });
    await adminCalendar.goto(origin);
    await expect(adminCalendar.locator('.pay-card')).toHaveCount(1);
    await expect(adminCalendar.locator('.pay-card')).toContainText('Admin-owned Browser Job');

    // Both candidate and self-attended interviews default to the admin as scheduler.
    await adminCalendar.goto(`${origin}/calendar?view=agenda`);
    for (const handler of ['CANDIDATE', 'MEMBER']) {
      await adminCalendar
        .getByRole('button', { name: 'Schedule interview', exact: true })
        .first()
        .click();
      await expect(adminDialog.getByLabel('Scheduler', { exact: true })).toHaveValue(ids.adminA);
      await adminDialog.getByLabel('Interview name *').fill(`Admin ${handler} interview`);
      await adminDialog.getByLabel('Company name *').fill('Admin interview company');
      await adminDialog.getByLabel('Role *', { exact: true }).fill('Engineer');
      await adminDialog.getByLabel('Interview handler', { exact: true }).selectOption(handler);
      if (handler === 'CANDIDATE') {
        await adminDialog.getByLabel('Candidate', { exact: true }).selectOption(ownCandidateId);
        // Switching between an admin and their team member keeps the same-team candidate selected.
        await adminDialog.getByLabel('Scheduler', { exact: true }).selectOption(ids.userA);
        await expect(adminDialog.getByLabel('Candidate', { exact: true })).toHaveValue(
          ownCandidateId,
        );
        await adminDialog.getByLabel('Scheduler', { exact: true }).selectOption(ids.adminA);
        await expect(adminDialog.getByLabel('Candidate', { exact: true })).toHaveValue(
          ownCandidateId,
        );
      } else {
        await expect(adminDialog.getByLabel('Candidate', { exact: true })).toHaveCount(0);
        await expect(adminDialog.getByRole('option', { name: 'Myself', exact: true })).toHaveCount(
          1,
        );
      }
      await adminDialog.getByRole('button', { name: 'Schedule interview', exact: true }).click();
      if (handler === 'CANDIDATE')
        await adminCalendar
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Continue anyway' })
          .click();
      await expect(adminDialog).toHaveCount(0);
    }
    await adminCalendar.getByLabel('Filter by member', { exact: true }).selectOption(ids.adminA);
    await expect(adminCalendar.locator('.agenda-row')).toHaveCount(2);
    await adminCalendar.reload();
    await expect(adminCalendar.locator('.agenda-row')).toHaveCount(2);
    await adminCalendar.getByRole('button', { name: 'Detail report', exact: true }).click();
    await expect(adminCalendar.locator('.calendar-report-summary dd')).toHaveText(['2', '1', '1']);
    await adminCalendar.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await adminCalendar.screenshot({
      path: '.tmp/browser/admin-own-interviews.png',
      fullPage: true,
    });
    const adminInterviews = await (
      await adminCalendar.request.get(`${origin}/api/interviews?ownerId=${ids.adminA}`)
    ).json();
    expect(adminInterviews).toHaveLength(2);
    for (const route of [
      ...adminInterviews.map((interview: { id: string }) => `interviews/${interview.id}`),
      `jobs/${ownJobId}`,
      `candidates/${ownCandidateId}`,
    ]) {
      const response = await adminCalendar.request.delete(`${origin}/api/${route}`, {
        headers: { 'X-CSRF-Token': adminSession.csrfToken },
      });
      expect(response.status()).toBe(200);
    }
    await adminCalendar.close();
    await page.screenshot({ path: '.tmp/browser/payment-decisions-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Members', exact: true }).click();
    await page.getByRole('button', { name: 'Add team member' }).click();
    await page.getByRole('dialog').getByLabel('Full name *').fill('Browser User');
    await page.getByRole('dialog').getByLabel('Email address *').fill('browser.user@example.com');
    await page.getByRole('dialog').getByLabel('Password *', { exact: false }).fill(password);
    await page.getByRole('dialog').getByLabel('Role', { exact: true }).selectOption('USER');
    await page.getByRole('dialog').getByLabel('Admin', { exact: true }).selectOption(ids.adminA);
    await uploadTestAvatar(page.getByRole('dialog'));
    await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByText('browser.user@example.com')).toBeVisible();
    await expect(
      page.getByRole('row').filter({ hasText: 'browser.user@example.com' }).locator('.avatar img'),
    ).toBeVisible();
    await page.screenshot({ path: '.tmp/browser/users-desktop.png', fullPage: true });
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    await mobile.goto(origin);
    await mobile.screenshot({ path: '.tmp/browser/login-mobile.png', fullPage: true });
    await mobile.getByLabel('Email address').fill('nora@workspace.local');
    await mobile.getByLabel('Password', { exact: true }).fill(password);
    await mobile.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(mobile.getByRole('heading', { name: 'Welcome back, Nora.' })).toBeVisible();
    await expect(
      mobile.getByRole('link', { name: 'Members', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await mobile.goto(`${origin}/users`);
    await expect(mobile).toHaveURL(`${origin}/`);
    await expect(mobile.getByRole('heading', { name: 'Welcome back, Nora.' })).toBeVisible();
    expect((await mobile.request.get(`${origin}/api/users`)).status()).toBe(403);
    await mobile.goto(`${origin}/interview-steps`);
    await expect(mobile).toHaveURL(`${origin}/`);
    await expect(
      mobile.getByRole('link', { name: 'Interview steps', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await mobile.screenshot({ path: '.tmp/browser/overview-mobile.png', fullPage: true });
    const overflow = await mobile.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    if (overflow) throw new Error('Mobile page has horizontal overflow.');
    await mobile.getByRole('button', { name: 'Open navigation' }).click();
    await expect(mobile.getByRole('link', { name: 'Members', exact: true })).toHaveCount(0);
    await expect(mobile.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
    await mobile.getByRole('link', { name: 'Candidates', exact: true }).click();
    await expect(mobile.getByText('Priya Sharma', { exact: true })).toHaveCount(0);
    await expect(mobile.getByText('Jordan Lee', { exact: true })).toBeVisible();
    await expect(mobile.getByText('Amelia Brooks', { exact: true })).toBeVisible();
    await expect(mobile.getByText('Isabella Rossi', { exact: true })).toBeVisible();
    await expect(
      mobile.getByRole('button', { name: 'Deactivate Amelia Brooks', exact: true }),
    ).toHaveCount(0);
    await mobile.getByRole('button', { name: 'Deactivate Jordan Lee', exact: true }).click();
    await expect(mobile.getByText('Jordan Lee', { exact: true })).toHaveCount(0);
    await mobile
      .locator('.tabs')
      .getByRole('button', { name: /^Deactivated/ })
      .click();
    await expect(
      mobile.getByRole('button', { name: 'Reactivate Jordan Lee', exact: true }),
    ).toBeVisible();
    await mobile.screenshot({ path: '.tmp/browser/candidate-inactive-mobile.png', fullPage: true });
    await mobile.getByRole('button', { name: 'Reactivate Jordan Lee', exact: true }).click();
    await expect(mobile.getByText('Jordan Lee', { exact: true })).toHaveCount(0);
    await mobile
      .locator('.tabs')
      .getByRole('button', { name: /^All candidates/ })
      .click();
    await expect(
      mobile.getByRole('button', { name: 'Deactivate Jordan Lee', exact: true }),
    ).toBeVisible();
    await expect(
      mobile.getByRole('button', { name: 'Edit Amelia Brooks', exact: true }),
    ).toHaveCount(0);
    await mobile.getByRole('button', { name: 'View Amelia Brooks', exact: true }).click();
    const sharedProfile = mobile.getByRole('dialog', { name: 'Amelia Brooks', exact: true });
    await expect(sharedProfile.getByText('Eli Bennett', { exact: true })).toBeVisible();
    await expect(sharedProfile.getByText('@amelia.brooks', { exact: true })).toBeVisible();
    await expect(sharedProfile.getByText('amelia.discord', { exact: true })).toBeVisible();
    await expect(sharedProfile.getByText('+1 202 555 0101', { exact: true })).toBeVisible();
    await expect(
      sharedProfile.getByText('9:00 AM – 5:00 PM, America/New_York', { exact: true }),
    ).toBeVisible();
    await expect(sharedProfile.locator('input, select, textarea')).toHaveCount(0);
    await expect(sharedProfile.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    await expect(sharedProfile.getByRole('button', { name: 'Delete record' })).toHaveCount(0);
    await mobile.screenshot({ path: '.tmp/browser/shared-candidate-mobile.png', fullPage: true });
    await sharedProfile.getByRole('button', { name: 'Close', exact: true }).click();
    await mobile.getByRole('button', { name: 'Edit Jordan Lee', exact: true }).click();
    await expect(mobile.getByRole('dialog', { name: 'Edit candidate', exact: true })).toBeVisible();
    const mobileContactForm = mobile.getByRole('dialog', { name: 'Edit candidate', exact: true });
    await expect(mobileContactForm.getByLabel('WhatsApp number', { exact: true })).toHaveValue(
      '+1 202 555 0100',
    );
    await expect(mobileContactForm.getByLabel('Telegram ID', { exact: true })).toHaveValue(
      '@jordan.lee',
    );
    await mobileContactForm
      .getByRole('button', { name: 'Add another contact', exact: true })
      .click();
    await mobileContactForm
      .getByLabel('Communication app 3', { exact: true })
      .selectOption({ label: 'Discord' });
    await mobileContactForm.getByLabel('Discord username', { exact: true }).fill('jordan.discord');
    await mobileContactForm
      .locator('.candidate-communication')
      .screenshot({ path: '.tmp/browser/candidate-communication-mobile.png' });
    await mobileContactForm.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(mobileContactForm).not.toBeVisible();
    await mobile.reload();
    await expect(mobile.getByRole('row').filter({ hasText: 'Jordan Lee' })).toContainText(
      'jordan.discord',
    );
    await mobile.getByRole('button', { name: 'Edit Jordan Lee', exact: true }).click();
    await mobileContactForm
      .getByRole('button', { name: 'Remove Discord contact', exact: true })
      .click();
    await expect(mobileContactForm.getByLabel('Discord username', { exact: true })).toHaveCount(0);
    await mobileContactForm.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(mobileContactForm).not.toBeVisible();
    await mobile.getByRole('button', { name: 'Edit Jordan Lee', exact: true }).click();
    await expect(mobileContactForm.getByLabel('Discord username', { exact: true })).toHaveCount(0);
    await expect(mobileContactForm.getByLabel('WhatsApp number', { exact: true })).toHaveValue(
      '+1 202 555 0100',
    );
    await expect(mobileContactForm.getByLabel('Telegram ID', { exact: true })).toHaveValue(
      '@jordan.lee',
    );
    await expect(
      mobile.getByRole('dialog').getByRole('button', { name: 'Save changes' }),
    ).toBeVisible();
    await mobile.getByRole('button', { name: 'Close dialog' }).click();
    await mobile.getByRole('button', { name: 'Add candidate', exact: true }).first().click();
    await expect(mobile.getByRole('dialog').getByLabel('Owner', { exact: true })).toBeDisabled();
    await mobile.getByRole('button', { name: 'Close dialog' }).click();
    await mobile
      .getByRole('row')
      .filter({ hasText: 'Jordan Lee' })
      .getByRole('link', { name: 'View calendar' })
      .click();
    await expect(mobile.getByText('Jordan Lee’s calendar', { exact: true })).toBeVisible();
    await expect(mobile.getByText('Technical conversation', { exact: true }).first()).toBeVisible();
    await expect(mobile.getByText('Browser team interview', { exact: true })).toHaveCount(0);
    await mobile.screenshot({ path: '.tmp/browser/candidate-calendar-mobile.png', fullPage: true });
    await mobile.getByRole('link', { name: 'Clear calendar filter', exact: true }).click();
    await mobile.getByRole('button', { name: 'Open navigation' }).click();
    await mobile.getByRole('link', { name: 'Calendar', exact: true }).click();
    await mobile.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    const mobilePicker = mobile.getByRole('dialog').getByLabel('Candidate', { exact: true });
    await expect(mobilePicker.locator(`option[value="${ids.candidates[1]}"]`)).toHaveCount(1);
    await expect(mobilePicker.locator(`option[value="${ids.candidates[3]}"]`)).toHaveCount(0);
    const selfInterview = mobile.getByRole('dialog');
    await expect(selfInterview.getByLabel('Scheduler', { exact: true })).toBeDisabled();
    await expect(
      selfInterview.getByRole('button', { name: 'Add interview step', exact: true }),
    ).toHaveCount(0);
    await selfInterview.getByLabel('Interview handler', { exact: true }).selectOption('MEMBER');
    await expect(selfInterview.getByLabel('Candidate', { exact: true })).toHaveCount(0);
    await selfInterview.getByLabel('Interview name *').fill('My own interview');
    await selfInterview.getByLabel('Company name *').fill('Personal Company');
    await selfInterview.getByLabel('Role *', { exact: true }).fill('Engineer');
    await selfInterview.getByLabel('Interview step *').selectOption('Portfolio review');
    await selfInterview.getByRole('button', { name: 'Schedule interview', exact: true }).click();
    await expect(selfInterview).not.toBeVisible();
    await mobile.locator('.week-event').filter({ hasText: 'My own interview' }).click();
    const selfDetails = mobile.getByRole('dialog', { name: 'Interview details', exact: true });
    await expect(selfDetails).toContainText('Attending personally');
    await expect(selfDetails).toContainText('Personal Company');
    await mobile.screenshot({ path: '.tmp/browser/member-interview-mobile.png', fullPage: true });
    await selfDetails.getByRole('button', { name: 'Edit interview', exact: true }).click();
    await mobile.getByRole('dialog').getByLabel('Status', { exact: true }).selectOption('FAILED');
    await mobile.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(
      mobile.locator('.week-event').filter({ hasText: 'My own interview' }),
    ).toContainText('Failed');
    await expect(mobile.locator('.week-event').filter({ hasText: 'My own interview' })).toHaveCSS(
      'background-color',
      'rgb(251, 233, 231)',
    );
    await expect(
      mobile.locator('.day-interview').filter({ hasText: 'My own interview' }),
    ).toHaveCSS('background-color', 'rgb(251, 233, 231)');
    await mobile.screenshot({ path: '.tmp/browser/calendar-mobile.png', fullPage: true });
    await expect(mobile.getByLabel('Filter by admin', { exact: true })).toBeDisabled();
    await expect(mobile.getByLabel('Filter by member', { exact: true })).toBeDisabled();
    await expect(mobile.getByLabel('Filter by member', { exact: true })).toHaveValue(ids.userA);
    const mobileHandler = mobile.getByLabel('Filter by interview handler', { exact: true });
    const mobileCandidate = mobile.getByLabel('Filter by candidate', { exact: true });
    await mobileHandler.selectOption('MEMBER');
    await expect(mobileCandidate).toBeDisabled();
    for (const view of ['Week', 'Month', 'Agenda']) {
      await mobile.getByRole('button', { name: view, exact: true }).click();
      await expect(mobile.getByText('My own interview', { exact: true }).first()).toBeVisible();
      await expect(mobile.getByText('Browser team interview', { exact: true })).toHaveCount(0);
      await expect(mobile).toHaveURL(/handler=MEMBER/);
    }
    await mobile.reload();
    await expect(mobileHandler).toHaveValue('MEMBER');
    await mobileHandler.selectOption('CANDIDATE');
    await mobileCandidate.selectOption(ids.candidates[1]);
    await expect(mobile.getByText('Browser team interview', { exact: true }).first()).toBeVisible();
    await expect(mobile.getByText('My own interview', { exact: true })).toHaveCount(0);
    await mobile.screenshot({ path: '.tmp/browser/calendar-filters-mobile.png', fullPage: true });
    await mobileHandler.selectOption('MEMBER');
    await expect(mobileCandidate).toHaveValue('');
    await expect(mobile).not.toHaveURL(/candidateId=/);
    await mobile.getByRole('link', { name: 'Clear calendar filter', exact: true }).click();
    await expect(mobileHandler).toHaveValue('');
    await expect(mobile.getByText('My own interview', { exact: true }).first()).toBeVisible();
    await expect(mobile.getByText('Browser team interview', { exact: true }).first()).toBeVisible();
    await mobile.goto(`${origin}/jobs`);
    const mobileFailedPayment = mobile
      .getByRole('region', { name: /^Payday reminders/ })
      .locator('.payday-rejected')
      .filter({ hasText: 'Browser Company' });
    await expect(mobileFailedPayment.locator('.payment-profile-badge')).toHaveText(
      'Alex Browser Profile',
    );
    await mobile.screenshot({ path: '.tmp/browser/payment-decisions-mobile.png', fullPage: true });
    await expect(mobile.locator('.payment-actions button, .payment-correction')).toHaveCount(0);
    await expect(
      mobile.getByRole('region', { name: /^Confirmed payments/ }).locator('.payday-confirmed'),
    ).toHaveCount(1);
    // The super admin resolves the payment; the owner can see the updated outcome after reload.
    await page.goto(`${origin}/jobs`);
    await followingPayment.getByRole('button', { name: /^Confirm payment/ }).click();
    await expect(followingPayment).toHaveCount(0);
    await page.goto(`${origin}/users`);
    await mobile.reload();
    await expect(mobileFailedPayment).toHaveCount(0);
    await expect(mobile.locator('.payment-actions button, .payment-correction')).toHaveCount(0);
    await expect(
      mobile.getByRole('region', { name: /^Confirmed payments/ }).locator('.payment-profile-badge'),
    ).toHaveCount(2);
    await expect(mobile.getByRole('row').filter({ hasText: 'Browser Company' })).toContainText(
      'Alex Browser Profile',
    );
    expect(
      await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);
    await mobile.getByRole('button', { name: 'Edit Browser Company job' }).click();
    const mobileJob = mobile.getByRole('dialog');
    await expect(mobileJob.getByLabel('Employment type')).toHaveValue('EMPLOYEE');
    await expect(mobileJob.getByLabel('Pay frequency')).toHaveValue('WEEKLY');
    await mobile.screenshot({ path: '.tmp/browser/job-weekly-mobile.png', fullPage: true });
    await mobile.getByRole('button', { name: 'Close dialog' }).click();
    await mobile.goto(`${origin}/settings`);
    await mobile.getByRole('button', { name: 'Change avatar', exact: true }).click();
    await uploadTestAvatar(mobile.getByRole('dialog'));
    await mobile.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(mobile.getByRole('dialog')).not.toBeVisible();
    await mobile.reload();
    await expect(mobile.locator('.settings-avatar .avatar img')).toBeVisible();
    await mobile.screenshot({ path: '.tmp/browser/member-avatar-mobile.png', fullPage: true });
    await mobile.getByRole('button', { name: 'Change avatar', exact: true }).click();
    await mobile.getByRole('button', { name: 'Remove avatar', exact: true }).click();
    await mobile.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(mobile.getByRole('dialog')).not.toBeVisible();
    await mobile.reload();
    await expect(mobile.getByRole('button', { name: 'Change avatar', exact: true })).toBeVisible();
    await expect(mobile.locator('.settings-avatar .avatar img')).toHaveCount(0);
    expect(
      await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);
    await mobile.getByRole('button', { name: 'Open navigation' }).click();
    await mobile.locator('.sidebar').getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(mobile.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await mobile.close();
    // Admin registration -> super admin review -> approved admin login.
    const applicant = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await applicant.goto(origin);
    await applicant.getByRole('button', { name: 'Create an account', exact: true }).click();
    await applicant.getByLabel('Account type').selectOption('ADMIN');
    await applicant.getByLabel('Full name', { exact: true }).fill('Approval Admin');
    await applicant.getByLabel('Email address').fill('approval.admin@example.com');
    await applicant.getByLabel('Password', { exact: true }).fill(password);
    await applicant.getByRole('button', { name: 'Submit registration' }).click();
    await expect(applicant.getByRole('heading', { name: 'Registration submitted' })).toBeVisible();
    await expect(
      applicant.getByText('Your account is waiting for super admin approval.'),
    ).toBeVisible();
    await applicant.getByRole('button', { name: 'Back to sign in' }).click();
    await applicant.getByLabel('Password', { exact: true }).fill(password);
    await applicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(applicant.getByRole('alert')).toContainText('super admin approval');
    await page.reload();
    const adminRequest = page
      .locator('.approval-request')
      .filter({ hasText: 'approval.admin@example.com' });
    await expect(adminRequest).toBeVisible();
    await page.screenshot({ path: '.tmp/browser/admin-approvals.png', fullPage: true });
    await adminRequest.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(adminRequest).toHaveCount(0);
    await applicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(applicant.getByRole('heading', { name: 'Welcome back, Approval.' })).toBeVisible();
    // User registration chooses an admin; the selected admin reviews it.
    const userApplicant = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await userApplicant.goto(origin);
    await userApplicant.getByRole('button', { name: 'Create an account', exact: true }).click();
    await userApplicant.getByLabel('Full name', { exact: true }).fill('Approval User');
    await userApplicant.getByLabel('Email address').fill('approval.user@example.com');
    await userApplicant.getByLabel('Password', { exact: true }).fill(password);
    await userApplicant
      .getByLabel('Your admin', { exact: true })
      .selectOption({ label: 'Approval Admin' });
    await userApplicant.screenshot({ path: '.tmp/browser/register-mobile.png', fullPage: true });
    await userApplicant.getByRole('button', { name: 'Submit registration' }).click();
    await expect(
      userApplicant.getByText(
        'Your account is waiting for approval from your selected admin or a super admin.',
      ),
    ).toBeVisible();
    await applicant.getByRole('link', { name: 'Members', exact: true }).click();
    const userRequest = applicant
      .locator('.approval-request')
      .filter({ hasText: 'approval.user@example.com' });
    await userRequest.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(userRequest).toHaveCount(0);
    await userApplicant.getByRole('button', { name: 'Back to sign in' }).click();
    await userApplicant.getByLabel('Password', { exact: true }).fill(password);
    await userApplicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      userApplicant.getByRole('heading', { name: 'Welcome back, Approval.' }),
    ).toBeVisible();
    // Super admins also see user requests, including actions in the filtered Members table.
    const globalApplicant = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await globalApplicant.goto(origin);
    await globalApplicant.getByRole('button', { name: 'Create an account', exact: true }).click();
    await globalApplicant.getByLabel('Full name', { exact: true }).fill('Global Approval User');
    await globalApplicant.getByLabel('Email address').fill('global.approval.user@example.com');
    await globalApplicant.getByLabel('Password', { exact: true }).fill(password);
    await globalApplicant
      .getByLabel('Your admin', { exact: true })
      .selectOption({ label: 'Approval Admin' });
    await globalApplicant.getByRole('button', { name: 'Submit registration' }).click();
    await expect(
      globalApplicant.getByRole('heading', { name: 'Registration submitted' }),
    ).toBeVisible();
    await page.reload();
    const globalRequest = page
      .locator('.approval-request')
      .filter({ hasText: 'global.approval.user@example.com' });
    await expect(globalRequest.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
    await expect(globalRequest.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      globalRequest.getByRole('button', { name: 'Approve', exact: true }),
    ).toBeInViewport();
    await page.screenshot({
      path: '.tmp/browser/superadmin-user-approval-mobile.png',
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel('Filter account status').selectOption('PENDING');
    const globalRow = page.getByRole('row').filter({ hasText: 'global.approval.user@example.com' });
    await expect(globalRow.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
    await expect(
      globalRow.getByRole('button', { name: 'Edit Global Approval User', exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: '.tmp/browser/superadmin-user-approval-desktop.png',
      fullPage: true,
    });
    await globalRow.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(globalRequest).toHaveCount(0);
    await expect(globalRow).toHaveCount(0);
    await page.getByLabel('Filter account status').selectOption('ACTIVE');
    await expect(globalRow.getByText('Active', { exact: true })).toBeVisible();
    await expect(globalRow.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await globalApplicant.getByRole('button', { name: 'Back to sign in' }).click();
    await globalApplicant.getByLabel('Password', { exact: true }).fill(password);
    await globalApplicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      globalApplicant.getByRole('heading', { name: 'Welcome back, Global.' }),
    ).toBeVisible();
    const resetPassword = 'Browser-reset-password-2026!';
    await globalRow
      .getByRole('button', { name: 'Reset password for Global Approval User', exact: true })
      .click();
    const passwordDialog = page.getByRole('dialog', { name: 'Reset password', exact: true });
    await expect(passwordDialog).toContainText('global.approval.user@example.com');
    await passwordDialog.getByLabel(/^New password/).fill(resetPassword);
    await passwordDialog
      .getByLabel('Confirm new password', { exact: true })
      .fill('Does-not-match!');
    await passwordDialog.getByRole('button', { name: 'Reset password', exact: true }).click();
    await expect(passwordDialog.getByRole('alert')).toContainText('do not match');
    await expect(page.getByRole('dialog')).toBeVisible();
    await passwordDialog.getByLabel('Confirm new password', { exact: true }).fill(resetPassword);
    await page.screenshot({
      path: '.tmp/browser/member-password-reset-desktop.png',
      fullPage: true,
    });
    await passwordDialog.getByRole('button', { name: 'Reset password', exact: true }).click();
    await expect(passwordDialog).not.toBeVisible();
    await globalApplicant.reload();
    await expect(
      globalApplicant.getByRole('heading', { name: 'Sign in', exact: true }),
    ).toBeVisible();
    await globalApplicant.getByLabel('Email address').fill('global.approval.user@example.com');
    await globalApplicant.getByLabel('Password', { exact: true }).fill(password);
    await globalApplicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(globalApplicant.getByRole('alert')).toContainText(
      'Email or password is incorrect',
    );
    await globalApplicant.getByLabel('Password', { exact: true }).fill(resetPassword);
    await globalApplicant.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      globalApplicant.getByRole('heading', { name: 'Welcome back, Global.' }),
    ).toBeVisible();

    // The assigned admin can use the same action on mobile; cancelling leaves the password intact.
    await applicant.reload();
    await applicant.setViewportSize({ width: 390, height: 844 });
    await applicant
      .getByRole('button', { name: 'Reset password for Global Approval User', exact: true })
      .click();
    const adminPasswordDialog = applicant.getByRole('dialog', {
      name: 'Reset password',
      exact: true,
    });
    await expect(adminPasswordDialog.getByLabel(/^New password/)).toBeFocused();
    await applicant.screenshot({
      path: '.tmp/browser/member-password-reset-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
    await adminPasswordDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await globalApplicant.reload();
    await expect(
      globalApplicant.getByRole('heading', { name: 'Welcome back, Global.' }),
    ).toBeVisible();
    await applicant.setViewportSize({ width: 1280, height: 900 });
    await expect(
      applicant.getByRole('button', { name: 'Reset password for Approval Admin', exact: true }),
    ).toHaveCount(0);
    await globalApplicant.close();
    await page.getByLabel('Filter account status').selectOption('');
    // An admin can also create an active user directly, without an approval request.
    await applicant.getByRole('button', { name: 'Add team member' }).click();
    await applicant.getByRole('dialog').getByLabel('Full name *').fill('Direct User');
    await applicant
      .getByRole('dialog')
      .getByLabel('Email address *')
      .fill('direct.user@example.com');
    await applicant.getByRole('dialog').getByLabel('Password *', { exact: false }).fill(password);
    await applicant.getByRole('dialog').getByRole('button', { name: 'Create account' }).click();
    await expect(applicant.getByRole('dialog')).not.toBeVisible();
    await expect(
      applicant
        .getByRole('row')
        .filter({ hasText: 'direct.user@example.com' })
        .getByText('Active', { exact: true }),
    ).toBeVisible();
    await applicant.getByRole('link', { name: 'Settings', exact: true }).click();
    await applicant.getByRole('button', { name: 'Change avatar', exact: true }).click();
    await uploadTestAvatar(applicant.getByRole('dialog'));
    await applicant.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(applicant.getByRole('dialog')).not.toBeVisible();
    await applicant.reload();
    await expect(applicant.locator('.account-card .avatar img')).toBeVisible();
    await applicant.close();
    await userApplicant.close();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'The people behind the people.' }),
    ).toBeVisible();
    // Peer super admins retain team access; only the default account manages interview steps.
    await page.getByRole('button', { name: 'Add team member' }).click();
    const peerDialog = page.getByRole('dialog');
    await peerDialog.getByLabel('Full name *').fill('Peer Owner');
    await peerDialog.getByLabel('Email address *').fill('peer.owner@example.com');
    await peerDialog.getByLabel('Password *', { exact: false }).fill('Test123!');
    await peerDialog.getByLabel('Role', { exact: true }).selectOption('SUPER_ADMIN');
    await uploadTestAvatar(peerDialog);
    await expect(peerDialog.getByLabel('Admin', { exact: true })).toHaveCount(0);
    await peerDialog.getByRole('button', { name: 'Create account' }).click();
    await expect(peerDialog).not.toBeVisible();
    await page.getByRole('button', { name: 'Change avatar for Peer Owner', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove avatar', exact: true })
      .click();
    await page.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(
      page.getByRole('row').filter({ hasText: 'peer.owner@example.com' }).locator('.avatar img'),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Reset password for Peer Owner', exact: true }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Change avatar for Peer Owner', exact: true }).click();
    await uploadTestAvatar(page.getByRole('dialog'));
    await page.getByRole('button', { name: 'Save avatar', exact: true }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const peerPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await peerPage.goto(origin);
    await peerPage.getByLabel('Email address').fill('peer.owner@example.com');
    await peerPage.getByLabel('Password', { exact: true }).fill('Test123!');
    await peerPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(peerPage.getByRole('heading', { name: 'Welcome back, Peer.' })).toBeVisible();
    await expect(peerPage.locator('.topbar-account img')).toBeVisible();
    await expect(peerPage.getByRole('link', { name: 'Interview steps', exact: true })).toHaveCount(
      0,
    );
    await peerPage.goto(`${origin}/interview-steps`);
    await expect(peerPage.getByRole('heading', { name: 'Welcome back, Peer.' })).toBeVisible();
    await expect(peerPage).toHaveURL(`${origin}/`);
    await peerPage.getByRole('link', { name: 'Calendar', exact: true }).click();
    await peerPage.getByRole('button', { name: 'Schedule interview', exact: true }).first().click();
    await expect(peerPage.getByRole('dialog').getByLabel('Interview step *')).toBeVisible();
    await expect(
      peerPage.getByRole('link', { name: 'Manage interview steps', exact: true }),
    ).toHaveCount(0);
    await peerPage.getByRole('button', { name: 'Close dialog' }).click();
    await peerPage.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(
      peerPage.getByRole('row').filter({ hasText: 'superadmin@workspace.local' }),
    ).toHaveCount(0);
    await expect(
      peerPage.getByRole('row').filter({ hasText: 'peer.owner@example.com' }),
    ).toBeVisible();
    await expect(
      peerPage.getByRole('row').filter({ hasText: 'maya@workspace.local' }),
    ).toBeVisible();
    await expect(
      peerPage.getByRole('row').filter({ hasText: 'oliver@workspace.local' }),
    ).toBeVisible();
    await peerPage.getByRole('button', { name: 'Add team member' }).click();
    await expect(
      peerPage
        .getByRole('dialog')
        .getByLabel('Role', { exact: true })
        .locator('option[value="SUPER_ADMIN"]'),
    ).toHaveCount(1);
    await peerPage.close();
    await checkInterviewPerformance(page, origin);
    if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`);
    console.log(`Browser checks passed. Screenshots: ${path.resolve('.tmp/browser')}`);
  } catch (error) {
    if (errors.length) console.error(`Browser page errors: ${errors.join('; ')}`);
    for (const [index, page] of (
      browser?.contexts().flatMap((context) => context.pages()) || []
    ).entries())
      await page
        .screenshot({ path: `.tmp/browser/failure-${index}.png`, fullPage: true })
        .catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    if (server)
      await new Promise<void>((resolve, reject) =>
        server!.close((error) => (error ? reject(error) : resolve())),
      );
    await db?.end();
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
  }
}
