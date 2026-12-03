import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import { dailyReminders } from '../shared/daily-reminders';
import { buildProfileAnalytics } from '../shared/profile-analytics';
import type { User, UserNotification } from '../shared/types';

test(
  'daily reminders open bulk bids and calendar entry, with durable dismissal and safe bulk edits',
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
      const executablePath = [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      ].find(existsSync);
      browser = await chromium.launch({ headless: true, executablePath });
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
        timezoneId: 'Asia/Tokyo',
      });
      const desktopNotificationTitles = () =>
        page.evaluate(() =>
          (
            (window as Window & { __desktopNotifications?: { title: string }[] })
              .__desktopNotifications ?? []
          ).map((item) => item.title),
        );
      const installDesktopNotificationStub = () =>
        page.addScriptTag({
          content: `
            window.__desktopNotifications = [];
            function TestNotification(title, options) {
              this.title = title;
              this.body = (options && options.body) || '';
              this.tag = (options && options.tag) || '';
              this.onclick = null;
              window.__desktopNotifications.push({ title: title, body: this.body, tag: this.tag });
            }
            TestNotification.prototype.close = function () {};
            Object.defineProperty(TestNotification, 'permission', {
              configurable: true,
              value: 'granted'
            });
            Object.defineProperty(TestNotification, 'requestPermission', {
              configurable: true,
              value: async function () { return 'granted'; }
            });
            Object.defineProperty(window, 'Notification', {
              configurable: true,
              value: TestNotification
            });
            window.dispatchEvent(new Event('focus'));
          `,
        });
      const user: User = {
        id: 'owner',
        name: 'Member',
        email: 'member@example.test',
        role: 'USER',
        accountStatus: 'ACTIVE',
        adminId: 'admin',
        isDefaultSuperAdmin: false,
        avatar: '',
        timeZone: 'America/New_York',
        theme: 'light',
        calendarColor: 0,
      };
      const profiles = [
        { profileId: 'one', profileName: 'Alpha profile', ownerId: user.id, status: 'Active' },
        { profileId: 'two', profileName: 'Beta profile', ownerId: user.id, status: 'Active' },
        { profileId: 'three', profileName: 'Gamma profile', ownerId: user.id, status: 'Active' },
        {
          profileId: 'inactive',
          profileName: 'Old profile',
          ownerId: user.id,
          status: 'Deprecated',
        },
        {
          profileId: 'other',
          profileName: 'Other owner profile',
          ownerId: 'other-owner',
          status: 'Active',
        },
      ];
      const counts = new Map<string, number>([
        ['2026-11-23:two', 10],
        ['2026-11-23:inactive', 17],
      ]);
      const notices: UserNotification[] = [];
      const saves: {
        date: string;
        entries: { profileId: string; count: number; expectedCount: number | null }[];
      }[] = [];
      let now = new Date('2026-11-23T13:59:30Z');
      await page.clock.install({ time: now });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'token' };
        else if (url.pathname === '/api/notifications') {
          assert.equal(url.searchParams.get('timeZone'), user.timeZone);
          for (const reminder of dailyReminders(now, user.timeZone!)) {
            if (
              !notices.some(
                (item) =>
                  item.reminderDate === reminder.date && item.reminderPeriod === reminder.period,
              )
            )
              notices.unshift({
                id: reminder.period,
                requestId: null,
                jobId: null,
                jobPayDate: null,
                reminderDate: reminder.date,
                reminderPeriod: reminder.period,
                title: `${reminder.period === 'MORNING' ? 'Morning' : 'Evening'} update reminder`,
                message:
                  'Add or update your daily bid counts and add your interviews to the calendar.',
                createdAt: reminder.scheduledAt,
                readAt: null,
              });
          }
          body = { items: notices, unreadCount: notices.filter((item) => !item.readAt).length };
        } else if (/\/notifications\/[^/]+\/read$/.test(url.pathname)) {
          notices.find((item) => url.pathname.endsWith(`/${item.id}/read`))!.readAt =
            now.toISOString();
          body = { ok: true };
        } else if (url.pathname === '/api/bids') {
          const date = url.searchParams.get('date');
          body = profiles.map((profile) => ({
            ...profile,
            ownerName: 'Owner',
            usesBidder: false,
            date,
            count: counts.get(`${date}:${profile.profileId}`) ?? null,
          }));
        } else if (url.pathname === '/api/bids/bulk') {
          const input = route.request().postDataJSON();
          saves.push(input);
          if (
            input.entries.some(
              (entry: { profileId: string; expectedCount: number | null }) =>
                (counts.get(`${input.date}:${entry.profileId}`) ?? null) !== entry.expectedCount,
            )
          ) {
            await route.fulfill({
              status: 409,
              json: { error: 'This bid count has changed. Refresh the page before saving again.' },
            });
            return;
          }
          for (const entry of input.entries)
            counts.set(`${input.date}:${entry.profileId}`, entry.count);
          body = { date: input.date, saved: input.entries.length };
        } else if (url.pathname === '/api/profile-analytics') {
          body = buildProfileAnalytics(
            [],
            [],
            url.searchParams.get('from')!,
            url.searchParams.get('to')!,
            'day',
          );
        } else if (url.pathname === '/api/options') {
          body = {
            admins: [],
            users: [user],
            profiles: profiles
              .filter((profile) => profile.ownerId === user.id)
              .map((profile) => ({
                id: profile.profileId,
                name: profile.profileName,
                ownerId: user.id,
                status: profile.status,
              })),
            candidates: [],
            interviewSteps: ['Tech'],
          };
        } else if (url.pathname === '/api/interviews') body = [];
        else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      await page.goto(`${origin}/bids`);
      await installDesktopNotificationStub();
      const reminder = page.getByRole('region', { name: 'Daily update reminder' });
      await expect(
        page.getByRole('button', { name: 'Add / edit all bids', exact: true }),
      ).toBeVisible();
      await expect(reminder).toHaveCount(0);
      now = new Date('2026-11-23T14:00:30Z');
      await page.clock.fastForward(60_000);
      await expect(reminder).toContainText('Morning update reminder');
      await expect.poll(desktopNotificationTitles).toEqual(['Morning update reminder']);
      await reminder.getByRole('button', { name: 'Add bid counts', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add or edit daily bids', exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('Bid date', { exact: true })).toHaveValue('2026-11-23');
      await expect(dialog.getByLabel('Bid count for Beta profile')).toHaveValue('10');
      await expect(dialog.getByRole('spinbutton')).toHaveCount(3);
      await expect(dialog).not.toContainText('Other owner profile');
      await expect(dialog).not.toContainText('Old profile');
      await dialog.getByLabel('Bid count for Alpha profile').fill('7');
      await dialog.getByLabel('Bid count for Beta profile').fill('0');
      await page.setViewportSize({ width: 375, height: 812 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      mkdirSync('.tmp/daily-work', { recursive: true });
      await dialog.screenshot({ path: '.tmp/daily-work/bulk-bids-mobile.png' });
      await dialog.getByRole('button', { name: 'Save all bids', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      assert.deepEqual(saves[0], {
        date: '2026-11-23',
        entries: [
          { profileId: 'one', count: 7, expectedCount: null },
          { profileId: 'two', count: 0, expectedCount: 10 },
        ],
      });
      assert.equal(counts.has('2026-11-23:three'), false);
      await page.reload();
      await expect(reminder).toHaveCount(0);
      await page.getByRole('button', { name: 'Add / edit all bids', exact: true }).click();
      await expect(dialog.getByLabel('Bid count for Alpha profile')).toHaveValue('7');
      await dialog.getByLabel('Bid date', { exact: true }).fill('2026-11-20');
      await expect(dialog.getByLabel('Bid count for Alpha profile')).toHaveValue('');
      await dialog.getByLabel('Bid count for Alpha profile').fill('4');
      await dialog.getByLabel('Bid date', { exact: true }).fill('2026-11-23');
      await expect(dialog.getByLabel('Bid count for Alpha profile')).toHaveValue('7');
      await dialog.getByLabel('Bid count for Alpha profile').fill('8');
      counts.set('2026-11-23:one', 9);
      await dialog.getByRole('button', { name: 'Save all bids', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText('This bid count has changed.');
      await expect(dialog.getByLabel('Bid count for Alpha profile')).toHaveValue('8');
      await dialog.getByRole('button', { name: 'Reload saved counts' }).click();
      await expect(dialog.getByLabel('Bid count for Alpha profile')).toHaveValue('9');
      await dialog.getByLabel('Bid count for Alpha profile').fill('11');
      await dialog.getByLabel('Bid count for Gamma profile').fill('0');
      await dialog.getByRole('button', { name: 'Save all bids', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      assert.equal(counts.get('2026-11-23:one'), 11);
      assert.equal(counts.get('2026-11-23:three'), 0);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await installDesktopNotificationStub();
      now = new Date('2026-11-23T23:00:30Z');
      await page.clock.fastForward(9 * 3_600_000);
      await expect(reminder).toContainText('Evening update reminder');
      await expect.poll(desktopNotificationTitles).toEqual(['Evening update reminder']);
      await reminder.screenshot({ path: '.tmp/daily-work/evening-reminder.png' });
      await reminder.getByRole('button', { name: 'Add interview', exact: true }).click();
      await expect(page).toHaveURL(/\/calendar\?/);
      const interview = page.getByRole('dialog', { name: 'Make the next connection', exact: true });
      await expect(interview).toBeVisible();
      await interview.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.reload();
      await expect(reminder).toHaveCount(0);
      assert.equal(notices.length, 2);
      assert.ok(notices.every((notice) => notice.readAt));
      await page.getByRole('button', { name: 'Notifications', exact: true }).click();
      const notifications = page.getByRole('dialog', { name: 'Notifications', exact: true });
      await expect(
        notifications.getByRole('button', { name: 'Add bid counts', exact: true }),
      ).toHaveCount(2);
      await expect(
        notifications.getByRole('button', { name: 'Add interview', exact: true }),
      ).toHaveCount(2);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
