import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import pg from 'pg';
import { chromium, expect, type Browser, type Page } from '@playwright/test';

test(
  'browser: bid and job payment decisions notify their owners with rejection comments',
  {
    skip: !process.env.TEST_DATABASE_URL || !existsSync('dist/client/index.html'),
    timeout: 120_000,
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
      const password = 'Financial-browser-test-2026!';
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
        await page.goto(origin);
        await page.getByLabel('Email address').fill(email);
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await expect(page.getByRole('heading', { name: /^Welcome back,/ })).toBeVisible();
        // Keep payment unread-count assertions independent of today's daily reminders.
        const session = await (await page.request.get(`${origin}/api/auth/session`)).json();
        const reminderZone =
          session.user.timeZone ||
          (await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone));
        await page.request.get(
          `${origin}/api/notifications?timeZone=${encodeURIComponent(reminderZone)}`,
        );
        await page.request.post(`${origin}/api/notifications/read-all`, {
          headers: { 'X-CSRF-Token': session.csrfToken },
          data: {},
        });
        await page.evaluate(() => window.dispatchEvent(new Event('workspace:refresh')));
        return page;
      };
      const desktopNotificationScript = `
        window.__desktopNotifications = window.__desktopNotifications || [];
        function TestNotification(title, options) {
          this.title = title;
          this.body = (options && options.body) || '';
          this.tag = (options && options.tag) || '';
          this.onclick = null;
          window.__desktopNotifications.push({
            title: title,
            body: this.body,
            tag: this.tag,
            requireInteraction: Boolean(options && options.requireInteraction)
          });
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
      `;
      const installDesktopNotificationStub = async (page: Page) => {
        await page.addInitScript(desktopNotificationScript);
        await page.addScriptTag({ content: desktopNotificationScript });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      };
      const desktopNotificationTitles = (page: Page) =>
        page.evaluate(() =>
          (
            (window as Window & { __desktopNotifications?: { title: string }[] })
              .__desktopNotifications ?? []
          ).map((item) => item.title),
        );
      const go = async (page: Page, name: string) =>
        page.locator('.sidebar').getByRole('link', { name, exact: true }).click();
      const root = await login('superadmin@workspace.local');
      const rootReminderReads: string[] = [];
      root.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/financial/bid-payment-requests')
          rootReminderReads.push(request.url());
      });
      const finance = await login('sofia@workspace.local');
      await expect(
        finance.locator('.sidebar').getByRole('link', { name: 'Financial', exact: true }),
      ).toBeVisible();
      await go(finance, 'Financial');
      await expect(
        finance.getByRole('region', { name: 'My payment requests', exact: true }),
      ).toContainText('No payment requests yet');
      await expect(
        finance.getByRole('heading', { name: 'Bid payment transactions', exact: true }),
      ).toHaveCount(0);
      await go(root, 'Members');
      await root.getByRole('button', { name: 'Edit Sofia Patel', exact: true }).click();
      const financeEditor = root.getByRole('dialog', { name: 'Edit team member', exact: true });
      await financeEditor.getByLabel('Finance manager', { exact: true }).check();
      await financeEditor.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(financeEditor).toHaveCount(0);
      assert.equal(
        (await db.query('SELECT member_id FROM financial_settings')).rows[0].member_id,
        ids.userB,
      );
      await root.getByRole('button', { name: 'Edit Nora Williams', exact: true }).click();
      const assetEditor = root.getByRole('dialog', { name: 'Edit team member', exact: true });
      await assetEditor.getByLabel('Asset manager', { exact: true }).check();
      await assetEditor.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(assetEditor).toHaveCount(0);
      assert.equal(
        (await db.query('SELECT is_asset_manager FROM users WHERE id=$1', [ids.userA])).rows[0]
          .is_asset_manager,
        true,
      );
      await root.screenshot({ path: '.tmp/financial/member-selection.png', fullPage: true });
      await finance.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(
        finance.getByRole('heading', { name: 'Bid payment transactions', exact: true }),
      ).toBeVisible();

      const requester = await login('maya@workspace.local');
      await installDesktopNotificationStub(requester);
      const reminderReads: string[] = [];
      requester.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/financial/bid-payment-requests')
          reminderReads.push(request.url());
      });
      await go(requester, 'Bids');
      await expect(
        requester.getByRole('heading', { name: 'Bid payment reminders', exact: false }),
      ).toHaveCount(0);
      await expect(
        requester.locator('.sidebar').getByRole('link', { name: 'Financial', exact: true }),
      ).toBeVisible();
      await expect(
        requester.getByRole('button', { name: 'Request bid payment', exact: true }),
      ).toHaveCount(0);
      await expect(
        requester.getByRole('region', { name: 'My payment requests', exact: true }),
      ).toHaveCount(0);
      await go(requester, 'Financial');
      await expect(
        requester.getByRole('heading', { name: 'Financial', exact: true }),
      ).toBeVisible();
      await requester.getByRole('button', { name: 'Request bid payment', exact: true }).click();
      const form = requester.getByRole('dialog', { name: 'Request bid payment', exact: true });
      await form.getByLabel('Payment amount', { exact: true }).fill('125.50');
      await form.getByLabel('Payment currency', { exact: true }).selectOption('USDT');
      await form.getByLabel('Wallet network *', { exact: true }).selectOption('TRC20');
      const wallet = `T${'a'.repeat(70)}`;
      await form.getByLabel('Wallet address *', { exact: true }).fill(wallet);
      await requester.route('**/api/auth/session', (route) => route.abort(), { times: 1 });
      const unavailableSession = requester.waitForEvent('requestfailed', (request) =>
        request.url().endsWith('/api/auth/session'),
      );
      await requester.evaluate(() => window.dispatchEvent(new Event('focus')));
      await unavailableSession;
      await form.getByLabel('Reason *', { exact: true }).fill('Bid credits for November 20');
      await form.getByRole('button', { name: 'Submit request', exact: true }).click();
      await expect(form).toHaveCount(0);
      const own = requester.getByRole('region', { name: 'My payment requests', exact: true });
      await expect(own.getByRole('cell', { name: '125.5', exact: true })).toBeVisible();
      await expect(own.getByRole('cell', { name: 'USDT', exact: true })).toBeVisible();
      await expect(own).toContainText('Pending');
      await own.screenshot({
        path: '.tmp/financial/my-payment-requests.png',
        animations: 'disabled',
      });
      await own
        .getByRole('button', { name: 'View payment details for Maya Chen', exact: true })
        .click();
      const ownDetails = requester.getByRole('dialog', {
        name: 'Bid payment details',
        exact: true,
      });
      await expect(ownDetails).toContainText(wallet);
      await expect(ownDetails).toContainText('Bid credits for November 20');
      await ownDetails.getByRole('button', { name: 'Close dialog', exact: true }).click();
      const requestId = (
        await db.query(
          'SELECT request_id FROM bid_payment_transactions WHERE requester_id=$1 LIMIT 1',
          [ids.adminA],
        )
      ).rows[0].request_id;
      await requester.reload();
      await expect(own).toContainText('Bid credits for November 20');
      await requester.goto(`${origin}/financial`);
      await expect(requester).toHaveURL(`${origin}/financial`);
      await expect(own).toContainText('Bid credits for November 20');
      await expect(
        requester.getByRole('heading', { name: 'Group payment history', exact: true }),
      ).toBeVisible();
      assert.deepEqual(reminderReads, []);
      assert.equal(
        (await requester.request.get(`${origin}/api/financial/bid-payment-transactions`)).status(),
        200,
      );

      await go(root, 'Bids');
      await expect(root.locator('.bid-payment-reminders')).toHaveCount(0);
      await expect(root.locator('.daily-bids')).toHaveCount(0);
      await go(root, 'Financial');
      await expect(
        root.getByRole('heading', { name: 'Bid payment transactions', exact: true }),
      ).toBeVisible();
      await expect(root.locator('.bid-payment-reminders')).toHaveCount(0);
      await root.reload();
      await expect(
        root.getByRole('heading', { name: 'Bid payment transactions', exact: true }),
      ).toBeVisible();
      await expect(root.locator('.bid-payment-reminders')).toHaveCount(0);
      assert.deepEqual(rootReminderReads, []);
      await expect(root.getByRole('button', { name: /Process payment for/ })).toHaveCount(0);
      await expect(root.getByRole('button', { name: /Reject payment for/ })).toHaveCount(0);
      await go(finance, 'Bids');
      await expect(finance.locator('.bid-payment-reminders')).toHaveCount(0);
      await go(finance, 'Financial');
      const reminders = finance.locator('.bid-payment-reminders');
      await expect(reminders).toContainText('Maya Chen');
      await expect(reminders).toContainText('Bid credits for November 20');
      await expect(reminders).toContainText(wallet);
      await expect(reminders).toContainText('125.5 USDT');
      await expect(reminders).toContainText('TRC20');
      await finance.screenshot({ path: '.tmp/financial/reminders-desktop.png', fullPage: true });
      await reminders.screenshot({
        path: '.tmp/financial/reminders-compact-desktop.png',
        animations: 'disabled',
      });
      await finance.setViewportSize({ width: 390, height: 844 });
      await expect
        .poll(() => finance.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await finance.screenshot({
        path: '.tmp/financial/reminders-mobile.png',
        fullPage: true,
        animations: 'disabled',
      });
      await reminders
        .getByRole('button', { name: 'View payment details for Maya Chen', exact: true })
        .click();
      const financeDetails = finance.getByRole('dialog', {
        name: 'Bid payment details',
        exact: true,
      });
      await expect(financeDetails).toContainText(wallet);
      await expect(financeDetails).toContainText('maya@workspace.local');
      await financeDetails.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await reminders
        .getByRole('button', { name: 'Process payment for Maya Chen', exact: true })
        .click();
      const processForm = finance.getByRole('dialog', { name: 'Process bid payment', exact: true });
      await expect(
        processForm.getByRole('button', { name: 'Process', exact: true }),
      ).toBeDisabled();
      await processForm
        .getByLabel('Transaction reference', { exact: false })
        .fill('transaction-hash-123');
      await processForm.getByRole('checkbox', { name: /I have sent 125.5 USDT/ }).check();
      await processForm.getByRole('button', { name: 'Process', exact: true }).click();
      await expect(processForm).toHaveCount(0);
      await expect(reminders).toContainText('No pending bid payments');
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::integer AS count FROM bid_payment_transactions WHERE request_id=$1',
            [requestId],
          )
        ).rows[0].count,
        1,
      );
      await finance.getByRole('link', { name: 'View transactions', exact: true }).click();
      const history = finance.getByRole('table', { name: 'Bid payment transactions', exact: true });
      await expect(history).toContainText('transaction-hash-123');
      await expect(history).toContainText('Sofia Patel');
      await expect(history).toContainText('Maya Chen');
      await expect(history).toContainText(wallet);
      await expect
        .poll(() => finance.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await finance.screenshot({ path: '.tmp/financial/history-mobile.png', fullPage: true });
      await finance.setViewportSize({ width: 1440, height: 1000 });
      await finance.reload();
      await expect(history.getByRole('row')).toHaveCount(2);
      await finance.screenshot({ path: '.tmp/financial/history-desktop.png', fullPage: true });
      await requester.reload();
      await expect
        .poll(() => desktopNotificationTitles(requester))
        .toContain('Bid payment processed');
      await expect(own).toContainText('No payment requests yet');
      await expect(own).not.toContainText('transaction-hash-123');

      // Notifications are available from every page, immediately before the avatar.
      await go(requester, 'Bids');
      await requester.evaluate(() => window.dispatchEvent(new Event('focus')));
      const requesterBell = requester.getByRole('button', {
        name: 'Notifications, 1 unread',
        exact: true,
      });
      await expect(requesterBell).toBeVisible();
      await expect(requester.locator('.topbar .notifications + .topbar-account')).toHaveCount(1);
      const bellBox = await requesterBell.boundingBox();
      const avatarBox = await requester.locator('.topbar-account').boundingBox();
      assert.ok(bellBox && avatarBox && bellBox.x + bellBox.width <= avatarBox.x);
      await requesterBell.click();
      const requesterNotifications = requester.getByRole('dialog', {
        name: 'Notifications',
        exact: true,
      });
      await expect(requesterNotifications).toContainText('Bid payment processed');
      await expect(requesterNotifications).toContainText('125.5 USDT');
      await requesterNotifications.getByRole('button', { name: /Bid payment processed/ }).click();
      await expect(requester).toHaveURL(`${origin}/financial`);
      await expect(own).toContainText('No payment requests yet');
      await expect(requester.locator('.financial-transactions table')).toContainText('Processed');
      await expect(
        requester.getByRole('button', { name: 'Notifications', exact: true }),
      ).toBeVisible();
      await requester.reload();
      await expect(
        requester.getByRole('button', { name: 'Notifications', exact: true }),
      ).toBeVisible();
      assert.ok(
        (await db.query('SELECT read_at FROM user_notifications WHERE request_id=$1', [requestId]))
          .rows[0].read_at,
      );

      const member = await login('nora@workspace.local');
      await installDesktopNotificationStub(member);
      await expect(
        member.locator('.sidebar').getByRole('link', { name: 'Assets', exact: true }),
      ).toBeVisible();
      await go(member, 'Assets');
      await expect(member.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible();
      await go(member, 'Financial');
      await member.getByRole('button', { name: 'Request bid payment', exact: true }).click();
      const memberForm = member.getByRole('dialog', { name: 'Request bid payment', exact: true });
      await memberForm.getByLabel('Payment amount', { exact: true }).fill('50');
      await memberForm.getByLabel('Payment currency', { exact: true }).selectOption('USDT');
      await memberForm.getByLabel('Wallet network *', { exact: true }).selectOption('ERC20');
      await memberForm.getByLabel('Wallet address *', { exact: true }).fill(wallet);
      await memberForm.getByLabel('Reason *', { exact: true }).fill('Job-board bid credits');
      await memberForm.getByRole('button', { name: 'Submit request', exact: true }).click();
      await expect(memberForm).toHaveCount(0);
      await finance.evaluate(() => window.dispatchEvent(new Event('focus')));
      await reminders
        .getByRole('button', { name: 'Reject payment for Nora Williams', exact: true })
        .click();
      const rejectForm = finance.getByRole('dialog', { name: 'Reject bid payment', exact: true });
      const rejectButton = rejectForm.getByRole('button', { name: 'Reject request', exact: true });
      await expect(rejectButton).toBeDisabled();
      await rejectForm.getByLabel('Rejection note *', { exact: false }).fill('   ');
      await expect(rejectButton).toBeDisabled();
      const note = 'Please correct the wallet network.\nUse TRC20 for this payment.';
      await rejectForm.getByLabel('Rejection note *', { exact: false }).fill(note);
      await rejectButton.click();
      await expect(rejectForm).toHaveCount(0);
      await expect(reminders).toContainText('No pending bid payments');
      await expect(history.getByRole('row')).toHaveCount(3);
      const rejectedRow = history.getByRole('row').filter({ hasText: 'Job-board bid credits' });
      await expect(rejectedRow).toContainText('Rejected');
      await expect(rejectedRow).toContainText(note);
      await expect(rejectedRow).toContainText('Sofia Patel');
      await expect(rejectedRow.locator('td').first()).toHaveCSS('color', 'rgb(168, 35, 26)');
      await finance.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await expect(rejectedRow.locator('td').first()).toHaveCSS('color', 'rgb(255, 179, 169)');
      await finance.evaluate(() => document.documentElement.removeAttribute('data-theme'));
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => desktopNotificationTitles(member)).toContain('Bid payment denied');
      const memberOwn = member.getByRole('region', {
        name: 'My payment requests',
        exact: true,
      });
      await expect(memberOwn).not.toContainText('Job-board bid credits');
      const memberHistory = member.getByRole('table', { name: 'My payment history', exact: true });
      await expect(memberHistory).toContainText('Rejected');
      await expect(memberHistory).toContainText(note);
      await expect(memberHistory).toContainText('Sofia Patel');
      await expect(memberHistory).not.toContainText('transaction-hash-123');
      await member.setViewportSize({ width: 390, height: 844 });
      await member.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
      const memberNotifications = member.getByRole('dialog', {
        name: 'Notifications',
        exact: true,
      });
      await expect(memberNotifications).toContainText('Bid payment denied');
      await expect(memberNotifications).toContainText(note);
      await expect(memberNotifications).not.toContainText('Bid payment processed');
      await expect
        .poll(() => member.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await member.screenshot({
        path: '.tmp/financial/denial-notification-mobile.png',
        fullPage: true,
        animations: 'disabled',
      });
      await memberNotifications
        .getByRole('button', { name: 'Mark all as read', exact: true })
        .click();
      await expect(memberNotifications).toContainText('0 unread');
      await member.keyboard.press('Escape');
      await expect(memberNotifications).toHaveCount(0);
      await expect(
        member.getByRole('button', { name: 'Notifications', exact: true }),
      ).toBeFocused();
      await member.reload();
      await expect(memberOwn).not.toContainText('Job-board bid credits');
      await expect(memberHistory).toContainText(note);
      await expect(
        member.getByRole('button', { name: 'Notifications', exact: true }),
      ).toBeVisible();
      await expect(
        finance.getByRole('button', { name: 'Notifications', exact: true }),
      ).toBeVisible();

      await go(root, 'Financial');
      await root.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(
        root.getByRole('table', { name: 'Bid payment transactions', exact: true }),
      ).toContainText('transaction-hash-123');
      await db.query("UPDATE users SET name='Renamed requester' WHERE id=$1", [ids.adminA]);
      await root.reload();
      await expect(
        root.getByRole('table', { name: 'Bid payment transactions', exact: true }),
      ).toContainText('Maya Chen');
      await go(root, 'Members');
      await root.getByRole('button', { name: 'Edit Eli Bennett', exact: true }).click();
      const replacementEditor = root.getByRole('dialog', { name: 'Edit team member', exact: true });
      await replacementEditor.getByLabel('Finance manager', { exact: true }).check();
      await expect(replacementEditor).toContainText('Saving will replace Sofia Patel');
      await replacementEditor.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(replacementEditor).toHaveCount(0);
      assert.equal(
        (await db.query('SELECT member_id FROM financial_settings')).rows[0].member_id,
        ids.userA2,
      );
      await finance.reload();
      await expect.poll(() => new URL(finance.url()).pathname).toBe('/financial');
      await expect(
        finance.locator('.sidebar').getByRole('link', { name: 'Financial', exact: true }),
      ).toBeVisible();
      await expect(
        finance.getByRole('region', { name: 'My payment requests', exact: true }),
      ).toContainText('No payment requests yet');
      await expect(
        finance.getByRole('heading', { name: 'Bid payment transactions', exact: true }),
      ).toHaveCount(0);
      await expect(finance.locator('.main-content')).not.toContainText('transaction-hash-123');
      assert.equal(
        (await finance.request.get(`${origin}/api/financial/bid-payment-transactions`)).status(),
        200,
      );
      // Exercise job decisions through the real UI and the same notification inbox.
      const payDate = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
      const jobId = (
        await db.query(
          `INSERT INTO jobs(company,role,owner_id,pay_frequency,pay_anchor,start_date)
           VALUES('Notification test job','Engineer',$1,'WEEKLY',$2,$2) RETURNING id`,
          [ids.userA, payDate],
        )
      ).rows[0].id;
      await go(root, 'Jobs');
      const jobReminder = root
        .locator('.payday-alert-item')
        .filter({ hasText: 'Notification test job' })
        .filter({ has: root.locator(`time[datetime="${payDate}"]`) });
      await jobReminder.getByRole('button', { name: /^Reject payment for/ }).click();
      const jobRejection = root.getByRole('dialog', { name: 'Reject job payment', exact: true });
      const rejectJob = jobRejection.getByRole('button', { name: 'Reject payment', exact: true });
      await expect(rejectJob).toBeDisabled();
      await jobRejection.getByLabel('Rejection comment *').fill('   ');
      await expect(rejectJob).toBeDisabled();
      await jobRejection.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(
        (
          await db.query('SELECT jsonb_array_length(payments) AS count FROM jobs WHERE id=$1', [
            jobId,
          ])
        ).rows[0].count,
        0,
      );
      await jobReminder.getByRole('button', { name: /^Reject payment for/ }).click();
      const jobComment =
        'The bank account number is incomplete.\nPlease send the corrected payment details.';
      await jobRejection.getByLabel('Rejection comment *').fill(jobComment);
      await jobRejection.screenshot({ path: '.tmp/financial/job-payment-rejection.png' });
      await rejectJob.click();
      await expect(jobRejection).toHaveCount(0);
      assert.equal(
        (
          await db.query(
            "SELECT payments->0->>'rejectionComment' AS comment FROM jobs WHERE id=$1",
            [jobId],
          )
        ).rows[0].comment,
        jobComment,
      );
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => desktopNotificationTitles(member)).toContain('Job payment rejected');
      await member.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
      const jobRejectedNotification = memberNotifications
        .locator('.notification-item')
        .filter({ hasText: 'Job payment rejected' });
      await expect(jobRejectedNotification).toContainText(jobComment);
      await expect(jobRejectedNotification).toContainText('Notification test job');
      await expect(jobRejectedNotification).toContainText(payDate);
      await member.screenshot({
        path: '.tmp/financial/job-rejection-notification-mobile.png',
        fullPage: true,
      });
      await jobRejectedNotification.click();
      await expect(member).toHaveURL(`${origin}/jobs`);
      await expect(
        member
          .locator('.payday-alert-item')
          .filter({ hasText: 'Notification test job' })
          .filter({ has: member.locator(`time[datetime="${payDate}"]`) }),
      ).toContainText('Payment rejected');
      await expect(member.getByRole('button', { name: /^Confirm payment for/ })).toHaveCount(0);

      await jobReminder.getByRole('button', { name: /^Confirm payment for/ }).click();
      await expect(root.locator('.confirmed-payments')).toContainText('Notification test job');
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => desktopNotificationTitles(member)).toContain('Job payment confirmed');
      await member.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
      const jobConfirmedNotification = memberNotifications
        .locator('.notification-item')
        .filter({ hasText: 'Job payment confirmed' });
      await expect(jobConfirmedNotification).toContainText('Notification test job');
      await expect(jobConfirmedNotification).toContainText(payDate);
      await expect(jobRejectedNotification).toContainText(jobComment);
      await jobConfirmedNotification.click();
      await expect(member).toHaveURL(`${origin}/jobs`);

      await root
        .locator('.confirmed-payments')
        .getByRole('button', { name: /^Mark payment for Notification test job/ })
        .click();
      await expect(rejectJob).toBeDisabled();
      const correctionComment = 'The bank reversed this transfer. Please verify the account.';
      await jobRejection.getByLabel('Rejection comment *').fill(correctionComment);
      await rejectJob.click();
      await expect(jobRejection).toHaveCount(0);
      await member.reload();
      await member.getByRole('button', { name: 'Notifications, 1 unread', exact: true }).click();
      await expect(memberNotifications).toContainText(correctionComment);
      await expect(memberNotifications).toContainText(jobComment);
      await expect(
        memberNotifications.locator('.notification-item').filter({ hasText: 'Job payment' }),
      ).toHaveCount(3);
      await expect
        .poll(() => member.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::integer AS count FROM user_notifications WHERE job_id=$1',
            [jobId],
          )
        ).rows[0].count,
        3,
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(rootReminderReads, []);
    } finally {
      await browser?.close();
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await db?.end();
      await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await control.end();
    }
  },
);
