import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { Interview, User } from '../shared/types';

test(
  'ongoing interviews show the last 30 local dates and upcoming meetings while retaining full history',
  { skip: !existsSync('dist/client/index.html'), timeout: 60_000 },
  async () => {
    const user: User = {
      id: 'admin',
      name: 'Team admin',
      email: 'admin@example.test',
      avatar: '',
      role: 'ADMIN',
      isDefaultSuperAdmin: false,
      accountStatus: 'ACTIVE',
      adminId: null,
      timeZone: 'America/New_York',
      theme: 'light',
      calendarColor: 0,
    };
    const meeting = (
      id: string,
      company: string,
      startsAt: string,
      status: Interview['status'],
    ): Interview => ({
      id,
      name: `Round ${id}`,
      company,
      startsAt,
      scheduledDate: startsAt.slice(0, 10),
      status,
      role: 'Engineer',
      ownerId: 'member',
      ownerName: 'Team member',
      adminId: user.id,
      adminName: user.name,
      ownerCalendarColor: 0,
      adminCalendarColor: 0,
      profileId: 'profile',
      profileName: 'Member profile',
      handler: 'MEMBER',
      candidateId: null,
      candidateName: null,
      candidatePosition: null,
      step: 'Technical',
      durationMinutes: 60,
      meetingUrl: '',
      note: '',
    });
    const records = [
      meeting('recent', 'Recent company', '2026-11-20T15:00:00Z', 'COMPLETED'),
      meeting('history', 'Recent company', '2026-10-01T15:00:00Z', 'COMPLETED'),
      meeting('boundary', 'At boundary', '2026-10-25T04:00:00Z', 'COMPLETED'),
      meeting('before', 'Before boundary', '2026-10-25T03:59:59Z', 'COMPLETED'),
      meeting('overdue', 'Needs update', '2026-11-22T15:00:00Z', 'SCHEDULED'),
      meeting('stale-scheduled', 'Stale scheduled', '2026-09-01T15:00:00Z', 'SCHEDULED'),
      meeting('stale-completed', 'Stale completed', '2026-09-02T15:00:00Z', 'COMPLETED'),
      meeting('cancelled-followup', 'Stale completed', '2026-11-22T15:00:00Z', 'CANCELLED'),
      meeting('future', 'Upcoming company', '2026-11-24T15:00:00Z', 'SCHEDULED'),
      meeting('failed', 'Failed company', '2026-11-21T15:00:00Z', 'FAILED'),
      meeting('cancelled', 'Cancelled company', '2026-11-21T15:00:00Z', 'CANCELLED'),
      meeting('old-failure', 'Reopened company', '2026-10-01T15:00:00Z', 'FAILED'),
      meeting('reopened', 'Reopened company', '2026-12-01T15:00:00Z', 'SCHEDULED'),
      {
        ...meeting('outside', 'Outside scope', '2026-11-22T15:00:00Z', 'SCHEDULED'),
        adminId: 'other-admin',
        ownerId: 'other-member',
      },
    ];
    const app = express();
    app.use(express.static(path.resolve('dist/client')));
    app.get('/{*path}', (_req, res) => res.sendFile(path.resolve('dist/client/index.html')));
    const server = app.listen(0, '127.0.0.1');
    let browser: Browser | undefined;
    try {
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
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
      await page.clock.install({ time: new Date('2026-11-23T23:59:30-05:00') });
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
        else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
        else if (url.pathname === '/api/options')
          body = {
            admins: [user],
            users: [{ id: 'member', name: 'Team member', adminId: user.id, role: 'USER' }],
            profiles: [],
            candidates: [],
            interviewSteps: [],
          };
        else if (url.pathname === '/api/interviews') {
          assert.equal(url.searchParams.get('adminId'), user.id);
          assert.equal(url.searchParams.get('ownerId'), 'member');
          body = records;
        } else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      const origin = `http://127.0.0.1:${address.port}`;
      await page.goto(`${origin}/interviews?adminId=admin&ownerId=member`);
      const filters = page.getByRole('group', { name: 'Interview progress filter', exact: true });
      const names = page.locator('.interview-opportunity-name strong');
      await expect(filters.getByRole('button', { name: /^In progress/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(names).toHaveText([
        'Upcoming company',
        'Reopened company',
        'Needs update',
        'Recent company',
        'At boundary',
      ]);
      await expect(page.locator('.page-summary strong')).toHaveText(['5', '5']);
      await expect(filters.getByRole('button', { name: /^In progress/ })).toContainText('5');
      await expect(page.locator('.toolbar-note')).toHaveText(
        'Last 30 days & upcoming · America/New_York',
      );
      // Filtering opportunities must not discard their earlier rounds or revive a cancelled follow-up.
      await page
        .getByRole('button', {
          name: 'View interviews for Recent company, Engineer, Team member',
          exact: true,
        })
        .click();
      const history = page.getByRole('dialog');
      await expect(history.locator('.interview-history-title h3')).toHaveText([
        'Round recent',
        'Round history',
      ]);
      await history.getByRole('button', { name: 'Close', exact: true }).last().click();
      const search = page.getByPlaceholder('Search companies, roles, or people…');
      await search.fill('Stale');
      await expect(page.getByText('No recent ongoing interviews', { exact: true })).toBeVisible();
      await filters.getByRole('button', { name: /^All/ }).click();
      await expect(names).toHaveText(['Stale completed', 'Stale scheduled']);
      await search.fill('');
      await expect(names).toHaveCount(10);
      await filters.getByRole('button', { name: /^Failed/ }).click();
      await expect(names).toHaveText(['Failed company']);
      await filters.getByRole('button', { name: /^Cancelled/ }).click();
      await expect(names).toHaveText(['Cancelled company']);
      await filters.getByRole('button', { name: /^In progress/ }).click();
      await expect(names).toHaveCount(5);
      // The cutoff advances at local midnight, even across the autumn DST change.
      await page.clock.fastForward(60_000);
      await expect(names).toHaveText([
        'Upcoming company',
        'Reopened company',
        'Needs update',
        'Recent company',
      ]);
      await expect(page.locator('.page-summary strong')).toHaveText(['4', '4']);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
