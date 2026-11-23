import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser } from '@playwright/test';
import type { Job, User } from '../shared/types';

test(
  'job company details and broker addresses can be added, edited, retained and exported',
  { skip: !existsSync('dist/client/index.html'), timeout: 60_000 },
  async () => {
    const user: User = {
      id: 'member',
      name: 'Job owner',
      email: 'member@example.test',
      avatar: '',
      role: 'USER',
      isDefaultSuperAdmin: false,
      accountStatus: 'ACTIVE',
      adminId: 'admin',
      timeZone: 'America/New_York',
      theme: 'light',
      calendarColor: 0,
    };
    let viewer = user;
    let brokers = [
      { id: 'broker-j', name: 'J', location: '' },
      { id: 'broker-k', name: 'K', location: 'Chicago, IL' },
      { id: 'broker-z', name: 'Z', location: 'Seattle, WA' },
    ];
    const original: Job = {
      id: 'job',
      company: 'Example Company',
      companyDomain: '',
      headquartersAddress: '',
      photo: '',
      role: 'Engineer',
      profileName: '',
      profileId: null,
      employmentType: null,
      candidateId: null,
      candidateName: null,
      ownerId: user.id,
      ownerName: user.name,
      adminId: 'admin',
      adminName: 'Team admin',
      status: 'ACTIVE',
      backgroundCheck: 'PENDING',
      laptopStatus: 'NOT_REQUESTED',
      laptopBrokerId: null,
      laptopAddress: '123 Existing Street',
      bankName: '',
      payFrequency: 'MONTHLY',
      payDay1: 1,
      payDay2: null,
      payAnchor: null,
      startDate: '2026-11-23',
      paymentTrackingStartDate: '2026-11-23',
      nextPayDate: '2026-12-01',
      payments: [],
      note: '',
    };
    const jobs: Job[] = [{ ...original }];
    const saved: {
      companyDomain: string;
      headquartersAddress: string;
      laptopBrokerId: string | null;
      laptopAddress: string;
    }[] = [];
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
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-11-23T15:00:00Z') });
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        let body: unknown;
        if (url.pathname === '/api/auth/session') body = { user: viewer, csrfToken: 'test-token' };
        else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
        else if (url.pathname === '/api/options')
          body = {
            admins: [
              { id: 'admin', name: 'Team admin', role: 'ADMIN' },
              ...(viewer.role === 'SUPER_ADMIN'
                ? [{ id: 'other-admin', name: 'Other team', role: 'ADMIN' }]
                : []),
            ],
            users: [user],
            profiles: [],
            candidates: [],
            interviewSteps: [],
            brokers,
          };
        else if (url.pathname.startsWith('/api/jobs')) {
          if (route.request().method() === 'GET')
            body = jobs.map((job) => {
              const broker = brokers.find((item) => item.id === job.laptopBrokerId);
              return broker
                ? {
                    ...job,
                    laptopAddress: `${broker.name} - ${broker.location || 'Location not added'}`,
                  }
                : job;
            });
          else {
            const input = route.request().postDataJSON();
            saved.push({
              companyDomain: input.companyDomain,
              headquartersAddress: input.headquartersAddress,
              laptopBrokerId: input.laptopBrokerId,
              laptopAddress: input.laptopAddress,
            });
            const data = {
              ...input,
              companyDomain: input.companyDomain.trim(),
              headquartersAddress: input.headquartersAddress.trim(),
            };
            if (route.request().method() === 'POST') {
              jobs.push({ ...original, ...data, id: 'new-job' });
              body = { id: 'new-job' };
            } else {
              assert.equal(url.pathname, '/api/jobs/job');
              Object.assign(jobs[0], data);
              body = { id: 'job' };
            }
          }
        } else throw new Error(`Unexpected request: ${url.pathname}`);
        await route.fulfill({ json: body });
      });
      await page.goto(`http://127.0.0.1:${address.port}/jobs`);
      await expect(
        page.getByRole('columnheader', { name: 'Company domain', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('columnheader', { name: 'Headquarters address', exact: true }),
      ).toBeVisible();
      const row = page.locator('.jobs-table tbody tr').filter({ hasText: 'Example Company' });
      await expect(row.locator('.job-company-domain')).toHaveText('Not added');
      await expect(row.locator('.job-headquarters-address')).toHaveText('Not added');
      await page.getByRole('button', { name: 'Edit Example Company job', exact: true }).click();
      let dialog = page.getByRole('dialog', { name: 'Job details', exact: true });
      await expect(dialog.getByLabel('Company domain', { exact: true })).toHaveValue('');
      await expect(dialog.getByLabel('Headquarters address', { exact: true })).toHaveValue('');
      const addressPicker = dialog.getByRole('combobox', {
        name: 'Current laptop address',
        exact: true,
      });
      await expect(addressPicker).toHaveValue('legacy-address');
      await expect(addressPicker.locator('option')).toHaveText([
        'Select a broker',
        'Current: 123 Existing Street',
        'J - Location not added',
        'K - Chicago, IL',
        'Z - Seattle, WA',
      ]);
      const headquarters = '123 Main Street, Suite 400\nBoston, MA 02110, USA';
      await dialog.getByLabel('Company domain', { exact: true }).fill('example.com');
      await dialog.getByLabel('Headquarters address', { exact: true }).fill(headquarters);
      await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(row.locator('.job-company-domain')).toHaveText('example.com');
      await expect(row.locator('.job-headquarters-address')).toHaveText(headquarters);
      await expect(row.locator('.address-preview')).toHaveText('123 Existing Street');
      await page.reload();
      await expect(row.locator('.job-company-domain')).toHaveText('example.com');
      const search = page.getByPlaceholder('Search jobs, profiles, domains, addresses…');
      for (const term of ['example.com', 'Boston']) {
        await search.fill(term);
        await expect(row).toBeVisible();
      }
      await search.fill('Unknown address');
      await expect(page.getByText('No matching jobs', { exact: true })).toBeVisible();
      await search.fill('');
      const downloaded = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      const csv = await readFile((await (await downloaded).path())!, 'utf8');
      assert.ok(csv.includes('Company domain') && csv.includes('Headquarters address'));
      assert.ok(csv.includes('example.com') && csv.includes(headquarters));
      await page.getByRole('button', { name: 'Edit Example Company job', exact: true }).click();
      dialog = page.getByRole('dialog', { name: 'Job details', exact: true });
      await expect(dialog.getByLabel('Company domain', { exact: true })).toHaveValue('example.com');
      await expect(dialog.getByLabel('Headquarters address', { exact: true })).toHaveValue(
        headquarters,
      );
      await dialog.getByLabel('Company domain', { exact: true }).fill('');
      await dialog.getByLabel('Headquarters address', { exact: true }).fill('');
      await dialog
        .getByRole('combobox', { name: 'Current laptop address', exact: true })
        .selectOption({ label: 'K - Chicago, IL' });
      await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(row.locator('.job-company-domain')).toHaveText('Not added');
      await expect(row.locator('.job-headquarters-address')).toHaveText('Not added');
      await expect(row.locator('.address-preview')).toHaveText('K - Chicago, IL');
      await page.reload();
      await expect(row.locator('.address-preview')).toHaveText('K - Chicago, IL');
      await page.getByRole('button', { name: 'Edit Example Company job', exact: true }).click();
      await expect(
        page.getByRole('combobox', { name: 'Current laptop address', exact: true }),
      ).toHaveValue('broker-k');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByRole('button', { name: 'Add job', exact: true }).click();
      const create = page.getByRole('dialog', { name: 'Add job', exact: true });
      await create.getByLabel('Company *', { exact: true }).fill('New Company');
      await create.getByLabel('Role *', { exact: true }).fill('Engineer');
      await create.getByLabel('Company domain', { exact: true }).fill('new.example.com');
      await create.getByLabel('Headquarters address', { exact: true }).fill('456 Market Street');
      await create
        .getByRole('combobox', { name: 'Current laptop address', exact: true })
        .selectOption({ label: 'J - Location not added' });
      await create.getByRole('button', { name: 'Add job', exact: true }).click();
      await expect(create).toHaveCount(0);
      await expect(
        page.locator('.jobs-table tbody tr').filter({ hasText: 'New Company' }),
      ).toContainText('new.example.com');
      assert.deepEqual(saved, [
        {
          companyDomain: 'example.com',
          headquartersAddress: headquarters,
          laptopBrokerId: null,
          laptopAddress: '123 Existing Street',
        },
        {
          companyDomain: '',
          headquartersAddress: '',
          laptopBrokerId: 'broker-k',
          laptopAddress: 'K - Chicago, IL',
        },
        {
          companyDomain: 'new.example.com',
          headquartersAddress: '456 Market Street',
          laptopBrokerId: 'broker-j',
          laptopAddress: 'J - Location not added',
        },
      ]);
      // A changed broker label must keep the same selection when reopening and saving.
      brokers[1].location = 'Boston, MA';
      await page.reload();
      await expect(row.locator('.address-preview')).toHaveText('K - Boston, MA');
      await page.getByRole('button', { name: 'Edit Example Company job', exact: true }).click();
      await expect(
        page.getByRole('combobox', { name: 'Current laptop address', exact: true }),
      ).toHaveValue('broker-k');
      await expect(
        page
          .getByRole('combobox', { name: 'Current laptop address', exact: true })
          .locator('option:checked'),
      ).toHaveText('K - Boston, MA');
      await page.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(row.locator('.address-preview')).toHaveText('K - Boston, MA');
      assert.equal(saved.at(-1)?.laptopBrokerId, 'broker-k');
      // Shared brokers remain available when the job owner changes teams.
      viewer = { ...user, id: 'root', role: 'SUPER_ADMIN', adminId: null };
      await page.reload();
      await page.getByRole('button', { name: 'Add job', exact: true }).click();
      await create.getByLabel('Owner', { exact: true }).selectOption('member');
      const newAddress = create.getByRole('combobox', {
        name: 'Current laptop address',
        exact: true,
      });
      await expect(newAddress.locator('option')).toHaveText([
        'Select a broker',
        'J - Location not added',
        'K - Boston, MA',
        'Z - Seattle, WA',
      ]);
      await newAddress.selectOption('broker-k');
      await create.getByLabel('Owner', { exact: true }).selectOption('other-admin');
      await expect(newAddress).toHaveValue('broker-k');
      await expect(newAddress.locator('option')).toHaveText([
        'Select a broker',
        'J - Location not added',
        'K - Boston, MA',
        'Z - Seattle, WA',
      ]);
      await create.getByRole('button', { name: 'Cancel', exact: true }).click();
      // Removing a broker must not erase a job's saved address during unrelated edits.
      brokers = [];
      for (const job of jobs) job.laptopBrokerId = null;
      await page.reload();
      await page.getByRole('button', { name: 'Edit Example Company job', exact: true }).click();
      await expect(
        page.getByRole('combobox', { name: 'Current laptop address', exact: true }),
      ).toHaveValue('legacy-address');
      await expect(page.getByText('No brokers available.', { exact: true })).toBeVisible();
      await page
        .getByRole('combobox', { name: 'Current laptop address', exact: true })
        .selectOption('');
      await page.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(row.locator('.address-preview')).toHaveText('No address added');
      assert.equal(saved.at(-1)?.laptopAddress, '');
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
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
