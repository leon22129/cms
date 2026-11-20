import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { BidEntry, Dashboard, Role, User } from '../shared/types';
import { buildProfileAnalytics } from '../shared/profile-analytics';

test(
  'bid entry visibility follows the signed-in role and profile assignment',
  {
    skip: !existsSync('dist/client/index.html'),
    timeout: 60_000,
  },
  async (t) => {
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
      const roles: [Role, boolean][] = [
        ['SUPER_ADMIN', true],
        ['SUPER_ADMIN', false],
        ['ADMIN', false],
        ['USER', false],
      ];
      for (const [role, isDefaultSuperAdmin] of roles) {
        await t.test(`${role}${isDefaultSuperAdmin ? ' (default)' : ''}`, async () => {
          const user: User = {
            id: 'actor',
            name: 'Assigned owner',
            email: 'actor@example.test',
            avatar: '',
            role,
            isDefaultSuperAdmin,
            accountStatus: 'ACTIVE',
            adminId: role === 'USER' ? 'admin' : null,
            timeZone: 'UTC',
            theme: 'light',
            calendarColor: 0,
          };
          let entries: BidEntry[] = [
            {
              profileId: 'assigned',
              profileName: 'Assigned profile',
              ownerId: user.id,
              ownerName: user.name,
              date: '2026-11-20',
              status: 'Active',
              usesBidder: true,
              count: null,
            },
            {
              profileId: 'teammate-profile',
              profileName: 'Teammate profile',
              ownerId: 'teammate',
              ownerName: 'Teammate',
              date: '2026-11-20',
              status: 'Active',
              usesBidder: false,
              count: 99,
            },
          ];
          const counts = new Map<string, number>();
          const dailyRequests: URL[] = [];
          const pageErrors: string[] = [];
          const page = await browser!.newPage({ viewport: { width: 1440, height: 1000 } });
          page.on('pageerror', (error) => pageErrors.push(error.message));
          await page.clock.install({ time: new Date('2026-11-20T12:00:00Z') });
          await page.route('**/api/**', async (route) => {
            const url = new URL(route.request().url());
            let body: unknown;
            if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
            else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
            else if (url.pathname === '/api/options')
              body = {
                admins: role === 'ADMIN' ? [user] : [],
                users: [
                  {
                    id: 'teammate',
                    name: 'Teammate',
                    role: 'USER',
                    adminId: user.id,
                    accountStatus: 'ACTIVE',
                  },
                ],
                profiles: [],
                candidates: [],
                interviewSteps: [],
              };
            else if (url.pathname === '/api/bids') {
              dailyRequests.push(url);
              if (route.request().method() === 'PUT') {
                const bid = route.request().postDataJSON();
                assert.equal(bid.profileId, 'assigned');
                counts.set(bid.date, bid.count);
                body = bid;
              } else {
                // Return an over-broad response to also verify the client cannot
                // expose teammates' profiles when used with an older server.
                body = entries.map((entry) => ({
                  ...entry,
                  date: url.searchParams.get('date'),
                  count:
                    entry.ownerId === user.id
                      ? (counts.get(url.searchParams.get('date')!) ?? null)
                      : entry.count,
                }));
              }
            } else if (
              url.pathname === '/api/bid-payment-requests' ||
              url.pathname === '/api/financial/bid-payment-requests'
            ) {
              body = [];
            } else if (url.pathname === '/api/profile-analytics') {
              const profiles = entries
                .filter((entry) => {
                  if (url.searchParams.get('ownerRole') === 'ADMIN')
                    return entry.ownerId === user.id;
                  return (
                    !url.searchParams.has('ownerId') ||
                    entry.ownerId === url.searchParams.get('ownerId')
                  );
                })
                .map((entry) => ({
                  id: entry.profileId,
                  name: entry.profileName,
                  ownerId: entry.ownerId,
                  ownerName: entry.ownerName,
                  usesBidder: entry.usesBidder,
                }));
              body = buildProfileAnalytics(profiles, [], '2026-11-20', '2026-11-20', 'day');
            } else if (url.pathname === '/api/dashboard') {
              body = {
                activity: {
                  date: '2026-11-20',
                  timeZone: 'UTC',
                  weekFrom: '2026-11-16',
                  weekTo: '2026-11-22',
                  monthFrom: '2026-11-01',
                  monthTo: '2026-11-30',
                  users: [
                    {
                      ownerId: 'teammate',
                      ownerName: 'Teammate',
                      adminName: 'Admin',
                      role: 'USER',
                      bidsToday: 99,
                      interviewsToday: 2,
                      interviewsWeek: 3,
                      interviewsMonth: 4,
                    },
                  ],
                },
                stats: { candidates: 0, verified: 0, interviews: 2, activeJobs: 0, users: 1 },
                pipeline: { inInterview: 0, hired: 0 },
                recentCandidates: [],
                upcomingInterviews: [],
                paymentJobs: [],
              } satisfies Dashboard;
            } else throw new Error(`Unexpected request: ${url.pathname}`);
            await route.fulfill({ json: body });
          });
          try {
            await page.goto(`${origin}/bids?ownerId=teammate&adminId=other-team`);
            await expect(
              page.getByRole('heading', { name: 'Bid & interview counts', exact: true }),
            ).toBeVisible();
            const daily = page.locator('.daily-bids');
            const report = page.locator('.profile-analytics');
            if (role === 'SUPER_ADMIN') {
              await expect(daily).toHaveCount(0);
              await expect(page.getByRole('button', { name: /(?:Add|Edit) bids/ })).toHaveCount(0);
              await page.reload();
              await expect(
                report.getByRole('link', { name: 'Assigned profile', exact: true }),
              ).toBeVisible();
              await expect(daily).toHaveCount(0);
              assert.equal(dailyRequests.length, 0);
            } else {
              await expect(
                daily.getByRole('heading', { name: "Today's bids", exact: true }),
              ).toBeVisible();
              await expect(daily.locator('.profile-branch')).toHaveCount(1);
              await expect(
                daily.getByRole('link', { name: 'Assigned profile', exact: true }),
              ).toBeVisible();
              await expect(daily).not.toContainText('Teammate profile');
              await expect(daily.getByLabel('Filter by owner', { exact: true })).toHaveCount(0);
              await expect(daily.getByLabel('Daily bid totals')).not.toContainText('99');
              if (role === 'ADMIN') {
                await expect(
                  report.getByRole('link', { name: 'Teammate profile', exact: true }),
                ).toBeVisible();
                await report.getByLabel('Filter by owner', { exact: true }).selectOption('');
                await expect(daily.locator('.profile-branch')).toHaveCount(1);
              }
              await daily
                .getByRole('button', { name: 'Add bids for Assigned profile', exact: true })
                .click();
              const dialog = page.getByRole('dialog');
              await dialog.getByLabel('Bid date', { exact: true }).fill('2026-11-19');
              await expect(dialog.getByLabel('Bid count', { exact: true })).toBeEnabled();
              await dialog.getByLabel('Bid count', { exact: true }).fill('12');
              await dialog.getByRole('button', { name: 'Save bids', exact: true }).click();
              await expect(dialog).toHaveCount(0);
              await expect(daily.locator('.bid-entered')).toHaveText('Entered');
              await daily
                .getByRole('button', { name: 'Edit bids for Assigned profile', exact: true })
                .click();
              await expect(dialog.getByLabel('Bid count', { exact: true })).toHaveValue('12');
              await dialog.getByLabel('Bid count', { exact: true }).fill('0');
              await dialog.getByRole('button', { name: 'Save bids', exact: true }).click();
              await expect(dialog).toHaveCount(0);
              assert.equal(counts.get('2026-11-19'), 0);
              assert.ok(
                dailyRequests
                  .filter((url) => url.searchParams.has('date'))
                  .every(
                    (url) =>
                      !url.searchParams.has('adminId') &&
                      (!url.searchParams.has('ownerId') ||
                        url.searchParams.get('ownerId') === user.id),
                  ),
              );
            }
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(daily).toHaveCount(role === 'SUPER_ADMIN' ? 0 : 1);
            await expect
              .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
              .toBe(true);
            await page.goto(origin);
            await expect(page.locator('.dashboard-activity')).toBeVisible();
            if (role === 'SUPER_ADMIN') {
              await expect(page.locator('body')).not.toContainText("Today's bids");
              await expect(page.locator('.dashboard-stats .stat-card')).toHaveCount(3);
              await expect(page.locator('.dashboard-activity-table thead th')).toHaveText([
                'User',
                "Today's interviews",
              ]);
            } else {
              await expect(page.locator('.dashboard-stats')).toContainText("Today's bids");
              await expect(page.locator('.dashboard-activity-table thead th')).toHaveText([
                'User',
                "Today's bids",
                "Today's interviews",
              ]);
              entries = entries.filter((entry) => entry.ownerId !== user.id);
              await page.goto(`${origin}/bids`);
              await expect(
                daily.getByText('No assigned profiles available', { exact: true }),
              ).toBeVisible();
              await expect(daily.locator('.profile-branch')).toHaveCount(0);
              await expect(daily.getByRole('button', { name: /Add bids/ })).toHaveCount(0);
            }
            assert.deepEqual(pageErrors, []);
          } finally {
            await page.close();
          }
        });
      }
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
