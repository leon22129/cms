import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import express from 'express';
import { chromium, expect, type Browser, type Locator } from '@playwright/test';
import type { AssetBroker, AssetOptions } from '../shared/assets';
import type { User } from '../shared/types';

const unassigned = {
  note: '',
  memberId: null,
  memberName: null,
  memberAvatar: null,
  candidateId: null,
  candidateName: null,
  candidatePhoto: null,
};

const photos: Record<string, string> = Object.fromEntries(
  [
    ['alex', '#507da7'],
    ['sam', '#9265ad'],
    ['acme', '#4b7857'],
  ].map(([id, color]) => [
    id,
    `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${color}"/><text x="16" y="22" text-anchor="middle" fill="white" font-size="20">${id[0].toUpperCase()}</text></svg>`).toString('base64')}`,
  ]),
);

async function expectPhoto(identity: Locator, name: string, photo: string) {
  const image = identity.getByRole('img', { name, exact: true });
  await expect(image).toHaveAttribute('src', photo);
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
}

async function expectAssignee(
  card: Locator,
  name: string,
  kind: 'Member' | 'Candidate',
  photo?: string,
) {
  const identity = card.locator('.asset-assignee');
  await expect(identity.locator('strong')).toHaveText(name);
  await expect(identity.locator('.asset-kind-badge')).toHaveText(kind);
  if (photo) await expectPhoto(identity, name, photo);
  else {
    await expect(identity.locator('img')).toHaveCount(0);
    await expect(identity.locator('.avatar')).not.toBeEmpty();
  }
}

async function expectConnections(tile: Locator, pairs: { personal: string; company: string }[]) {
  await expect(tile.locator('.asset-connector')).toHaveCount(pairs.length);
  await expect
    .poll(() =>
      tile.evaluate((element, expected) => {
        const cards = Array.from(element.querySelectorAll<HTMLElement>('.asset-laptop'));
        const rectangles = cards.map((card) => card.getBoundingClientRect());
        const failures: string[] = [];
        for (const pair of expected) {
          const personal = cards
            .find((card) => card.dataset.personalId === pair.personal)
            ?.getBoundingClientRect();
          const company = cards
            .find((card) => card.dataset.companyId === pair.company)
            ?.getBoundingClientRect();
          const group = Array.from(element.querySelectorAll<SVGGElement>('.asset-connector')).find(
            (line) =>
              line.dataset.personalLaptop === pair.personal &&
              line.dataset.companyLaptop === pair.company,
          );
          const path = group?.querySelector<SVGPathElement>('.asset-connector-path');
          const matrix = path?.getScreenCTM();
          if (!personal || !company || !path || !matrix) {
            failures.push(`Missing connector for ${pair.company}`);
            continue;
          }
          const length = path.getTotalLength();
          const start = path.getPointAtLength(0).matrixTransform(matrix);
          const end = path.getPointAtLength(length).matrixTransform(matrix);
          const sourceX = company.left > personal.right ? personal.right : personal.left;
          const errors = [
            start.x - sourceX,
            start.y - (personal.top + personal.height / 2),
            end.x - company.left,
            end.y - (company.top + company.height / 2),
          ];
          if (errors.some((error) => Math.abs(error) > 1.5))
            failures.push(`Detached connector for ${pair.company}: ${errors}`);
          const style = getComputedStyle(path);
          if (style.stroke === 'none' || parseFloat(style.strokeWidth) < 2)
            failures.push(`Invisible connector for ${pair.company}`);
          for (let i = 1; i < 20; i++) {
            const point = path.getPointAtLength((length * i) / 20).matrixTransform(matrix);
            if (
              rectangles.some(
                (rect) =>
                  point.x > rect.left + 1 &&
                  point.x < rect.right - 1 &&
                  point.y > rect.top + 1 &&
                  point.y < rect.bottom - 1,
              )
            ) {
              failures.push(`Connector crosses laptop details for ${pair.company}`);
              break;
            }
          }
        }
        return failures;
      }, pairs),
    )
    .toEqual([]);
}

async function expectOwnersBelowUser(card: Locator, owners: string[]) {
  await expect(card.locator('.asset-assignee > .asset-job-owner')).toHaveText(owners);
  await expect(
    card.locator('.asset-connections .asset-job-owner, .asset-company .asset-job-owner'),
  ).toHaveCount(0);
  assert.ok(
    await card.locator('.asset-assignee').evaluate((element) => {
      const person = element
        .querySelector('.asset-identity, .asset-disconnected')!
        .getBoundingClientRect();
      return [...element.querySelectorAll('.asset-job-owner')].every(
        (owner) => owner.getBoundingClientRect().top >= person.bottom,
      );
    }),
    'The owner must appear below the actual user.',
  );
}

test(
  'shared asset tiles support assignments and connections, responsive layouts, and admin-only access',
  { skip: !existsSync('dist/client/index.html'), timeout: 90_000 },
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
      const options: AssetOptions = {
        members: [
          { id: 'alex', name: 'Alex Morgan', adminId: 'miracle' },
          { id: 'blair', name: 'Blair Chen', adminId: 'incredible' },
        ],
        candidates: [
          { id: 'sam', name: 'Sam Taylor', ownerName: 'Miracle', adminId: 'miracle' },
          { id: 'river', name: 'River Stone', ownerName: 'Blair Chen', adminId: 'incredible' },
        ],
        jobs: [
          {
            id: 'acme',
            company: 'Acme Systems',
            role: 'Software Engineer',
            ownerName: 'Alex Morgan',
            ownerRole: 'USER',
            profileName: 'Sam Taylor',
            adminId: 'miracle',
            status: 'ACTIVE',
          },
          {
            id: 'beacon',
            company: 'Beacon Labs',
            role: 'Data Engineer',
            ownerName: 'Incredible',
            ownerRole: 'ADMIN',
            profileName: 'River Stone',
            adminId: 'incredible',
            status: 'ACTIVE',
          },
        ],
      };
      let brokers: AssetBroker[] = [
        {
          id: 'west',
          name: 'West Coast Broker',
          location: 'Seattle, United States',
          personalLaptops: [
            {
              id: 'west-personal',
              jobOwnerName: null,
              jobOwnerRole: null,
              brokerId: 'west',
              name: 'MacBook Pro 14',
              note: '',
              memberId: 'blair',
              memberName: 'Blair Chen',
              memberAvatar: null,
              candidateId: null,
              candidateName: null,
              candidatePhoto: null,
              jobId: null,
              jobCompany: null,
              jobRole: null,
              jobPhoto: null,
            },
            {
              id: 'west-personal-2',
              jobOwnerName: null,
              jobOwnerRole: null,
              brokerId: 'west',
              name: 'Surface Laptop',
              note: '',
              memberId: null,
              memberName: null,
              memberAvatar: null,
              candidateId: 'river',
              candidateName: 'River Stone',
              candidatePhoto: null,
              jobId: null,
              jobCompany: null,
              jobRole: null,
              jobPhoto: null,
            },
            {
              id: 'west-direct',
              jobOwnerName: 'Incredible',
              jobOwnerRole: 'ADMIN',
              brokerId: 'west',
              name: 'Acer Swift',
              note: '',
              memberId: 'blair',
              memberName: 'Blair Chen',
              memberAvatar: null,
              candidateId: null,
              candidateName: null,
              candidatePhoto: null,
              jobId: 'beacon',
              jobCompany: 'Beacon Labs',
              jobRole: 'Data Engineer',
              jobPhoto: null,
            },
          ],
          companyLaptops: [
            {
              id: 'west-company',
              ...unassigned,
              setupDate: '2026-11-01',
              confirmedPayDates: [],
              jobOwnerName: 'Incredible',
              jobOwnerRole: 'ADMIN',
              jobPhoto: null,
              brokerId: 'west',
              name: 'Dell Latitude 7450',
              jobId: 'beacon',
              company: 'Beacon Labs',
              role: 'Data Engineer',
              personalLaptopId: 'west-personal',
            },
            {
              id: 'west-company-2',
              ...unassigned,
              setupDate: null,
              confirmedPayDates: [],
              jobOwnerName: 'Incredible',
              jobOwnerRole: 'ADMIN',
              jobPhoto: null,
              brokerId: 'west',
              name: 'ThinkPad X1',
              jobId: 'beacon',
              company: 'Beacon Labs',
              role: 'Data Engineer',
              personalLaptopId: 'west-personal',
            },
            {
              id: 'west-company-3',
              ...unassigned,
              setupDate: null,
              confirmedPayDates: [],
              jobOwnerName: 'Incredible',
              jobOwnerRole: 'ADMIN',
              jobPhoto: null,
              brokerId: 'west',
              name: 'HP EliteBook',
              jobId: 'beacon',
              company: 'Beacon Labs',
              role: 'Data Engineer',
              personalLaptopId: 'west-personal-2',
            },
            {
              id: 'west-company-spare',
              ...unassigned,
              setupDate: null,
              confirmedPayDates: [],
              jobOwnerName: 'Incredible',
              jobOwnerRole: 'ADMIN',
              jobPhoto: null,
              brokerId: 'west',
              name: 'Spare MacBook Air',
              jobId: 'beacon',
              company: 'Beacon Labs',
              role: 'Data Engineer',
              personalLaptopId: null,
            },
          ],
        },
      ];
      let nextId = 0;
      const errors: string[] = [];
      for (const role of ['SUPER_ADMIN', 'ADMIN', 'USER'] as const) {
        const user: User = {
          id: role === 'ADMIN' ? 'miracle' : role === 'USER' ? 'alex' : 'root',
          name: role === 'ADMIN' ? 'Miracle' : role === 'USER' ? 'Alex Morgan' : 'Root',
          email: 'test@example.test',
          role,
          isDefaultSuperAdmin: role === 'SUPER_ADMIN',
          accountStatus: 'ACTIVE',
          avatar: '',
          adminId: role === 'USER' ? 'miracle' : null,
          timeZone: 'UTC',
          theme: 'light',
          calendarColor: 0,
        };
        const page = await browser.newPage({
          viewport: { width: 1440, height: 1000 },
          hasTouch: true,
        });
        page.on('pageerror', (error) => errors.push(error.message));
        const requestedAssets: string[] = [];
        await page.route('**/api/**', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          const method = request.method();
          let body: unknown;
          let status = 200;
          if (url.pathname.startsWith('/api/assets')) requestedAssets.push(url.pathname);
          if (url.pathname === '/api/auth/session') body = { user, csrfToken: 'test-token' };
          else if (url.pathname === '/api/notifications') body = { items: [], unreadCount: 0 };
          else if (url.pathname === '/api/options')
            body = { admins: [], users: [], candidates: [], profiles: [], interviewSteps: [] };
          else if (url.pathname === '/api/dashboard') body = null;
          else if (url.pathname === '/api/assets/options') body = options;
          else if (url.pathname === '/api/assets' && method === 'GET') {
            body = [...brokers].sort((a, b) => a.name.localeCompare(b.name));
          } else if (url.pathname === '/api/assets/brokers' && method === 'POST') {
            const data = request.postDataJSON();
            assert.equal(Object.hasOwn(data, 'adminId'), false);
            const broker: AssetBroker = {
              ...data,
              id: `broker-${++nextId}`,
              personalLaptops: [],
              companyLaptops: [],
            };
            brokers.push(broker);
            body = { id: broker.id };
            status = 201;
          } else if (url.pathname.startsWith('/api/assets/brokers/')) {
            const [, , , , brokerId, resource, id] = url.pathname.split('/');
            const broker = brokers.find((item) => item.id === brokerId)!;
            assert.ok(broker);
            const data = method === 'DELETE' ? {} : request.postDataJSON();
            if (!resource) {
              if (method === 'DELETE') brokers = brokers.filter((item) => item.id !== brokerId);
              else Object.assign(broker, data);
              body = { id: broker.id };
            } else if (resource === 'personal-laptops') {
              const laptopId = id || `personal-${++nextId}`;
              const job = options.jobs.find((item) => item.id === data.jobId);
              const updated = {
                ...data,
                id: laptopId,
                brokerId,
                memberName: options.members.find((item) => item.id === data.memberId)?.name || null,
                memberAvatar: photos[data.memberId] || null,
                candidateName:
                  options.candidates.find((item) => item.id === data.candidateId)?.name || null,
                candidatePhoto: photos[data.candidateId] || null,
                jobId: data.jobId || null,
                jobCompany: job?.company || null,
                jobRole: job?.role || null,
                jobOwnerName: job?.ownerName || null,
                jobOwnerRole: job?.ownerRole || null,
                jobPhoto: photos[data.jobId] || null,
              };
              if (method === 'DELETE')
                broker.personalLaptops = broker.personalLaptops.filter((item) => item.id !== id);
              else if (id)
                Object.assign(
                  broker.personalLaptops.find((item) => item.id === id)!,
                  updated,
                );
              else broker.personalLaptops.push(updated);
              body = { id: laptopId };
            } else if (resource === 'company-laptops') {
              const laptopId = id || `company-${++nextId}`;
              const job = options.jobs.find((item) => item.id === data.jobId);
              const updated = {
                ...data,
                memberName: options.members.find((item) => item.id === data.memberId)?.name || null,
                memberAvatar: photos[data.memberId] || null,
                candidateName:
                  options.candidates.find((item) => item.id === data.candidateId)?.name || null,
                candidatePhoto: photos[data.candidateId] || null,
                id: laptopId,
                brokerId,
                company: job?.company || 'No job assigned',
                role: job?.role || '',
                jobOwnerName: job?.ownerName || null,
                jobOwnerRole: job?.ownerRole || null,
                jobPhoto: photos[data.jobId] || null,
              };
              if (method === 'DELETE')
                broker.companyLaptops = broker.companyLaptops.filter((item) => item.id !== id);
              else if (id)
                Object.assign(
                  broker.companyLaptops.find((item) => item.id === id)!,
                  updated,
                );
              else broker.companyLaptops.push(updated);
              body = { id: laptopId };
            } else throw new Error(`Unexpected asset resource: ${resource}`);
          } else throw new Error(`Unexpected request: ${method} ${url.pathname}`);
          await route.fulfill({ status, json: body });
        });
        await page.goto(`${origin}/assets`);
        if (role === 'USER') {
          await expect(page).toHaveURL(`${origin}/`);
          await expect(page.getByRole('link', { name: 'Assets', exact: true })).toHaveCount(0);
          await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toHaveCount(0);
          assert.deepEqual(requestedAssets, []);
          await page.close();
          continue;
        }
        await expect(page.getByRole('link', { name: 'Assets', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible();
        await expect(page).toHaveURL(`${origin}/assets`);
        await expect(page.locator('.breadcrumbs strong')).toHaveText('Assets');
        const dialog = page.getByRole('dialog');
        await page.getByRole('button', { name: 'Add broker', exact: true }).click();
        await dialog
          .getByLabel('Broker name *', { exact: true })
          .fill(role === 'ADMIN' ? 'Admin Broker' : 'East Coast Broker');
        await dialog.getByLabel('Location', { exact: true }).fill('New York, United States');
        await expect(dialog.getByLabel('Team', { exact: true })).toHaveCount(0);
        await expect(page.getByLabel('Filter assets by team')).toHaveCount(0);
        await expect(page.locator('[data-broker-id="west"]')).toHaveCount(1);
        await dialog.getByRole('button', { name: 'Add broker', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const broker = brokers.find(
          (item) => item.name === (role === 'ADMIN' ? 'Admin Broker' : 'East Coast Broker'),
        )!;
        const tile = page.locator(`[data-broker-id="${broker.id}"]`);
        await expect(tile).toContainText('New York, United States');
        // A broker can have a company laptop assigned directly, with no personal laptop.
        await tile
          .getByRole('button', { name: `Add company laptop to ${broker.name}`, exact: true })
          .click();
        await dialog
          .getByLabel('Laptop name / model *', { exact: true })
          .fill('Company-only MacBook');
        await expect(dialog.getByLabel('Connected personal laptop').locator('option')).toHaveText([
          'Not connected',
        ]);
        await dialog.getByLabel('Used by', { exact: true }).selectOption('candidate');
        await dialog.getByLabel('Candidate', { exact: true }).selectOption('sam');
        await dialog.getByRole('button', { name: 'Add company laptop', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const standalone = tile.locator('[data-company-id]');
        assert.equal(broker.companyLaptops[0].jobId, null);
        await expect(standalone).toContainText('No job assigned');
        await expectAssignee(standalone, 'Sam Taylor', 'Candidate', photos.sam);
        await expectOwnersBelowUser(standalone, []);
        await expect(tile.locator('[data-personal-id]')).toHaveCount(0);
        await expectConnections(tile, []);
        await page.reload();
        await standalone
          .getByRole('button', { name: 'Edit company laptop Company-only MacBook', exact: true })
          .click();
        await expect(dialog.getByLabel('Job', { exact: true })).toHaveValue('');
        await expect(dialog.getByLabel('Candidate', { exact: true })).toHaveValue('sam');
        await dialog.getByLabel('Job', { exact: true }).selectOption('beacon');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await page.reload();
        await expectAssignee(standalone, 'Sam Taylor', 'Candidate', photos.sam);
        await expectOwnersBelowUser(standalone, ['Owner: Incredible (Admin)']);
        const standaloneSearch = page.getByPlaceholder(
          'Search brokers, locations, laptops or people…',
        );
        await standaloneSearch.fill('Sam Taylor');
        await expect(tile).toBeVisible();
        await expect(page.locator('.asset-broker')).toHaveCount(1);
        await standaloneSearch.fill('');
        await standalone
          .getByRole('button', { name: 'Edit company laptop Company-only MacBook', exact: true })
          .click();
        await expect(dialog.getByLabel('Candidate', { exact: true })).toHaveValue('sam');
        await dialog.getByLabel('Used by', { exact: true }).selectOption('none');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(standalone.locator('.asset-assignee')).toHaveText('Used byUnassigned');
        await expectOwnersBelowUser(standalone, []);
        await standalone
          .getByRole('button', { name: 'Edit company laptop Company-only MacBook', exact: true })
          .click();
        page.once('dialog', (prompt) => void prompt.accept());
        await dialog.getByRole('button', { name: 'Delete record', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(standalone).toHaveCount(0);
        await tile
          .getByRole('button', { name: `Add personal laptop to ${broker.name}`, exact: true })
          .click();
        await dialog
          .getByLabel('Laptop name / model *', { exact: true })
          .fill('Lenovo ThinkPad T14');
        await dialog.getByLabel('Used by', { exact: true }).selectOption('member');
        await expect(dialog.getByLabel('Member', { exact: true }).locator('option')).toHaveText([
          'Select a member',
          'Alex Morgan',
          'Blair Chen',
        ]);
        await dialog.getByLabel('Member', { exact: true }).selectOption('alex');
        await expect(dialog.getByLabel('Setup date', { exact: true })).toHaveCount(0);
        await expect(dialog.getByLabel('Job', { exact: true }).locator('option')).toHaveText([
          'No direct job',
          'Acme Systems · Owner: Alex Morgan (Member) · Software Engineer · Profile: Sam Taylor',
          'Beacon Labs · Owner: Incredible (Admin) · Data Engineer · Profile: River Stone',
        ]);
        await dialog.getByLabel('Job', { exact: true }).selectOption('acme');
        await expect(dialog.locator('.asset-job-owner')).toHaveText('Owner: Alex Morgan (Member)');
        await dialog.getByRole('button', { name: 'Add personal laptop', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const personal = tile.locator('[data-personal-id]');
        await expectAssignee(personal, 'Alex Morgan', 'Member', photos.alex);
        const jobCard = personal.locator('.asset-direct-job');
        await expect(jobCard).toContainText('Acme Systems');
        await expect(jobCard).toContainText('Software Engineer');
        await expect(jobCard).toContainText('No company laptop');
        await expectPhoto(jobCard, 'Acme Systems', photos.acme);
        await expect(jobCard.locator('.asset-kind-badge')).toHaveText('Job');
        await expectOwnersBelowUser(personal, []);
        await expect(jobCard).not.toContainText('Lenovo ThinkPad T14');
        await expect(
          tile
            .locator('.asset-column')
            .nth(1)
            .getByRole('heading', { name: 'Company laptops 0', exact: true }),
        ).toBeVisible();
        await expect(tile.locator('.asset-column').nth(1)).not.toContainText('Acme Systems');
        await expect(tile.locator('.asset-column').nth(1).locator('.asset-direct-job')).toHaveCount(
          0,
        );
        await expect(tile.locator('[data-company-id]')).toHaveCount(0);
        await expectConnections(tile, []);
        await page.reload();
        await expect(jobCard).toContainText('Acme Systems');
        await expectConnections(tile, []);
        await jobCard.click();
        await expect(dialog.getByLabel('Job', { exact: true })).toHaveValue('acme');
        await expect(dialog.locator('.asset-job-owner')).toHaveText('Owner: Alex Morgan (Member)');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await tile
          .getByRole('button', { name: `Add company laptop to ${broker.name}`, exact: true })
          .click();
        await dialog
          .getByLabel('Laptop name / model *', { exact: true })
          .fill('Dell Latitude 5550');
        await expect(dialog.getByLabel('Setup date', { exact: true })).toHaveValue('');
        await dialog.getByLabel('Setup date', { exact: true }).fill('2026-11-23');
        await expect(dialog.getByLabel('Job', { exact: true }).locator('option')).toHaveText([
          'No job assigned',
          'Acme Systems · Owner: Alex Morgan (Member) · Software Engineer · Profile: Sam Taylor',
          'Beacon Labs · Owner: Incredible (Admin) · Data Engineer · Profile: River Stone',
        ]);
        await dialog.getByLabel('Job', { exact: true }).selectOption('acme');
        await dialog
          .getByLabel('Connected personal laptop')
          .selectOption(broker.personalLaptops[0].id);
        await expect(dialog.getByLabel('Used by', { exact: true })).toHaveCount(0);
        await expect(
          dialog.getByText('Used by: Alex Morgan · Member', { exact: true }),
        ).toBeVisible();
        await dialog.getByRole('button', { name: 'Add company laptop', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const company = tile.locator('[data-company-id]');
        await expect(company.locator('.asset-setup-date time')).toHaveAttribute(
          'datetime',
          '2026-11-23',
        );
        await expect(company.locator('.asset-setup-date')).toHaveText('Setup: Nov 23, 2026');
        await page.reload();
        await company
          .getByRole('button', { name: 'Edit company laptop Dell Latitude 5550', exact: true })
          .click();
        await expect(dialog.getByLabel('Setup date', { exact: true })).toHaveValue('2026-11-23');
        await dialog.getByLabel('Setup date', { exact: true }).fill('2026-11-22');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(company.locator('.asset-setup-date time')).toHaveAttribute(
          'datetime',
          '2026-11-22',
        );
        // A company laptop for the same job replaces the inline direct-job link.
        await expect(jobCard).toHaveCount(0);
        await expect(
          tile.getByRole('heading', { name: 'Direct job connections', exact: false }),
        ).toHaveCount(0);
        await expect(
          tile
            .locator('.asset-column')
            .nth(1)
            .getByRole('heading', { name: 'Company laptops 1', exact: true }),
        ).toBeVisible();
        await expect(company.locator('.asset-company')).toHaveText(
          'Acme SystemsJobSoftware Engineer',
        );
        await expectPhoto(company.locator('.asset-company'), 'Acme Systems', photos.acme);
        await expect(company.locator('.asset-company .asset-kind-badge')).toHaveText('Job');
        await expect(company.locator('.asset-connection')).toContainText('Lenovo ThinkPad T14');
        await expectAssignee(company, 'Alex Morgan', 'Member', photos.alex);
        await expectOwnersBelowUser(personal, []);
        await expectOwnersBelowUser(company, []);
        await expect(personal.locator('.asset-connection')).toContainText('Dell Latitude 5550');
        await expect(personal.locator('.asset-connection')).toContainText('Acme Systems');
        const pairs = [
          { personal: broker.personalLaptops[0].id, company: broker.companyLaptops[0].id },
        ];
        await expectConnections(tile, pairs);

        // Notes belong to each laptop and remain readable without expanding the cards.
        const personalNote = 'Keep the spare charger.\nLabel: <b>personal laptop</b>.';
        const companyNote = 'Company setup complete.\nReturn to the broker before shipping.';
        await expect(personal.getByRole('button', { name: /^View notes/ })).toHaveCount(0);
        await personal
          .getByRole('button', { name: 'Edit personal laptop Lenovo ThinkPad T14', exact: true })
          .click();
        await expect(dialog.getByLabel('Notes', { exact: true })).toHaveValue('');
        await dialog.getByLabel('Notes', { exact: true }).fill(personalNote);
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await page.reload();
        const tooltip = page.getByRole('tooltip');
        await personal.locator('h4').hover();
        await expect(tooltip).toBeVisible();
        assert.equal(await tooltip.locator('p').textContent(), personalNote);
        await expect(tooltip.locator('b')).toHaveCount(0);
        await tooltip.hover();
        await expect(tooltip).toBeVisible();
        await page.mouse.move(0, 0);
        await expect(tooltip).toHaveCount(0);
        await personal.focus();
        await expect(tooltip).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(tooltip).toHaveCount(0);
        await company
          .getByRole('button', { name: 'Edit company laptop Dell Latitude 5550', exact: true })
          .click();
        await dialog.getByLabel('Notes', { exact: true }).fill(companyNote);
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await page.reload();
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 1000 });
          await company
            .getByRole('button', { name: 'View notes for Dell Latitude 5550', exact: true })
            .tap();
          await expect(tooltip).toBeVisible();
          assert.equal(await tooltip.locator('p').textContent(), companyNote);
          assert.ok(
            await tooltip.evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              return (
                bounds.left >= 0 &&
                bounds.right <= innerWidth &&
                bounds.top >= 0 &&
                bounds.bottom <= innerHeight
              );
            }),
            'Notes must stay inside the viewport.',
          );
          await expectConnections(tile, pairs);
          if (role === 'SUPER_ADMIN')
            await page.screenshot({ path: `.tmp/assets-layout/laptop-notes-${width}.png` });
          await page.keyboard.press('Escape');
          await expect(tooltip).toHaveCount(0);
        }
        await page.setViewportSize({ width: 1440, height: 1000 });
        await personal
          .getByRole('button', { name: 'Edit personal laptop Lenovo ThinkPad T14', exact: true })
          .click();
        await expect(tooltip).toHaveCount(0);
        await expect(dialog.getByLabel('Notes', { exact: true })).toHaveValue(personalNote);
        await dialog.getByLabel('Notes', { exact: true }).fill('');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(personal.getByRole('button', { name: /^View notes/ })).toHaveCount(0);

        // Editing through the connection updates the assignee on both sides.
        await company.locator('.asset-connection').click();
        await dialog.getByLabel('Used by', { exact: true }).selectOption('candidate');
        await expect(dialog.getByLabel('Candidate', { exact: true }).locator('option')).toHaveText([
          'Select a candidate',
          'Sam Taylor · Miracle',
          'River Stone · Blair Chen',
        ]);
        await dialog.getByLabel('Candidate', { exact: true }).selectOption('sam');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expectAssignee(personal, 'Sam Taylor', 'Candidate', photos.sam);
        await expectAssignee(company, 'Sam Taylor', 'Candidate', photos.sam);
        // The job belongs to Alex even though Sam's candidate record belongs to Miracle.
        await expectOwnersBelowUser(personal, ['Owner: Alex Morgan (Member)']);
        await expectOwnersBelowUser(company, ['Owner: Alex Morgan (Member)']);
        assert.equal(broker.personalLaptops[0].memberId, null);

        if (role === 'SUPER_ADMIN') {
          const west = page.locator('[data-broker-id="west"]');
          await expectOwnersBelowUser(west.locator('[data-personal-id="west-direct"]'), []);
          await expectOwnersBelowUser(west.locator('[data-company-id="west-company-3"]'), [
            'Owner: Incredible (Admin)',
          ]);
          await expectOwnersBelowUser(west.locator('[data-personal-id="west-personal"]'), []);
          await expectAssignee(
            west.locator('[data-personal-id="west-personal"]'),
            'Blair Chen',
            'Member',
          );
          await expectAssignee(
            west.locator('[data-company-id="west-company-3"]'),
            'River Stone',
            'Candidate',
          );
          await expect(
            west.locator('[data-company-id="west-company"] .company-monogram'),
          ).toHaveText('B');
          await expect(
            west.locator(
              '[data-company-id="west-company-spare"] .asset-assignee > .asset-disconnected',
            ),
          ).toHaveText('Unassigned');
          await expectOwnersBelowUser(west.locator('[data-company-id="west-company-spare"]'), []);
          const westPairs = [
            { personal: 'west-personal', company: 'west-company' },
            { personal: 'west-personal', company: 'west-company-2' },
            { personal: 'west-personal-2', company: 'west-company-3' },
          ];
          await expect(
            west
              .locator('.asset-column')
              .nth(1)
              .getByRole('heading', { name: 'Company laptops 4', exact: true }),
          ).toBeVisible();
          await expect(
            west.locator('[data-personal-id="west-direct"] .asset-direct-job'),
          ).toContainText('Beacon Labs');
          await expect(
            west.locator('.asset-column').nth(1).locator('.asset-direct-job'),
          ).toHaveCount(0);
          const screenshotDir = process.env.ASSETS_SCREENSHOT_DIR;
          if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });
          for (const width of [1440, 3000, 768, 600, 390, 320]) {
            await page.setViewportSize({ width, height: 1000 });
            const columns = tile.locator('.asset-column');
            const left = await columns.nth(0).boundingBox();
            const right = await columns.nth(1).boundingBox();
            assert.ok(left && right);
            if (width > 600) assert.ok(right.x > left.x && Math.abs(right.y - left.y) < 1);
            else assert.ok(right.y > left.y && Math.abs(right.x - left.x) < 1);
            assert.ok(
              await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            );
            await expect(personal.locator('.asset-connection')).toBeVisible();
            await expectOwnersBelowUser(personal, ['Owner: Alex Morgan (Member)']);
            await expectOwnersBelowUser(company, ['Owner: Alex Morgan (Member)']);
            await expectConnections(tile, pairs);
            await expectConnections(west, westPairs);
            if (screenshotDir)
              await page.screenshot({
                path: path.join(screenshotDir, `assets-${width}.png`),
                fullPage: true,
                animations: 'disabled',
              });
          }
          // Long location, model, company and assignee values must stay inside their tiles.
          await page.evaluate(() => {
            document
              .querySelectorAll(
                '.asset-broker-heading p, .asset-laptop h4, .asset-connection small, .asset-assignee strong, .asset-company strong',
              )
              .forEach((element) => {
                element.textContent = 'LongUnbrokenAssetValue'.repeat(12);
              });
          });
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          );
          await expectConnections(tile, pairs);
          await expectConnections(west, westPairs);
          await page.setViewportSize({ width: 1440, height: 1000 });
          await page.reload();
          await expect(tile).toBeVisible();
          await expectConnections(tile, pairs);
          if (screenshotDir) {
            await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
            await page.screenshot({
              path: path.join(screenshotDir, 'assets-dark.png'),
              fullPage: true,
            });
            await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
          }
          await expect(page.locator('.asset-broker')).toHaveCount(2);
          await expectConnections(west, westPairs);
          // Reassigning a company laptop must move the line to its new personal laptop.
          for (const personalId of ['west-personal-2', 'west-personal']) {
            await west
              .getByRole('button', { name: 'Edit company laptop Dell Latitude 7450', exact: true })
              .click();
            await expect(
              dialog.getByLabel('Job', { exact: true }).locator('option:checked'),
            ).toHaveText(
              'Beacon Labs · Owner: Incredible (Admin) · Data Engineer · Profile: River Stone',
            );
            await expect(dialog.locator('.asset-job-owner')).toHaveText(
              'Owner: Incredible (Admin)',
            );
            await dialog.getByLabel('Connected personal laptop').selectOption(personalId);
            await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
            await expect(dialog).toHaveCount(0);
            // Owner visibility follows the actual user when a company laptop is reconnected.
            await expectOwnersBelowUser(
              west.locator('[data-company-id="west-company"]'),
              personalId === 'west-personal-2' ? ['Owner: Incredible (Admin)'] : [],
            );
            // The candidate's owner is shown once, even with two connected laptops.
            await expectOwnersBelowUser(west.locator('[data-personal-id="west-personal-2"]'), [
              'Owner: Incredible (Admin)',
            ]);
            await expectConnections(west, [
              { personal: personalId, company: 'west-company' },
              ...westPairs.slice(1),
            ]);
          }
          const search = page.getByPlaceholder('Search brokers, locations, laptops or people…');
          await search.fill('Sam Taylor');
          await expect(page.locator('.asset-broker')).toHaveCount(1);
          await search.fill('Alex Morgan');
          await expect(page.locator('.asset-broker')).toHaveCount(1);
          await expect(tile).toBeVisible();
          await search.fill('unmatched broker');
          await expect(page.getByText('No matching brokers', { exact: true })).toBeVisible();
          await search.fill('');
        }

        // Both roles can assign another team's candidate to an existing shared laptop/job.
        const sharedPersonal = page.locator('[data-personal-id="west-direct"]');
        for (const assignee of ['candidate', 'member']) {
          await sharedPersonal
            .getByRole('button', { name: 'Edit personal laptop Acer Swift', exact: true })
            .click();
          await dialog.getByLabel('Used by', { exact: true }).selectOption(assignee);
          await dialog
            .getByLabel(assignee === 'candidate' ? 'Candidate' : 'Member', { exact: true })
            .selectOption(assignee === 'candidate' ? 'river' : 'blair');
          await expect(dialog.getByLabel('Job', { exact: true })).toHaveValue('beacon');
          await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
          await expect(dialog).toHaveCount(0);
          await expectAssignee(
            sharedPersonal,
            assignee === 'candidate' ? 'River Stone' : 'Blair Chen',
            assignee === 'candidate' ? 'Candidate' : 'Member',
          );
          await expectOwnersBelowUser(
            sharedPersonal,
            assignee === 'candidate' ? ['Owner: Incredible (Admin)'] : [],
          );
        }

        await personal.locator('.asset-connection').click();
        await expect(dialog.getByLabel('Setup date', { exact: true })).toHaveValue('2026-11-22');
        await dialog.getByLabel('Setup date', { exact: true }).fill('');
        await dialog.getByLabel('Connected personal laptop').selectOption('');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(company).toContainText('Not connected');
        await expect(company.locator('.asset-setup-date')).toHaveCount(0);
        assert.equal(broker.companyLaptops[0].setupDate, null);
        // The direct job remains available if the company laptop is disconnected.
        await expect(jobCard).toContainText('Acme Systems');
        await expectAssignee(personal, 'Sam Taylor', 'Candidate', photos.sam);
        await expectOwnersBelowUser(personal, ['Owner: Alex Morgan (Member)']);
        await expectConnections(tile, []);
        await jobCard.click();
        await dialog.getByLabel('Job', { exact: true }).selectOption('');
        await expect(dialog.locator('.asset-job-owner')).toHaveCount(0);
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(jobCard).toHaveCount(0);
        await expect(personal).toContainText('Not connected');
        await expectOwnersBelowUser(personal, []);
        await expect(tile.locator('.asset-connection')).toHaveCount(0);
        await expectConnections(tile, []);
        await tile
          .getByRole('button', { name: 'Edit personal laptop Lenovo ThinkPad T14' })
          .click();
        await dialog.getByLabel('Used by', { exact: true }).selectOption('none');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(personal).toContainText('Unassigned');
        await expect(
          personal.locator('.asset-assignee .avatar, .asset-assignee .asset-kind-badge'),
        ).toHaveCount(0);
        assert.equal(broker.personalLaptops[0].candidateId, null);
        await tile.getByRole('button', { name: `Edit broker ${broker.name}`, exact: true }).click();
        await dialog.getByLabel('Location', { exact: true }).fill('Boston, United States');
        await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(tile).toContainText('Boston, United States');
        await page.reload();
        await expect(tile).toContainText('Boston, United States');
        await expect(personal).toContainText('Unassigned');

        page.on('dialog', (prompt) => void prompt.accept());
        for (const label of [
          'Edit company laptop Dell Latitude 5550',
          'Edit personal laptop Lenovo ThinkPad T14',
          `Edit broker ${broker.name}`,
        ]) {
          await tile.getByRole('button', { name: label, exact: true }).click();
          await dialog.getByRole('button', { name: 'Delete record', exact: true }).click();
          await expect(dialog).toHaveCount(0);
        }
        await expect(tile).toHaveCount(0);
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
