import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { BidEntry, Dashboard, Role, User } from '../shared/types';
import { buildProfileAnalytics } from '../shared/profile-analytics';
import { gifData } from './helpers/image-fixtures';

test(
  'bid entry and report visibility follow the signed-in role and profile assignment',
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
          const teamAdmin = {
            id: role === 'ADMIN' ? user.id : 'admin',
            name: role === 'ADMIN' ? user.name : 'Team admin',
            role: 'ADMIN',
            adminId: null,
            accountStatus: 'ACTIVE',
          };
          const otherAdmin = { ...teamAdmin, id: 'other-team', name: 'Other admin' };
          const teammates = [
            {
              id: 'teammate',
              name: 'Teammate',
              role: 'USER',
              adminId: teamAdmin.id,
              accountStatus: 'ACTIVE',
            },
            {
              id: 'other-owner',
              name: 'Other team member',
              role: 'USER',
              adminId: otherAdmin.id,
              accountStatus: 'ACTIVE',
            },
          ];
          const assignedOwner = role === 'SUPER_ADMIN' ? teamAdmin : user;
          let entries: BidEntry[] = [
            {
              profileId: 'assigned',
              profileName: 'Assigned profile',
              ownerId: assignedOwner.id,
              ownerName: assignedOwner.name,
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
            {
              profileId: 'other-team-profile',
              profileName: 'Other team profile',
              ownerId: 'other-owner',
              ownerName: 'Other team member',
              date: '2026-11-20',
              status: 'Active',
              usesBidder: true,
              count: 23,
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
                admins: role === 'SUPER_ADMIN' ? [teamAdmin, otherAdmin] : [teamAdmin],
                users: role === 'SUPER_ADMIN' ? teammates : teammates.slice(0, 1),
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
                  const adminId = entry.ownerId === 'other-owner' ? otherAdmin.id : teamAdmin.id;
                  if (role === 'USER' && entry.ownerId !== user.id) return false;
                  if (role === 'ADMIN' && adminId !== user.id) return false;
                  if (
                    url.searchParams.has('adminId') &&
                    url.searchParams.get('adminId') !== adminId
                  )
                    return false;
                  if (url.searchParams.get('ownerRole') === 'ADMIN')
                    return entry.ownerId === teamAdmin.id;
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
                  adminId: entry.ownerId === 'other-owner' ? otherAdmin.id : teamAdmin.id,
                  adminName: entry.ownerId === 'other-owner' ? otherAdmin.name : teamAdmin.name,
                  usesBidder: entry.usesBidder,
                }));
              body = buildProfileAnalytics(
                profiles,
                entries.map((entry, index) => ({
                  profileId: entry.profileId,
                  date: '2026-11-19',
                  bids: entry.count ?? 0,
                  interviews: index + 1,
                })),
                url.searchParams.get('from')!,
                url.searchParams.get('to')!,
                'day',
              );
            } else if (url.pathname === '/api/dashboard') {
              body = {
                activity: {
                  date: '2026-11-20',
                  yesterday: '2026-11-19',
                  lastWorkDay: '2026-11-18',
                  timeZone: 'UTC',
                  weekFrom: '2026-11-16',
                  weekTo: '2026-11-22',
                  lastWeekFrom: '2026-11-09',
                  lastWeekTo: '2026-11-15',
                  monthFrom: '2026-11-01',
                  monthTo: '2026-11-30',
                  users: [
                    {
                      ownerId: 'teammate',
                      ownerName: 'Teammate',
                      adminId: role === 'SUPER_ADMIN' ? otherAdmin.id : teamAdmin.id,
                      adminName: role === 'SUPER_ADMIN' ? otherAdmin.name : teamAdmin.name,
                      role: 'USER',
                      bidsToday: 999,
                      bidsYesterday: 0,
                      bidsLastWorkDay: 99,
                      bidsWeek: 100,
                      bidsLastWeek: 20,
                      bidsMonth: 200,
                      interviewsToday: 20,
                      interviewsYesterday: 0,
                      interviewsLastWorkDay: 2,
                      interviewsWeek: 9,
                      interviewsLastWeek: 3,
                      interviewsMonth: 4,
                    },
                    {
                      ownerId: 'alex',
                      ownerName: 'Alex',
                      ownerAvatar: gifData,
                      adminId: teamAdmin.id,
                      adminName: teamAdmin.name,
                      role: 'USER',
                      bidsToday: 0,
                      bidsYesterday: 0,
                      bidsWeek: 150,
                      bidsLastWorkDay: 0,
                      bidsLastWeek: 50,
                      bidsMonth: 300,
                      interviewsToday: 50,
                      interviewsYesterday: 0,
                      interviewsLastWorkDay: 5,
                      interviewsWeek: 7,
                      interviewsLastWeek: 6,
                      interviewsMonth: 10,
                    },
                    {
                      ownerId: 'casey',
                      ownerName: 'Casey',
                      adminId: teamAdmin.id,
                      adminName: teamAdmin.name,
                      role: 'USER',
                      bidsToday: 0,
                      bidsYesterday: 0,
                      bidsWeek: 0,
                      bidsLastWorkDay: 0,
                      bidsLastWeek: 0,
                      bidsMonth: 0,
                      interviewsToday: 0,
                      interviewsYesterday: 0,
                      interviewsWeek: 0,
                      interviewsLastWorkDay: 0,
                      interviewsLastWeek: 0,
                      interviewsMonth: 0,
                    },
                    {
                      ownerId: 'blair',
                      ownerName: 'Blair',
                      adminId: role === 'SUPER_ADMIN' ? otherAdmin.id : teamAdmin.id,
                      adminName: role === 'SUPER_ADMIN' ? otherAdmin.name : teamAdmin.name,
                      role: 'USER',
                      bidsToday: 1,
                      bidsYesterday: 0,
                      bidsLastWorkDay: 1,
                      bidsWeek: 10,
                      bidsLastWeek: 100,
                      bidsMonth: 400,
                      interviewsToday: 20,
                      interviewsYesterday: 0,
                      interviewsLastWorkDay: 2,
                      interviewsWeek: 8,
                      interviewsLastWeek: 1,
                      interviewsMonth: 8,
                    },
                  ],
                },
                stats: { candidates: 0, verified: 0, interviews: 9, activeJobs: 0, users: 4 },
                pipeline: { inInterview: 0, hired: 0 },
                recentCandidates: [],
                upcomingInterviews: [],
                paymentJobs: [],
              } satisfies Dashboard;
            } else throw new Error(`Unexpected request: ${url.pathname}`);
            await route.fulfill({ json: body });
          });
          try {
            await page.goto(`${origin}/bids?ownerId=teammate&adminId=${teamAdmin.id}`);
            await expect(
              page.getByRole('heading', { name: 'Bid & interview counts', exact: true }),
            ).toBeVisible();
            const daily = page.locator('.daily-bids');
            const report = page.locator('.profile-analytics');
            await expect(report.getByLabel('Start date', { exact: true })).toHaveValue(
              '2026-11-19',
            );
            await expect(report.getByLabel('End date', { exact: true })).toHaveValue('2026-11-19');
            await expect(
              report.getByRole('group', { name: 'Date range shortcuts' }).getByRole('button'),
            ).toHaveText(['Yesterday', 'This week', 'Last week', 'This month']);
            if (role === 'SUPER_ADMIN') {
              await expect(daily).toHaveCount(0);
              await expect(page.getByRole('button', { name: /(?:Add|Edit) bids/ })).toHaveCount(0);
              await expect(report.getByLabel('Filter by owner', { exact: true })).toBeVisible();
              await expect(
                report.locator('.bid-chart-member[data-owner-id="teammate"]'),
              ).toBeVisible();
              await expect(report.locator('.bid-chart-member')).toHaveCount(1);
              await report.getByRole('button', { name: 'Reset', exact: true }).click();
              await expect(report.locator('.bid-chart-member')).toHaveCount(2);
              await expect(report.getByLabel('Bid and interview totals').locator('dd')).toHaveText([
                '122',
                '5',
              ]);
              await expect(
                report.locator('[data-owner-id="teammate"] .bid-chart-bar-total'),
              ).toHaveText(['99', '2']);
              await expect(
                report.locator('[data-owner-id="other-owner"] .bid-chart-bar-total'),
              ).toHaveText(['23', '3']);
              await page.reload();
              await expect(
                report.locator(`.bid-chart-member[data-owner-id="${assignedOwner.id}"]`),
              ).toHaveCount(0);
              await expect(report.locator('.bid-chart-member')).toHaveCount(2);
              await report
                .getByLabel('Filter by admin', { exact: true })
                .selectOption(otherAdmin.id);
              await expect(report.locator('.bid-chart-member')).toHaveCount(1);
              await expect(
                report.locator('.bid-chart-member[data-owner-id="other-owner"]'),
              ).toBeVisible();
              await expect(report.getByLabel('Bid and interview totals').locator('dd')).toHaveText([
                '23',
                '3',
              ]);
              await report
                .getByLabel('Filter by owner', { exact: true })
                .selectOption('other-owner');
              await expect(page).toHaveURL(/ownerId=other-owner/);
              await expect(report.locator('.bid-chart-member')).toHaveCount(1);
              await report.getByRole('button', { name: 'Reset', exact: true }).click();
              await expect(report.locator('.bid-chart-member')).toHaveCount(2);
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
                  report.locator('.bid-chart-member[data-owner-id="teammate"]'),
                ).toBeVisible();
                await report.getByLabel('Filter by owner', { exact: true }).selectOption('');
                await expect(report.locator('.bid-chart-member')).toHaveCount(1);
                await expect(report.locator('[data-owner-id="other-owner"]')).toHaveCount(0);
                await expect(
                  report.getByLabel('Bid and interview totals').locator('dd'),
                ).toHaveText(['99', '2']);
                await expect(daily.locator('.profile-branch')).toHaveCount(1);
              }
              await daily
                .getByRole('button', { name: 'Add bids for Assigned profile', exact: true })
                .click();
              const dialog = page.getByRole('dialog');
              const bidCount = dialog.getByLabel('Bid count', { exact: true });
              const bidDate = dialog.getByLabel('Bid date', { exact: true });
              await expect(bidCount).toBeFocused();
              await page.keyboard.type('7');
              await expect(bidCount).toHaveValue('7');
              await bidDate.focus();
              await bidDate.fill('2026-11-19');
              await expect(bidCount).toBeEnabled();
              await expect(bidDate).toBeFocused();
              await bidCount.fill('12');
              await dialog.getByRole('button', { name: 'Save bids', exact: true }).click();
              await expect(dialog).toHaveCount(0);
              await expect(daily.locator('.bid-tree-facts dd .badge')).toHaveText('12');
              await daily
                .getByRole('button', { name: 'Edit bids for Assigned profile', exact: true })
                .click();
              await expect(dialog.getByLabel('Bid count', { exact: true })).toHaveValue('12');
              await expect(bidCount).toBeFocused();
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
            const overview = page.locator('.dashboard-stats');
            await expect(overview.locator('.stat-card')).toHaveCount(4);
            await expect(overview.getByRole('heading')).toHaveText([
              'Today',
              'Last work day',
              'This week',
              'Last week',
            ]);
            for (const group of ['Today', 'Last work day', 'This week', 'Last week']) {
              await expect(
                overview.getByRole('region', { name: group, exact: true }).locator('dt'),
              ).toHaveText(['Bid count', 'Interview count']);
            }
            await expect(overview.locator('time')).toHaveAttribute('datetime', '2026-11-18');
            await expect(overview.locator('time')).toHaveText('Nov 18, 2026');
            await expect(overview.locator('.stat-value')).toHaveText([
              '1,000',
              '90',
              '100',
              '9',
              '260',
              '24',
              '170',
              '10',
            ]);
            await expect(
              page.getByRole('heading', { name: 'Bids & interviews by user', exact: true }),
            ).toBeVisible();
            await expect(page.locator('.dashboard-user-bids')).toHaveCount(4);
            await expect(page.locator('.dashboard-user-interviews')).toHaveCount(4);
            const tiles = page.locator('.dashboard-user-tile');
            const teams = page.locator('.dashboard-team');
            await expect(
              page.getByRole('group', { name: 'Activity type', exact: true }),
            ).toHaveCount(0);
            const activityPeriod = page.getByRole('group', {
              name: 'Activity period',
              exact: true,
            });
            await expect(activityPeriod.getByRole('button')).toHaveText([
              'Last work day',
              'This week',
              'Last week',
              'This month',
            ]);
            await expect(
              activityPeriod.getByRole('button', { name: 'Last work day', exact: true }),
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('.dashboard-activity .panel-heading p')).toHaveText(
              'Nov 18, 2026 · UTC',
            );
            const avatar = page.locator('.dashboard-user-tile[data-owner-id="alex"] .avatar img');
            await expect(avatar).toBeVisible();
            await expect(avatar).toHaveAttribute('src', gifData);
            await expect
              .poll(() => avatar.evaluate((image) => (image as HTMLImageElement).naturalWidth))
              .toBeGreaterThan(0);
            await expect(
              page.locator('.dashboard-user-tile[data-owner-id="casey"] .avatar'),
            ).toHaveText('C');
            await expect(tiles).toHaveCount(4);
            await expect(teams).toHaveCount(role === 'SUPER_ADMIN' ? 2 : 1);
            for (const {
              period,
              label,
              names,
              counts,
              bids,
              groupedNames,
              groupedCounts,
              groupedBids,
              teamNames,
              teamTotals,
              teamBidTotals,
              total,
              bidTotal,
            } of [
              {
                period: 'Last work day',
                label: 'Last work day interviews',
                names: ['Alex', 'Blair', 'Teammate', 'Casey'],
                counts: ['5', '2', '2', '0'],
                bids: ['0', '1', '99', '0'],
                groupedNames: ['Alex', 'Casey', 'Blair', 'Teammate'],
                groupedCounts: ['5', '0', '2', '2'],
                groupedBids: ['0', '0', '1', '99'],
                teamNames: [teamAdmin.name, otherAdmin.name],
                teamTotals: ['5', '4'],
                teamBidTotals: ['0', '100'],
                total: '9',
                bidTotal: '100',
              },
              {
                period: 'This week',
                label: "This week's interviews",
                names: ['Teammate', 'Blair', 'Alex', 'Casey'],
                counts: ['9', '8', '7', '0'],
                bids: ['100', '10', '150', '0'],
                groupedNames: ['Teammate', 'Blair', 'Alex', 'Casey'],
                groupedCounts: ['9', '8', '7', '0'],
                groupedBids: ['100', '10', '150', '0'],
                teamNames: [otherAdmin.name, teamAdmin.name],
                teamTotals: ['17', '7'],
                teamBidTotals: ['110', '150'],
                total: '24',
                bidTotal: '260',
              },
              {
                period: 'Last week',
                label: "Last week's interviews",
                names: ['Alex', 'Teammate', 'Blair', 'Casey'],
                counts: ['6', '3', '1', '0'],
                bids: ['50', '20', '100', '0'],
                groupedNames: ['Alex', 'Casey', 'Teammate', 'Blair'],
                groupedCounts: ['6', '0', '3', '1'],
                groupedBids: ['50', '0', '20', '100'],
                teamNames: [teamAdmin.name, otherAdmin.name],
                teamTotals: ['6', '4'],
                teamBidTotals: ['50', '120'],
                total: '10',
                bidTotal: '170',
              },
              {
                period: 'This month',
                label: "This month's interviews",
                names: ['Alex', 'Blair', 'Teammate', 'Casey'],
                counts: ['10', '8', '4', '0'],
                bids: ['300', '400', '200', '0'],
                groupedNames: ['Blair', 'Teammate', 'Alex', 'Casey'],
                groupedCounts: ['8', '4', '10', '0'],
                groupedBids: ['400', '200', '300', '0'],
                teamNames: [otherAdmin.name, teamAdmin.name],
                teamTotals: ['12', '10'],
                teamBidTotals: ['600', '300'],
                total: '22',
                bidTotal: '900',
              },
            ]) {
              const button = activityPeriod.getByRole('button', { name: period, exact: true });
              await button.click();
              await expect(button).toHaveAttribute('aria-pressed', 'true');
              if (period === 'Last week') {
                await expect(page.locator('.dashboard-activity .panel-heading p')).toHaveText(
                  'Nov 9–Nov 15 · UTC',
                );
              }
              await expect(tiles.locator('.dashboard-user-heading strong')).toHaveText(
                role === 'SUPER_ADMIN' ? groupedNames : names,
              );
              await expect(tiles.locator('.dashboard-user-interviews dd')).toHaveText(
                role === 'SUPER_ADMIN' ? groupedCounts : counts,
              );
              await expect(tiles.locator('.dashboard-user-bids dd')).toHaveText(
                role === 'SUPER_ADMIN' ? groupedBids : bids,
              );
              await expect(teams.locator('h3')).toHaveText(
                role === 'SUPER_ADMIN' ? teamNames : [teamAdmin.name],
              );
              if (role === 'SUPER_ADMIN') {
                await expect(teams.locator('.dashboard-team-totals dd')).toHaveText(
                  teamTotals.flatMap((count, i) => [count, teamBidTotals[i]]),
                );
                await expect(teams.locator('.dashboard-team-title > span')).toHaveText([
                  '2 users',
                  '2 users',
                ]);
                await expect(
                  page.locator(
                    `.dashboard-team[data-team-id="${teamAdmin.id}"] .dashboard-user-heading strong`,
                  ),
                ).toHaveText(['Alex', 'Casey']);
              } else {
                await expect(teams.locator('.dashboard-team-totals dd')).toHaveText([
                  total,
                  bidTotal,
                ]);
                await expect(teams.locator('.dashboard-team-title > span')).toHaveText('4 users');
              }
              await expect(tiles.first().locator('.dashboard-user-interviews dt')).toHaveAttribute(
                'aria-label',
                label,
              );
              await expect(tiles.first().locator('.dashboard-user-bids dt')).toHaveAttribute(
                'aria-label',
                label.replace('interviews', 'bids'),
              );
              await expect(page.getByLabel('User activity totals').locator('dd')).toHaveText([
                total,
                bidTotal,
              ]);
              // All four summary periods stay visible while the user tiles change periods.
              await expect(overview.locator('.stat-value')).toHaveText([
                '1,000',
                '90',
                '100',
                '9',
                '260',
                '24',
                '170',
                '10',
              ]);
            }
            await expect(
              activityPeriod.getByRole('button', { name: 'This month', exact: true }),
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(page.getByLabel('User activity totals').locator('dd')).toHaveText([
              '22',
              '900',
            ]);
            await expect
              .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
              .toBe(true);
            if (role === 'SUPER_ADMIN') {
              // Team identity must survive duplicate display names.
              otherAdmin.name = teamAdmin.name;
              await page.reload();
              await expect(teams).toHaveCount(2);
              await expect(teams.locator('h3')).toHaveText([teamAdmin.name, teamAdmin.name]);
              await expect(
                page.locator(
                  `.dashboard-team[data-team-id="${otherAdmin.id}"] .dashboard-user-heading strong`,
                ),
              ).toHaveText(['Blair', 'Teammate']);
            }
            if (role !== 'SUPER_ADMIN') {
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
