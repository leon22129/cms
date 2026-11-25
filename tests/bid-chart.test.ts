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

test(
  'bid chart shows member source percentages and follows dates, filters, and small screens',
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
        timeZone: 'America/New_York',
        theme: 'light',
        calendarColor: 0,
      };
      const profiles: AnalyticsProfile[] = [
        {
          id: 'alex-own',
          name: 'Own profile',
          ownerId: 'alex',
          ownerName: 'Alex',
          adminId: 'team',
          adminName: 'First team',
          usesBidder: false,
        },
        {
          id: 'alex-bidder',
          name: 'Bidder profile',
          ownerId: 'alex',
          ownerName: 'Alex',
          adminId: 'team',
          adminName: 'First team',
          usesBidder: true,
        },
        {
          id: 'blair',
          name: 'Blair profile',
          ownerId: 'blair',
          ownerName: 'Blair',
          adminId: 'team',
          adminName: 'First team',
          usesBidder: false,
        },
        {
          id: 'other-alex',
          name: 'Other profile',
          ownerId: 'other-alex',
          ownerName: 'Alex',
          adminId: 'other',
          adminName: 'Second team',
          usesBidder: true,
        },
        {
          id: 'team-admin',
          name: 'Admin profile',
          ownerId: 'team',
          ownerName: 'First team',
          adminId: 'team',
          adminName: 'First team',
          usesBidder: false,
        },
        {
          id: 'other-admin',
          name: 'Other admin profile',
          ownerId: 'other',
          ownerName: 'Second team',
          adminId: 'other',
          adminName: 'Second team',
          usesBidder: false,
        },
        {
          id: 'zero',
          name: 'Zero profile',
          ownerId: 'zero',
          ownerName: 'No activity',
          adminId: 'other',
          adminName: 'Second team',
          usesBidder: false,
        },
      ];
      const facts: AnalyticsFact[] = [
        { profileId: 'team-admin', date: '2026-11-16', bids: 7, interviews: 0 },
        { profileId: 'team-admin', date: '2026-11-22', bids: 0, interviews: 1, handler: 'MEMBER' },
        { profileId: 'alex-own', date: '2026-11-17', bids: 10, interviews: 3, handler: 'MEMBER' },
        {
          profileId: 'alex-bidder',
          date: '2026-11-19',
          bids: 30,
          interviews: 1,
          handler: 'CANDIDATE',
        },
        {
          profileId: 'alex-own',
          date: '2026-11-16',
          bids: 1000,
          interviews: 1000,
          handler: 'MEMBER',
        },
        {
          profileId: 'alex-bidder',
          date: '2026-11-20',
          bids: 1000,
          interviews: 1000,
          handler: 'CANDIDATE',
        },
        { profileId: 'blair', date: '2026-11-18', bids: 20, interviews: 2, handler: 'CANDIDATE' },
        { profileId: 'other-alex', date: '2026-11-19', bids: 0, interviews: 5, handler: 'MEMBER' },
      ];
      const requests: URL[] = [];
      const errors: string[] = [];
      let failReport = false;
      let includeInactiveAdmin = false;
      const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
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
            admins: [
              { id: 'team', name: 'First team', role: 'ADMIN' },
              { id: 'other', name: 'Second team', role: 'ADMIN' },
              ...(includeInactiveAdmin ? [{ id: 'quiet', name: 'Quiet admin', role: 'ADMIN' }] : []),
            ],
            users: [
              ...new Map(
                profiles.map((p) => [
                  p.ownerId,
                  { id: p.ownerId, name: p.ownerName, adminId: p.adminId, role: 'USER' },
                ]),
              ).values(),
              { id: 'empty', name: 'No profiles', adminId: 'team', role: 'USER' },
            ],
            profiles: [],
            candidates: [],
            interviewSteps: [],
          };
        else if (url.pathname === '/api/profile-analytics') {
          requests.push(url);
          if (failReport) {
            await route.fulfill({ status: 500, json: { error: 'Report unavailable' } });
            return;
          }
          body = buildProfileAnalytics(
            profiles.filter(
              (p) =>
                (!url.searchParams.has('ownerId') ||
                  p.ownerId === url.searchParams.get('ownerId')) &&
                (!url.searchParams.has('adminId') ||
                  p.adminId === url.searchParams.get('adminId')) &&
                (!url.searchParams.has('usesBidder') ||
                  String(p.usesBidder) === url.searchParams.get('usesBidder')),
            ),
            facts,
            url.searchParams.get('from')!,
            url.searchParams.get('to')!,
            'day',
          );
        } else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      await page.goto(`http://127.0.0.1:${address.port}/bids`);
      const chart = page.locator('.bid-interview-chart');
      const members = chart.locator('.bid-chart-member');
      const alexMember = chart.locator('.bid-chart-member[data-owner-id="alex"]');
      const graph = chart.locator('.bid-chart-team');
      const details = graph.getByRole('region', { name: 'Selected member breakdown' });
      const totals = chart.getByLabel('Bid and interview totals');
      const scale = chart.getByLabel('Interview bar scale', { exact: true });
      const chartView = chart.getByLabel('Chart view', { exact: true });
      await expect(scale).toHaveValue('20');
      await expect(members).toHaveCount(6);
      await expect(graph).toHaveCount(1);
      await expect(chartView).toHaveValue('all');
      await expect(chartView.locator('option')).toHaveText(['All', 'By admin']);
      await expect(chart.locator('[data-owner-id="team"], [data-owner-id="other"]')).toHaveCount(2);
      await expect(totals.locator('dd')).toHaveText(['30', '6']);
      const firstMemberBox = await members.nth(0).boundingBox();
      const secondMemberBox = await members.nth(1).boundingBox();
      assert.ok(firstMemberBox && secondMemberBox);
      assert.ok(secondMemberBox.x - firstMemberBox.x <= 112);
      await chartView.selectOption('admin');
      await expect(graph).toHaveCount(2);
      await expect(members).toHaveCount(6);
      await expect(
        chart.getByRole('region', { name: 'First team team' }).locator('.bid-chart-member'),
      ).toHaveCount(3);
      await expect(
        chart.getByRole('region', { name: 'Second team team' }).locator('.bid-chart-member'),
      ).toHaveCount(3);
      await expect(totals.locator('dd')).toHaveText(['30', '6']);
      await chartView.selectOption('all');
      await expect(graph).toHaveCount(1);
      await expect(members).toHaveCount(6);
      await expect(totals.locator('dd')).toHaveText(['30', '6']);
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-17');
      await expect(totals.locator('dd')).toHaveText(['60', '11']);
      await expect(alexMember).toHaveAttribute(
        'aria-label',
        /40 bids, 4 interviews.*Own bids: 10 \(25%\).*Bidder's bids: 30 \(75%\).*Self interviews: 3 \(75%\).*Candidate interviews: 1 \(25%\)/,
      );
      await alexMember.focus();
      await expect(details.locator('dd')).toHaveText(['1025%', '3075%', '375%', '125%']);
      await expect(alexMember.locator('.bid-chart-bar-total')).toHaveText(['40', '4']);
      const bidBox = await alexMember.locator('.bid-chart-bar.bids').boundingBox();
      const interviewBox = await alexMember.locator('.bid-chart-bar.interviews').boundingBox();
      assert.ok(bidBox && interviewBox);
      assert.ok(
        Math.abs(interviewBox.height / bidBox.height - 2) < 0.1,
        'Four interviews at 20x are twice the height of 40 bids',
      );
      assert.ok(
        Math.abs(bidBox.y + bidBox.height - interviewBox.y - interviewBox.height) < 1,
        'Bars share the zero baseline',
      );
      await expect(alexMember.locator('.selfInterviews')).toHaveText('75%');
      await expect(alexMember.locator('.candidateInterviews')).toHaveText('25%');
      for (const multiplier of [1, 10, 20]) {
        await scale.selectOption(String(multiplier));
        const bids = await alexMember.locator('.bid-chart-bar.bids').boundingBox();
        const interviews = await alexMember.locator('.bid-chart-bar.interviews').boundingBox();
        assert.ok(bids && interviews);
        assert.ok(Math.abs(interviews.height / bids.height - multiplier / 10) < 0.01);
        await expect(
          chart.getByText(`Interview bars ×${multiplier}.`, { exact: true }),
        ).toBeVisible();
        await expect(totals.locator('dd')).toHaveText(['60', '11']);
        await expect(alexMember.locator('.bid-chart-bar-total')).toHaveText(['40', '4']);
        await expect(details.locator('dd')).toHaveText(['1025%', '3075%', '375%', '125%']);
      }
      await expect(alexMember.locator('.ownBids')).toHaveCSS(
        'background-color',
        'rgb(37, 99, 235)',
      );
      await expect(alexMember.locator('.selfInterviews')).toHaveCSS(
        'background-color',
        'rgb(220, 38, 38)',
      );
      await alexMember.focus();
      await page.keyboard.press('Tab');
      await expect(chart.locator('[data-owner-id="other-alex"]')).toBeFocused();
      await chart.locator('[data-owner-id="other-alex"]').focus();
      await expect(details.locator('dd')).toHaveText(['00%', '00%', '5100%', '00%']);

      if (process.env.BID_CHART_SCREENSHOT_DIR)
        mkdirSync(process.env.BID_CHART_SCREENSHOT_DIR, { recursive: true });
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 1100 });
        await alexMember.click();
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
        if (process.env.BID_CHART_SCREENSHOT_DIR)
          await page.screenshot({
            path: path.join(process.env.BID_CHART_SCREENSHOT_DIR, `chart-${width}.png`),
            fullPage: true,
          });
      }
      await page.setViewportSize({ width: 1440, height: 1100 });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'black';
      });
      if (process.env.BID_CHART_SCREENSHOT_DIR)
        await page.screenshot({
          path: path.join(process.env.BID_CHART_SCREENSHOT_DIR, 'chart-dark.png'),
          fullPage: true,
        });
      await page.getByLabel('Filter by admin', { exact: true }).selectOption('team');
      await expect(members).toHaveCount(3);
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('alex');
      await expect(members).toHaveCount(1);
      await expect(totals.locator('dd')).toHaveText(['40', '4']);
      await scale.selectOption('10');
      await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('true');
      await expect(totals.locator('dd')).toHaveText(['30', '1']);
      await expect(scale).toHaveValue('10');
      await expect(details.locator('dd')).toHaveText(['00%', '30100%', '00%', '1100%']);
      await page.getByLabel('Filter by bidder use', { exact: true }).selectOption('');
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('empty');
      await expect(page.getByText('No profiles to show', { exact: true })).toBeVisible();
      await expect(chart).toHaveCount(0);
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await expect(members).toHaveCount(6);
      await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
      await expect(totals.locator('dd')).toHaveText(['30', '6']);
      await expect(scale).toHaveValue('10');
      await page.getByLabel('End date', { exact: true }).fill('2026-11-21');
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-21');
      await expect(totals.locator('dd')).toHaveText(['0', '0']);
      await expect(details.locator('dd')).toHaveText(['00%', '00%', '00%', '00%']);
      await expect(chart).not.toContainText('NaN');
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-16');
      await page.getByLabel('End date', { exact: true }).fill('2026-11-16');
      await expect(graph.locator('[data-owner-id="team"]')).toHaveCount(1);
      await expect(totals.locator('dd')).toHaveText(['1,007', '1,000']);
      await expect(graph.locator('[data-owner-id="other"]')).toHaveCount(1);
      await page.getByLabel('End date', { exact: true }).fill('2026-11-22');
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-22');
      await expect(graph.locator('[data-owner-id="team"]')).toHaveCount(1);
      await expect(totals.locator('dd')).toHaveText(['0', '1']);
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('team');
      await expect(members).toHaveCount(1);
      await expect(totals.locator('dd')).toHaveText(['0', '1']);
      await page.getByLabel('Filter by owner', { exact: true }).selectOption('');
      await page.getByLabel('End date', { exact: true }).fill('2026-11-23');
      await page.getByLabel('Start date', { exact: true }).fill('2026-11-23');
      await expect(graph.locator('[data-owner-id="team"]')).toHaveCount(1);
      assert.ok(
        requests.every((request) => request.searchParams.get('timeZone') === 'America/New_York'),
      );
      failReport = true;
      await page.getByRole('button', { name: 'Last week', exact: true }).click();
      await expect(page.getByText('Report unavailable', { exact: true })).toBeVisible();
      await expect(chart).toHaveCount(0);
      failReport = false;
      await page.getByRole('button', { name: /try again|retry/i }).click();
      await expect(members).toHaveCount(6);
      includeInactiveAdmin = true;
      await page.reload();
      await expect(chart.locator('[data-owner-id="quiet"]')).toContainText('Quiet admin');
      user.role = 'ADMIN';
      user.isDefaultSuperAdmin = false;
      await page.reload();
      await expect(chart.locator('[data-owner-id="team"], [data-owner-id="other"]')).toHaveCount(0);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
