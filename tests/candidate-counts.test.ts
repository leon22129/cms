import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { CandidateWithInterviewCounts, User } from '../shared/types';

test(
  'candidates show M/W/D counts and sort the table and CSV by month, week, then day',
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
    const candidate = (
      name: string,
      month: number,
      week: number,
      day: number,
      changes: Partial<CandidateWithInterviewCounts> = {},
    ): CandidateWithInterviewCounts => ({
      id: name.toLowerCase().replaceAll(' ', '-'),
      name,
      location: 'Boston',
      whatsappNumber: '',
      telegramId: '',
      whatsappNumber2: '',
      position: 'Engineer',
      stacks: ['TypeScript'],
      ownerId: 'member',
      ownerName: 'Team member',
      adminId: user.id,
      adminName: user.name,
      status: 'VERIFIED',
      jobStatus: 'IN_INTERVIEW',
      active: true,
      workingHours: '',
      photo: '',
      createdAt: '2026-11-01T12:00:00Z',
      interviewCounts: { month, week, day },
      ...changes,
    });
    const candidates = [
      candidate('Aaron Zero', 0, 0, 0),
      candidate('Lower Week', 8, 3, 3),
      candidate('Zoe Tie', 8, 4, 2),
      candidate('Monthly Leader', 12, 1, 0),
      candidate('Weekly Leader', 8, 5, 1),
      candidate('Alice Tie', 8, 4, 2),
      candidate('Daily Leader', 8, 4, 3),
      candidate('Inactive Leader', 99, 99, 99, { active: false }),
      candidate('Hired Leader', 10, 2, 1, { jobStatus: 'HIRED' }),
    ];
    const expectedNames = [
      'Monthly Leader',
      'Hired Leader',
      'Weekly Leader',
      'Daily Leader',
      'Alice Tie',
      'Zoe Tie',
      'Lower Week',
      'Aaron Zero',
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
      await page.clock.install({ time: new Date('2026-11-18T12:00:00Z') });
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
        else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
        else if (url.pathname === '/api/options')
          body = { admins: [user], users: [], candidates: [], profiles: [], interviewSteps: [] };
        else if (url.pathname === '/api/candidates') {
          assert.equal(url.searchParams.get('countDate'), '2026-11-18');
          assert.equal(url.searchParams.get('timeZone'), user.timeZone);
          body = candidates;
        } else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      await page.goto(`http://127.0.0.1:${address.port}/candidates`);
      const names = page.locator('.candidate-table tbody .person-cell strong');
      await expect(names).toHaveText(expectedNames);
      await expect(
        page.getByRole('columnheader', { name: 'Interview count', exact: true }),
      ).toHaveAttribute('aria-sort', 'descending');
      const counts = page.locator('.candidate-interview-count');
      await expect(counts.first()).toHaveText('M-12/W-1/D-0');
      await expect(counts.first()).toHaveAttribute(
        'aria-label',
        '12 interviews this month, 1 this week, 0 today',
      );
      await expect(counts.first()).toHaveAttribute('title', /Monday–Sunday/);
      await expect(counts.first().locator('.is-positive')).toHaveText(['M-12', 'W-1']);
      await expect(counts.first().locator('.is-zero')).toHaveText('D-0');
      await expect(counts.last()).toHaveText('M-0/W-0/D-0');

      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      const download = await downloadEvent;
      const csv = await readFile((await download.path())!, 'utf8');
      assert.match(csv, /Interviews \(month\/week\/day\)/);
      assert.match(csv, /M-12\/W-1\/D-0/);
      assert.doesNotMatch(csv, /year\/month|Y-\d/);
      assert.deepEqual(
        csv
          .trim()
          .split('\r\n')
          .slice(1)
          .map((row) => /^"([^"]+)"/.exec(row)![1]),
        expectedNames,
      );

      await page.getByPlaceholder('Search name, role, tech stack, or contact…').fill('Leader');
      await expect(names).toHaveText(expectedNames.slice(0, 4));
      await page.getByPlaceholder('Search name, role, tech stack, or contact…').fill('');
      await page
        .locator('.tabs')
        .getByRole('button', { name: /^Hired/ })
        .click();
      await expect(names).toHaveText(['Hired Leader']);
      await page
        .locator('.tabs')
        .getByRole('button', { name: /^Deactivated/ })
        .click();
      await expect(names).toHaveText(['Inactive Leader']);
      await expect(counts).toHaveText('M-99/W-99/D-99');
      await page
        .locator('.tabs')
        .getByRole('button', { name: /^All candidates/ })
        .click();
      await expect(names).toHaveText(expectedNames);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(names).toHaveText(expectedNames);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
