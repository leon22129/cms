import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { Profile, User } from '../shared/types';
import { buildProfileAnalytics } from '../shared/profile-analytics';

test(
  'profile deletion confirms the selected duplicate, refreshes lists and handles linked activity',
  { skip: !existsSync('dist/client/index.html'), timeout: 60_000 },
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
      for (const role of ['SUPER_ADMIN', 'ADMIN', 'USER'] as const) {
        await t.test(role, async () => {
          const user: User = {
            id: 'actor',
            name: 'Signed-in member',
            email: 'actor@example.test',
            avatar: '',
            role,
            isDefaultSuperAdmin: role === 'SUPER_ADMIN',
            accountStatus: 'ACTIVE',
            adminId: role === 'USER' ? 'admin' : null,
            timeZone: 'UTC',
            theme: 'light',
            calendarColor: 0,
          };
          const ownerId = role === 'USER' ? user.id : 'team-member';
          const adminId = role === 'ADMIN' ? user.id : 'admin';
          const original: Profile = {
            id: 'original',
            name: 'Duplicate profile',
            ownerId,
            ownerName: 'Profile owner',
            adminId,
            adminName: 'Team admin',
            address: '',
            dob: null,
            originDl: false,
            note: '',
            status: 'Active',
            hired: false,
            usesBidder: false,
            interviewCount: 0,
            jobCount: 0,
          };
          let profiles = [
            original,
            { ...original, id: 'duplicate' },
            { ...original, id: 'history', name: 'Profile with history' },
            { ...original, id: 'deprecated', name: 'Old duplicate', status: 'Deprecated' },
          ];
          const deletions: string[] = [];
          const errors: string[] = [];
          let finishDeletion!: () => void;
          const pendingDeletion = new Promise<void>((resolve) => {
            finishDeletion = resolve;
          });
          const page = await browser!.newPage({ viewport: { width: 1440, height: 1000 } });
          page.on('pageerror', (error) => errors.push(error.message));
          await page.route('**/api/**', async (route) => {
            const url = new URL(route.request().url());
            let body: unknown;
            if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
            else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
            else if (url.pathname === '/api/options') {
              body = {
                admins: [{ id: adminId, name: 'Team admin', role: 'ADMIN', adminId: null }],
                users: [{ id: ownerId, name: 'Profile owner', role: 'USER', adminId }],
                profiles,
                candidates: [],
                interviewSteps: [],
              };
            } else if (url.pathname === '/api/profiles') body = profiles;
            else if (url.pathname.startsWith('/api/profiles/')) {
              const id = url.pathname.split('/').at(-1)!;
              if (route.request().method() === 'DELETE') {
                assert.equal(route.request().headers()['x-csrf-token'], 'test-token');
                deletions.push(id);
                if (id === 'history') {
                  await route.fulfill({
                    status: 409,
                    json: {
                      error:
                        'This profile has saved bids, interviews, or jobs. Set its status to Deprecated instead to keep its history.',
                    },
                  });
                  return;
                }
                if (id === 'duplicate') await pendingDeletion;
                profiles = profiles.filter((profile) => profile.id !== id);
                body = { ok: true };
              } else {
                body = profiles.find((profile) => profile.id === id);
                if (!body) {
                  await route.fulfill({ status: 404, json: { error: 'Profile not found.' } });
                  return;
                }
              }
            } else if (url.pathname === '/api/profile-analytics') {
              body = buildProfileAnalytics(
                profiles.filter((profile) => profile.id === url.searchParams.get('profileId')),
                [],
                url.searchParams.get('from')!,
                url.searchParams.get('to')!,
                'day',
              );
            } else throw new Error(`Unexpected request: ${url.pathname}`);
            await route.fulfill({ json: body });
          });
          try {
            await page.goto(`${origin}/profiles`);
            const duplicate = page.locator('[data-profile-id="duplicate"]');
            const dialog = page.getByRole('alertdialog', { name: 'Delete profile?' });
            await duplicate
              .getByRole('button', { name: 'Delete Duplicate profile profile' })
              .click();
            await expect(dialog).toContainText('Duplicate profile');
            await expect(dialog).toContainText('Profile owner');
            await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
            await expect(dialog).toHaveCount(0);
            await expect(duplicate).toBeVisible();
            assert.deepEqual(deletions, []);

            await duplicate
              .getByRole('button', { name: 'Delete Duplicate profile profile' })
              .click();
            await dialog.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await expect(dialog.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
            await page.keyboard.press('Escape');
            await expect(dialog).toBeVisible();
            await expect.poll(() => deletions).toEqual(['duplicate']);
            finishDeletion();
            await expect(dialog).toHaveCount(0);
            await expect(duplicate).toHaveCount(0);
            await expect(page.locator('[data-profile-id="original"]')).toBeVisible();
            await expect(page.getByRole('button', { name: 'Current profiles' })).toContainText('2');

            await page.getByRole('link', { name: 'Profile with history', exact: true }).click();
            await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await dialog.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await expect(dialog.getByRole('alert')).toContainText(
              'saved bids, interviews, or jobs',
            );
            await expect(
              dialog.getByRole('button', { name: 'Delete profile', exact: true }),
            ).toBeEnabled();
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
            await expect(
              page.getByRole('heading', { name: 'Profile with history', exact: true }),
            ).toBeVisible();
            await page.getByRole('link', { name: 'All profiles', exact: true }).click();

            await page.getByRole('link', { name: 'Duplicate profile', exact: true }).click();
            await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await dialog.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await expect(page).toHaveURL(`${origin}/profiles`);
            await expect(page.locator('[data-profile-id="original"]')).toHaveCount(0);
            await expect(
              page.getByRole('link', { name: 'Profile with history', exact: true }),
            ).toBeVisible();
            await page.reload();
            await expect(page.locator('.profile-branch')).toHaveCount(1);

            await page.setViewportSize({ width: 390, height: 844 });
            await page.getByRole('button', { name: 'Other', exact: false }).click();
            await page.getByRole('button', { name: 'Delete Old duplicate profile' }).click();
            await expect
              .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
              .toBe(true);
            await dialog.getByRole('button', { name: 'Delete profile', exact: true }).click();
            await expect(dialog).toHaveCount(0);
            await expect(page.getByText('No other profiles', { exact: true })).toBeVisible();
            assert.deepEqual(deletions, ['duplicate', 'history', 'original', 'deprecated']);
            assert.deepEqual(errors, []);
          } finally {
            finishDeletion();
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
