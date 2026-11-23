import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { AssetBroker } from '../shared/assets';
import type { User } from '../shared/types';

test(
  'asset reminders respect account midnight, the two-day window, monthly recurrence, and admin access',
  { skip: !existsSync('dist/client/index.html'), timeout: 60_000 },
  async () => {
    const app = express();
    app.use(express.static(path.resolve('dist/client'), { redirect: false }));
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
      const broker: AssetBroker = {
        id: 'broker',
        name: 'Seattle Broker',
        location: 'Seattle, United States',
        personalLaptops: [],
        companyLaptops: [
          ['past', '2025-06-22'],
          ['today', '2025-06-23'],
          ['tomorrow', '2025-06-24'],
          ['two-days', '2025-06-25'],
          ['three-days', '2025-06-26'],
          ['future-setup', '2027-11-25'],
          ['no-date', null],
        ].map(([id, setupDate]) => ({
          id: id!,
          name: `${id} laptop`,
          setupDate,
          confirmedPayDates: [],
          brokerId: 'broker',
          note: '',
          jobId: 'job',
          company: 'Acme Company',
          role: 'Engineer',
          jobPhoto: null,
          jobOwnerName: 'Admin',
          jobOwnerRole: 'ADMIN',
          personalLaptopId: null,
          memberId: null,
          memberName: null,
          memberAvatar: null,
          candidateId: null,
          candidateName: null,
          candidatePhoto: null,
        })),
      };
      const errors: string[] = [];
      for (const role of ['SUPER_ADMIN', 'ADMIN', 'USER'] as const) {
        const currentBroker = structuredClone(broker);
        let failConfirmation = false;
        const user: User = {
          id: role,
          name: 'Test Admin',
          email: 'admin@example.test',
          role,
          isDefaultSuperAdmin: role === 'SUPER_ADMIN',
          accountStatus: 'ACTIVE',
          avatar: '',
          adminId: role === 'USER' ? 'ADMIN' : null,
          timeZone: 'America/New_York',
          theme: 'light',
          calendarColor: 0,
        };
        const page = await browser.newPage({
          viewport: { width: 1440, height: 1000 },
          timezoneId: 'Asia/Tokyo',
        });
        page.on('pageerror', (error) => errors.push(error.message));
        await page.clock.install({ time: new Date('2026-11-23T23:59:30-05:00') });
        const assetReads: string[] = [];
        await page.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.startsWith('/api/assets')) assetReads.push(url.pathname);
          let body: unknown;
          if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test' };
          else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
          else if (url.pathname === '/api/options')
            body = { admins: [], users: [], profiles: [], candidates: [], interviewSteps: [] };
          else if (url.pathname === '/api/dashboard') body = null;
          else if (url.pathname === '/api/assets') body = [currentBroker];
          else if (url.pathname.includes('/payments/')) {
            assert.equal(role, 'SUPER_ADMIN');
            assert.equal(route.request().method(), 'PUT');
            if (failConfirmation) {
              failConfirmation = false;
              await route.fulfill({ status: 500, json: { error: 'Payment could not be saved.' } });
              return;
            }
            const [, id, payDate] = url.pathname.match(
              /company-laptops\/([^/]+)\/payments\/([^/]+)$/,
            )!;
            currentBroker.companyLaptops
              .find((laptop) => laptop.id === id)!
              .confirmedPayDates.push(payDate);
            body = { ok: true };
          } else if (url.pathname === '/api/assets/options')
            body = {
              members: [],
              candidates: [],
              jobs: [
                {
                  id: 'job',
                  company: 'Acme Company',
                  role: 'Engineer',
                  ownerName: 'Admin',
                  ownerRole: 'ADMIN',
                  profileName: '',
                  adminId: 'ADMIN',
                  status: 'ACTIVE',
                },
              ],
            };
          else throw new Error(`Unexpected asset payment request: ${url.pathname}`);
          await route.fulfill({ json: body });
        });
        await page.goto(`${origin}/assets`);
        const reminders = page.getByRole('region', { name: /^Laptop payment reminders/ });
        if (role === 'USER') {
          await expect(page).toHaveURL(`${origin}/`);
          await expect(reminders).toHaveCount(0);
          assert.deepEqual(assetReads, []);
          await page.close();
          continue;
        }
        await expect(reminders.locator('time')).toHaveText([
          'Nov 23, 2026',
          'Nov 24, 2026',
          'Nov 25, 2026',
        ]);
        await expect(reminders.locator('.asset-payment-status')).toHaveText([
          'Due today',
          'Due tomorrow',
          'Due in 2 days',
        ]);
        await expect(reminders).toContainText('Seattle Broker');
        await expect(reminders).toContainText('Acme Company');
        const todayTile = page.locator('[data-company-id="today"]');
        const normalTile = page.locator('[data-company-id="no-date"]');
        const normalBorder = await normalTile.evaluate(
          (tile) => getComputedStyle(tile).borderColor,
        );
        await expect(todayTile).toHaveClass(/is-payment-due/);
        await expect(todayTile).not.toHaveCSS('box-shadow', 'none');
        await expect(todayTile).not.toHaveCSS('border-color', normalBorder);
        await expect(page.locator('[data-company-id="tomorrow"]')).toHaveClass(/is-payment-due/);
        await expect(page.locator('[data-company-id="two-days"]')).toHaveClass(/is-payment-due/);
        for (const id of ['past', 'three-days', 'future-setup', 'no-date'])
          await expect(page.locator(`[data-company-id="${id}"]`)).not.toHaveClass(/is-payment-due/);
        if (role === 'ADMIN')
          await expect(reminders.getByRole('button', { name: /^Confirm/ })).toHaveCount(0);
        else
          await expect(
            reminders.getByRole('button', { name: 'Confirm laptop payment', exact: true }),
          ).toBeVisible();
        await expect(
          reminders.getByRole('button', { name: 'View laptop past laptop', exact: true }),
        ).toHaveCount(0);

        // Searching the asset list must not hide an approaching payment.
        await page
          .getByPlaceholder('Search brokers, locations, laptops or people…')
          .fill('not-a-broker');
        await expect(page.getByText('No matching brokers', { exact: true })).toBeVisible();
        await expect(reminders.locator('time')).toHaveCount(3);
        await page.getByPlaceholder('Search brokers, locations, laptops or people…').fill('');
        await reminders
          .getByRole('button', { name: 'View laptop today laptop', exact: true })
          .click();
        await expect(
          page.getByRole('dialog').getByLabel('Setup date', { exact: true }),
        ).toHaveValue('2025-06-23');
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();

        if (role === 'SUPER_ADMIN') {
          const screenshotDir = process.env.ASSETS_SCREENSHOT_DIR;
          if (screenshotDir) {
            mkdirSync(screenshotDir, { recursive: true });
            await reminders.screenshot({
              path: path.join(screenshotDir, 'payment-reminders-desktop.png'),
            });
            await page.locator('.asset-broker').screenshot({
              path: path.join(screenshotDir, 'payment-outlines-desktop.png'),
            });
          }
          await page.setViewportSize({ width: 375, height: 812 });
          await expect(page.locator('.sidebar')).toBeHidden();
          await expect(reminders).toBeVisible();
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            true,
          );
          if (screenshotDir)
            await reminders.screenshot({
              path: path.join(screenshotDir, 'payment-reminders-mobile.png'),
              animations: 'disabled',
            });
          await page.setViewportSize({ width: 1440, height: 1000 });

          // A failed save keeps the alert; a successful confirmation survives reload.
          const confirm = reminders.getByRole('button', {
            name: 'Confirm payment for today laptop on 2026-11-23',
            exact: true,
          });
          failConfirmation = true;
          await confirm.click();
          await expect(reminders.getByRole('alert')).toHaveText('Payment could not be saved.');
          await expect(todayTile).toHaveClass(/is-payment-due/);
          await confirm.click();
          await expect(todayTile).not.toHaveClass(/is-payment-due/);
          await expect(todayTile).toHaveCSS('border-color', normalBorder);
          await expect(todayTile).toHaveCSS('box-shadow', 'none');
          if (screenshotDir)
            await page.locator('.asset-broker').screenshot({
              path: path.join(screenshotDir, 'payment-confirmed-desktop.png'),
            });
          await expect(reminders.locator('time')).toHaveCount(2);
          await page.reload();
          await expect(todayTile).not.toHaveClass(/is-payment-due/);
          await expect(reminders.locator('time')).toHaveCount(2);
        }

        // The previous date disappears and a newly approaching date enters at local midnight.
        await page.clock.fastForward(60_000);
        await expect(reminders.locator('time')).toHaveText([
          'Nov 24, 2026',
          'Nov 25, 2026',
          'Nov 26, 2026',
        ]);
        await expect(reminders.locator('.asset-payment-status')).toHaveText([
          'Due today',
          'Due tomorrow',
          'Due in 2 days',
        ]);
        await expect(todayTile).not.toHaveClass(/is-payment-due/);
        await expect(page.locator('[data-company-id="three-days"]')).toHaveClass(/is-payment-due/);
        await page.reload();
        await expect(reminders.locator('time')).toHaveText([
          'Nov 24, 2026',
          'Nov 25, 2026',
          'Nov 26, 2026',
        ]);
        await page.clock.fastForward(3 * 86_400_000);
        await expect(reminders.locator('time')).toHaveCount(0);
        await expect(reminders).toContainText(
          'No laptop payments due today or in the next two days.',
        );
        if (role === 'SUPER_ADMIN') {
          // The section action stays available after due dates leave the reminder window.
          await page.setViewportSize({ width: 375, height: 812 });
          await reminders
            .getByRole('button', { name: 'Confirm laptop payment', exact: true })
            .click();
          const dialog = page.getByRole('dialog', { name: 'Confirm laptop payment', exact: true });
          await dialog.getByLabel('Company laptop', { exact: true }).selectOption('today');
          await expect(dialog.getByLabel('Payment date', { exact: true })).toHaveValue(
            '2026-11-23',
          );
          await expect(dialog).toContainText('This payment is already confirmed.');
          await expect(
            dialog.getByRole('button', { name: 'Confirm payment', exact: true }),
          ).toBeDisabled();
          await dialog.getByLabel('Company laptop', { exact: true }).selectOption('past');
          await expect(dialog.getByLabel('Payment date', { exact: true })).toHaveValue(
            '2026-11-22',
          );
          await expect(
            dialog.getByRole('button', { name: 'Confirm payment', exact: true }),
          ).toBeEnabled();
          failConfirmation = true;
          await dialog.getByRole('button', { name: 'Confirm payment', exact: true }).click();
          await expect(dialog.getByRole('alert')).toHaveText('Payment could not be saved.');
          await dialog.getByRole('button', { name: 'Confirm payment', exact: true }).click();
          await expect(dialog).toHaveCount(0);
          assert.deepEqual(
            currentBroker.companyLaptops.find((laptop) => laptop.id === 'past')!.confirmedPayDates,
            ['2026-11-22'],
          );
          await page.reload();
          await reminders
            .getByRole('button', { name: 'Confirm laptop payment', exact: true })
            .click();
          await dialog.getByLabel('Company laptop', { exact: true }).selectOption('past');
          await expect(dialog).toContainText('This payment is already confirmed.');
          await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.setViewportSize({ width: 1440, height: 1000 });
        }
        await page.clock.fastForward(26 * 86_400_000);
        await expect(reminders.locator('time')).toHaveText([
          'Dec 23, 2026',
          'Dec 24, 2026',
          'Dec 25, 2026',
        ]);
        await expect(todayTile).toHaveClass(/is-payment-due/);
        await page.close();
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
