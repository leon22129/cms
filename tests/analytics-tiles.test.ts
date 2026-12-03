import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import {
  buildProfileAnalytics,
  type AnalyticsFact,
  type AnalyticsProfile,
} from '../shared/profile-analytics';
import type { User } from '../shared/types';
import { gifData } from './helpers/image-fixtures';

test(
  'analytics tiles retain counts and filters and open superadmin daily details for each person',
  {
    skip: !existsSync('dist/client/index.html'),
    timeout: 60_000,
  },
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
      const user: User = {
        id: 'root',
        name: 'Root',
        email: 'root@example.test',
        role: 'SUPER_ADMIN',
        isDefaultSuperAdmin: true,
        accountStatus: 'ACTIVE',
        avatar: '',
        adminId: null,
        timeZone: 'UTC',
        theme: 'light',
        calendarColor: 0,
      };
      const profiles: AnalyticsProfile[] = [
        {
          id: 'alex-first',
          name: 'Michael Teruya',
          ownerId: 'alex',
          ownerName: 'Alex',
          adminId: 'miracle',
          adminName: 'Miracle',
          usesBidder: true,
        },
        {
          id: 'alex-second',
          name: 'Jordan Lee',
          ownerId: 'alex',
          ownerName: 'Alex',
          adminId: 'miracle',
          adminName: 'Miracle',
          usesBidder: false,
        },
        {
          id: 'blair-profile',
          name: 'River Stone',
          ownerId: 'blair',
          ownerName: 'Blair',
          adminId: 'miracle',
          adminName: 'Miracle',
          usesBidder: false,
        },
        {
          id: 'casey-profile',
          name: 'Sam Taylor',
          ownerId: 'casey',
          ownerName: 'Casey',
          adminId: 'incredible',
          adminName: 'Incredible',
          usesBidder: true,
        },
        {
          id: 'dana-profile',
          name: 'Alexander Montgomery',
          ownerId: 'dana',
          ownerName: 'Dana',
          adminId: 'incredible',
          adminName: 'Incredible',
          usesBidder: false,
        },
      ];
      const facts: AnalyticsFact[] = [
        { profileId: 'alex-first', date: '2026-11-19', bids: 30, interviews: 1, handler: 'MEMBER' },
        {
          profileId: 'alex-first',
          date: '2026-11-19',
          bids: 0,
          interviews: 1,
          handler: 'CANDIDATE',
        },
        { profileId: 'alex-second', date: '2026-11-17', bids: 10, interviews: 1 },
        { profileId: 'blair-profile', date: '2026-11-19', bids: 20, interviews: 4 },
        { profileId: 'casey-profile', date: '2026-11-09', bids: 50, interviews: 10 },
        { profileId: 'dana-profile', date: '2026-11-20', bids: 20, interviews: 0 },
      ];
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      const reportRequests: URL[] = [];
      let failReport = false;
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-11-20T12:00:00Z') });
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
        else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
        else if (url.pathname === '/api/bids') body = [];
        else if (url.pathname === '/api/options')
          body = {
            admins: ['miracle', 'incredible'].map((id) => ({
              id,
              name: id === 'miracle' ? 'Miracle' : 'Incredible',
              role: 'ADMIN',
              adminId: null,
            })),
            users: [
              ...new Map(
                profiles.map((profile) => [
                  profile.ownerId,
                  {
                    id: profile.ownerId,
                    name: profile.ownerName,
                    adminId: profile.adminId,
                    role: 'USER',
                  },
                ]),
              ).values(),
              { id: 'empty', name: 'No profiles', adminId: 'miracle', role: 'USER' },
            ],
            profiles: [],
            candidates: [],
            interviewSteps: [],
          };
        else if (url.pathname === '/api/profile-analytics') {
          reportRequests.push(url);
          if (failReport) {
            await route.fulfill({ status: 500, json: { error: 'Report unavailable' } });
            return;
          }
          const scopedProfiles =
            user.role === 'USER'
              ? profiles.filter((profile) => profile.ownerId === user.id)
              : profiles;
          const visible = scopedProfiles.filter(
            (profile) =>
              (!url.searchParams.has('adminId') ||
                profile.adminId === url.searchParams.get('adminId')) &&
              (!url.searchParams.has('ownerId') ||
                profile.ownerId === url.searchParams.get('ownerId')) &&
              (!url.searchParams.has('usesBidder') ||
                String(profile.usesBidder) === url.searchParams.get('usesBidder')),
          );
          const report = buildProfileAnalytics(
            visible,
            facts,
            url.searchParams.get('from')!,
            url.searchParams.get('to')!,
            'day',
          );
          report.ownerAvatars = visible.some((profile) => profile.ownerId === 'alex')
            ? { alex: gifData }
            : {};
          body = report;
        } else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      await page.goto(`${origin}/analytics`);
      const teams = page.locator('.analytics-team');
      const tiles = page.locator('.analytics-user-tile');
      const alex = page.locator('.analytics-user-tile[data-owner-id="alex"]');
      const totals = page.getByLabel('Bid and interview totals', { exact: true });
      await expect(alex.getByRole('img', { name: 'Alex', exact: true })).toHaveAttribute(
        'src',
        gifData,
      );
      await expect
        .poll(() =>
          alex.locator('.avatar img').evaluate((img) => (img as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await expect(page.locator('.analytics-user-tile[data-owner-id="blair"] .avatar')).toHaveText(
        'B',
      );
      await expect(
        page.locator('.analytics-user-tile[data-owner-id="blair"] .avatar img'),
      ).toHaveCount(0);
      await expect(teams.locator('h3')).toHaveText(['Incredible', 'Miracle']);
      await expect(tiles.locator('h4')).toHaveText(['Casey', 'Dana', 'Blair', 'Alex']);
      await expect(page.locator('.analytics-profile-table tbody tr')).toHaveCount(5);
      await expect(alex.locator('table').getByRole('link')).toHaveText([
        'Jordan Lee',
        'Michael Teruya',
      ]);
      await expect(tiles.getByRole('link', { name: /^View details for / })).toHaveCount(4);
      await expect(alex.getByRole('columnheader', { name: 'Rate', exact: true })).toHaveAttribute(
        'aria-sort',
        'ascending',
      );
      await expect(alex.getByRole('link', { name: 'Michael Teruya', exact: true })).toHaveAttribute(
        'href',
        '/profiles/alex-first',
      );
      await expect(alex.getByLabel('Michael Teruya counts and rate').locator('td')).toHaveText([
        '30',
        '2',
        '15',
      ]);
      await expect(alex.getByLabel('Jordan Lee counts and rate').locator('td')).toHaveText([
        '10',
        '1',
        '10',
      ]);
      await expect(alex.getByLabel('Alex totals', { exact: true }).locator('td')).toHaveText([
        '40',
        '3',
        '13.33',
      ]);
      await expect(page.getByLabel('Incredible totals', { exact: true }).locator('dd')).toHaveText([
        '70',
        '10',
        '7',
      ]);
      await expect(page.getByLabel('Miracle totals', { exact: true }).locator('dd')).toHaveText([
        '60',
        '7',
        '8.57',
      ]);
      await expect(totals.locator('dd')).toHaveText(['130', '17', '7.65']);
      await expect(page.locator('[data-profile-id="dana-profile"] .bid-interview-rate')).toHaveText(
        '—',
      );
      await expect(
        page.locator('[data-profile-id="dana-profile"] .bid-interview-rate'),
      ).toHaveAttribute('aria-label', 'No interviews in this period');

      await expect(
        page.getByRole('group', { name: 'Date range shortcuts' }).getByRole('button'),
      ).toHaveText(['Yesterday', 'This week', 'Last week', 'This month']);
      await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue('2026-11-19');
      await expect(page.getByLabel('End date', { exact: true })).toHaveValue('2026-11-19');
      await expect(teams.locator('h3')).toHaveText(['Miracle', 'Incredible']);
      await expect(tiles.locator('h4')).toHaveText(['Blair', 'Alex', 'Casey', 'Dana']);
      await expect(alex.locator('table').getByRole('link')).toHaveText([
        'Michael Teruya',
        'Jordan Lee',
      ]);
      await expect(alex.getByLabel('Jordan Lee counts and rate').locator('td')).toHaveText([
        '0',
        '0',
        '—',
      ]);
      await expect(totals.locator('dd')).toHaveText(['50', '6', '8.33']);
      await page.getByRole('button', { name: 'This week', exact: true }).click();
      await expect(totals.locator('dd')).toHaveText(['80', '7', '11.43']);
      await expect(alex.locator('table').getByRole('link')).toHaveText([
        'Jordan Lee',
        'Michael Teruya',
      ]);
      await page.getByRole('button', { name: 'Last week', exact: true }).click();
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue('2026-11-09');
      await expect(page.getByLabel('End date', { exact: true })).toHaveValue('2026-11-15');
      await expect(totals.locator('dd')).toHaveText(['50', '10', '5']);
      await expect(teams.locator('h3')).toHaveText(['Incredible', 'Miracle']);
      await expect(tiles.locator('h4')).toHaveText(['Casey', 'Dana', 'Alex', 'Blair']);
      await page.getByRole('button', { name: 'This month', exact: true }).click();
      await expect(totals.locator('dd')).toHaveText(['130', '17', '7.65']);

      await page.getByLabel('Filter by admin', { exact: true }).selectOption('miracle');
      await expect(teams).toHaveCount(1);
      await expect(tiles.locator('h4')).toHaveText(['Blair', 'Alex']);
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('alex');
      await expect(tiles).toHaveCount(1);
      await expect(alex.locator('table').getByRole('link')).toHaveCount(2);
      await expect(totals.locator('dd')).toHaveText(['40', '3', '13.33']);
      await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('true');
      await expect(alex.locator('table').getByRole('link')).toHaveText('Michael Teruya');
      await expect(totals.locator('dd')).toHaveText(['30', '2', '15']);

      await alex.getByRole('link', { name: 'View details for Alex' }).click();
      await expect(page).toHaveURL(/\/analytics\/alex\?/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText("Alex's analytics");
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue('2026-11-01');
      await expect(page.getByLabel('End date', { exact: true })).toHaveValue('2026-11-20');
      await expect(page.getByLabel('Filter by bidder use', { exact: true })).toHaveValue('true');
      await expect(page.getByLabel('Filter by owner', { exact: true })).toHaveCount(0);
      await expect(page.getByLabel('Filter by admin', { exact: true })).toHaveCount(0);
      const chart = page.locator('.daily-bid-interview-chart');
      const days = chart.locator('.bid-chart-day');
      const selectedDate = chart.getByRole('region', { name: 'Selected date counts' });
      await expect(totals.locator('dd')).toHaveText(['30', '2']);
      await expect(days).toHaveCount(20);
      await expect(chart.getByLabel('Chart legend').locator('li')).toHaveText([
        'Own bids',
        "Bidder's bids",
        'Self interviews',
        'Candidate interviews',
      ]);
      await expect(chart.locator('.bid-chart-axis-title')).toHaveText('Scaled count');
      await expect(chart.locator('.bid-chart-x-title')).toHaveText('Date');
      const scale = chart.getByLabel('Interview bar scale', { exact: true });
      await expect(scale).toHaveValue('20');
      await expect(selectedDate.locator('dd')).toHaveText(['00%', '30100%', '150%', '150%']);

      await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('');
      await expect(totals.locator('dd')).toHaveText(['40', '3']);
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-17');
      await page.getByLabel('End date', { exact: true }).fill('2026-11-19');
      await expect(days).toHaveCount(3);
      await expect(days.locator('.bid-chart-bar-total')).toHaveText([
        '10',
        '1',
        '0',
        '0',
        '30',
        '2',
      ]);
      await expect(totals.locator('dd')).toHaveText(['40', '3']);
      const lastDay = chart.locator('[data-date="2026-11-19"]');
      await lastDay.focus();
      await expect(selectedDate.locator('dd')).toHaveText(['00%', '30100%', '150%', '150%']);
      await expect(selectedDate.locator('strong').first()).toHaveText(
        'Thursday, November 19, 2026',
      );
      const bids = await lastDay.locator('.bid-chart-bar.bids').boundingBox();
      const interviews = await lastDay.locator('.bid-chart-bar.interviews').boundingBox();
      assert.ok(bids && interviews);
      assert.ok(Math.abs(interviews.height / bids.height - 40 / 30) < 0.01);
      assert.ok(Math.abs(bids.y + bids.height - interviews.y - interviews.height) < 1);
      await expect(lastDay.locator('.bidderBids')).toHaveText('100%');
      await expect(lastDay.locator('.selfInterviews')).toHaveText('50%');
      await expect(lastDay.locator('.candidateInterviews')).toHaveText('50%');
      await chart.locator('[data-date="2026-11-18"]').focus();
      await expect(selectedDate.locator('dd')).toHaveText(['00%', '00%', '00%', '00%']);
      await page.keyboard.press('Tab');
      await expect(lastDay).toBeFocused();
      await expect(selectedDate.locator('dd')).toHaveText(['00%', '30100%', '150%', '150%']);
      await page.reload();
      await expect(days).toHaveCount(3);
      await expect(totals.locator('dd')).toHaveText(['40', '3']);

      // Both bid sources on one day must stack by that day's totals.
      facts.push({ profileId: 'alex-second', date: '2026-11-19', bids: 10, interviews: 0 });
      await page.reload();
      await lastDay.focus();
      await expect(totals.locator('dd')).toHaveText(['50', '3']);
      await expect(lastDay.locator('.bid-chart-bar-total')).toHaveText(['40', '2']);
      await expect(lastDay.locator('.bid-chart-segment')).toHaveText(['25%', '75%', '50%', '50%']);
      await expect(lastDay).toHaveAttribute(
        'aria-label',
        /Own bids: 10 \(25%\).*Bidder's bids: 30 \(75%\).*Self interviews: 1 \(50%\).*Candidate interviews: 1 \(50%\)/,
      );
      for (const multiplier of [1, 10, 20]) {
        await scale.selectOption(String(multiplier));
        const bids = await lastDay.locator('.bid-chart-bar.bids').boundingBox();
        const interviews = await lastDay.locator('.bid-chart-bar.interviews').boundingBox();
        assert.ok(bids && interviews);
        assert.ok(Math.abs(interviews.height / bids.height - multiplier / 20) < 0.01);
        await expect(lastDay.locator('.bid-chart-bar-total')).toHaveText(['40', '2']);
        await expect(selectedDate.locator('dd')).toHaveText(['1025%', '3075%', '150%', '150%']);
      }

      if (process.env.ANALYTICS_SCREENSHOT_DIR)
        mkdirSync(process.env.ANALYTICS_SCREENSHOT_DIR, { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await lastDay.click();
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
        if (process.env.ANALYTICS_SCREENSHOT_DIR)
          await page.screenshot({
            path: path.join(process.env.ANALYTICS_SCREENSHOT_DIR, `daily-${width}.png`),
            fullPage: true,
          });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'black';
      });
      if (process.env.ANALYTICS_SCREENSHOT_DIR)
        await page.screenshot({
          path: path.join(process.env.ANALYTICS_SCREENSHOT_DIR, 'daily-dark.png'),
          fullPage: true,
        });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'light';
      });
      facts.pop();
      await page.reload();
      await expect(totals.locator('dd')).toHaveText(['40', '3']);

      await page.getByRole('link', { name: 'Back to analytics' }).click();
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue('2026-11-17');
      await expect(page.getByLabel('End date', { exact: true })).toHaveValue('2026-11-19');
      await expect(page.getByLabel('Filter by admin', { exact: true })).toHaveValue('miracle');
      await expect(page.getByLabel('Filter by owner', { exact: true })).toHaveValue('alex');
      await expect(totals.locator('dd')).toHaveText(['40', '3', '13.33']);

      // The route's owner wins over query filters, including on direct navigation.
      await page.goto(
        `${origin}/analytics/alex?ownerId=casey&adminId=incredible&from=2026-11-17&to=2026-11-19`,
      );
      await expect(totals.locator('dd')).toHaveText(['40', '3']);
      assert.equal(reportRequests.at(-1)?.searchParams.get('ownerId'), 'alex');
      assert.equal(reportRequests.at(-1)?.searchParams.has('adminId'), false);
      failReport = true;
      await page.reload();
      await expect(page.getByRole('alert')).toContainText('Report unavailable');
      failReport = false;
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(totals.locator('dd')).toHaveText(['40', '3']);
      await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
      await expect(days).toHaveCount(1);
      await expect(totals.locator('dd')).toHaveText(['30', '2']);
      await page.getByRole('button', { name: 'Last week', exact: true }).click();
      await expect(days).toHaveCount(7);
      await expect(totals.locator('dd')).toHaveText(['0', '0']);
      await expect(chart.getByText('No bids or interviews in this date range.')).toBeVisible();
      await page.goto(`${origin}/analytics/missing-person`);
      await expect(page.getByText('No profiles to show', { exact: true })).toBeVisible();
      await expect(chart).toHaveCount(0);
      await page.goto(`${origin}/analytics?adminId=miracle&ownerId=alex&usesBidder=true`);
      await expect(totals.locator('dd')).toHaveText(['30', '2', '15']);
      await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('');
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('empty');
      await expect(page.getByText('No profiles to show', { exact: true })).toBeVisible();
      await expect(tiles).toHaveCount(0);
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await expect(tiles).toHaveCount(4);

      if (process.env.ANALYTICS_SCREENSHOT_DIR)
        mkdirSync(process.env.ANALYTICS_SCREENSHOT_DIR, { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
        await expect(tiles).toHaveCount(4);
        if (process.env.ANALYTICS_SCREENSHOT_DIR)
          await page.screenshot({
            path: path.join(process.env.ANALYTICS_SCREENSHOT_DIR, `tiles-${width}.png`),
            fullPage: true,
          });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'black';
      });
      if (process.env.ANALYTICS_SCREENSHOT_DIR)
        await page.screenshot({
          path: path.join(process.env.ANALYTICS_SCREENSHOT_DIR, 'tiles-dark.png'),
          fullPage: true,
        });

      for (const profile of profiles) profile.adminName = 'Shared team name';
      await page.reload();
      await expect(teams.locator('h3')).toHaveText(['Shared team name', 'Shared team name']);
      await expect(
        page.locator('.analytics-team[data-team-id="miracle"] .analytics-user-tile'),
      ).toHaveCount(2);
      await expect(
        page.locator('.analytics-team[data-team-id="incredible"] .analytics-user-tile'),
      ).toHaveCount(2);
      // Numeric rates include zero; a missing rate belongs after every actual rate.
      for (const [profileId, name, bids, interviews] of [
        ['zero-bids', 'Zero bids', 0, 1],
        ['low-rate', 'Avery Brooks', 4, 2],
        ['unrated', 'Aardvark', 20, 0],
      ] as const) {
        profiles.push({ ...profiles[0], id: profileId, name });
        facts.push({ profileId, date: '2026-11-20', bids, interviews });
      }
      await page.reload();
      await expect(alex.locator('table').getByRole('link')).toHaveText([
        'Zero bids',
        'Avery Brooks',
        'Jordan Lee',
        'Michael Teruya',
        'Aardvark',
      ]);
      await expect(alex.locator('tbody .bid-interview-rate')).toHaveText([
        '0',
        '2',
        '10',
        '15',
        '—',
      ]);
      const alexHeight = await alex.evaluate((element) => element.getBoundingClientRect().height);
      const blairHeight = await page
        .locator('[data-owner-id="blair"]')
        .evaluate((element) => element.getBoundingClientRect().height);
      assert.equal(alexHeight, blairHeight);
      assert.equal(
        await alex
          .locator('.analytics-profile-list')
          .evaluate((element) => element.scrollHeight > element.clientHeight),
        true,
      );
      const originalTotals = await alex
        .getByLabel('Alex totals', { exact: true })
        .locator('td')
        .allTextContents();
      profiles.find((profile) => profile.id === 'alex-second')!.status = 'Deprecated';
      await page.reload();
      await expect(alex.locator('[data-profile-id="alex-second"]')).toHaveCount(0);
      await expect(alex.getByLabel('Alex totals', { exact: true }).locator('td')).toHaveText(
        originalTotals,
      );
      profiles.push({
        id: 'admin-profile', name: 'Admin profile', ownerId: 'miracle', ownerName: 'Miracle',
        adminId: 'miracle', adminName: 'Shared team name', usesBidder: false,
      });
      facts.push({ profileId: 'admin-profile', date: '2026-11-20', bids: 13, interviews: 2 });
      await page.reload();
      const adminTile = page.locator('.analytics-user-tile[data-owner-id="miracle"]');
      await expect(adminTile.getByLabel('Miracle totals').locator('td')).toHaveText(['13', '2', '6.5']);
      await expect(adminTile.getByRole('link', { name: 'Admin profile' })).toBeVisible();
      await adminTile.getByRole('link', { name: 'View details for Miracle' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText("Miracle's analytics");
      assert.equal(reportRequests.at(-1)?.searchParams.get('ownerId'), 'miracle');
      await page.getByRole('link', { name: 'Back to analytics' }).click();
      await expect(
        page.getByText('Totals include activity from deprecated profiles.', { exact: false }),
      ).toBeVisible();
      Object.assign(user, {
        id: 'alex',
        name: 'Alex',
        email: 'alex@example.test',
        role: 'USER',
        isDefaultSuperAdmin: false,
        adminId: 'miracle',
        timeZone: 'UTC',
      } satisfies Partial<User>);
      await page.goto(`${origin}/bids`);
      const userDailyChart = page.locator('.daily-bid-interview-chart');
      await expect(page.getByRole('heading', { name: 'Bid counts by date' })).toBeVisible();
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue('2026-11-01');
      await expect(page.getByLabel('End date', { exact: true })).toHaveValue('2026-11-20');
      await expect(userDailyChart.locator('.bid-chart-day')).toHaveCount(20);
      await expect(userDailyChart.getByLabel('Bid and interview totals').locator('dd')).toHaveText([
        '64',
        '6',
      ]);
      await expect(userDailyChart.locator('.bid-chart-member[data-owner-id]')).toHaveCount(0);
      const compactDay = await userDailyChart.locator('.bid-chart-day').first().boundingBox();
      assert.ok(compactDay && compactDay.width <= 54);
      Object.assign(user, {
        id: 'root',
        name: 'Root',
        email: 'root@example.test',
        role: 'SUPER_ADMIN',
        isDefaultSuperAdmin: true,
        adminId: null,
        timeZone: 'UTC',
      } satisfies Partial<User>);
      for (const profile of profiles.filter((profile) => profile.ownerId === 'alex'))
        profile.status = 'Deprecated';
      await page.goto(`${origin}/analytics`);
      await expect(alex.locator('tbody tr')).toHaveCount(0);
      await expect(alex.getByLabel('Alex totals', { exact: true }).locator('td')).toHaveText(
        originalTotals,
      );
      // Presets follow the account's civil date across month/year and DST boundaries.
      user.timeZone = 'America/New_York';
      for (const [now, yesterday, lastFrom, lastTo] of [
        ['2027-01-01T05:30:00Z', '2026-12-31', '2026-12-21', '2026-12-27'],
        ['2026-11-02T05:30:00Z', '2026-11-01', '2026-10-26', '2026-11-01'],
        ['2026-11-01T03:30:00Z', '2026-10-30', '2026-10-19', '2026-10-25'],
      ]) {
        await page.clock.setFixedTime(new Date(now));
        await page.reload();
        await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
        await expect(page.getByLabel('Start date', { exact: true })).toHaveValue(yesterday);
        await expect(page.getByLabel('End date', { exact: true })).toHaveValue(yesterday);
        await page.getByRole('button', { name: 'Last week', exact: true }).click();
        await expect(page.getByLabel('Start date', { exact: true })).toHaveValue(lastFrom);
        await expect(page.getByLabel('End date', { exact: true })).toHaveValue(lastTo);
      }
      for (const role of ['ADMIN', 'USER'] as const) {
        user.role = role;
        user.isDefaultSuperAdmin = false;
        const requestCount = reportRequests.length;
        await page.goto(`${origin}/analytics/alex`);
        await expect(page).toHaveURL(`${origin}/bids`);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bids');
        await expect(chart).toHaveCount(0);
        assert.ok(
          reportRequests.slice(requestCount).every((url) => !url.searchParams.has('ownerId')),
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
