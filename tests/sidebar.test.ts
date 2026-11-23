import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import type { User } from '../shared/types';

test(
  'sidebar can collapse, preserves navigation and preferences, and keeps the mobile menu expanded',
  { skip: !existsSync('dist/client/index.html'), timeout: 60_000 },
  async () => {
    const app = express();
    app.use(express.static(path.resolve('dist/client')));
    app.get('/{*path}', (_req, res) => res.sendFile(path.resolve('dist/client/index.html')));
    const server = app.listen(0, '127.0.0.1');
    let browser: Browser | undefined;
    try {
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const origin = `http://127.0.0.1:${address.port}`;
      const executablePath =
        process.env.BROWSER_PATH ||
        [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ].find(existsSync);
      browser = await chromium.launch({ headless: true, executablePath });
      for (const role of ['SUPER_ADMIN', 'ADMIN', 'USER'] as const) {
        const user: User = {
          id: 'viewer',
          name: 'Alex Morgan',
          email: 'alex@example.test',
          avatar: '',
          role,
          isDefaultSuperAdmin: role === 'SUPER_ADMIN',
          accountStatus: 'ACTIVE',
          adminId: role === 'USER' ? 'admin' : null,
          timeZone: 'UTC',
          theme: 'light',
          calendarColor: 0,
        };
        const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          let body: unknown;
          if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
          else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
          else if (url.pathname === '/api/options')
            body = {
              admins: [],
              users: [],
              candidates: [],
              profiles: [],
              interviewSteps: [],
              brokers: [],
            };
          else if (url.pathname === '/api/jobs') body = [];
          else if (url.pathname === '/api/dashboard')
            body = {
              activity: {
                date: '2026-11-23',
                yesterday: '2026-11-22',
                lastWorkDay: null,
                timeZone: 'UTC',
                weekFrom: '2026-11-23',
                weekTo: '2026-11-29',
                lastWeekFrom: '2026-11-16',
                lastWeekTo: '2026-11-22',
                monthFrom: '2026-11-01',
                monthTo: '2026-11-30',
                users: [],
              },
              stats: { candidates: 0, verified: 0, interviews: 0, activeJobs: 0, users: 0 },
              pipeline: { inInterview: 0, hired: 0 },
              recentCandidates: [],
              upcomingInterviews: [],
              paymentJobs: [],
            };
          else throw new Error(`Unexpected request: ${url.pathname}`);
          await route.fulfill({ json: body });
        });
        await page.goto(`${origin}/jobs`);
        const sidebar = page.getByRole('complementary', { name: 'Main navigation' });
        const main = page.getByRole('main');
        const minimize = page.getByRole('button', { name: 'Minimize sidebar', exact: true });
        const expand = page.getByRole('button', { name: 'Expand sidebar', exact: true });
        const jobs = sidebar.getByRole('link', { name: 'Jobs', exact: true });
        await expect(jobs.locator('span')).toBeVisible();
        await expect(minimize).toHaveAttribute('aria-expanded', 'true');
        const expandedWidth = (await sidebar.boundingBox())!.width;
        const contentWidth = (await main.boundingBox())!.width;
        await minimize.click();
        await expect(expand).toHaveAttribute('aria-expanded', 'false');
        await expect(jobs.locator('span')).toBeHidden();
        const collapsedWidth = (await sidebar.boundingBox())!.width;
        assert.ok(collapsedWidth < 90 && collapsedWidth >= 60);
        assert.ok(
          (await main.boundingBox())!.width >= contentWidth + expandedWidth - collapsedWidth - 1,
        );
        const linkNames = [
          'Overview',
          'Candidates',
          'Interviews',
          'Calendar',
          'Jobs',
          'Profiles',
          'Bids',
          'Financial',
          'Settings',
        ];
        if (role !== 'USER') linkNames.push('Assets', 'Members');
        if (role === 'SUPER_ADMIN') linkNames.push('Analytics', 'Interview steps');
        for (const name of linkNames) {
          const link = sidebar.getByRole('link', { name, exact: true });
          await expect(link).toHaveAttribute('title', name);
          await expect(link.locator('svg')).toBeVisible();
          await expect(link.locator('span').first()).toBeHidden();
          const box = (await link.boundingBox())!;
          assert.ok(box.width >= 44 && box.height >= 44);
        }
        await expect(sidebar.getByRole('link', { name: 'Assets', exact: true })).toHaveCount(
          role === 'USER' ? 0 : 1,
        );
        await expect(sidebar.getByRole('button', { name: 'Log out', exact: true })).toBeVisible();
        await sidebar.getByRole('link', { name: 'Overview', exact: true }).click();
        await expect(page).toHaveURL(`${origin}/`);
        await expect(page.locator('.dashboard-activity')).toBeVisible();
        await expect(expand).toBeVisible();
        await jobs.focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(`${origin}/jobs`);
        await expect(jobs).toHaveAttribute('aria-current', 'page');
        await page.reload();
        await expect(expand).toBeVisible();
        await expect(jobs.locator('span')).toBeHidden();
        const screenshotDir = process.env.SIDEBAR_SCREENSHOT_DIR;
        if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });
        for (const width of [3200, 1440, 1024, 768, 761]) {
          await page.setViewportSize({ width, height: 900 });
          await expect(expand).toBeVisible();
          assert.equal((await sidebar.boundingBox())!.width, collapsedWidth);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (screenshotDir && role === 'SUPER_ADMIN')
            await page.screenshot({
              path: path.join(screenshotDir, `sidebar-${width}.png`),
              animations: 'disabled',
            });
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(expand).toBeHidden();
        await expect(sidebar).toBeHidden();
        const mobileMenu = page.getByRole('button', { name: 'Open navigation', exact: true });
        await mobileMenu.click();
        await expect(sidebar).toBeVisible();
        await expect(jobs.locator('span')).toBeVisible();
        assert.ok((await sidebar.boundingBox())!.width > 200);
        await expect(
          sidebar.getByRole('link', { name: 'Workspace home', exact: true }),
        ).toContainText('Workspace');
        await page.keyboard.press('Escape');
        await expect(sidebar).toBeHidden();
        await expect(mobileMenu).toBeFocused();
        await mobileMenu.click();
        await sidebar.getByRole('link', { name: 'Overview', exact: true }).click();
        await expect(sidebar).toBeHidden();
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(expand).toBeVisible();
        await expect(jobs.locator('span')).toBeHidden();
        await expand.focus();
        await page.keyboard.press('Space');
        await expect(minimize).toBeVisible();
        await expect(jobs.locator('span')).toBeVisible();
        await page.reload();
        await expect(minimize).toBeVisible();
        assert.equal((await sidebar.boundingBox())!.width, expandedWidth);
        for (const width of [1440, 1024, 768, 761]) {
          await page.setViewportSize({ width, height: 900 });
          const breadcrumb = (await page.locator('.breadcrumbs strong').boundingBox())!;
          const controls = (await page.locator('.topbar-right').boundingBox())!;
          assert.ok(
            breadcrumb.width > 5 && breadcrumb.x + breadcrumb.width < controls.x,
            `Header controls overlap at ${width}px`,
          );
          if (screenshotDir && role === 'SUPER_ADMIN')
            await page.screenshot({
              path: path.join(screenshotDir, `sidebar-expanded-${width}.png`),
              animations: 'disabled',
            });
        }
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
