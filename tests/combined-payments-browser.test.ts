import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import pg from 'pg';
import { chromium, expect, type Browser } from '@playwright/test';

test(
  'browser: one request with added members creates separate payment transactions',
  {
    skip: !process.env.TEST_DATABASE_URL || !existsSync('dist/client/index.html'),
    timeout: 90_000,
  },
  async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    assert.ok(['/workspace_test', '/cms_test'].includes(url.pathname));
    const schema = `workspace_browser_${crypto.randomBytes(8).toString('hex')}`;
    const control = new pg.Client({ connectionString: url.toString() });
    await control.connect();
    await control.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    process.env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
    process.env.NODE_ENV = 'test';
    let db: pg.Pool | undefined;
    let server: Server | undefined;
    let browser: Browser | undefined;
    const errors: string[] = [];
    try {
      db = (await import('../server/db')).pool;
      await (await import('./helpers/migrations')).deployTestMigrations(db);
      const password = 'Combined-payments-browser-2026!';
      const ids = await (await import('../server/demo-data')).seedDemo(db, password);
      server = createServer().listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const origin = `http://127.0.0.1:${address.port}`;
      process.env.APP_ORIGIN = origin;
      server.on('request', (await import('../server/app')).createApp());
      const executablePath =
        process.env.BROWSER_PATH ||
        [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ].find(existsSync);
      browser = await chromium.launch({ headless: true, executablePath });
      mkdirSync('.tmp/financial', { recursive: true });
      const login = async (email: string) => {
        const page = await browser!.newPage({ viewport: { width: 1440, height: 1000 } });
        page.on('pageerror', (error) => errors.push(error.message));
        const session = await (await page.request.get(`${origin}/api/auth/session`)).json();
        const response = await page.request.post(`${origin}/api/auth/login`, {
          headers: { 'X-CSRF-Token': session.csrfToken },
          data: { email, password },
        });
        assert.equal(response.status(), 200);
        return { page, csrf: (await response.json()).csrfToken };
      };
      const root = await login('superadmin@workspace.local');
      const finance = (await login('sofia@workspace.local')).page;
      const requester = (await login('nora@workspace.local')).page;
      const participant = (await login('eli@workspace.local')).page;
      const assigned = await root.page.request.put(`${origin}/api/financial-member`, {
        headers: { 'X-CSRF-Token': root.csrf },
        data: { memberId: ids.userB, expectedMemberId: null },
      });
      assert.equal(assigned.status(), 200);
      await requester.goto(`${origin}/financial`);
      await requester.getByRole('button', { name: 'Request bid payment', exact: true }).click();
      const form = requester.getByRole('dialog', { name: 'Request bid payment', exact: true });
      await form.getByLabel('Payment amount', { exact: true }).fill('100.10');
      await form.getByLabel('Payment currency', { exact: true }).fill('USDT');
      await form.getByRole('button', { name: 'Add member', exact: true }).click();
      await form.getByRole('combobox', { name: 'Member 2', exact: true }).selectOption(ids.userA2);
      await form.getByLabel('Amount for member 2', { exact: true }).fill('200.20');
      await expect(form.getByLabel('Total payment', { exact: true })).toHaveText('300.3 USDT');
      await form.getByRole('button', { name: 'Add member', exact: true }).click();
      await expect(
        form
          .getByRole('combobox', { name: 'Member 3', exact: true })
          .locator(`option[value="${ids.userA2}"]`),
      ).toHaveCount(0);
      await expect(
        form.getByRole('button', { name: 'Submit request', exact: true }),
      ).toBeDisabled();
      await form.getByRole('button', { name: 'Remove member 3', exact: true }).click();
      await expect(form.getByLabel('Amount for member 2', { exact: true })).toHaveValue('200.20');
      await form.getByLabel('Wallet network *', { exact: true }).fill('TRC20');
      await form.getByLabel('Wallet address *', { exact: true }).fill('CombinedBrowserWallet');
      await form.getByLabel('Reason *', { exact: true }).fill('Shared bid credits');
      for (const width of [1440, 390, 320]) {
        await requester.setViewportSize({ width, height: 1000 });
        await expect(form.getByRole('combobox', { name: 'Member 2', exact: true })).toBeVisible();
        assert.equal(
          await requester.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
        await requester.screenshot({ path: `.tmp/financial/combined-request-${width}.png` });
      }
      await form.getByRole('button', { name: 'Submit request', exact: true }).click();
      await expect(form).toHaveCount(0);
      const own = requester.getByRole('region', { name: 'My bid payment requests', exact: true });
      await expect(own.locator('tbody tr')).toHaveCount(1);
      await expect(own).toContainText('Your share: 100.1');
      const requestId = (
        await db.query('SELECT id FROM bid_payment_requests WHERE requester_id=$1', [ids.userA])
      ).rows[0].id;
      await participant.goto(`${origin}/financial`);
      const included = participant.getByRole('region', {
        name: 'My bid payment requests',
        exact: true,
      });
      await expect(included).toContainText('Your share: 200.2');
      await finance.goto(`${origin}/financial`);
      const reminders = finance.getByRole('region', { name: /^Bid payment reminders/ });
      await expect(reminders.locator('.bid-payment-list > li')).toHaveCount(1);
      await expect(reminders).toContainText('300.3 USDT');
      await reminders
        .getByRole('button', { name: 'Process payment for Nora Williams', exact: true })
        .click();
      const processForm = finance.getByRole('dialog', { name: 'Process bid payment', exact: true });
      await expect(processForm.locator('.bid-payment-breakdown li')).toHaveText([
        'Nora Williams100.1 USDT',
        'Eli Bennett200.2 USDT',
      ]);
      await processForm
        .getByLabel('Transaction reference', { exact: false })
        .fill('one-combined-reference');
      await processForm.getByRole('checkbox', { name: /I have sent 300.3 USDT/ }).check();
      await processForm.getByRole('button', { name: 'Process', exact: true }).click();
      await expect(processForm).toHaveCount(0);
      await expect(reminders).toContainText('No pending bid payments');
      const saved = (
        await db.query(
          `SELECT a.member_id,a.amount::text,t.transaction_reference FROM bid_payment_transactions t
       JOIN bid_payment_allocations a ON a.id=t.allocation_id WHERE t.request_id=$1 ORDER BY a.position`,
          [requestId],
        )
      ).rows;
      assert.deepEqual(
        saved.map((row) => [row.member_id, row.amount, row.transaction_reference]),
        [
          [ids.userA, '100.100000000000000000', 'one-combined-reference'],
          [ids.userA2, '200.200000000000000000', 'one-combined-reference'],
        ],
      );
      const history = finance.getByRole('table', { name: 'Bid payment transactions', exact: true });
      await expect(history.locator('tbody tr')).toHaveCount(2);
      await expect(history.locator('tbody tr').filter({ hasText: 'Eli Bennett' })).toContainText(
        '200.2 USDT',
      );
      await expect(history.locator('tbody tr').filter({ hasText: 'Eli Bennett' })).toContainText(
        'Requested by Nora Williams',
      );
      await finance.screenshot({
        path: '.tmp/financial/combined-transactions.png',
        fullPage: true,
      });
      for (const page of [requester, participant]) {
        await page.reload();
        await expect(
          page.getByRole('region', { name: 'My bid payment requests', exact: true }),
        ).toContainText('Processed');
        const inbox = await (await page.request.get(`${origin}/api/notifications`)).json();
        assert.equal(
          inbox.items.filter((item: { requestId: string }) => item.requestId === requestId).length,
          1,
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      if (server)
        await new Promise<void>((resolve, reject) =>
          server!.close((error) => (error ? reject(error) : resolve())),
        );
      await db?.end();
      await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await control.end();
    }
  },
);
