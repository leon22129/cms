import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { Dashboard, Job, User } from '../shared/types';

test(
  'payment pages omit settled history and carry this week’s unpaid dates into next week until confirmed',
  {
    skip: !existsSync('dist/client/index.html'),
    timeout: 60_000,
  },
  async () => {
    const user: User = {
      id: 'reviewer',
      name: 'Payment reviewer',
      email: 'reviewer@example.test',
      avatar: '',
      role: 'SUPER_ADMIN',
      isDefaultSuperAdmin: true,
      accountStatus: 'ACTIVE',
      adminId: null,
      timeZone: 'America/New_York',
      theme: 'light',
      calendarColor: 0,
    };
    const job: Job = {
      id: 'backlog',
      company: 'Backlog Company',
      companyDomain: '',
      headquartersAddress: '',
      role: 'Engineer',
      photo: '',
      profileName: '',
      employmentType: null,
      candidateId: null,
      candidateName: null,
      ownerId: 'owner',
      ownerName: 'Job owner',
      adminId: 'admin',
      adminName: 'Team admin',
      status: 'ACTIVE',
      backgroundCheck: 'CLEARED',
      laptopStatus: 'NOT_REQUESTED',
      laptopBrokerId: null,
      laptopAddress: '',
      bankName: '',
      payFrequency: 'WEEKLY',
      payDay1: null,
      payDay2: null,
      payAnchor: '2023-01-05',
      startDate: '2023-01-01',
      paymentTrackingStartDate: '2026-11-16',
      nextPayDate: '2026-11-26',
      payments: [],
      note: '',
    };
    const dashboard: Dashboard = {
      activity: {
        date: '2026-11-20',
        yesterday: '2026-11-19',
        lastWorkDay: null,
        timeZone: user.timeZone!,
        weekFrom: '2026-11-16',
        weekTo: '2026-11-22',
        lastWeekFrom: '2026-11-09',
        lastWeekTo: '2026-11-15',
        monthFrom: '2026-11-01',
        monthTo: '2026-11-30',
        users: [],
      },
      stats: { candidates: 0, verified: 0, interviews: 0, activeJobs: 1, users: 1 },
      pipeline: { inInterview: 0, hired: 0 },
      recentCandidates: [],
      upcomingInterviews: [],
      paymentJobs: [job],
    };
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
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-11-20T23:59:30-05:00') });
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
        else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
        else if (url.pathname === '/api/options')
          body = { users: [], admins: [], profiles: [], candidates: [], interviewSteps: [] };
        else if (url.pathname === '/api/jobs') body = [job];
        else if (url.pathname === '/api/dashboard') body = dashboard;
        else if (url.pathname === '/api/profile-analytics') body = { profiles: [] };
        else if (
          url.pathname === '/api/jobs/backlog/payments/2026-11-19' &&
          route.request().method() === 'PUT'
        ) {
          assert.deepEqual(route.request().postDataJSON(), {
            status: 'CONFIRMED',
            expectedStatus: 'PENDING',
          });
          job.payments.push({
            payDate: '2026-11-19',
            status: 'CONFIRMED',
            updatedAt: '2026-11-23T05:00:00Z',
            updatedByName: user.name,
          });
          body = { ok: true };
        } else throw new Error(`Unexpected payment test request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      for (const route of ['/jobs', '/']) {
        await page.goto(`${origin}${route}`);
        const reminders = page.getByRole('region', { name: /^Payday reminders/ });
        const first = reminders.locator('.payday-alert-item').first();
        await expect(first.locator('time')).toHaveAttribute('datetime', '2026-11-19');
        await expect(first).toContainText('Payment overdue by 1 day');
        await expect(reminders.locator('.payday-alert-item')).toHaveCount(2);
        await expect(reminders.locator('time[datetime="2026-11-12"]')).toHaveCount(0);
        assert.equal(
          await reminders.locator('.payday-alert-list').evaluate((el) => {
            const row = el.firstElementChild!.getBoundingClientRect();
            const list = el.getBoundingClientRect();
            return el.scrollTop === 0 && row.top >= list.top && row.bottom <= list.bottom;
          }),
          true,
        );
        await page.reload();
        await expect(first.locator('time')).toHaveAttribute('datetime', '2026-11-19');
        if (route === '/jobs') {
          await expect(page.getByRole('row').filter({ hasText: 'Backlog Company' })).toContainText(
            'Unconfirmed: Nov 19, 2026',
          );
        } else {
          const lastWorkDay = page.getByRole('region', { name: 'Last work day', exact: true });
          await expect(lastWorkDay).toContainText('No previous work recorded');
          await expect(lastWorkDay.locator('time')).toHaveCount(0);
          await expect(lastWorkDay.locator('.stat-value')).toHaveText(['0', '0']);
          await expect(page.locator('.dashboard-activity .panel-heading p')).toContainText(
            'No previous work recorded',
          );
        }
      }
      await page.clock.fastForward(60_000);
      const unpaid = page
        .getByRole('region', { name: /^Payday reminders/ })
        .locator('.payday-alert-item')
        .filter({ has: page.locator('time[datetime="2026-11-19"]') });
      await expect(unpaid).toContainText('Payment overdue by 2 days');
      await page.clock.fastForward(2 * 86_400_000);
      await expect(unpaid).toContainText('Payment overdue by 4 days');
      await page.reload();
      await expect(unpaid).toContainText('Payment overdue by 4 days');
      await unpaid.getByRole('button', { name: /^Confirm payment/ }).click();
      await expect(
        page.locator('.payday-alert-item.payday-overdue time[datetime="2026-11-19"]'),
      ).toHaveCount(0);
      await expect(page.locator('.confirmed-payments time[datetime="2026-11-19"]')).toHaveCount(1);
      await expect(page.locator('.payday-alert-item time[datetime="2026-11-12"]')).toHaveCount(0);
      await expect(page.locator('.payday-alert-item time[datetime="2026-11-26"]')).toHaveCount(1);
      await page.goto(`${origin}/jobs`);
      await expect(page.locator('.confirmed-payments time[datetime="2026-11-19"]')).toHaveCount(1);
      await expect(
        page.locator('.payday-alert-item.payday-overdue time[datetime="2026-11-19"]'),
      ).toHaveCount(0);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
