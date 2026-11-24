import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser, type Locator } from '@playwright/test';
import type { BidPaymentRequest, User } from '../shared/types';

test(
  'wallet copy works for members, admins and finance on HTTP and in dialogs',
  {
    skip: !existsSync('dist/client/index.html'),
    timeout: 90_000,
  },
  async (t) => {
    const app = express();
    app.get('/clipboard-reader', (_req, res) =>
      res.send('<!doctype html><title>Clipboard check</title>'),
    );
    app.use(express.static(path.resolve('dist/client')));
    app.get('/{*path}', (_req, res) => res.sendFile(path.resolve('dist/client/index.html')));
    const server = app.listen(0, '127.0.0.1');
    let browser: Browser | undefined;
    try {
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const localOrigin = `http://127.0.0.1:${address.port}`;
      const httpOrigin = `http://workspace-clipboard.test:${address.port}`;
      const executablePath =
        process.env.BROWSER_PATH ||
        [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ].find(existsSync);
      browser = await chromium.launch({
        headless: true,
        executablePath,
        args: ['--host-resolver-rules=MAP workspace-clipboard.test 127.0.0.1', '--no-proxy-server'],
      });
      const scenarios = [
        { name: 'member over HTTP', role: 'USER', finance: false, mode: 'http' },
        { name: 'admin over HTTP', role: 'ADMIN', finance: false, mode: 'http' },
        { name: 'finance over HTTP', role: 'USER', finance: true, mode: 'http' },
        { name: 'native clipboard', role: 'ADMIN', finance: false, mode: 'native' },
        { name: 'native clipboard denied', role: 'ADMIN', finance: false, mode: 'denied' },
        { name: 'both copy methods blocked', role: 'ADMIN', finance: false, mode: 'blocked' },
      ] as const;
      for (const scenario of scenarios) {
        await t.test(scenario.name, async () => {
          const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 } });
          try {
            await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
              origin: localOrigin,
            });
            const reader = await context.newPage();
            await reader.goto(`${localOrigin}/clipboard-reader`);
            const page = await context.newPage();
            const errors: string[] = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const user: User = {
              id: 'actor',
              name: 'Test member',
              email: 'member@example.test',
              avatar: '',
              role: scenario.role,
              isFinancial: scenario.finance,
              isDefaultSuperAdmin: false,
              accountStatus: 'ACTIVE',
              adminId: scenario.role === 'USER' ? 'admin' : null,
              timeZone: 'UTC',
              theme: 'light',
              calendarColor: 0,
            };
            const wallet = `T${'123456789ABCDEFGHJKLMNPQRSTUVWXYZ'.repeat(4)}`;
            const payment: BidPaymentRequest = {
              id: 'request',
              version: 1,
              requesterId: user.id,
              requesterName: user.name,
              requesterEmail: user.email,
              reason: 'Wallet copy check',
              walletAddress: wallet,
              amount: '12.5',
              currency: 'USDT',
              network: 'TRC20',
              createdAt: '2026-11-24T12:00:00Z',
              status: 'PENDING',
              transactionId: null,
              processedByName: null,
              processedAt: null,
              transactionReference: null,
              deniedByName: null,
              deniedAt: null,
              denialNote: null,
              allocations: [
                {
                  id: 'allocation',
                  memberId: user.id,
                  memberName: user.name,
                  memberEmail: user.email,
                  amount: '12.5',
                },
              ],
            };
            await page.route('**/api/**', async (route) => {
              const pathname = new URL(route.request().url()).pathname;
              let body: unknown;
              if (pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
              else if (pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
              else if (
                pathname === '/api/bid-payment-requests' ||
                pathname === '/api/financial/bid-payment-requests'
              )
                body = [payment];
              else if (pathname === '/api/financial/bid-payment-transactions') body = [];
              else throw new Error(`Unexpected wallet copy request: ${pathname}`);
              await route.fulfill({ json: body });
            });
            if (scenario.mode === 'denied' || scenario.mode === 'blocked') {
              await page.addInitScript({
                content: `
                Object.defineProperty(navigator.clipboard, 'writeText', {
                  configurable: true,
                  value: () => Promise.reject(new DOMException('Clipboard permission denied', 'NotAllowedError')),
                });
                ${scenario.mode === 'blocked' ? "Object.defineProperty(document, 'execCommand', { value: () => false });" : ''}
              `,
              });
            }
            await page.goto(`${scenario.mode === 'http' ? httpOrigin : localOrigin}/financial`);
            if (scenario.mode === 'http') {
              assert.equal(await page.evaluate(() => window.isSecureContext), false);
              assert.equal(await page.evaluate(() => typeof navigator.clipboard), 'undefined');
            }
            const checkCopy = async (scope: Locator) => {
              await reader.bringToFront();
              await reader.evaluate(() => navigator.clipboard.writeText('before-copy'));
              await page.bringToFront();
              const button = scope.getByRole('button', {
                name: 'Copy wallet address for Test member',
                exact: true,
              });
              await button.click();
              const failed = scenario.mode === 'blocked';
              await expect(
                page
                  .getByRole('status')
                  .filter({ hasText: failed ? 'Could not copy.' : 'Wallet address copied.' })
                  .last(),
              ).toBeVisible();
              if (failed)
                await expect(
                  page.getByRole('status').filter({ hasText: 'Wallet address copied.' }),
                ).toHaveCount(0);
              await expect(button).toBeFocused();
              await expect(page.locator('textarea[aria-hidden="true"]')).toHaveCount(0);
              await reader.bringToFront();
              assert.equal(
                await reader.evaluate(() => navigator.clipboard.readText()),
                failed ? 'before-copy' : wallet,
              );
              await page.bringToFront();
            };
            const requests = page.getByRole('region', {
              name: scenario.finance ? /^Bid payment reminders/ : 'My bid payment requests',
              exact: !scenario.finance,
            });
            await checkCopy(requests);
            await requests
              .getByRole('button', { name: 'View payment details for Test member', exact: true })
              .click();
            const details = page.getByRole('dialog', { name: 'Bid payment details', exact: true });
            await checkCopy(details);
            await details.getByRole('button', { name: 'Close dialog', exact: true }).click();
            if (scenario.finance) {
              for (const action of ['Process', 'Reject']) {
                await requests
                  .getByRole('button', { name: `${action} payment for Test member`, exact: true })
                  .click();
                const dialog = page.getByRole('dialog', {
                  name: `${action} bid payment`,
                  exact: true,
                });
                await checkCopy(dialog);
                await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
              }
            }
            assert.deepEqual(errors, []);
          } finally {
            await context.close();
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
