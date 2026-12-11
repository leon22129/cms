import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import { buildProfileAnalytics } from '../shared/profile-analytics';

test(
  'background updates keep the current view mounted across workspace pages',
  {
    skip: !existsSync('dist/client/index.html'),
    timeout: 60_000,
  },
  async () => {
    const app = express();
    const options = {
      admins: [],
      users: [],
      profiles: [],
      candidates: [],
      brokers: [],
      interviewSteps: [],
    };
    let updated = false;
    app.get('/api/auth/session', (_req, res) =>
      res.json({
        user: { id: 'root', role: 'SUPER_ADMIN', name: 'Viewer', timeZone: 'UTC' },
        csrfToken: 'test',
      }),
    );
    app.get('/api/options', (_req, res) => res.json(options));
    app.get('/api/notifications', (_req, res) => res.json({ items: [], unreadCount: 0 }));
    app.get('/api/assets/options', (_req, res) =>
      res.json({ jobs: [], members: [], candidates: [] }),
    );
    app.get(['/api/assets', '/api/candidates'], (_req, res) => res.json([]));
    app.get('/api/interviews', (_req, res) =>
      res.json(
        updated
          ? [
              {
                id: 'meeting',
                name: 'New appointment',
                startsAt: '2026-11-25T13:00:00Z',
                scheduledDate: '2026-11-25',
                durationMinutes: 60,
                ownerId: 'member',
                ownerName: 'Member',
                adminId: 'admin',
                adminName: 'Admin',
                status: 'SCHEDULED',
              },
            ]
          : [],
      ),
    );
    app.get('/api/profile-analytics', (req, res) =>
      res.json(
        buildProfileAnalytics(
          [
            {
              id: 'p',
              name: 'Profile',
              ownerId: 'member',
              ownerName: 'Member',
              adminId: 'admin',
              adminName: 'Admin',
              usesBidder: false,
            },
          ],
          [{ profileId: 'p', date: String(req.query.from), bids: updated ? 7 : 2, interviews: 0 }],
          String(req.query.from),
          String(req.query.to),
          'day',
        ),
      ),
    );
    app.get('/api/financial/bid-payment-transactions', (_req, res) =>
      res.json([
        {
          allocationId: 'payment',
          memberName: 'Member',
          reason: updated ? 'Updated reason' : 'Original reason',
          amount: '10',
          currency: 'USD',
          status: 'PROCESSED',
          allocations: [],
        },
      ]),
    );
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
      browser = await chromium.launch({ executablePath });
      const page = await browser.newPage();
      await page.clock.install({ time: new Date('2026-11-25T18:00:00Z') });
      await page.goto(`${origin}/candidates`);
      for (const [name, endpoint, selector] of [
        ['Candidates', '/candidates', 'text=Every connection starts somewhere'],
        ['Calendar', '/interviews', '.week-scroll'],
        ['Assets', '/assets', 'text=No brokers yet'],
        ['Bids', '/profile-analytics', '.bid-chart-member'],
        ['Financial', '/financial/bid-payment-transactions', '.financial-table'],
      ]) {
        updated = false;
        await page.locator('.sidebar').getByRole('link', { name, exact: true }).click();
        const content = page.locator(selector);
        await expect(content).toBeVisible();
        const original = await content.elementHandle();
        const scroll =
          name === 'Calendar' ? await content.evaluate((el) => (el.scrollTop = 250)) : 0;
        // Let the shared interview cache expire before simulating a save.
        await page.clock.fastForward(16_000);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const url = new RegExp(`/api${endpoint}(?:\\?|$)`);
        await page.route(
          url,
          async (route) => {
            await gate;
            await route.continue();
          },
          { times: 1 },
        );
        const pending = page.waitForRequest(url);
        const finished = page.waitForResponse(url);
        updated = true;
        if (name === 'Financial') await page.clock.fastForward(30_000);
        else await page.evaluate(() => window.dispatchEvent(new Event('workspace:refresh')));
        await pending;
        try {
          await expect(content).toBeVisible({ timeout: 1000 });
          await expect(page.locator('main .loading')).toHaveCount(0);
        } finally {
          release();
        }
        await (await finished).finished();
        if (name === 'Financial') await expect(content).toContainText('Updated reason');
        if (name === 'Bids')
          await expect(content.locator('.bid-chart-bar-total').first()).toHaveText('7');
        if (name === 'Calendar') {
          await expect(content.getByRole('button', { name: /New appointment/ })).toHaveCount(1);
          assert.equal(await content.evaluate((el) => el.scrollTop), scroll);
        }
        assert.ok(
          await original!.evaluate((el) => el.isConnected),
          `${name} replaced the open view`,
        );
      }
    } finally {
      await browser?.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);
