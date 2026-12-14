import 'dotenv/config';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import pg from 'pg';
import supertest from 'supertest';
import type { Express } from 'express';
import type {
  BidPaymentTransaction,
  CandidateWithInterviewCounts,
  DashboardActivity,
  Job,
} from '../shared/types';
import { dateInZone } from '../shared/time';
import type { seedDemo as seedType } from '../server/demo-data';
import { gifData, largeSvgData } from './helpers/image-fixtures';

const configured = Boolean(process.env.TEST_DATABASE_URL);
const schemaName = `workspace_verify_${crypto.randomBytes(8).toString('hex')}`;
let adminClient: pg.Client;
let db: pg.Pool;
let app: Express;
let ids: Awaited<ReturnType<typeof seedType>>;
const pass = 'Test-only-password-2026!';
type Agent = ReturnType<typeof supertest.agent>;
type Login = { agent: Agent; csrf: string };
let root: Login;
let adminA: Login;
let userA: Login;
let userA2: Login;
let userB: Login;
async function signIn(email: string, password = pass, targetApp?: Express) {
  // Independent login fixtures need independent rate-limit windows. They still
  // share the same database-backed sessions and exercise the real auth endpoint.
  const agent = supertest.agent(targetApp ?? (await import('../server/app')).createApp());
  const session = await agent.get('/api/auth/session').expect(200);
  const login = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', session.body.csrfToken)
    .send({ email, password })
    .expect(200);
  return { agent, csrf: login.body.csrfToken } as Login;
}
const post = (login: Login, url: string, data: object) =>
  login.agent.post(url).set('X-CSRF-Token', login.csrf).send(data);
const put = (login: Login, url: string, data: object) =>
  login.agent.put(url).set('X-CSRF-Token', login.csrf).send(data);
const del = (login: Login, url: string) => login.agent.delete(url).set('X-CSRF-Token', login.csrf);
const candidateData = (ownerId: string) => ({
  name: 'Test candidate',
  location: 'Boston',
  position: 'Engineer',
  stacks: ['TypeScript'],
  ownerId,
  status: 'TESTING',
  jobStatus: 'IN_INTERVIEW',
  workingHours: '9–5 Eastern',
  photo: '',
});
const interviewData = (candidateId: string | null, ownerId: string) => ({
  name: 'Technical interview',
  company: 'Test Company',
  role: 'Engineer',
  handler: candidateId ? 'CANDIDATE' : 'MEMBER',
  candidateId,
  ownerId,
  step: 'Tech',
  startsAt: '2026-12-12T15:00:00.000Z',
  scheduledDate: '2026-12-12',
  durationMinutes: 60,
  meetingUrl: 'https://meet.example.com/interview',
  note: 'Testing team boundaries.',
  status: 'SCHEDULED',
});
const jobData = (candidateId: string | null, ownerId: string) => ({
  company: 'Test Company',
  role: 'Engineer',
  candidateId,
  ownerId,
  status: 'ACTIVE',
  backgroundCheck: 'PENDING',
  laptopStatus: 'SHIPPED',
  laptopAddress: '123 Test Street',
  bankName: 'Citi Bank',
  payFrequency: 'BI_WEEKLY',
  payDay1: null,
  payDay2: null,
  payAnchor: '2026-12-01',
  startDate: '2026-11-01',
  note: '',
});
before(async () => {
  if (!configured) return;
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (!['/workspace_test', '/cms_test'].includes(decodeURIComponent(url.pathname)))
    throw new Error('Integration tests require a separate workspace_test database.');
  adminClient = new pg.Client({ connectionString: url.toString() });
  await adminClient.connect();
  await adminClient.query(`CREATE SCHEMA ${schemaName}`);
  url.searchParams.set('options', `-c search_path=${schemaName}`);
  process.env.DATABASE_URL = url.toString();
  process.env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.NODE_ENV = 'test';
  const dbModule = await import('../server/db');
  db = dbModule.pool;
  const { deployTestMigrations } = await import('./helpers/migrations');
  await deployTestMigrations(db);
  const { seedDemo } = await import('../server/demo-data');
  ids = await seedDemo(db, pass);
  const { createApp } = await import('../server/app');
  app = createApp();
  root = await signIn('superadmin@workspace.local');
  adminA = await signIn('maya@workspace.local');
  userA = await signIn('nora@workspace.local');
  userA2 = await signIn('eli@workspace.local');
  userB = await signIn('sofia@workspace.local');
});
after(async () => {
  if (!configured) return;
  if (db) await db.end();
  if (adminClient) {
    await adminClient.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
    await adminClient.end();
  }
});
const check = (name: string, fn: () => Promise<void>) => test(name, { skip: !configured }, fn);

check('server startup reports a port conflict and fails without announcing readiness', async () => {
  const occupied = createServer().listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  const address = occupied.address();
  assert.ok(address && typeof address !== 'string');
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: process.cwd(),
    windowsHide: true,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(address.port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => (stdout += data.toString()));
  child.stderr.on('data', (data) => (stderr += data.toString()));
  try {
    const [code] = await once(child, 'close', { signal: AbortSignal.timeout(15_000) });
    assert.equal(code, 1);
    assert.match(stderr, /Startup failed:.*EADDRINUSE/);
    assert.doesNotMatch(stdout, /Workspace API ready|Open from another device/);
  } finally {
    child.kill();
    await new Promise<void>((resolve, reject) =>
      occupied.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

check('sticky notes keep one note per user and allow the survivor to save', async () => {
  await db.query('DELETE FROM sticky_notes WHERE owner_id=$1', [ids.root]);
  const recovered = (await root.agent.get('/api/sticky-notes').expect(200)).body;
  assert.equal(recovered.length, 1);
  const first = recovered[0];

  await del(root, `/api/sticky-notes/${first.id}`).expect(409);
  await del(root, '/api/sticky-notes/not-a-uuid').expect(400);

  const second = await post(root, '/api/sticky-notes', {
    title: 'Second note',
    bodyHtml: '<p>Second</p>',
    color: 'green',
  }).expect(201);

  await del(root, `/api/sticky-notes/${first.id}`).expect(200);

  const saved = await put(root, `/api/sticky-notes/${second.body.id}`, {
    title: 'Second note saved',
    bodyHtml: '<p>Still here</p>',
    color: 'blue',
  }).expect(200);
  assert.equal(saved.body.title, 'Second note saved');
  assert.equal(saved.body.bodyHtml, '<p>Still here</p>');
  assert.equal(saved.body.color, 'blue');

  const notes = (await root.agent.get('/api/sticky-notes').expect(200)).body;
  assert.deepEqual(
    notes.map((note: { id: string }) => note.id),
    [second.body.id],
  );
  await del(root, `/api/sticky-notes/${second.body.id}`).expect(409);
});

check(
  'bid payments restrict finance access, preserve history and process each request once',
  async () => {
    const requestIds: string[] = [];
    const input = (overrides: object = {}) => {
      const requestId = crypto.randomUUID();
      requestIds.push(requestId);
      return {
        requestId,
        amount: '25.123456789123456789',
        currency: 'USDT',
        network: 'TRC20',
        walletAddress: 'TExampleWalletAddressForTest123',
        reason: 'Weekly bid payment',
        ...overrides,
      };
    };
    const assign = (login: Login, memberId: string | null, expectedMemberId: string | null) =>
      put(login, '/api/financial-member', { memberId, expectedMemberId });
    try {
      for (const login of [adminA, userA, userA2, userB]) {
        await login.agent.get('/api/financial/bid-payment-requests').expect(403);
        await login.agent.get('/api/financial/bid-payment-transactions').expect(200);
        await assign(login, ids.userB, null).expect(403);
      }
      await assign(root, ids.root, null).expect(400);
      await assign(root, crypto.randomUUID(), null).expect(400);
      await assign(root, ids.userA, null).expect(200);
      await put(adminA, `/api/users/${ids.userA}/password`, {
        password: 'Cannot-take-finance-access!',
      }).expect(403);
      await put(adminA, `/api/users/${ids.userA}`, {
        name: 'Changed finance name',
        email: 'changed.finance@example.com',
      }).expect(403);
      await adminA.agent
        .delete(`/api/users/${ids.userA}`)
        .set('X-CSRF-Token', adminA.csrf)
        .expect(403);
      await assign(root, ids.userB, ids.userA).expect(200);
      assert.equal((await userB.agent.get('/api/auth/session')).body.user.isFinancial, true);
      assert.equal((await userA.agent.get('/api/auth/session')).body.user.isFinancial, false);
      const members = (await root.agent.get('/api/users').expect(200)).body;
      assert.deepEqual(
        members
          .filter((member: { isFinancial: boolean }) => member.isFinancial)
          .map((member: { id: string }) => member.id),
        [ids.userB],
      );
      await put(adminA, `/api/users/${ids.userA}`, {
        name: 'Nora Williams',
        email: 'nora@workspace.local',
        isFinancial: true,
      }).expect(403);
      assert.equal((await userA.agent.get('/api/auth/session')).body.user.isFinancial, false);
      for (const amount of ['0', '-1', '1e3', 'NaN', '0.0000000000000000001', 25]) {
        await post(userA, '/api/bid-payment-requests', input({ amount })).expect(400);
      }
      for (const overrides of [
        { walletAddress: 'contains spaces' },
        { reason: ' ' },
        { network: '' },
        { currency: '??' },
        { requesterId: ids.userB },
      ]) {
        await post(userA, '/api/bid-payment-requests', input(overrides)).expect(400);
      }
      await post(root, '/api/bid-payment-requests', input()).expect(403);
      const first = input();
      const retries = await Promise.all([
        post(userA, '/api/bid-payment-requests', first),
        post(userA, '/api/bid-payment-requests', first),
      ]);
      assert.deepEqual(retries.map((response) => response.status).sort(), [200, 201]);
      assert.equal(retries[0].body.requesterId, ids.userA);
      assert.equal(retries[0].body.requesterName, 'Nora Williams');
      assert.equal(retries[0].body.amount, first.amount);
      await post(userA, '/api/bid-payment-requests', { ...first, amount: '100' }).expect(409);
      await post(userA2, '/api/bid-payment-requests', first).expect(409);
      const second = input({ amount: '10.50', reason: 'Admin bids' });
      await post(adminA, '/api/bid-payment-requests', second).expect(201);
      const own = (
        await userA.agent.get(`/api/bid-payment-requests?ownerId=${ids.adminA}`).expect(200)
      ).body;
      assert.deepEqual(
        own.map((payment: { id: string }) => payment.id),
        [first.requestId],
      );
      assert.deepEqual((await userA2.agent.get('/api/bid-payment-requests')).body, []);
      await root.agent.get('/api/financial/bid-payment-requests').expect(403);
      const pending = (await userB.agent.get('/api/financial/bid-payment-requests').expect(200))
        .body;
      assert.deepEqual(
        new Set(pending.map((payment: { id: string }) => payment.id)),
        new Set([first.requestId, second.requestId]),
      );
      const processUrl = `/api/financial/bid-payment-requests/${first.requestId}/process`;
      for (const login of [root, adminA, userA, userA2])
        await post(login, processUrl, {}).expect(403);
      await post(
        userB,
        `/api/financial/bid-payment-requests/${crypto.randomUUID()}/process`,
        {},
      ).expect(404);
      await post(userB, processUrl, { transactionReference: 'x'.repeat(251) }).expect(400);
      const processed = await Promise.all([
        post(userB, processUrl, { transactionReference: 'tx-first' }),
        post(userB, processUrl, { transactionReference: 'tx-first' }),
      ]);
      assert.deepEqual(processed.map((response) => response.status).sort(), [200, 201]);
      assert.equal(processed[0].body.id, processed[1].body.id);
      await post(userB, processUrl, { transactionReference: 'different-reference' }).expect(409);
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::integer AS count FROM bid_payment_transactions WHERE request_id=$1',
            [first.requestId],
          )
        ).rows[0].count,
        1,
      );
      const saved = (await root.agent.get('/api/financial/bid-payment-transactions').expect(200))
        .body[0];
      assert.equal(saved.status, 'PROCESSED');
      assert.equal(saved.amount, first.amount);
      assert.equal(saved.walletAddress, first.walletAddress);
      assert.equal(saved.reason, first.reason);
      assert.equal(saved.transactionReference, 'tx-first');
      assert.equal(saved.processedByName, 'Sofia Patel');
      assert.ok(saved.processedAt && saved.transactionId);
      assert.equal(
        (await userA.agent.get('/api/bid-payment-requests')).body[0].status,
        'PROCESSED',
      );
      assert.deepEqual(
        (await userB.agent.get('/api/financial/bid-payment-requests')).body.map(
          (payment: { id: string }) => payment.id,
        ),
        [second.requestId],
      );
      await assign(root, ids.adminA, ids.userB).expect(200);
      await assign(root, ids.userA, ids.userB).expect(409);
      assert.equal((await userB.agent.get('/api/auth/session')).body.user.isFinancial, false);
      assert.deepEqual(
        (await userB.agent.get('/api/financial/bid-payment-transactions').expect(200)).body,
        [],
      );
      await post(
        userB,
        `/api/financial/bid-payment-requests/${second.requestId}/process`,
        {},
      ).expect(403);
      const secondUrl = `/api/financial/bid-payment-requests/${second.requestId}/process`;
      const conflicts = await Promise.all([
        post(adminA, secondUrl, { transactionReference: 'tx-a' }),
        post(adminA, secondUrl, { transactionReference: 'tx-b' }),
      ]);
      assert.deepEqual(conflicts.map((response) => response.status).sort(), [201, 409]);
      assert.equal(
        (await adminA.agent.get('/api/financial/bid-payment-transactions')).body.length,
        2,
      );
      await assign(root, null, ids.adminA).expect(200);
      await adminA.agent.get('/api/financial/bid-payment-requests').expect(403);
      assert.equal(
        (await adminA.agent.get('/api/financial/bid-payment-transactions').expect(200)).body.length,
        2,
      );
      assert.equal(
        (await root.agent.get('/api/financial/bid-payment-transactions')).body.length,
        2,
      );
    } finally {
      await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
      await db.query('DELETE FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])', [
        requestIds,
      ]);
    }
  },
);

check(
  'bid payments require rejection notes and notify only the requester for each final decision',
  async () => {
    const requestIds: string[] = [];
    const create = async (login: Login, reason: string) => {
      const requestId = crypto.randomUUID();
      requestIds.push(requestId);
      await post(login, '/api/bid-payment-requests', {
        requestId,
        reason,
        amount: '12.50',
        currency: 'USDT',
        network: 'TRC20',
        walletAddress: 'TestWallet123',
      }).expect(201);
      return requestId;
    };
    const inbox = async (login: Login) =>
      (await login.agent.get('/api/notifications').expect(200)).body;
    try {
      await supertest(app).get('/api/notifications').expect(401);
      await put(root, '/api/financial-member', {
        memberId: ids.userB,
        expectedMemberId: null,
      }).expect(200);
      const deniedId = await create(userA, 'Denied request for bid credits');
      const rejectUrl = `/api/financial/bid-payment-requests/${deniedId}/reject`;
      const note =
        'Please correct the wallet network before requesting again.\nUse the agreed network.';
      for (const login of [root, adminA, userA, userA2]) {
        await post(login, rejectUrl, { note }).expect(403);
      }
      await userB.agent.post(rejectUrl).send({ note }).expect(403);
      for (const body of [
        {},
        { note: '' },
        { note: '   ' },
        { note: 'x'.repeat(2001) },
        { note, deniedById: ids.root },
      ]) {
        await post(userB, rejectUrl, body).expect(400);
      }
      await post(userB, `/api/financial/bid-payment-requests/${crypto.randomUUID()}/reject`, {
        note,
      }).expect(404);
      const denied = await Promise.all([
        post(userB, rejectUrl, { note }),
        post(userB, rejectUrl, { note }),
      ]);
      assert.deepEqual(denied.map((response) => response.status).sort(), [200, 201]);
      assert.equal(denied[0].body.id, denied[1].body.id);
      await post(userB, rejectUrl, { note: 'A different decision' }).expect(409);
      await post(userB, `/api/financial/bid-payment-requests/${deniedId}/process`, {}).expect(409);
      const own = (await userA.agent.get('/api/bid-payment-requests')).body[0];
      assert.equal(own.status, 'DENIED');
      assert.equal(own.denialNote, note);
      assert.equal(own.deniedByName, 'Sofia Patel');
      assert.ok(own.processedAt);
      assert.equal(own.transactionId, null);
      assert.deepEqual((await userB.agent.get('/api/financial/bid-payment-requests')).body, []);
      const history = (await root.agent.get('/api/financial/bid-payment-transactions')).body;
      assert.equal(history.length, 1);
      assert.equal(history[0].status, 'DENIED');
      assert.equal(history[0].denialNote, note);
      assert.equal(history[0].deniedByName, 'Sofia Patel');
      assert.equal(history[0].transactionId, null);
      assert.ok(history[0].allocationId && history[0].processedAt);
      const firstInbox = await inbox(userA);
      assert.equal(firstInbox.items.length, 1);
      assert.equal(firstInbox.unreadCount, 1);
      const notification = firstInbox.items[0];
      assert.equal(notification.requestId, deniedId);
      assert.equal(notification.title, 'Bid payment denied');
      assert.ok(notification.message.includes(note));
      assert.ok(notification.message.includes('12.5 USDT'));
      for (const login of [root, adminA, userA2, userB]) {
        assert.deepEqual((await login.agent.get(`/api/notifications?userId=${ids.userA}`)).body, {
          items: [],
          unreadCount: 0,
        });
        await post(login, `/api/notifications/${notification.id}/read`, {}).expect(404);
      }
      assert.equal((await inbox(userA)).unreadCount, 1);
      await userA.agent.post(`/api/notifications/${notification.id}/read`).send({}).expect(403);
      await post(userA, `/api/notifications/${notification.id}/read`, {
        userId: ids.userA2,
      }).expect(400);
      await post(userA, `/api/notifications/${notification.id}/read`, {}).expect(200);
      const readAt = (await inbox(userA)).items[0].readAt;
      assert.ok(readAt);
      await post(userA, `/api/notifications/${notification.id}/read`, {}).expect(200);
      assert.equal((await inbox(userA)).items[0].readAt, readAt);

      const processedId = await create(userA, 'Approved bid credits');
      const processedUrl = `/api/financial/bid-payment-requests/${processedId}/process`;
      const processed = await Promise.all([
        post(userB, processedUrl, { transactionReference: 'notify-tx' }),
        post(userB, processedUrl, { transactionReference: 'notify-tx' }),
      ]);
      assert.deepEqual(processed.map((response) => response.status).sort(), [200, 201]);
      await post(userB, `/api/financial/bid-payment-requests/${processedId}/reject`, {
        note,
      }).expect(409);
      const processedInbox = await inbox(userA);
      assert.equal(processedInbox.items.length, 2);
      assert.equal(processedInbox.unreadCount, 1);
      assert.equal(processedInbox.items[0].title, 'Bid payment processed');
      assert.equal(processedInbox.items[0].requestId, processedId);

      // Racing opposite decisions must persist one outcome and one notification.
      const racingId = await create(userA2, 'Concurrent decision');
      const race = await Promise.all([
        post(userB, `/api/financial/bid-payment-requests/${racingId}/process`, {}),
        post(userB, `/api/financial/bid-payment-requests/${racingId}/reject`, { note }),
      ]);
      assert.deepEqual(race.map((response) => response.status).sort(), [201, 409]);
      const decisions = await db.query(
        'SELECT count(*) FROM bid_payment_transactions WHERE request_id=$1 AND status<>1',
        [racingId],
      );
      assert.equal(Number(decisions.rows[0].count), 1);
      assert.equal((await inbox(userA2)).items.length, 1);
      await post(userA, '/api/notifications/read-all', {}).expect(200);
      assert.equal((await inbox(userA)).unreadCount, 0);
      assert.equal((await inbox(userA)).items.length, 2);
      assert.equal((await inbox(userA2)).unreadCount, 1);
      await put(root, '/api/financial-member', {
        memberId: null,
        expectedMemberId: ids.userB,
      }).expect(200);
      await post(userB, rejectUrl, { note }).expect(403);
    } finally {
      await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
      await db.query('DELETE FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])', [
        requestIds,
      ]);
    }
  },
);

check(
  'combined bid payments save one transaction per member atomically and preserve access and history',
  async () => {
    const requestIds: string[] = [];
    const originalName = (await db.query('SELECT name FROM users WHERE id=$1', [ids.userA2]))
      .rows[0].name;
    let temporaryMember: string | undefined;
    const input = (overrides: object = {}) => {
      const requestId = crypto.randomUUID();
      requestIds.push(requestId);
      return {
        requestId,
        amount: '0.100000000000000001',
        currency: 'USDT',
        network: 'TRC20',
        walletAddress: 'CombinedTestWallet',
        reason: 'Combined bids',
        members: [{ memberId: ids.userA2, amount: '0.2' }],
        ...overrides,
      };
    };
    try {
      await put(root, '/api/financial-member', {
        memberId: ids.userB,
        expectedMemberId: null,
      }).expect(200);
      const options = (await userA.agent.get('/api/bid-payment-members').expect(200)).body;
      assert.ok(options.some((member: { id: string }) => member.id === ids.userA2));
      assert.ok(
        options.every(
          (member: { id: string }) => ![ids.userA, ids.userB, ids.root].includes(member.id),
        ),
      );
      await root.agent.get('/api/bid-payment-members').expect(403);
      for (const overrides of [
        { members: [{ memberId: ids.userA, amount: '1' }] },
        {
          members: [
            { memberId: ids.userA2, amount: '1' },
            { memberId: ids.userA2, amount: '2' },
          ],
        },
        { members: [{ memberId: ids.userB, amount: '1' }] },
        { members: [{ memberId: ids.root, amount: '1' }] },
        { members: [{ memberId: crypto.randomUUID(), amount: '1' }] },
        { members: [{ memberId: ids.userA2, amount: '0' }] },
        { members: [{ memberId: ids.userA2, amount: '-1' }] },
        { members: [{ memberId: ids.userA2, amount: '1', memberName: 'Forged' }] },
        { amount: '999999999999999999', members: [{ memberId: ids.userA2, amount: '1' }] },
      ])
        await post(userA, '/api/bid-payment-requests', input(overrides)).expect(400);
      assert.equal(
        (
          await db.query(
            'SELECT count(DISTINCT request_id)::int AS count FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])',
            [requestIds],
          )
        ).rows[0].count,
        0,
      );

      const request = input();
      const repeated = await Promise.all([
        post(userA, '/api/bid-payment-requests', request),
        post(userA, '/api/bid-payment-requests', request),
      ]);
      assert.deepEqual(repeated.map((result) => result.status).sort(), [200, 201]);
      const saved = repeated[0].body;
      assert.equal(saved.amount, '0.300000000000000001');
      assert.deepEqual(
        saved.allocations.map((row: { memberId: string }) => row.memberId),
        [ids.userA, ids.userA2],
      );
      await post(userA, '/api/bid-payment-requests', {
        ...request,
        amount: '0.200000000000000001',
        members: [{ memberId: ids.userA2, amount: '0.1' }],
      }).expect(409); // Same total, different allocation is not the same request.
      for (const login of [userA, userA2]) {
        const own = (await login.agent.get('/api/bid-payment-requests').expect(200)).body;
        assert.equal(own.filter((row: { id: string }) => row.id === request.requestId).length, 1);
      }
      assert.equal(
        (await adminA.agent.get('/api/bid-payment-requests').expect(200)).body.length,
        0,
      );
      assert.equal(
        (await userB.agent.get('/api/financial/bid-payment-requests').expect(200)).body.length,
        1,
      );
      const processUrl = `/api/financial/bid-payment-requests/${request.requestId}/process`;
      for (const login of [root, adminA, userA, userA2])
        await post(login, processUrl, {}).expect(403);

      // Force the second record to fail; the first record and notifications must roll back.
      const secondAllocation = saved.allocations[1].id as string;
      assert.match(secondAllocation, /^[a-f0-9-]{36}$/);
      await db.query(
        `ALTER TABLE bid_payment_transactions ADD CONSTRAINT test_second_allocation_failure CHECK(status <> 2 OR id <> '${secondAllocation}')`,
      );
      await post(userB, processUrl, { transactionReference: 'combined-reference' }).expect(500);
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::int AS count FROM bid_payment_transactions WHERE request_id=$1 AND status=2',
            [request.requestId],
          )
        ).rows[0].count,
        0,
      );
      assert.equal(
        (
          await db.query(
            'SELECT count(*)::int AS count FROM user_notifications WHERE request_id=$1',
            [request.requestId],
          )
        ).rows[0].count,
        0,
      );
      await db.query(
        'ALTER TABLE bid_payment_transactions DROP CONSTRAINT test_second_allocation_failure',
      );
      await db.query("UPDATE users SET name='Renamed after request' WHERE id=$1", [ids.userA2]);
      const processed = await Promise.all([
        post(userB, processUrl, { transactionReference: 'combined-reference' }),
        post(userB, processUrl, { transactionReference: 'combined-reference' }),
      ]);
      assert.deepEqual(processed.map((result) => result.status).sort(), [200, 201]);
      assert.equal(processed[0].body.transactionIds.length, 2);
      assert.deepEqual(processed[0].body.transactionIds, processed[1].body.transactionIds);
      const transactions = (
        await root.agent.get('/api/financial/bid-payment-transactions').expect(200)
      ).body;
      assert.equal(transactions.length, 2);
      assert.deepEqual(
        transactions.map((row: { memberId: string }) => row.memberId),
        [ids.userA, ids.userA2],
      );
      assert.deepEqual(
        transactions.map((row: { amount: string }) => row.amount),
        ['0.100000000000000001', '0.200000000000000000'],
      );
      assert.equal(transactions[1].memberName, 'Renamed after request');
      assert.ok(
        transactions.every(
          (row: { requesterId: string; transactionReference: string; requestAmount: string }) =>
            row.requesterId === ids.userA &&
            row.transactionReference === 'combined-reference' &&
            row.requestAmount === saved.amount,
        ),
      );
      await post(userB, processUrl, { transactionReference: 'different' }).expect(409);
      await post(userB, `/api/financial/bid-payment-requests/${request.requestId}/reject`, {
        note: 'Too late',
      }).expect(409);
      for (const login of [userA, userA2]) {
        assert.equal(
          (await login.agent.get('/api/bid-payment-requests')).body[0].status,
          'PROCESSED',
        );
        assert.equal((await login.agent.get('/api/notifications')).body.items.length, 1);
      }
      assert.equal((await userB.agent.get('/api/financial/bid-payment-requests')).body.length, 0);

      const denied = input();
      await post(userA, '/api/bid-payment-requests', denied).expect(201);
      await post(userB, `/api/financial/bid-payment-requests/${denied.requestId}/reject`, {
        note: 'Correct wallet',
      }).expect(201);
      await post(
        userB,
        `/api/financial/bid-payment-requests/${denied.requestId}/process`,
        {},
      ).expect(409);
      for (const login of [userA, userA2])
        assert.equal((await login.agent.get('/api/notifications')).body.items.length, 2);

      temporaryMember = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role,admin_id) VALUES('Removed member','removed-payment@example.invalid','unused','USER',$1) RETURNING id",
          [ids.adminA],
        )
      ).rows[0].id;
      const deleted = input({ members: [{ memberId: temporaryMember, amount: '1' }] });
      await post(userA, '/api/bid-payment-requests', deleted).expect(201);
      await root.agent
        .delete(`/api/users/${temporaryMember}`)
        .set('X-CSRF-Token', root.csrf)
        .expect(200);
      await post(userA, '/api/bid-payment-requests', deleted).expect(200);
      await post(
        userB,
        `/api/financial/bid-payment-requests/${deleted.requestId}/process`,
        {},
      ).expect(201);
      const archived = (await root.agent.get('/api/financial/bid-payment-transactions')).body.find(
        (row: { id: string; memberName: string }) =>
          row.id === deleted.requestId && row.memberName === 'Member unavailable',
      );
      assert.equal(archived.memberId, null);
      assert.equal(archived.amount, '1.000000000000000000');
    } finally {
      await db.query(
        'ALTER TABLE bid_payment_transactions DROP CONSTRAINT IF EXISTS test_second_allocation_failure',
      );
      await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
      await db.query('UPDATE users SET name=$1 WHERE id=$2', [originalName, ids.userA2]);
      await db.query('DELETE FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])', [
        requestIds,
      ]);
      if (temporaryMember) await db.query('DELETE FROM users WHERE id=$1', [temporaryMember]);
    }
  },
);

check(
  'admin bid payment history is restricted to their current group and visible member amounts',
  async () => {
    const requestIds: string[] = [];
    const otherAdmin = await signIn('oliver@workspace.local');
    const path = '/api/financial/bid-payment-transactions';
    const history = async (login: Login, query = '') =>
      (await login.agent.get(`${path}${query}`).expect(200)).body as BidPaymentTransaction[];
    const create = async (login: Login, overrides: object = {}) => {
      const requestId = crypto.randomUUID();
      requestIds.push(requestId);
      await post(login, '/api/bid-payment-requests', {
        requestId,
        amount: '10.100000000000000001',
        currency: 'USDT',
        network: 'TRC20',
        walletAddress: 'GroupHistoryWallet',
        reason: 'Group payment history',
        ...overrides,
      }).expect(201);
      return requestId;
    };
    const originalName = (await db.query('SELECT name FROM users WHERE id=$1', [ids.userA])).rows[0]
      .name;
    try {
      await put(root, '/api/financial-member', {
        memberId: ids.userB,
        expectedMemberId: null,
      }).expect(200);
      const combined = await create(userA, { members: [{ memberId: ids.userA2, amount: '20.2' }] });
      const own = await create(adminA, { reason: 'Admin own payment' });
      const outside = await create(userB, { reason: 'Other group payment', amount: '900' });
      for (const id of [combined, own, outside])
        await post(userB, `/api/financial/bid-payment-requests/${id}/process`, {
          transactionReference: `reference-${id}`,
        }).expect(201);
      const pending = await create(userA, { reason: 'Pending group payment' });
      const denied = await create(userA, {
        reason: 'Denied group payment',
        members: [{ memberId: ids.userA2, amount: '20.2' }],
      });
      await post(userB, `/api/financial/bid-payment-requests/${denied}/reject`, {
        note: 'Please correct the request',
      }).expect(201);

      await supertest(app).get(path).expect(401);
      for (const login of [userA, userA2]) {
        const personal = await history(login);
        assert.equal(personal.length, 2);
        assert.ok(
          personal.every((row) => row.memberId === (login === userA ? ids.userA : ids.userA2)),
        );
        assert.ok(personal.every((row) => row.allocations.length === 1));
        assert.ok(personal.some((row) => row.id === denied && row.status === 'DENIED'));
        assert.ok(!personal.some((row) => row.id === pending));
      }
      const rows = await history(adminA);
      assert.equal(rows.length, 5);
      assert.deepEqual(
        new Set(rows.map((row) => row.memberId)),
        new Set([ids.adminA, ids.userA, ids.userA2]),
      );
      assert.ok(
        rows
          .filter((row) => row.status === 'PROCESSED')
          .every((row) => row.processedAt && row.transactionId),
      );
      const rejectedRows = rows.filter((row) => row.id === denied);
      assert.equal(rejectedRows.length, 2);
      assert.ok(
        rejectedRows.every(
          (row) =>
            row.status === 'DENIED' &&
            row.denialNote === 'Please correct the request' &&
            !row.transactionId,
        ),
      );
      assert.deepEqual(
        rejectedRows.map((row) => row.amount),
        ['10.100000000000000001', '20.200000000000000000'],
      );
      assert.ok(!rows.some((row) => row.id === pending));
      const combinedRows = rows.filter((row) => row.id === combined);
      assert.equal(combinedRows.length, 2);
      assert.deepEqual(
        combinedRows.map((row) => row.amount),
        ['10.100000000000000001', '20.200000000000000000'],
      );
      assert.ok(
        combinedRows.every(
          (row) => row.requestAmount === '30.300000000000000001' && row.allocations.length === 2,
        ),
      );
      assert.deepEqual(await history(adminA, `?adminId=${ids.adminB}&ownerId=${ids.userB}`), rows);
      assert.deepEqual(
        (await history(otherAdmin)).map((row) => row.id),
        [outside],
      );
      for (const login of [root, userB]) assert.equal((await history(login)).length, 6);
      await adminA.agent.get('/api/financial/bid-payment-requests').expect(403);
      await post(adminA, `/api/financial/bid-payment-requests/${pending}/process`, {}).expect(403);
      await post(adminA, `/api/financial/bid-payment-requests/${pending}/reject`, {
        note: 'Unauthorized',
      }).expect(403);

      await db.query("UPDATE users SET name='Renamed group member' WHERE id=$1", [ids.userA]);
      assert.equal(
        (await history(adminA)).find((row) => row.memberId === ids.userA)!.memberName,
        originalName,
      );

      // Transfers change access to each member's payment, including nested amounts.
      await db.query('UPDATE users SET admin_id=$1 WHERE id=$2', [ids.adminB, ids.userA2]);
      const groupA = await history(adminA);
      const groupB = await history(otherAdmin);
      assert.equal(groupA.length, 3);
      assert.equal(groupB.length, 3);
      const visibleA = groupA.find((row) => row.id === combined)!;
      const visibleB = groupB.find((row) => row.id === combined)!;
      assert.equal(visibleA.requestAmount, '10.100000000000000001');
      assert.equal(visibleB.requestAmount, '20.200000000000000000');
      assert.deepEqual(
        visibleA.allocations.map((row) => row.memberId),
        [ids.userA],
      );
      assert.deepEqual(
        visibleB.allocations.map((row) => row.memberId),
        [ids.userA2],
      );
      const deniedA = groupA.find((row) => row.id === denied)!;
      const deniedB = groupB.find((row) => row.id === denied)!;
      assert.equal(deniedA.requestAmount, '10.100000000000000001');
      assert.equal(deniedB.requestAmount, '20.200000000000000000');
      assert.deepEqual(
        deniedA.allocations.map((row) => row.memberId),
        [ids.userA],
      );
      assert.deepEqual(
        deniedB.allocations.map((row) => row.memberId),
        [ids.userA2],
      );
      assert.ok(groupA.every((row) => row.memberId !== ids.userA2 && row.memberId !== ids.userB));
      assert.ok(groupB.every((row) => row.memberId !== ids.userA && row.memberId !== ids.adminA));
      assert.ok(
        (await history(root))
          .filter((row) => row.id === combined)
          .every((row) => row.allocations.length === 2),
      );

      // An admin designated as finance keeps global history only while designated.
      await put(root, '/api/financial-member', {
        memberId: ids.adminA,
        expectedMemberId: ids.userB,
      }).expect(200);
      assert.equal((await history(adminA)).length, 6);
      assert.deepEqual(
        (await history(userB)).map((row) => row.id),
        [outside],
      );
      await put(root, '/api/financial-member', {
        memberId: null,
        expectedMemberId: ids.adminA,
      }).expect(200);
      assert.deepEqual(await history(adminA), groupA);
      assert.equal((await history(root)).length, 6);
    } finally {
      await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
      await db.query('UPDATE users SET admin_id=$1 WHERE id=$2', [ids.adminA, ids.userA2]);
      await db.query('UPDATE users SET name=$1 WHERE id=$2', [originalName, ids.userA]);
      await db.query('DELETE FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])', [
        requestIds,
      ]);
    }
  },
);

check(
  'super admins manage multiple asset managers and assign finance in member editing',
  async () => {
    const first = { name: 'Nora Williams', email: 'nora@workspace.local' };
    const second = { name: 'Eli Bennett', email: 'eli@workspace.local' };
    let brokerId: string | undefined;
    try {
      await userA.agent.get('/api/assets').expect(403);
      await userA2.agent.get('/api/assets').expect(403);
      await put(adminA, `/api/users/${ids.userA}`, {
        ...first,
        isAssetManager: true,
        expectedAssetManager: false,
      }).expect(403);
      await put(root, `/api/users/${ids.userA}`, {
        ...first,
        isAssetManager: true,
        expectedAssetManager: false,
        isFinancial: true,
        expectedFinanceMemberId: null,
      }).expect(200);
      await put(root, `/api/users/${ids.userA2}`, {
        ...second,
        isAssetManager: true,
        expectedAssetManager: false,
      }).expect(200);
      for (const login of [userA, userA2]) {
        assert.equal(
          (await login.agent.get('/api/auth/session').expect(200)).body.user.isAssetManager,
          true,
        );
        await login.agent.get('/api/assets').expect(200);
        await login.agent.get('/api/assets/options').expect(200);
      }
      assert.equal((await userA.agent.get('/api/auth/session')).body.user.isFinancial, true);
      const broker = await post(userA, '/api/assets/brokers', {
        name: 'Manager test',
        location: '',
      }).expect(201);
      brokerId = broker.body.id;
      await put(userA2, `/api/assets/brokers/${brokerId}`, {
        name: 'Updated by manager',
        location: '',
      }).expect(200);
      await userA.agent.get('/api/users').expect(403);
      await put(adminA, `/api/users/${ids.userA2}`, second).expect(403);
      await put(root, `/api/users/${ids.userA2}`, {
        ...second,
        isAssetManager: false,
        expectedAssetManager: false,
      }).expect(409);
      await put(root, `/api/users/${ids.userA2}`, {
        ...second,
        isFinancial: true,
        expectedFinanceMemberId: null,
      }).expect(409);
      await put(root, `/api/users/${ids.userA2}`, {
        ...second,
        isFinancial: true,
        expectedFinanceMemberId: ids.userA,
      }).expect(200);
      assert.equal((await userA.agent.get('/api/auth/session')).body.user.isFinancial, false);
      assert.equal((await userA2.agent.get('/api/auth/session')).body.user.isFinancial, true);
      await put(root, `/api/users/${ids.userA}`, {
        ...first,
        isAssetManager: false,
        expectedAssetManager: true,
      }).expect(200);
      await userA.agent.get('/api/assets').expect(403);
      await userA2.agent.get('/api/assets').expect(200);
      await put(root, `/api/users/${ids.userA2}`, {
        ...second,
        isAssetManager: false,
        expectedAssetManager: true,
        isFinancial: false,
        expectedFinanceMemberId: ids.userA2,
      }).expect(200);
      await userA2.agent.get('/api/assets').expect(403);
      assert.equal((await userA2.agent.get('/api/auth/session')).body.user.isFinancial, false);
    } finally {
      await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
      await db.query('UPDATE users SET is_asset_manager=false WHERE id=ANY($1::uuid[])', [
        [ids.userA, ids.userA2],
      ]);
      if (brokerId) await db.query('DELETE FROM asset_brokers WHERE id=$1', [brokerId]);
    }
  },
);

check('pending bid payments can only be edited or removed by their requester', async () => {
  const requestIds: string[] = [];
  const fields = {
    amount: '10.100000000000000001',
    currency: 'USDT',
    network: 'TRC20',
    walletAddress: 'OriginalWallet',
    reason: 'Original payment request',
    members: [{ memberId: ids.userA2, amount: '20.2' }],
  };
  const create = async (login = userA) => {
    const requestId = crypto.randomUUID();
    requestIds.push(requestId);
    return (await post(login, '/api/bid-payment-requests', { requestId, ...fields }).expect(201))
      .body;
  };
  const remove = (login: Login, id: string, expectedVersion = 1) =>
    login.agent
      .delete(`/api/bid-payment-requests/${id}`)
      .set('X-CSRF-Token', login.csrf)
      .send({ expectedVersion });
  const read = async (login: Login, id: string) =>
    (await login.agent.get('/api/bid-payment-requests').expect(200)).body.find(
      (row: { id: string }) => row.id === id,
    );
  try {
    await put(root, '/api/financial-member', {
      memberId: ids.userB,
      expectedMemberId: null,
    }).expect(200);
    const original = await create();
    const path = `/api/bid-payment-requests/${original.id}`;
    const changes = {
      ...fields,
      expectedVersion: original.version,
      amount: '0.100000000000000001',
      currency: 'BTC',
      network: 'Bitcoin',
      walletAddress: 'UpdatedWallet',
      reason: 'Corrected payment request',
      members: [{ memberId: ids.adminA, amount: '0.2' }],
    };
    const anonymous = supertest.agent(app);
    const anonymousSession = await anonymous.get('/api/auth/session').expect(200);
    await anonymous
      .put(path)
      .set('X-CSRF-Token', anonymousSession.body.csrfToken)
      .send(changes)
      .expect(401);
    await userA.agent.put(path).send(changes).expect(403);
    await userA.agent.delete(path).send({ expectedVersion: 1 }).expect(403);
    for (const login of [userA2, adminA, userB, root]) {
      const status = login === root ? 403 : 404;
      await put(login, path, changes).expect(status);
      await remove(login, original.id).expect(status);
    }
    await put(userA, '/api/bid-payment-requests/not-an-id', changes).expect(400);
    await remove(userA, crypto.randomUUID()).expect(404);
    for (const invalid of [
      { amount: '0' },
      { amount: '-1' },
      { walletAddress: 'not a wallet' },
      { reason: '' },
      { requesterId: ids.adminA },
      { expectedVersion: 0 },
      { expectedVersion: undefined },
      { members: [{ memberId: ids.userB, amount: '1' }] },
      { members: [{ memberId: ids.userA, amount: '1' }] },
      {
        members: [
          { memberId: ids.userA2, amount: '1' },
          { memberId: ids.userA2, amount: '2' },
        ],
      },
      { amount: '999999999999999999', members: [{ memberId: ids.userA2, amount: '1' }] },
    ]) {
      await put(userA, path, { ...changes, ...invalid }).expect(400);
      assert.deepEqual(await read(userA, original.id), original);
    }
    const updated = (await put(userA, path, changes).expect(200)).body;
    assert.equal(updated.id, original.id);
    assert.equal(updated.createdAt, original.createdAt);
    assert.equal(updated.version, 2);
    assert.equal(updated.status, 'PENDING');
    assert.equal(updated.amount, '0.300000000000000001');
    for (const field of ['currency', 'network', 'walletAddress', 'reason'] as const)
      assert.equal(updated[field], changes[field]);
    assert.deepEqual(
      updated.allocations.map((row: { memberId: string }) => row.memberId),
      [ids.userA, ids.adminA],
    );
    assert.equal(await read(userA2, original.id), undefined);
    assert.equal((await read(adminA, original.id)).amount, updated.amount);
    const reminder = (
      await userB.agent.get('/api/financial/bid-payment-requests').expect(200)
    ).body.find((row: { id: string }) => row.id === original.id);
    assert.deepEqual(reminder, updated);
    await put(userA, path, changes).expect(409);
    await remove(userA, original.id).expect(409);
    await post(userB, `/api/financial/bid-payment-requests/${original.id}/process`, {
      expectedVersion: 1,
    }).expect(409);
    await post(userB, `/api/financial/bid-payment-requests/${original.id}/reject`, {
      expectedVersion: 1,
      note: 'Stale review',
    }).expect(409);
    await remove(userA, original.id, 2).expect(200);
    for (const login of [userA, adminA]) assert.equal(await read(login, original.id), undefined);
    assert.equal(
      (await db.query('SELECT id FROM bid_payment_transactions WHERE request_id=$1', [original.id]))
        .rowCount,
      0,
    );
    assert.ok(
      !(await userB.agent.get('/api/financial/bid-payment-requests')).body.some(
        (row: { id: string }) => row.id === original.id,
      ),
    );
    await post(userB, `/api/financial/bid-payment-requests/${original.id}/process`, {}).expect(404);

    const adminRequest = await create(adminA);
    const adminUpdated = (
      await put(adminA, `/api/bid-payment-requests/${adminRequest.id}`, {
        ...fields,
        expectedVersion: 1,
        amount: '15',
        members: [],
      }).expect(200)
    ).body;
    assert.equal(adminUpdated.allocations.length, 1);
    assert.equal(adminUpdated.amount, '15.000000000000000000');
    await remove(adminA, adminRequest.id, 2).expect(200);

    for (const decision of ['process', 'reject']) {
      const request = await create();
      await post(userB, `/api/financial/bid-payment-requests/${request.id}/${decision}`, {
        expectedVersion: 1,
        ...(decision === 'reject' ? { note: 'Already reviewed' } : {}),
      }).expect(201);
      const decided = await read(userA, request.id);
      await put(userA, `/api/bid-payment-requests/${request.id}`, {
        ...fields,
        expectedVersion: 1,
        amount: '99',
      }).expect(409);
      await remove(userA, request.id).expect(409);
      assert.deepEqual(await read(userA, request.id), decided);
    }

    for (const action of ['edit', 'remove']) {
      const request = await create();
      const results = await Promise.all([
        action === 'edit'
          ? put(userA, `/api/bid-payment-requests/${request.id}`, {
              ...fields,
              expectedVersion: 1,
              amount: '99',
            })
          : remove(userA, request.id),
        post(userB, `/api/financial/bid-payment-requests/${request.id}/process`, {
          expectedVersion: 1,
        }),
      ]);
      assert.ok(
        (results[0].status === 200 && results[1].status === (action === 'edit' ? 409 : 404)) ||
          (results[0].status === 409 && results[1].status === 201),
        `Unexpected ${action}/process results: ${results.map((result) => result.status)}`,
      );
      const transactions = (
        await db.query(
          'SELECT id FROM bid_payment_transactions WHERE request_id=$1 AND status=2',
          [request.id],
        )
      ).rowCount;
      assert.equal(transactions, results[1].status === 201 ? 2 : 0);
    }
  } finally {
    await db.query('UPDATE financial_settings SET member_id=NULL WHERE id=1');
    await db.query('DELETE FROM bid_payment_transactions WHERE request_id=ANY($1::uuid[])', [
      requestIds,
    ]);
  }
});

check(
  'bulk daily bids save atomically and preserve owner, status and conflict checks',
  async () => {
    const profileIds: string[] = [];
    const date = '2026-11-23';
    try {
      for (const ownerId of [ids.userA, ids.userA, ids.userA, ids.userB])
        profileIds.push(
          (await post(root, '/api/profiles', { name: 'Bulk entry profile', ownerId }).expect(201))
            .body.id,
        );
      const [first, second, inactive, other] = profileIds;
      await db.query("UPDATE profiles SET status='Deprecated' WHERE id=$1", [inactive]);
      const entry = (profileId: string, count: number, expectedCount: number | null = null) => ({
        profileId,
        count,
        expectedCount,
      });
      const save = (login: Login, entries: object[]) =>
        put(login, '/api/bids/bulk', { date, entries });
      const counts = async () =>
        (
          await db.query(
            'SELECT profile_id,count FROM profile_bids WHERE profile_id=ANY($1::uuid[]) AND bid_date=$2 ORDER BY profile_id',
            [profileIds, date],
          )
        ).rows;
      await save(userA, [entry(first, 12), entry(second, 0)]).expect(200);
      const initial = await counts();
      assert.equal(initial.length, 2);
      for (const login of [adminA, root]) await save(login, [entry(first, 99, 12)]).expect(403);
      await userA.agent
        .put('/api/bids/bulk')
        .send({ date, entries: [entry(first, 99, 12)] })
        .expect(403);
      for (const entries of [
        [],
        [entry(first, -1, 12)],
        [entry(first, 1.5, 12)],
        [entry(first, 1000001, 12)],
        [entry(first, 1, 12), entry(first, 2, 12)],
      ])
        await save(userA, entries).expect(400);
      await save(userA, [entry(first, 20, 12), entry(inactive, 4)]).expect(400);
      await save(userA, [entry(first, 20, 12), entry(other, 4)]).expect(404);
      await save(userA, [entry(first, 20, 12), entry(second, 30, null)]).expect(409);
      assert.deepEqual(await counts(), initial, 'Any failed row must roll back the whole batch.');
      const concurrent = await Promise.all([
        save(userA, [entry(first, 20, 12), entry(second, 30, 0)]),
        save(userA, [entry(second, 40, 0), entry(first, 50, 12)]),
      ]);
      assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
      const totals = new Map((await counts()).map((row) => [row.profile_id, row.count]));
      assert.ok(
        (totals.get(first) === 20 && totals.get(second) === 30) ||
          (totals.get(first) === 50 && totals.get(second) === 40),
      );
      await put(userA, '/api/bids/bulk', {
        date: '2026-11-20',
        entries: [entry(first, 3), entry(second, 5)],
      }).expect(200);
      assert.equal(
        (
          await db.query(
            'SELECT sum(count)::int AS count FROM profile_bids WHERE profile_id=ANY($1::uuid[]) AND bid_date=$2',
            [profileIds, '2026-11-20'],
          )
        ).rows[0].count,
        8,
      );
    } finally {
      await db.query('DELETE FROM profile_bids WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
    }
  },
);

check(
  'daily reminders persist once per period and respect timezone, account role and read state',
  async () => {
    const { ensureDailyReminders } = await import('../server/notifications');
    const user = (await userA.agent.get('/api/auth/session').expect(200)).body.user;
    const actor = { ...user, timeZone: 'America/New_York' };
    const read = async () =>
      (await userA.agent.get('/api/notifications').expect(200)).body.items.filter(
        (item: { reminderDate?: string }) => item.reminderDate,
      );
    try {
      await ensureDailyReminders(actor, 'Asia/Tokyo', new Date('2026-11-23T13:59:59Z'));
      assert.deepEqual(await read(), []);
      await Promise.all(
        Array.from({ length: 3 }, () =>
          ensureDailyReminders(actor, 'Asia/Tokyo', new Date('2026-11-23T14:00:00Z')),
        ),
      );
      const [morning] = await read();
      assert.equal((await read()).length, 1);
      assert.equal(morning.reminderPeriod, 'MORNING');
      assert.equal(morning.reminderDate, '2026-11-23');
      await post(userA2, `/api/notifications/${morning.id}/read`, {}).expect(404);
      await post(userA, `/api/notifications/${morning.id}/read`, {}).expect(200);
      await ensureDailyReminders(actor, 'UTC', new Date('2026-11-23T22:59:59Z'));
      assert.ok((await read())[0].readAt);
      await ensureDailyReminders(actor, 'UTC', new Date('2026-11-23T23:00:00Z'));
      const notices = await read();
      assert.equal(notices.length, 2);
      assert.equal(notices[0].reminderPeriod, 'EVENING');
      assert.equal(notices[0].readAt, null);
      for (const restricted of [
        { ...actor, role: 'SUPER_ADMIN' },
        { ...actor, accountStatus: 'PENDING' },
      ])
        await ensureDailyReminders(restricted, 'UTC', new Date('2026-11-25T23:00:00Z'));
      assert.equal((await read()).length, 2);
      await userA.agent.get('/api/notifications?timeZone=Not-A-Timezone').expect(400);
      await userA.agent.get('/api/notifications?timeZone=America%2FNew_York').expect(200);
    } finally {
      await db.query(
        'DELETE FROM user_notifications WHERE user_id=$1 AND reminder_date IS NOT NULL',
        [user.id],
      );
    }
  },
);

check(
  'daily bid entry is personal while reports show all teams to super admins and one team to admins',
  async () => {
    const profileIds: string[] = [];
    try {
      for (const ownerId of [ids.adminA, ids.userA, ids.userA2, ids.userB]) {
        const profile = await post(root, '/api/profiles', {
          name: `Assigned bid profile ${ownerId}`,
          ownerId,
        }).expect(201);
        profileIds.push(profile.body.id);
      }
      const date = '2026-11-20';
      for (const [login, ownerId, profileId, count] of [
        [adminA, ids.adminA, profileIds[0], 7],
        [userA, ids.userA, profileIds[1], 7],
        [userA2, ids.userA2, profileIds[2], 11],
        [userB, ids.userB, profileIds[3], 17],
      ] as const) {
        for (const filters of ['', `&ownerId=${ids.userA2}`, `&adminId=${ids.adminB}`]) {
          const response = await login.agent.get(`/api/bids?date=${date}${filters}`).expect(200);
          assert.deepEqual(
            response.body.map((entry: { profileId: string }) => entry.profileId),
            [profileId],
          );
          assert.ok(response.body.every((entry: { ownerId: string }) => entry.ownerId === ownerId));
        }
        await put(login, '/api/bids', { profileId, date, count, expectedCount: null }).expect(200);
        const response = await login.agent.get(`/api/bids?date=${date}`).expect(200);
        assert.equal(response.body[0].count, count);
        const interview = await post(login, '/api/interviews', {
          ...interviewData(null, ownerId),
          profileId,
          startsAt: `${date}T15:00:00.000Z`,
          scheduledDate: date,
        }).expect(201);
        await db.query('UPDATE interviews SET scheduled_date=$1 WHERE id=$2', [
          date,
          interview.body.id,
        ]);
      }
      await put(adminA, '/api/bids', {
        profileId: profileIds[1],
        date,
        count: 99,
        expectedCount: 7,
      }).expect(403);
      for (const filters of ['', `&ownerId=${ids.adminA}`, `&adminId=${ids.adminA}`]) {
        assert.deepEqual(
          (await root.agent.get(`/api/bids?date=${date}${filters}`).expect(200)).body,
          [],
        );
      }
      const report = await adminA.agent
        .get(`/api/profile-analytics?from=${date}&to=${date}&timeZone=UTC`)
        .expect(200);
      assert.deepEqual(
        new Set(report.body.profiles.map((p: { id: string }) => p.id)),
        new Set(profileIds.slice(0, 3)),
      );
      assert.equal(report.body.totals.bids, 25);
      assert.equal(report.body.totals.interviews, 3);
      const allTeams = await root.agent
        .get(`/api/profile-analytics?from=${date}&to=${date}&timeZone=UTC`)
        .expect(200);
      assert.deepEqual(
        new Set(allTeams.body.profiles.map((p: { id: string }) => p.id)),
        new Set(profileIds),
      );
      assert.equal(allTeams.body.totals.bids, 42);
      assert.equal(allTeams.body.totals.interviews, 4);
      for (const [filters, expectedProfiles, expectedBids] of [
        [`adminId=${ids.adminA}`, profileIds.slice(0, 3), 25],
        [`adminId=${ids.adminB}`, [profileIds[3]], 17],
        [`ownerId=${ids.userB}`, [profileIds[3]], 17],
      ] as const) {
        const filtered = await root.agent
          .get(`/api/profile-analytics?from=${date}&to=${date}&timeZone=UTC&${filters}`)
          .expect(200);
        assert.deepEqual(
          new Set(filtered.body.profiles.map((p: { id: string }) => p.id)),
          new Set(expectedProfiles),
        );
        assert.equal(filtered.body.totals.bids, expectedBids);
        assert.equal(filtered.body.totals.interviews, expectedProfiles.length);
      }
      const otherTeam = await adminA.agent
        .get(`/api/profile-analytics?from=${date}&to=${date}&timeZone=UTC&adminId=${ids.adminB}`)
        .expect(200);
      assert.deepEqual(otherTeam.body.profiles, []);
      assert.equal(otherTeam.body.totals.bids, 0);
      assert.equal(otherTeam.body.totals.interviews, 0);
      const adminReport = await root.agent
        .get(`/api/profile-analytics?from=${date}&to=${date}&timeZone=UTC&ownerRole=ADMIN`)
        .expect(200);
      assert.deepEqual(
        adminReport.body.profiles.map((p: { id: string }) => p.id),
        [profileIds[0]],
      );
      assert.equal(adminReport.body.totals.bids, 7);
      assert.equal(adminReport.body.totals.interviews, 1);
    } finally {
      await db.query('DELETE FROM interviews WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profile_bids WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
    }
  },
);

check(
  'profile deletion removes only unused records within the actor scope and preserves activity',
  async () => {
    const profileIds: string[] = [];
    const createProfile = async (ownerId: string) => {
      const response = await post(root, '/api/profiles', {
        name: 'Duplicate profile',
        ownerId,
      }).expect(201);
      profileIds.push(response.body.id);
      return response.body.id as string;
    };
    const remove = (login: Login, id: string) =>
      login.agent.delete(`/api/profiles/${id}`).set('X-CSRF-Token', login.csrf);
    try {
      const original = await createProfile(ids.userA);
      for (const login of [userA2, userB]) await remove(login, original).expect(404);
      const otherTeam = await createProfile(ids.userB);
      await remove(adminA, otherTeam).expect(404);
      await userA.agent.delete(`/api/profiles/${original}`).expect(403);
      await remove(root, 'not-a-uuid').expect(400);
      await remove(root, crypto.randomUUID()).expect(404);
      for (const [login, ownerId] of [
        [userA, ids.userA],
        [adminA, ids.adminA],
        [adminA, ids.userA],
        [root, ids.adminA],
        [root, ids.userB],
      ] as const) {
        const duplicate = await createProfile(ownerId);
        assert.deepEqual((await remove(login, duplicate).expect(200)).body, { ok: true });
        await root.agent.get(`/api/profiles/${duplicate}`).expect(404);
        await remove(login, duplicate).expect(404);
        await root.agent.get(`/api/profiles/${original}`).expect(200);
        const options = (await root.agent.get('/api/options').expect(200)).body;
        assert.ok(!options.profiles.some((profile: { id: string }) => profile.id === duplicate));
      }

      const withBids = await createProfile(ids.userA);
      await put(userA, '/api/bids', {
        profileId: withBids,
        date: '2026-11-20',
        count: 0,
        expectedCount: null,
      }).expect(200);
      const withInterview = await createProfile(ids.userA);
      const interview = await post(userA, '/api/interviews', {
        ...interviewData(null, ids.userA),
        profileId: withInterview,
        status: 'CANCELLED',
      }).expect(201);
      const withJob = await createProfile(ids.userA);
      const job = await post(userA, '/api/jobs', {
        ...jobData(null, ids.userA),
        profileId: withJob,
      }).expect(201);
      for (const [login, id] of [
        [root, withBids],
        [userA, withInterview],
        [adminA, withJob],
      ] as const) {
        const response = await remove(login, id).expect(409);
        assert.match(response.body.error, /saved bids, interviews, or jobs/);
        await root.agent.get(`/api/profiles/${id}`).expect(200);
      }
      assert.deepEqual(
        (await db.query('SELECT count FROM profile_bids WHERE profile_id=$1', [withBids])).rows,
        [{ count: 0 }],
      );
      assert.equal(
        (await db.query('SELECT profile_id FROM interviews WHERE id=$1', [interview.body.id]))
          .rows[0].profile_id,
        withInterview,
      );
      assert.equal(
        (await db.query('SELECT profile_id FROM jobs WHERE id=$1', [job.body.id])).rows[0]
          .profile_id,
        withJob,
      );
    } finally {
      await db.query('DELETE FROM jobs WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM interviews WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profile_bids WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
    }
  },
);

check('dashboard last work day skips empty dates and respects scope and local dates', async () => {
  const profileIds: string[] = [];
  const interviewIds: string[] = [];
  const activity = async (login: Login, filters: Record<string, string> = {}) => {
    const query = new URLSearchParams({
      date: '2030-01-07',
      timeZone: 'America/New_York',
      ...filters,
    });
    return (await login.agent.get(`/api/dashboard?${query}`).expect(200)).body
      .activity as DashboardActivity;
  };
  const counts = (data: DashboardActivity, ownerId: string) => {
    const row = data.users.find((row) => row.ownerId === ownerId)!;
    assert.ok(row, 'The activity must include the selected user.');
    return [row.bidsLastWorkDay, row.interviewsLastWorkDay];
  };
  const addInterview = async (ownerId: string, startsAt: string, status = 'SCHEDULED') => {
    const response = await post(root, '/api/interviews', {
      ...interviewData(null, ownerId),
      startsAt,
      status,
    }).expect(201);
    interviewIds.push(response.body.id);
    await db.query('UPDATE interviews SET scheduled_date=$1 WHERE id=$2', [
      dateInZone(startsAt, 'America/New_York'),
      response.body.id,
    ]);
    return response.body.id as string;
  };
  try {
    for (const ownerId of [ids.userA, ids.userA, ids.userB]) {
      const response = await post(root, '/api/profiles', {
        name: 'Last work day test',
        ownerId,
        address: '',
        dob: null,
        originDl: false,
        hired: false,
        usesBidder: false,
        note: '',
        status: 'Active',
      }).expect(201);
      profileIds.push(response.body.id);
    }
    for (const [date, count] of [
      ['2030-01-04', 7],
      ['2030-01-05', 0],
      ['2030-01-06', 0],
      ['2030-01-07', 100],
      ['2030-01-08', 200],
    ] as const) {
      await put(userA, '/api/bids', {
        profileId: profileIds[0],
        date,
        count,
        expectedCount: null,
      }).expect(200);
    }
    await put(userA, '/api/bids', {
      profileId: profileIds[1],
      date: '2030-01-04',
      count: 5,
      expectedCount: null,
    }).expect(200);
    await put(userB, '/api/bids', {
      profileId: profileIds[2],
      date: '2030-01-06',
      count: 30,
      expectedCount: null,
    }).expect(200);
    await addInterview(ids.userA, '2030-01-04T16:00:00Z', 'COMPLETED');
    await addInterview(ids.userA, '2030-01-05T04:59:59Z'); // Still Friday in New York.
    await addInterview(ids.userA, '2030-01-05T16:00:00Z', 'CANCELLED');
    await addInterview(ids.userA, '2030-01-06T16:00:00Z', 'CANCELLED');
    await addInterview(ids.userA, '2030-01-07T16:00:00Z'); // Today is excluded.
    await addInterview(ids.userB, '2030-01-07T04:59:59Z');

    for (const [login, filters] of [
      [userA, {}],
      [adminA, {}],
      [root, { ownerId: ids.userA }],
      [root, { adminId: ids.adminA }],
    ] as [Login, Record<string, string>][]) {
      const data = await activity(login, filters);
      assert.equal(data.lastWorkDay, '2030-01-04');
      assert.deepEqual(counts(data, ids.userA), [12, 2]);
    }
    const otherTeam = await activity(userB);
    assert.equal(otherTeam.lastWorkDay, '2030-01-06');
    assert.deepEqual(counts(otherTeam, ids.userB), [30, 1]);
    const allTeams = await activity(root);
    assert.equal(allTeams.lastWorkDay, '2030-01-06');
    assert.deepEqual(counts(allTeams, ids.userA), [0, 0], 'All rows use the same selected date.');
    assert.deepEqual(counts(allTeams, ids.userB), [30, 1]);
    for (const [login, filters] of [
      [adminA, { adminId: ids.adminB }],
      [userA, { ownerId: ids.userB }],
    ] as [Login, Record<string, string>][]) {
      const data = await activity(login, filters);
      assert.equal(data.lastWorkDay, null, 'A hidden team must not affect the work date.');
      assert.deepEqual(data.users, []);
    }

    // Work on a weekend qualifies; zero bids and cancelled interviews do not.
    await put(userA, '/api/bids', {
      profileId: profileIds[0],
      date: '2030-01-06',
      count: 4,
      expectedCount: 0,
    }).expect(200);
    const weekend = await activity(userA);
    assert.equal(weekend.lastWorkDay, '2030-01-06');
    assert.deepEqual(counts(weekend, ids.userA), [4, 0]);
    await put(userA, '/api/bids', {
      profileId: profileIds[0],
      date: '2030-01-06',
      count: 0,
      expectedCount: 4,
    }).expect(200);
    assert.equal((await activity(userA)).lastWorkDay, '2030-01-04');
    await addInterview(ids.userA, '2030-01-05T17:00:00Z', 'FAILED');
    const interviewOnly = await activity(userA);
    assert.equal(interviewOnly.lastWorkDay, '2030-01-05');
    assert.deepEqual(counts(interviewOnly, ids.userA), [0, 1]);

    // Fallback is not limited to the current week or month.
    const olderWork = await activity(userA, { date: '2030-03-01' });
    assert.equal(olderWork.lastWorkDay, '2030-01-08');
    assert.deepEqual(counts(olderWork, ids.userA), [200, 0]);
    assert.equal(olderWork.users[0].bidsWeek, 0);
    assert.equal(olderWork.users[0].bidsMonth, 0);
    const noHistory = await activity(userA, { date: '1900-01-01' });
    assert.equal(noHistory.lastWorkDay, null);
    assert.deepEqual(counts(noHistory, ids.userA), [0, 0]);

    // A 25-hour work day includes both repeated hours and ends at local midnight.
    for (const startsAt of [
      '2030-11-03T05:30:00Z',
      '2030-11-03T06:30:00Z',
      '2030-11-04T04:59:59Z',
      '2030-11-04T05:00:00Z',
    ])
      await addInterview(ids.userA, startsAt);
    const newYork = await activity(userA, { date: '2030-11-04' });
    assert.equal(newYork.lastWorkDay, '2030-11-03');
    assert.deepEqual(counts(newYork, ids.userA), [0, 3]);
    const utc = await activity(userA, { date: '2030-11-04', timeZone: 'UTC' });
    assert.equal(utc.lastWorkDay, '2030-11-03');
    assert.deepEqual(counts(utc, ids.userA), [0, 2]);

    const adminProfile = await post(adminA, '/api/profiles', {
      name: 'Admin dashboard activity',
      ownerId: ids.adminA,
    }).expect(201);
    profileIds.push(adminProfile.body.id);
    await put(adminA, '/api/bids', {
      profileId: adminProfile.body.id,
      date: '2030-01-06',
      count: 13,
      expectedCount: null,
    }).expect(200);
    await addInterview(ids.adminA, '2030-01-06T16:00:00Z');
    const superAdminTeam = await activity(root, { adminId: ids.adminA });
    assert.equal(superAdminTeam.lastWorkDay, '2030-01-06');
    assert.deepEqual(counts(superAdminTeam, ids.adminA), [13, 1]);
    const adminTeam = await activity(adminA);
    assert.equal(adminTeam.lastWorkDay, '2030-01-05');
    assert.ok(adminTeam.users.every((row) => row.ownerId !== ids.adminA));
    assert.deepEqual((await activity(adminA, { ownerId: ids.adminA })).users, []);
  } finally {
    await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
    await db.query('DELETE FROM profile_bids WHERE profile_id=ANY($1::uuid[])', [profileIds]);
    await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
  }
});

check('dashboard and profile reports count interviews by scheduled date', async () => {
  const profileIds: string[] = [];
  const interviewIds: string[] = [];
  try {
    const profile = await post(userA, '/api/profiles', {
      name: 'Interview scheduled date test',
      ownerId: ids.userA,
      address: '',
      dob: null,
      originDl: false,
      hired: false,
      usesBidder: false,
      note: '',
      status: 'Active',
    }).expect(201);
    profileIds.push(profile.body.id);
    for (const [createdAt, startsAt, linked, status, candidateId] of [
      ['2040-11-18T04:59:59Z', '2040-11-18T16:00:00Z', true, 'SCHEDULED', null],
      ['2040-11-18T05:00:00Z', '2041-01-01T16:00:00Z', true, 'SCHEDULED', null],
      ['2040-11-19T04:59:59Z', '2041-01-02T16:00:00Z', true, 'FAILED', ids.candidates[0]],
      ['2040-11-19T05:00:00Z', '2040-11-18T16:00:00Z', true, 'SCHEDULED', null],
      ['2040-11-18T16:00:00Z', '2041-01-03T16:00:00Z', false, 'SCHEDULED', null],
      ['2040-11-19T05:00:00Z', '2040-11-18T16:00:00Z', false, 'SCHEDULED', null],
      ['2040-11-18T16:00:00Z', '2041-01-04T16:00:00Z', true, 'CANCELLED', null],
    ] as const) {
      const response = await post(userA, '/api/interviews', {
        ...interviewData(candidateId, ids.userA),
        profileId: linked ? profile.body.id : null,
        startsAt,
        status,
      }).expect(201);
      interviewIds.push(response.body.id);
      await db.query('UPDATE interviews SET scheduled_date=$1 WHERE id=$2', [
        dateInZone(createdAt, 'America/New_York'),
        response.body.id,
      ]);
    }

    const report = async (timeZone: string, period = 'day', profileId = profile.body.id) =>
      (
        await userA.agent
          .get(
            `/api/profile-analytics?${new URLSearchParams({
              from: '2040-11-18',
              to: '2040-11-18',
              timeZone,
              period,
              ...(profileId ? { profileId } : {}),
            })}`,
          )
          .expect(200)
      ).body;
    for (const period of ['day', 'week', 'month']) {
      const data = await report('America/New_York', period);
      assert.equal(data.totals.interviews, 2);
      assert.equal(data.profiles[0].selfInterviews, 1);
      assert.equal(data.profiles[0].candidateInterviews, 1);
      assert.equal(data.series[0].interviews, 2);
    }
    const utcReport = await report('UTC');
    assert.equal(utcReport.totals.interviews, 2);
    assert.equal(utcReport.profiles[0].selfInterviews, 1);
    assert.equal(utcReport.profiles[0].candidateInterviews, 1);
    assert.equal((await report('America/New_York', 'day', '')).unlinkedInterviews, 1);
    assert.equal((await report('America/New_York', 'day', profile.body.id)).unlinkedInterviews, 0);

    const activity = async (date: string) =>
      (await userA.agent.get(`/api/dashboard?date=${date}&timeZone=America%2FNew_York`).expect(200))
        .body.activity as DashboardActivity;
    const today = await activity('2040-11-18');
    const row = today.users.find((user) => user.ownerId === ids.userA)!;
    assert.equal(row.interviewsToday, 3);
    assert.equal(row.interviewsYesterday, 1);
    const tomorrow = await activity('2040-11-19');
    assert.equal(tomorrow.lastWorkDay, '2040-11-18');
    assert.equal(
      tomorrow.users.find((user) => user.ownerId === ids.userA)!.interviewsLastWorkDay,
      3,
    );
    await db.query('UPDATE interviews SET starts_at=$1 WHERE id=$2', [
      '2042-01-01T12:00:00Z',
      interviewIds[1],
    ]);
    assert.equal((await report('America/New_York')).totals.interviews, 2);
    assert.equal(
      (await activity('2040-11-18')).users.find((user) => user.ownerId === ids.userA)!
        .interviewsToday,
      3,
    );
  } finally {
    await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
    await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
  }
});

check(
  'profiles, daily bids and analytics preserve ownership, dates, rates and linked names',
  async () => {
    const savedAvatar = (await db.query('SELECT avatar FROM users WHERE id=$1', [ids.userA]))
      .rows[0].avatar;
    const profileIds: string[] = [];
    const interviewIds: string[] = [];
    let jobId: string | undefined;
    const input = {
      name: 'Profile analytics test',
      ownerId: ids.userA,
      address: '123 Profile Street',
      dob: '1990-04-12',
      originDl: true,
      hired: false,
      usesBidder: true,
      note: 'Profile note',
      status: 'Active',
    };
    try {
      await db.query('UPDATE users SET avatar=$1 WHERE id=$2', [gifData, ids.userA]);
      const profileId = (await post(userA, '/api/profiles', input).expect(201)).body.id;
      profileIds.push(profileId);
      profileIds.push(
        (
          await post(userA, '/api/profiles', {
            ...input,
            name: 'Second profile',
            usesBidder: undefined,
          }).expect(201)
        ).body.id,
      );
      await post(userA, '/api/profiles', { ...input, ownerId: ids.userB }).expect(403);
      await post(userA, '/api/profiles', { ...input, dob: '2026-02-30' }).expect(400);
      await post(userA, '/api/profiles', { ...input, dob: '2999-01-01' }).expect(400);
      for (const login of [userA, adminA, root]) {
        const profile = (await login.agent.get(`/api/profiles/${profileId}`).expect(200)).body;
        assert.equal(profile.address, input.address);
        assert.equal(profile.dob, input.dob);
        assert.equal(profile.originDl, true);
        assert.equal(profile.usesBidder, true);
      }
      assert.equal(
        (await userA.agent.get(`/api/profiles/${profileIds[1]}`)).body.usesBidder,
        false,
      );
      await put(userA, `/api/profiles/${profileId}`, { ...input, usesBidder: undefined }).expect(
        200,
      );
      assert.equal((await userA.agent.get(`/api/profiles/${profileId}`)).body.usesBidder, true);
      await put(userA, `/api/profiles/${profileId}`, { ...input, usesBidder: 'true' }).expect(400);
      for (const login of [userA2, userB]) {
        await login.agent.get(`/api/profiles/${profileId}`).expect(404);
        await put(login, `/api/profiles/${profileId}`, input).expect(404);
        assert.ok(
          !(await login.agent.get('/api/options')).body.profiles.some(
            (p: { id: string }) => p.id === profileId,
          ),
        );
      }
      const bid = { profileId, date: '2026-11-18', count: 20, expectedCount: null };
      await put(userA2, '/api/bids', bid).expect(404);
      await put(userB, '/api/bids', bid).expect(404);
      await put(adminA, '/api/bids', bid).expect(403);
      await put(root, '/api/bids', bid).expect(403);
      for (const count of [-1, 1.5, 1000001])
        await put(userA, '/api/bids', { ...bid, count }).expect(400);
      await put(userA, '/api/bids', { ...bid, date: '2026-02-30' }).expect(400);
      await put(userA, '/api/bids', bid).expect(200);
      await put(userA, '/api/bids', bid).expect(409);
      const concurrent = await Promise.all(
        [30, 40].map((count) => put(userA, '/api/bids', { ...bid, count, expectedCount: 20 })),
      );
      assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
      const saved = (await userA.agent.get('/api/bids?date=2026-11-18')).body.find(
        (b: { profileId: string }) => b.profileId === profileId,
      );
      await put(adminA, '/api/bids', { ...bid, expectedCount: saved.count }).expect(403);
      await put(root, '/api/bids', { ...bid, expectedCount: saved.count }).expect(403);
      await put(userA, '/api/bids', { ...bid, expectedCount: saved.count }).expect(200);
      await put(userA, '/api/bids', { ...bid, date: '2026-11-19', count: 10 }).expect(200);
      await put(userA, '/api/bids', { ...bid, profileId: profileIds[1], count: 12 }).expect(200);
      for (const usesBidder of ['true', 'false']) {
        const rows = (
          await userA.agent.get(`/api/bids?date=2026-11-18&usesBidder=${usesBidder}`).expect(200)
        ).body;
        assert.deepEqual(
          rows.map((p: { profileId: string }) => p.profileId),
          [profileIds[usesBidder === 'true' ? 0 : 1]],
        );
        assert.equal(rows[0].usesBidder, usesBidder === 'true');
        assert.equal(rows[0].ownerId, ids.userA);
      }
      await userA.agent.get('/api/bids?date=2026-11-18&usesBidder=invalid').expect(400);
      for (const [startsAt, status, candidateId] of [
        ['2026-11-18T04:59:00Z', 'COMPLETED', null],
        ['2026-11-18T05:00:00Z', 'COMPLETED', null],
        ['2026-11-19T04:59:00Z', 'FAILED', ids.candidates[0]],
        ['2026-11-18T15:00:00Z', 'CANCELLED', ids.candidates[0]],
        ['2026-11-19T05:00:00Z', 'SCHEDULED', null],
      ]) {
        interviewIds.push(
          (
            await post(userA, '/api/interviews', {
              ...interviewData(candidateId, ids.userA),
              profileId,
              startsAt,
              status,
            }).expect(201)
          ).body.id,
        );
      }
      await db.query(
        "UPDATE interviews SET scheduled_date=(starts_at AT TIME ZONE 'America/New_York')::date WHERE id=ANY($1::uuid[])",
        [interviewIds],
      );
      await post(userA2, '/api/interviews', {
        ...interviewData(null, ids.userA2),
        profileId,
      }).expect(403);
      await post(userA2, '/api/jobs', { ...jobData(null, ids.userA2), profileId }).expect(403);
      await post(userA, '/api/jobs', {
        ...jobData(null, ids.userA),
        profileName: 'Not a profile',
      }).expect(400);
      jobId = (
        await post(userA, '/api/jobs', {
          ...jobData(null, ids.userA),
          profileId,
          profileName: 'Ignored spoofed name',
        }).expect(201)
      ).body.id;
      await put(userA, `/api/profiles/${profileId}`, {
        ...input,
        name: 'Renamed profile',
        hired: true,
      }).expect(200);
      assert.equal(
        (await userA.agent.get(`/api/jobs?profileId=${profileId}`)).body.find(
          (j: { id: string }) => j.id === jobId,
        ).profileName,
        'Renamed profile',
      );
      assert.equal(
        (await userA.agent.get(`/api/interviews?profileId=${profileId}`)).body[0].profileName,
        'Renamed profile',
      );
      assert.equal((await userA.agent.get(`/api/profiles/${profileId}`)).body.interviewCount, 4);
      await assert.rejects(
        db.query('UPDATE jobs SET owner_id=$1 WHERE id=$2', [ids.userA2, jobId]),
        { code: '23503' },
      );
      const analytics = (login: Login, query: Record<string, string> = {}) =>
        login.agent.get(
          `/api/profile-analytics?${new URLSearchParams(Object.fromEntries(Object.entries({ profileId, from: '2026-11-18', to: '2026-11-18', period: 'day', timeZone: 'America/New_York', ...query }).filter(([, value]) => value)))}`,
        );
      for (const login of [userA, adminA, root]) {
        const result = await analytics(login).expect(200);
        assert.deepEqual(result.body.totals, {
          bids: 20,
          interviews: 2,
          schedulingRate: 10,
          bidsPerInterview: 10,
        });
        assert.equal(result.body.profiles[0].name, 'Renamed profile');
        assert.equal(result.body.profiles[0].ownerId, ids.userA);
        assert.equal(result.body.profiles[0].adminId, ids.adminA);
        assert.equal(result.body.profiles[0].adminName, 'Maya Chen');
        assert.deepEqual(result.body.ownerAvatars, { [ids.userA]: gifData });
        assert.equal(result.body.profiles[0].usesBidder, true);
        assert.equal(result.body.profiles[0].bids, 20);
        assert.equal(result.body.profiles[0].selfInterviews, 1);
        assert.equal(result.body.profiles[0].candidateInterviews, 1);
        assert.equal(result.body.series[0].ownBids, 0);
        assert.equal(result.body.series[0].bidderBids, 20);
        assert.equal(result.body.series[0].selfInterviews, 1);
        assert.equal(result.body.series[0].candidateInterviews, 1);
        assert.equal('bidderGroups' in result.body, false);
      }
      for (const period of ['day', 'week', 'month']) {
        const combined = (await analytics(root, { profileId: '', ownerId: ids.userA, period }))
          .body;
        assert.equal(combined.totals.bids, 32);
        assert.deepEqual(combined.ownerAvatars, { [ids.userA]: gifData });
        assert.equal(combined.totals.interviews, 2);
        assert.equal(combined.series[0].bids, 32);
        assert.equal(combined.series[0].schedulingRate, 6.25);
        assert.equal(combined.series[0].ownBids, 12);
        assert.equal(combined.series[0].bidderBids, 20);
        assert.equal(combined.series[0].selfInterviews, 1);
        assert.equal(combined.series[0].candidateInterviews, 1);
        const filtered = (
          await analytics(root, { profileId: '', ownerId: ids.userA, period, usesBidder: 'false' })
        ).body;
        assert.equal(filtered.totals.bids, 12);
        assert.equal(filtered.profiles[0].id, profileIds[1]);
        assert.equal(filtered.profiles.length, 1);
        assert.equal(filtered.series[0].ownBids, 12);
        assert.equal(filtered.series[0].bidderBids, 0);
        assert.equal(filtered.series[0].selfInterviews, 0);
        assert.equal(filtered.series[0].candidateInterviews, 0);
      }
      assert.equal((await analytics(userA, { usesBidder: 'false' })).body.profiles.length, 0);
      // Deprecating a profile must not remove its historical bids or interviews from reports.
      await put(userA, `/api/profiles/${profileId}`, {
        ...input,
        name: 'Renamed profile',
        hired: true,
        status: 'Deprecated',
      }).expect(200);
      for (const login of [userA, adminA, root]) {
        const report = (await analytics(login).expect(200)).body;
        assert.equal(report.totals.bids, 20);
        assert.equal(report.totals.interviews, 2);
        assert.equal(report.profiles[0].status, 'Deprecated');
        assert.equal(report.profiles[0].selfInterviews, 1);
        assert.equal(report.profiles[0].candidateInterviews, 1);
        const ownerReport = (
          await analytics(login, { profileId: '', ownerId: ids.userA }).expect(200)
        ).body;
        assert.equal(ownerReport.totals.bids, 32);
        assert.equal(ownerReport.totals.interviews, 2);
      }
      await put(userA, `/api/profiles/${profileId}`, {
        ...input,
        name: 'Renamed profile',
        hired: true,
      }).expect(200);
      // Overview sums all profiles by owner and also includes unlinked interviews.
      interviewIds.push(
        (
          await post(userA, '/api/interviews', {
            ...interviewData(null, ids.userA),
            profileId: null,
            startsAt: '2026-11-18T16:00:00Z',
          }).expect(201)
        ).body.id,
      );
      const overviewPath = '/api/dashboard?date=2026-11-18&timeZone=America%2FNew_York';
      for (const [date, count] of [
        ['2026-10-26', 2],
        ['2026-10-31', 3],
        ['2026-11-01', 5],
        ['2026-11-16', 7],
        ['2026-11-22', 11],
        ['2026-11-30', 13],
        ['2026-12-01', 17],
        ['2026-12-06', 19],
      ] as const) {
        await put(userA, '/api/bids', { ...bid, date, count }).expect(200);
      }
      for (const startsAt of [
        '2026-11-01T03:59:59Z',
        '2026-11-01T04:00:00Z',
        '2026-12-01T04:59:59Z',
        '2026-12-01T05:00:00Z',
      ]) {
        interviewIds.push(
          (
            await post(userA, '/api/interviews', {
              ...interviewData(null, ids.userA),
              profileId: null,
              startsAt,
            }).expect(201)
          ).body.id,
        );
      }
      await db.query(
        "UPDATE interviews SET scheduled_date=(starts_at AT TIME ZONE 'America/New_York')::date WHERE id=ANY($1::uuid[])",
        [interviewIds],
      );
      for (const login of [userA, adminA, root]) {
        const overview = (await login.agent.get(`${overviewPath}&ownerId=${ids.userA}`).expect(200))
          .body.activity;
        assert.equal(overview.date, '2026-11-18');
        assert.equal(overview.yesterday, '2026-11-17');
        assert.equal(overview.weekFrom, '2026-11-16');
        assert.equal(overview.weekTo, '2026-11-22');
        assert.equal(overview.lastWeekFrom, '2026-11-09');
        assert.equal(overview.lastWeekTo, '2026-11-15');
        assert.equal(overview.monthFrom, '2026-11-01');
        assert.equal(overview.monthTo, '2026-11-30');
        assert.equal(overview.timeZone, 'America/New_York');
        assert.equal(overview.users.length, 1);
        const row = overview.users[0];
        assert.equal(row.ownerId, ids.userA);
        assert.equal(row.adminId, ids.adminA);
        assert.equal(row.bidsToday, 32);
        assert.equal(row.bidsYesterday, 0);
        assert.equal(row.bidsLastWeek, 0);
        assert.equal(row.bidsWeek, 60);
        assert.equal(row.bidsMonth, 78);
        assert.equal(row.ownerAvatar, gifData);
        const meetings = (
          await db.query(
            "SELECT to_char(scheduled_date,'YYYY-MM-DD') AS scheduled_date FROM interviews WHERE owner_id=$1 AND status<>'CANCELLED'",
            [ids.userA],
          )
        ).rows;
        const dates = meetings.map((i: { scheduled_date: string }) => i.scheduled_date);
        assert.equal(
          row.interviewsToday,
          dates.filter((date: string) => date === '2026-11-18').length,
        );
        assert.equal(
          row.interviewsYesterday,
          dates.filter((date: string) => date === '2026-11-17').length,
        );
        assert.equal(
          row.interviewsLastWeek,
          dates.filter((date: string) => date >= '2026-11-09' && date <= '2026-11-15').length,
        );
        assert.equal(
          row.interviewsWeek,
          dates.filter((date: string) => date >= '2026-11-16' && date <= '2026-11-22').length,
        );
        assert.ok(row.interviewsToday >= 3);
        assert.equal(
          row.interviewsMonth,
          dates.filter((date: string) => date >= '2026-11-01' && date <= '2026-11-30').length,
        );
      }
      // Calendar weeks can cross month boundaries; both ranges must stay complete.
      for (const [date, bidsToday, bidsWeek, bidsMonth] of [
        ['2026-11-01', 5, 10, 78],
        ['2026-11-30', 13, 49, 78],
        ['2026-12-01', 17, 49, 36],
      ] as const) {
        const overview = (
          await userA.agent
            .get(`/api/dashboard?date=${date}&timeZone=America%2FNew_York`)
            .expect(200)
        ).body.activity;
        assert.deepEqual(
          [overview.users[0].bidsToday, overview.users[0].bidsWeek, overview.users[0].bidsMonth],
          [bidsToday, bidsWeek, bidsMonth],
        );
        const dates = (
          await db.query(
            "SELECT to_char(scheduled_date,'YYYY-MM-DD') AS scheduled_date FROM interviews WHERE owner_id=$1 AND status<>'CANCELLED'",
            [ids.userA],
          )
        ).rows.map((i: { scheduled_date: string }) => i.scheduled_date);
        assert.equal(
          overview.users[0].interviewsWeek,
          dates.filter((d: string) => d >= overview.weekFrom && d <= overview.weekTo).length,
        );
        assert.equal(
          overview.users[0].interviewsMonth,
          dates.filter((d: string) => d >= overview.monthFrom && d <= overview.monthTo).length,
        );
      }
      // Yesterday and the previous Monday–Sunday stay complete across DST, months, and years.
      for (const [date, count] of [
        ['2026-12-27', 23],
        ['2026-12-28', 29],
        ['2026-12-31', 31],
        ['2027-01-01', 37],
      ] as const) {
        await put(userA, '/api/bids', { ...bid, date, count }).expect(200);
      }
      for (const [startsAt, status] of [
        ['2026-10-26T03:59:59Z', 'COMPLETED'],
        ['2026-10-26T04:00:00Z', 'COMPLETED'],
        ['2026-11-01T05:30:00Z', 'COMPLETED'],
        ['2026-11-01T06:30:00Z', 'FAILED'],
        ['2026-11-01T12:00:00Z', 'CANCELLED'],
        ['2026-11-02T04:59:59Z', 'COMPLETED'],
        ['2026-11-02T05:00:00Z', 'COMPLETED'],
        ['2026-12-28T04:59:59Z', 'COMPLETED'],
        ['2026-12-28T05:00:00Z', 'COMPLETED'],
        ['2027-01-01T04:59:59Z', 'COMPLETED'],
        ['2027-01-01T05:00:00Z', 'COMPLETED'],
      ]) {
        interviewIds.push(
          (
            await post(userA, '/api/interviews', {
              ...interviewData(null, ids.userA),
              profileId: null,
              startsAt,
              status,
            }).expect(201)
          ).body.id,
        );
      }
      await db.query(
        "UPDATE interviews SET scheduled_date=(starts_at AT TIME ZONE 'America/New_York')::date WHERE id=ANY($1::uuid[])",
        [interviewIds],
      );
      const interviewDates = (
        await db.query(
          "SELECT to_char(scheduled_date,'YYYY-MM-DD') AS scheduled_date FROM interviews WHERE owner_id=$1 AND status<>'CANCELLED'",
          [ids.userA],
        )
      ).rows.map((i: { scheduled_date: string }) => i.scheduled_date);
      for (const [date, yesterday, lastWeekFrom, lastWeekTo, bidsYesterday, bidsLastWeek] of [
        ['2026-11-01', '2026-10-31', '2026-10-19', '2026-10-25', 3, 0],
        ['2026-11-02', '2026-11-01', '2026-10-26', '2026-11-01', 5, 10],
        ['2026-11-19', '2026-11-18', '2026-11-09', '2026-11-15', 32, 0],
        ['2026-11-23', '2026-11-22', '2026-11-16', '2026-11-22', 11, 60],
        ['2026-12-01', '2026-11-30', '2026-11-23', '2026-11-29', 13, 0],
        ['2026-12-07', '2026-12-06', '2026-11-30', '2026-12-06', 19, 49],
        ['2027-01-01', '2026-12-31', '2026-12-21', '2026-12-27', 31, 23],
      ] as const) {
        const overview = (
          await userA.agent
            .get(`/api/dashboard?date=${date}&timeZone=America%2FNew_York`)
            .expect(200)
        ).body.activity;
        assert.equal(overview.yesterday, yesterday);
        assert.equal(overview.lastWeekFrom, lastWeekFrom);
        assert.equal(overview.lastWeekTo, lastWeekTo);
        const row = overview.users[0];
        assert.equal(row.bidsYesterday, bidsYesterday, `Yesterday's bids on ${date}`);
        assert.equal(row.bidsLastWeek, bidsLastWeek, `Last week's bids on ${date}`);
        assert.equal(
          row.interviewsYesterday,
          interviewDates.filter((d: string) => d === yesterday).length,
        );
        assert.equal(
          row.interviewsLastWeek,
          interviewDates.filter((d: string) => d >= lastWeekFrom && d <= lastWeekTo).length,
        );
        if (date === '2026-11-02')
          assert.ok(
            row.interviewsYesterday >= 4,
            'Both repeated 1:30 AM rounds and the final minute of the 25-hour day count.',
          );
      }
      for (const login of [userA2, userB]) {
        assert.deepEqual(
          (await login.agent.get(`${overviewPath}&ownerId=${ids.userA}`).expect(200)).body.activity
            .users,
          [],
        );
      }
      assert.deepEqual(
        (await adminA.agent.get(`${overviewPath}&adminId=${ids.adminB}`).expect(200)).body.activity
          .users,
        [],
      );
      const peerActivity = (await userA2.agent.get(overviewPath).expect(200)).body.activity.users;
      assert.equal(peerActivity.length, 1);
      assert.equal(peerActivity[0].ownerId, ids.userA2);
      assert.equal(peerActivity[0].adminId, ids.adminA);
      assert.equal(peerActivity[0].bidsToday, 0);
      assert.equal(peerActivity[0].bidsYesterday, 0);
      assert.equal(peerActivity[0].bidsLastWeek, 0);
      assert.equal(peerActivity[0].bidsWeek, 0);
      assert.equal(peerActivity[0].bidsMonth, 0);
      const adminActivity = (await adminA.agent.get(overviewPath).expect(200)).body.activity.users;
      assert.ok(!adminActivity.some((row: { ownerId: string }) => row.ownerId === ids.adminA));
      assert.ok(!adminActivity.some((row: { ownerId: string }) => row.ownerId === ids.userB));
      assert.ok(adminActivity.every((row: { adminId: string }) => row.adminId === ids.adminA));
      const allActivity = (await root.agent.get(overviewPath).expect(200)).body.activity.users;
      for (const [ownerId, adminId] of [
        [ids.adminA, ids.adminA],
        [ids.userA, ids.adminA],
        [ids.adminB, ids.adminB],
        [ids.userB, ids.adminB],
      ]) {
        assert.equal(
          allActivity.find((row: { ownerId: string }) => row.ownerId === ownerId).adminId,
          adminId,
        );
      }
      await root.agent.get('/api/dashboard?date=2026-02-30').expect(400);
      await root.agent.get('/api/dashboard?timeZone=Invalid%2FZone').expect(400);
      await analytics(root, { usesBidder: 'invalid' }).expect(400);
      await put(userA, `/api/profiles/${profileId}`, {
        ...input,
        name: 'Renamed profile',
        usesBidder: false,
      }).expect(200);
      assert.equal((await analytics(userA)).body.totals.bids, 20);
      await put(userA, `/api/profiles/${profileId}`, {
        ...input,
        name: 'Renamed profile',
        usesBidder: true,
      }).expect(200);
      assert.equal((await analytics(userB).expect(200)).body.profiles.length, 0);
      assert.deepEqual((await analytics(userB).expect(200)).body.ownerAvatars, {});
      assert.equal((await analytics(userA, { timeZone: 'UTC' })).body.totals.interviews, 2);
      const weekly = (await analytics(root, { to: '2026-11-19', period: 'week' })).body;
      assert.equal(weekly.series[0].period, '2026-11-16');
      assert.deepEqual(weekly.totals, {
        bids: 30,
        interviews: 3,
        schedulingRate: 10,
        bidsPerInterview: 10,
      });
      assert.equal(
        (await analytics(root, { to: '2026-11-19', period: 'month' })).body.series[0].period,
        '2026-11-01',
      );
      for (const query of [
        { timeZone: 'Invalid/Zone' },
        { to: '2026-11-01' },
        { from: '2026-02-30' },
        { to: '2030-01-01' },
      ] as Record<string, string>[])
        await analytics(root, query).expect(400);
      await put(userA, `/api/profiles/${profileId}`, { ...input, status: 'LinkedIn issue' }).expect(
        200,
      );
      await put(userA, '/api/bids', { ...bid, count: 30, expectedCount: 20 }).expect(400);
      assert.equal((await analytics(userA)).body.totals.bids, 20);
      assert.ok(
        (await userA.agent.get('/api/bids?date=2026-11-18')).body.some(
          (b: { profileId: string }) => b.profileId === profileId,
        ),
      );
      assert.ok(
        !(await userA.agent.get('/api/bids?date=2026-11-20')).body.some(
          (b: { profileId: string }) => b.profileId === profileId,
        ),
      );
    } finally {
      await db.query('UPDATE users SET avatar=$1 WHERE id=$2', [savedAvatar, ids.userA]);
      if (jobId) await db.query('DELETE FROM jobs WHERE id=$1', [jobId]);
      await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
      await db.query('DELETE FROM profile_bids WHERE profile_id=ANY($1::uuid[])', [profileIds]);
      await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [profileIds]);
    }
  },
);

check(
  'candidate interview counts use local month, week, and day boundaries and calendar permissions',
  async () => {
    const candidateIds: string[] = [];
    const interviewIds: string[] = [];
    try {
      for (let index = 0; index < 2; index++) {
        const created = await post(userA, '/api/candidates', candidateData(ids.userA)).expect(201);
        candidateIds.push(created.body.id);
      }
      const candidateId = candidateIds[0];
      for (const [startsAt, status] of [
        ['2026-01-01T04:59:00Z', 'COMPLETED'], // Before the local year.
        ['2026-01-01T05:00:00Z', 'COMPLETED'],
        ['2026-11-01T03:59:00Z', 'FAILED'], // Before the local month.
        ['2026-11-01T04:00:00Z', 'CANCELLED'],
        ['2026-11-18T04:59:00Z', 'COMPLETED'], // Before the local day.
        ['2026-11-18T05:00:00Z', 'SCHEDULED'],
        ['2026-11-19T04:59:00Z', 'SCHEDULED'],
        ['2026-11-19T05:00:00Z', 'SCHEDULED'], // The next local day.
        ['2026-12-01T05:00:00Z', 'SCHEDULED'], // The next local month.
        ['2027-01-01T05:00:00Z', 'SCHEDULED'], // The next local year.
        ['2026-11-16T04:59:00Z', 'COMPLETED'], // Before the local Monday.
        ['2026-11-16T05:00:00Z', 'SCHEDULED'], // Start of the local week.
        ['2026-11-23T04:59:00Z', 'SCHEDULED'], // End of the local Sunday.
        ['2026-11-23T05:00:00Z', 'SCHEDULED'], // Start of the next week.
        ['2026-11-30T05:00:00Z', 'SCHEDULED'], // The week containing December 1.
        ['2026-12-31T15:00:00Z', 'SCHEDULED'], // The week containing January 1.
      ]) {
        const created = await post(userA, '/api/interviews', {
          ...interviewData(candidateId, ids.userA),
          confirmAvailability: true,
          startsAt,
          status,
        }).expect(201);
        interviewIds.push(created.body.id);
      }
      const teammate = await post(userA2, '/api/interviews', {
        ...interviewData(candidateId, ids.userA2),
        confirmAvailability: true,
        startsAt: '2026-11-18T15:00:00Z',
      }).expect(201);
      interviewIds.push(teammate.body.id);
      const personal = await post(userA, '/api/interviews', {
        ...interviewData(null, ids.userA),
        startsAt: '2026-11-18T15:00:00Z',
      }).expect(201);
      interviewIds.push(personal.body.id);

      const list = async (login: Login, countDate = '2026-11-18', timeZone = 'America/New_York') =>
        (
          await login.agent
            .get(
              `/api/candidates?${new URLSearchParams({ ownerId: ids.userA, countDate, timeZone })}`,
            )
            .expect(200)
        ).body as CandidateWithInterviewCounts[];
      const counts = async (login: Login, countDate?: string, timeZone?: string) =>
        (await list(login, countDate, timeZone)).find((candidate) => candidate.id === candidateId)!
          .interviewCounts;

      assert.deepEqual(await counts(userA), { month: 10, week: 6, day: 2 });
      assert.deepEqual(await counts(userA2), { month: 1, week: 1, day: 1 });
      for (const login of [root, adminA])
        assert.deepEqual(await counts(login), { month: 11, week: 7, day: 3 });
      assert.deepEqual(await list(userB), []);
      assert.deepEqual(
        (await list(userA)).find((candidate) => candidate.id === candidateIds[1])!.interviewCounts,
        { month: 0, week: 0, day: 0 },
      );
      assert.deepEqual(await counts(userA, '2026-11-18', 'UTC'), { month: 11, week: 6, day: 2 });
      assert.deepEqual(await counts(userA, '2026-11-19'), { month: 10, week: 6, day: 1 });
      assert.deepEqual(await counts(userA, '2026-11-22'), { month: 10, week: 6, day: 1 });
      assert.deepEqual(await counts(userA, '2026-11-23'), { month: 10, week: 1, day: 1 });
      assert.deepEqual(await counts(userA, '2026-12-01'), { month: 2, week: 2, day: 1 });
      assert.deepEqual(await counts(userA, '2026-12-31'), { month: 2, week: 2, day: 1 });
      assert.deepEqual(await counts(userA, '2027-01-01'), { month: 1, week: 2, day: 1 });
      assert.deepEqual(await counts(userA, '2026-11-01'), { month: 10, week: 2, day: 1 });
      assert.deepEqual(await counts(userA, '2026-11-01', 'UTC'), { month: 11, week: 2, day: 2 });
      for (const query of ['countDate=2026-02-30', 'timeZone=Invalid/Zone'])
        await userA.agent.get(`/api/candidates?${query}`).expect(400);

      await userA.agent
        .delete(`/api/interviews/${interviewIds[5]}`)
        .set('X-CSRF-Token', userA.csrf)
        .expect(200);
      assert.deepEqual(await counts(userA), { month: 9, week: 5, day: 1 });
    } finally {
      await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
      await db.query('DELETE FROM candidates WHERE id=ANY($1::uuid[])', [candidateIds]);
    }
  },
);

check('every role can save only their own timezone preference', async () => {
  await supertest(app).put('/api/auth/preferences').send({ timeZone: 'UTC' }).expect(403);
  await userA.agent.put('/api/auth/preferences').send({ timeZone: 'UTC' }).expect(403);
  for (const [login, timeZone] of [
    [root, 'UTC'],
    [adminA, 'Europe/London'],
    [userA, 'Asia/Kathmandu'],
  ] as const) {
    await put(login, '/api/auth/preferences', { timeZone }).expect(200);
    assert.equal((await login.agent.get('/api/auth/session')).body.user.timeZone, timeZone);
  }
  assert.equal((await userA2.agent.get('/api/auth/session')).body.user.timeZone, null);
  await put(userA, '/api/auth/preferences', { timeZone: 'Invalid/Zone' }).expect(400);
  await put(userA, '/api/auth/preferences', { timeZone: 'UTC', id: ids.userA2 }).expect(400);
  await put(userA, '/api/auth/preferences', { timeZone: 'UTC', role: 'SUPER_ADMIN' }).expect(400);
  assert.equal((await userA.agent.get('/api/auth/session')).body.user.timeZone, 'Asia/Kathmandu');
  for (const login of [root, adminA, userA])
    await put(login, '/api/auth/preferences', { timeZone: null }).expect(200);
});

check(
  'appearance persists per account and preference updates preserve unrelated settings',
  async () => {
    await supertest(app).put('/api/auth/preferences').send({ theme: 'dark' }).expect(403);
    await userA.agent.put('/api/auth/preferences').send({ theme: 'dark' }).expect(403);
    for (const login of [root, adminA, userA]) {
      assert.equal((await login.agent.get('/api/auth/session')).body.user.theme, 'system');
      await put(login, '/api/auth/preferences', {
        timeZone: 'Europe/London',
        theme: 'dark',
      }).expect(200);
      await put(login, '/api/auth/preferences', { theme: 'light' }).expect(200);
      const light = (await login.agent.get('/api/auth/session')).body.user;
      assert.equal(light.theme, 'light');
      assert.equal(light.timeZone, 'Europe/London');
      await put(login, '/api/auth/preferences', { timeZone: null }).expect(200);
      assert.equal((await login.agent.get('/api/auth/session')).body.user.theme, 'light');
      const nextSession = await signIn(light.email);
      assert.equal((await nextSession.agent.get('/api/auth/session')).body.user.theme, 'light');
      assert.equal(
        (await db.query('SELECT theme FROM users WHERE id=$1', [light.id])).rows[0].theme,
        'light',
      );
      for (const invalid of [
        {},
        { theme: null },
        { theme: 'automatic' },
        { theme: 'dark', id: ids.userA2 },
      ]) {
        await put(login, '/api/auth/preferences', invalid).expect(400);
      }
      assert.equal((await login.agent.get('/api/auth/session')).body.user.theme, 'light');
      for (const theme of ['slate', 'black', 'grey']) {
        await put(login, '/api/auth/preferences', { theme }).expect(200);
        const savedSession = await signIn(light.email);
        const saved = (await savedSession.agent.get('/api/auth/session')).body.user;
        assert.equal(saved.theme, theme);
        assert.equal(saved.timeZone, null);
        assert.equal(
          (await db.query('SELECT theme FROM users WHERE id=$1', [light.id])).rows[0].theme,
          theme,
        );
      }
      await put(login, '/api/auth/preferences', { theme: 'system' }).expect(200);
    }
    assert.equal((await userA2.agent.get('/api/auth/session')).body.user.theme, 'system');
  },
);

check(
  'avatars persist for every role and avatar-only writes respect account permissions',
  async () => {
    const avatar =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await supertest(app).put('/api/auth/avatar').send({ avatar }).expect(403);
    await userA.agent.put('/api/auth/avatar').send({ avatar }).expect(403);
    for (const login of [root, adminA, userA]) {
      const before = (await login.agent.get('/api/auth/session')).body.user;
      await put(login, '/api/auth/avatar', { avatar }).expect(200);
      const after = (await login.agent.get('/api/auth/session')).body.user;
      assert.equal(after.avatar, avatar);
      assert.equal(after.role, before.role);
      assert.equal(after.name, before.name);
      assert.equal(
        (await db.query('SELECT avatar FROM users WHERE id=$1', [before.id])).rows[0].avatar,
        avatar,
      );
      const signedInAgain = await signIn(before.email);
      assert.equal((await signedInAgain.agent.get('/api/auth/session')).body.user.avatar, avatar);
    }
    await put(userA, '/api/auth/avatar', { avatar, id: ids.userB }).expect(400);
    await put(userA, '/api/auth/avatar', { avatar, role: 'SUPER_ADMIN' }).expect(400);
    for (const target of [ids.userA2, ids.userB, ids.adminA, ids.root])
      await put(userA, `/api/users/${target}/avatar`, { avatar }).expect(403);
    for (const target of [ids.userB, ids.adminB, ids.root])
      await put(adminA, `/api/users/${target}/avatar`, { avatar }).expect(403);
    await put(adminA, `/api/users/${ids.userA2}/avatar`, { avatar }).expect(200);
    await put(root, `/api/users/${ids.adminB}/avatar`, { avatar }).expect(200);
    await put(root, `/api/users/${ids.root}/avatar`, { avatar }).expect(200);
    assert.equal(
      (await root.agent.get('/api/users')).body.find((u: { id: string }) => u.id === ids.adminB)
        .avatar,
      avatar,
    );
    assert.equal(
      (await userA.agent.get('/api/candidates')).body.find(
        (c: { ownerId: string }) => c.ownerId === ids.userA,
      ).ownerAvatar,
      avatar,
    );
    assert.equal((await userA.agent.get('/api/jobs')).body[0].ownerAvatar, avatar);
    assert.equal((await userA.agent.get('/api/interviews')).body[0].ownerAvatar, avatar);
    for (const image of [gifData, largeSvgData]) {
      await put(userA, '/api/auth/avatar', { avatar: image }).expect(200);
      assert.equal((await userA.agent.get('/api/auth/session')).body.user.avatar, image);
      await put(root, `/api/users/${ids.adminB}/avatar`, { avatar: image }).expect(200);
      assert.equal(
        (await db.query('SELECT avatar FROM users WHERE id=$1', [ids.adminB])).rows[0].avatar,
        image,
      );
    }
    for (const invalid of [
      'data:text/html;base64,PHN2Zz4=',
      'https://example.com/avatar.png',
      'data:image/png;base64,bm90IGFuIGltYWdl',
      'data:image/gif;base64,not-valid-base64!',
    ])
      await put(userA, '/api/auth/avatar', { avatar: invalid }).expect(400);
    assert.equal((await userA.agent.get('/api/auth/session')).body.user.avatar, largeSvgData);
    await put(userA, '/api/auth/avatar', { avatar: '' }).expect(200);
    assert.equal((await userA.agent.get('/api/auth/session')).body.user.avatar, '');
    for (const id of [ids.root, ids.adminA, ids.adminB, ids.userA2])
      await put(root, `/api/users/${id}/avatar`, { avatar: '' }).expect(200);
  },
);

check(
  'member creation and editing support avatars without clearing them on older clients',
  async () => {
    const avatar = largeSvgData;
    const created: string[] = [];
    try {
      for (const role of ['USER', 'ADMIN', 'SUPER_ADMIN']) {
        const input = {
          name: `Avatar ${role}`,
          email: `${role.toLowerCase()}@avatar.example.com`,
          password: pass,
          role,
          adminId: role === 'USER' ? ids.adminA : null,
          avatar,
        };
        const { id } = (await post(root, '/api/users', input).expect(201)).body;
        created.push(id);
        assert.equal(
          (await root.agent.get('/api/users')).body.find((u: { id: string }) => u.id === id).avatar,
          avatar,
        );
        if (role !== 'SUPER_ADMIN') {
          await put(root, `/api/users/${id}`, {
            name: input.name,
            email: input.email,
            avatar: gifData,
          }).expect(200);
          await put(root, `/api/users/${id}`, {
            name: input.name,
            email: input.email,
            avatar,
          }).expect(200);
          await put(root, `/api/users/${id}`, { name: input.name, email: input.email }).expect(200);
          assert.equal(
            (await db.query('SELECT avatar FROM users WHERE id=$1', [id])).rows[0].avatar,
            avatar,
          );
          await put(root, `/api/users/${id}`, {
            name: input.name,
            email: input.email,
            avatar: '',
          }).expect(200);
          assert.equal(
            (await db.query('SELECT avatar FROM users WHERE id=$1', [id])).rows[0].avatar,
            '',
          );
        } else {
          await put(root, `/api/users/${id}`, { name: input.name, email: input.email }).expect(403);
          await put(root, `/api/users/${id}/avatar`, { avatar: '' }).expect(200);
          assert.equal(
            (await db.query('SELECT avatar FROM users WHERE id=$1', [id])).rows[0].avatar,
            '',
          );
        }
      }
    } finally {
      await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [created]);
    }
  },
);

check('authentication, CSRF, and origin protections are enforced', async () => {
  await supertest(app).get('/api/candidates').expect(401);
  await userA.agent.post('/api/candidates').send(candidateData(ids.userA)).expect(403);
  await userA.agent
    .post('/api/candidates')
    .set('X-CSRF-Token', userA.csrf)
    .set('Origin', 'https://evil.example')
    .send(candidateData(ids.userA))
    .expect(403);
  const anon = supertest.agent(app);
  const session = await anon.get('/api/auth/session');
  await anon
    .post('/api/auth/login')
    .set('X-CSRF-Token', session.body.csrfToken)
    .send({ email: 'nora@workspace.local', password: 'incorrect' })
    .expect(401);
  await post(root, '/api/auth/setup', {
    name: 'Intruder',
    email: 'intruder@example.com',
    password: pass,
  }).expect(404);
  const { ensureSuperAdmin } = await import('../server/bootstrap');
  const bootstrap = await ensureSuperAdmin(db, { email: 'other-root@example.com', password: pass });
  assert.equal(bootstrap.created, false);
  assert.equal(bootstrap.id, ids.root);
});
check(
  'super admins see all candidates; every member sees all candidates in their admin team',
  async () => {
    const all = await root.agent.get('/api/candidates').expect(200);
    assert.equal(all.body.length, 8);
    const team = await adminA.agent.get('/api/candidates').expect(200);
    assert.equal(team.body.length, 5);
    assert.ok(team.body.every((c: { adminId: string }) => c.adminId === ids.adminA));
    const profiles = (rows: CandidateWithInterviewCounts[]) =>
      rows.map(({ interviewCounts, ...candidate }) => candidate);
    for (const member of [userA, userA2]) {
      const shared = await member.agent.get('/api/candidates').expect(200);
      assert.deepEqual(profiles(shared.body), profiles(team.body));
      const options = await member.agent.get('/api/options').expect(200);
      assert.deepEqual(
        options.body.candidates.map((c: { id: string }) => c.id).sort(),
        shared.body.map((c: { id: string }) => c.id).sort(),
      );
      const dashboard = await member.agent.get('/api/dashboard').expect(200);
      assert.equal(dashboard.body.stats.candidates, 5);
      assert.equal(dashboard.body.stats.verified, 4);
      assert.deepEqual(dashboard.body.pipeline, { inInterview: 4, hired: 1 });
      assert.deepEqual(dashboard.body.recentCandidates, profiles(shared.body));
    }
    const otherTeam = await userB.agent.get('/api/candidates').expect(200);
    assert.equal(otherTeam.body.length, 3);
    assert.ok(otherTeam.body.every((c: { adminId: string }) => c.adminId === ids.adminB));
    const teammate = await userA.agent.get(`/api/candidates?ownerId=${ids.userA2}`).expect(200);
    assert.equal(teammate.body.length, 2);
    assert.ok(teammate.body.every((c: { ownerId: string }) => c.ownerId === ids.userA2));
    const spoofed = await userA.agent.get(`/api/candidates?adminId=${ids.adminB}`).expect(200);
    assert.deepEqual(spoofed.body, []);
    const spoofedOwner = await userA.agent.get(`/api/candidates?ownerId=${ids.userB}`).expect(200);
    assert.deepEqual(spoofedOwner.body, []);
    const spoofedDashboard = await userA.agent
      .get(`/api/dashboard?adminId=${ids.adminB}`)
      .expect(200);
    assert.equal(spoofedDashboard.body.stats.candidates, 0);
    assert.deepEqual(spoofedDashboard.body.recentCandidates, []);
  },
);
check('only admins and super admins can access the member directory', async () => {
  const directory = await root.agent.get('/api/users').expect(200);
  assert.equal(directory.body.length, 6);
  assert.ok(directory.body.every((user: { id: string }) => user.id !== ids.root));
  await adminA.agent.get('/api/users').expect(200);
  await userA.agent.get('/api/users').expect(403);
  await userA.agent.get(`/api/users?adminId=${ids.adminA}`).expect(403);
  const options = await userA.agent.get('/api/options').expect(200);
  assert.ok(options.body.users.some((user: { id: string }) => user.id === ids.userA));
  assert.ok(
    options.body.candidates.some((candidate: { id: string }) => candidate.id === ids.candidates[1]),
  );
  // Dropdowns must not download full profiles, images, or calculate unused record counts.
  for (const person of [...options.body.users, ...options.body.admins]) {
    assert.equal('avatar' in person, false);
    assert.equal('candidateCount' in person, false);
    assert.equal('interviewCount' in person, false);
  }
  for (const candidate of options.body.candidates) {
    assert.equal('photo' in candidate, false);
    assert.equal('ownerAvatar' in candidate, false);
    assert.equal(typeof candidate.workingHours, 'string');
    assert.equal(typeof candidate.ownerName, 'string');
  }
});
check(
  'admins own candidates and jobs within their team while user permissions stay scoped',
  async () => {
    const candidateIds: string[] = [];
    const jobIds: string[] = [];
    const interviewIds: string[] = [];
    const input = {
      ...candidateData(ids.adminA),
      name: 'Admin-owned candidate',
      workingHours: '00:00-24:00, UTC',
    };
    try {
      const c = (await post(adminA, '/api/candidates', input).expect(201)).body.id;
      candidateIds.push(c);
      const jobInput = { ...jobData(c, ids.adminA), company: 'Admin-owned job' };
      const j = (await post(adminA, '/api/jobs', jobInput).expect(201)).body.id;
      jobIds.push(j);
      const adminOverview = (await adminA.agent.get('/api/dashboard').expect(200)).body;
      assert.deepEqual(
        adminOverview.paymentJobs.map((job: { id: string }) => job.id),
        [j],
      );
      assert.ok((await adminA.agent.get('/api/jobs').expect(200)).body.length > 1);
      assert.deepEqual(
        (await adminA.agent.get(`/api/dashboard?ownerId=${ids.userA}`).expect(200)).body
          .paymentJobs,
        [],
      );
      for (const login of [adminA, root]) {
        const candidates = (
          await login.agent
            .get(`/api/candidates?adminId=${ids.adminA}&ownerId=${ids.adminA}`)
            .expect(200)
        ).body;
        assert.equal(candidates.length, 1);
        assert.equal(candidates[0].id, c);
        assert.equal(candidates[0].adminId, ids.adminA);
        assert.equal(candidates[0].adminName, 'Maya Chen');
        const jobs = (
          await login.agent.get(`/api/jobs?adminId=${ids.adminA}&ownerId=${ids.adminA}`).expect(200)
        ).body;
        assert.equal(jobs.length, 1);
        assert.equal(jobs[0].id, j);
        assert.equal(jobs[0].ownerId, ids.adminA);
        assert.equal(jobs[0].adminId, ids.adminA);
        const dashboard = (
          await login.agent.get(`/api/dashboard?ownerId=${ids.adminA}`).expect(200)
        ).body;
        assert.equal(dashboard.stats.candidates, 1);
        assert.equal(dashboard.stats.activeJobs, 1);
        assert.equal(dashboard.paymentJobs[0].id, j);
      }
      const options = (await adminA.agent.get('/api/options').expect(200)).body;
      assert.ok(options.admins.some((member: { id: string }) => member.id === ids.adminA));
      assert.ok(!options.admins.some((member: { id: string }) => member.id === ids.adminB));
      assert.equal(
        options.candidates.find((candidate: { id: string }) => candidate.id === c).adminId,
        ids.adminA,
      );
      for (const login of [userA, userA2]) {
        assert.equal(
          (await login.agent.get(`/api/candidates?ownerId=${ids.adminA}`).expect(200)).body[0].id,
          c,
        );
        assert.ok(
          (await login.agent.get('/api/options').expect(200)).body.candidates.some(
            (candidate: { id: string }) => candidate.id === c,
          ),
        );
        assert.deepEqual(
          (await login.agent.get(`/api/jobs?ownerId=${ids.adminA}`).expect(200)).body,
          [],
        );
        await put(login, `/api/candidates/${c}`, input).expect(404);
        await put(login, `/api/jobs/${j}`, jobInput).expect(404);
        await login.agent
          .delete(`/api/candidates/${c}`)
          .set('X-CSRF-Token', login.csrf)
          .expect(404);
        await login.agent.delete(`/api/jobs/${j}`).set('X-CSRF-Token', login.csrf).expect(404);
        await post(login, '/api/candidates', input).expect(403);
        await post(login, '/api/jobs', jobInput).expect(403);
      }
      assert.deepEqual(
        (await userB.agent.get(`/api/candidates?ownerId=${ids.adminA}`).expect(200)).body,
        [],
      );
      assert.deepEqual(
        (await userB.agent.get(`/api/jobs?ownerId=${ids.adminA}`).expect(200)).body,
        [],
      );
      await post(adminA, '/api/candidates', candidateData(ids.adminB)).expect(403);
      await post(adminA, '/api/jobs', jobData(null, ids.adminB)).expect(403);
      await post(root, '/api/candidates', candidateData(ids.root)).expect(403);
      await post(root, '/api/jobs', jobData(null, ids.root)).expect(403);

      // The team's users can schedule and link the admin's shared candidate on their own records.
      interviewIds.push(
        (await post(userA, '/api/interviews', interviewData(c, ids.userA)).expect(201)).body.id,
      );
      jobIds.push((await post(userA, '/api/jobs', jobData(c, ids.userA)).expect(201)).body.id);
      await post(userB, '/api/interviews', interviewData(c, ids.userB)).expect(403);
      await post(userB, '/api/jobs', jobData(c, ids.userB)).expect(403);
      await post(root, '/api/jobs', jobData(c, ids.adminB)).expect(403);
      await post(adminA, '/api/jobs', jobData(ids.candidates[3], ids.adminA)).expect(403);

      // Ownership can move between the admin and their users without changing the candidate's team.
      await put(adminA, `/api/candidates/${c}`, { ...input, ownerId: ids.userA }).expect(200);
      await put(adminA, `/api/candidates/${c}`, input).expect(200);
      await put(root, `/api/candidates/${c}`, { ...input, ownerId: ids.adminB }).expect(400);
      await put(adminA, `/api/jobs/${j}`, {
        ...jobInput,
        ownerId: ids.userA,
        bankName: 'Updated Bank',
      }).expect(200);
      await put(adminA, `/api/jobs/${j}`, { ...jobInput, bankName: 'Updated Bank' }).expect(200);
      assert.equal(
        (await adminA.agent.get(`/api/jobs?ownerId=${ids.adminA}`).expect(200)).body[0].bankName,
        'Updated Bank',
      );

      // Payment decisions remain restricted even for an admin's own job.
      const payment = { status: 'CONFIRMED', expectedStatus: 'PENDING' };
      await put(adminA, `/api/jobs/${j}/payments/2026-12-01`, payment).expect(403);
      await put(root, `/api/jobs/${j}/payments/2026-12-01`, payment).expect(200);
      assert.equal(
        (await root.agent.get(`/api/jobs?ownerId=${ids.adminA}`).expect(200)).body[0].payments[0]
          .status,
        'CONFIRMED',
      );

      const other = (await post(root, '/api/candidates', candidateData(ids.adminB)).expect(201))
        .body.id;
      candidateIds.push(other);
      const otherJob = (await post(root, '/api/jobs', jobData(other, ids.adminB)).expect(201)).body
        .id;
      jobIds.push(otherJob);
      await put(adminA, `/api/candidates/${other}`, candidateData(ids.adminA)).expect(404);
      await put(adminA, `/api/jobs/${otherJob}`, jobData(null, ids.adminA)).expect(404);
      assert.deepEqual(
        (await adminA.agent.get(`/api/candidates?adminId=${ids.adminB}`).expect(200)).body,
        [],
      );
      assert.deepEqual(
        (await adminA.agent.get(`/api/jobs?ownerId=${ids.adminB}`).expect(200)).body,
        [],
      );

      // Database guards still reject unsupported owners independently of API validation.
      await assert.rejects(
        db.query('UPDATE candidates SET owner_id=$1 WHERE id=$2', [ids.root, c]),
        { code: '23514', constraint: 'records_owner_role' },
      );
      await assert.rejects(db.query('UPDATE jobs SET owner_id=$1 WHERE id=$2', [ids.root, j]), {
        code: '23514',
        constraint: 'records_owner_role',
      });
      await assert.rejects(
        db.query('UPDATE interviews SET owner_id=$1 WHERE id=$2', [ids.root, interviewIds[0]]),
        { code: '23514', constraint: 'records_owner_role' },
      );
      await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
      await db.query('DELETE FROM jobs WHERE id=ANY($1::uuid[])', [
        jobIds.filter((id) => id !== j),
      ]);
      await adminA.agent.delete(`/api/jobs/${j}`).set('X-CSRF-Token', adminA.csrf).expect(200);
      await adminA.agent
        .delete(`/api/candidates/${c}`)
        .set('X-CSRF-Token', adminA.csrf)
        .expect(200);
    } finally {
      await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [interviewIds]);
      await db.query('DELETE FROM jobs WHERE id=ANY($1::uuid[])', [jobIds]);
      await db.query('DELETE FROM candidates WHERE id=ANY($1::uuid[])', [candidateIds]);
    }
  },
);

check(
  'admins schedule their own interviews with team candidates or themselves and retain team boundaries',
  async () => {
    const records: string[] = [];
    const input = { ...interviewData(ids.candidates[0], ids.adminA), confirmAvailability: true };
    try {
      const own = (await post(adminA, '/api/interviews', input).expect(201)).body.id;
      records.push(own);
      const self = (
        await post(adminA, '/api/interviews', interviewData(null, ids.adminA)).expect(201)
      ).body.id;
      records.push(self);
      const other = (
        await post(root, '/api/interviews', interviewData(null, ids.adminB)).expect(201)
      ).body.id;
      records.push(other);
      for (const login of [adminA, root]) {
        const ownInterviews = (
          await login.agent
            .get(`/api/interviews?adminId=${ids.adminA}&ownerId=${ids.adminA}`)
            .expect(200)
        ).body;
        assert.deepEqual(
          ownInterviews.map((interview: { id: string }) => interview.id).sort(),
          [own, self].sort(),
        );
        assert.ok(
          ownInterviews.every(
            (interview: { ownerId: string; adminId: string; adminName: string }) =>
              interview.ownerId === ids.adminA &&
              interview.adminId === ids.adminA &&
              interview.adminName === 'Maya Chen',
          ),
        );
        const candidateCalendar = (
          await login.agent
            .get(`/api/interviews?candidateId=${ids.candidates[0]}&ownerId=${ids.adminA}`)
            .expect(200)
        ).body;
        assert.deepEqual(
          candidateCalendar.map((interview: { id: string }) => interview.id),
          [own],
        );
        const personal = (
          await login.agent.get(`/api/interviews?ownerId=${ids.adminA}&handler=MEMBER`).expect(200)
        ).body;
        assert.equal(personal[0].id, self);
        assert.equal(personal[0].candidateId, null);
      }
      for (const login of [userA, userA2, userB]) {
        assert.deepEqual(
          (await login.agent.get(`/api/interviews?ownerId=${ids.adminA}`).expect(200)).body,
          [],
        );
        await put(login, `/api/interviews/${own}`, input).expect(404);
        await login.agent
          .delete(`/api/interviews/${own}`)
          .set('X-CSRF-Token', login.csrf)
          .expect(404);
        await post(login, '/api/interviews', interviewData(null, ids.adminA)).expect(403);
      }
      await post(adminA, '/api/interviews', interviewData(null, ids.adminB)).expect(403);
      await post(adminA, '/api/interviews', { ...input, candidateId: ids.candidates[3] }).expect(
        403,
      );
      await post(root, '/api/interviews', interviewData(null, ids.root)).expect(403);
      await put(adminA, `/api/interviews/${other}`, interviewData(null, ids.adminA)).expect(404);
      assert.deepEqual(
        (await adminA.agent.get(`/api/interviews?adminId=${ids.adminB}`).expect(200)).body,
        [],
      );
      await put(adminA, `/api/interviews/${own}`, {
        ...input,
        startsAt: '2026-12-13T15:00:00.000Z',
        note: 'Admin rescheduled',
      }).expect(200);
      const updated = (
        await adminA.agent
          .get(`/api/interviews?ownerId=${ids.adminA}&candidateId=${ids.candidates[0]}`)
          .expect(200)
      ).body[0];
      assert.equal(updated.note, 'Admin rescheduled');
      assert.equal(updated.startsAt, '2026-12-13T15:00:00.000Z');
      await put(adminA, `/api/interviews/${own}`, { ...input, ownerId: ids.userA }).expect(200);
      assert.ok(
        (await userA.agent.get('/api/interviews').expect(200)).body.some(
          (interview: { id: string }) => interview.id === own,
        ),
      );
      await put(adminA, `/api/interviews/${own}`, input).expect(200);
      await adminA.agent
        .delete(`/api/interviews/${own}`)
        .set('X-CSRF-Token', adminA.csrf)
        .expect(200);
      await adminA.agent
        .delete(`/api/interviews/${self}`)
        .set('X-CSRF-Token', adminA.csrf)
        .expect(200);
    } finally {
      await db.query('DELETE FROM interviews WHERE id=ANY($1::uuid[])', [records]);
    }
  },
);

check('candidate job status defaults to In interview and cannot be empty', async () => {
  const { jobStatus: _status, ...input } = candidateData(ids.userA);
  const id = (await post(userA, '/api/candidates', input).expect(201)).body.id;
  const savedStatus = async () =>
    (await userA.agent.get('/api/candidates').expect(200)).body.find(
      (c: { id: string }) => c.id === id,
    ).jobStatus;
  try {
    assert.equal(await savedStatus(), 'IN_INTERVIEW');
    for (const jobStatus of ['IN_INTERVIEW', 'HIRED']) {
      await put(userA, `/api/candidates/${id}`, { ...input, jobStatus }).expect(200);
      assert.equal(await savedStatus(), jobStatus);
      await put(userA, `/api/candidates/${id}`, input).expect(200);
      assert.equal(await savedStatus(), jobStatus);
    }
    for (const jobStatus of [null, '', 'AVAILABLE']) {
      await put(userA, `/api/candidates/${id}`, { ...input, jobStatus }).expect(400);
      await post(userA, '/api/candidates', { ...input, jobStatus }).expect(400);
    }
    assert.equal(await savedStatus(), 'HIRED');
  } finally {
    await userA.agent.delete(`/api/candidates/${id}`).set('X-CSRF-Token', userA.csrf).expect(200);
  }
});

check(
  'candidate verification supports Testing, Verified, Senior verified, and Expert verified',
  async () => {
    const input = candidateData(ids.userA);
    const id = (await post(userA, '/api/candidates', input).expect(201)).body.id;
    const route = `/api/candidates/${id}`;
    const createdIds = [id];
    try {
      for (const status of ['VERIFIED', 'SENIOR_VERIFIED', 'EXPERT_VERIFIED', 'TESTING']) {
        await put(userA, route, { ...input, status }).expect(200);
        const created = await post(userA, '/api/candidates', { ...input, status }).expect(201);
        createdIds.push(created.body.id);
        const saved = (await userA.agent.get('/api/candidates').expect(200)).body;
        for (const candidateId of [id, created.body.id])
          assert.equal(saved.find((c: { id: string }) => c.id === candidateId).status, status);
      }
      for (const status of ['', null, 'UNKNOWN']) {
        await put(userA, route, { ...input, status }).expect(400);
        await post(userA, '/api/candidates', { ...input, status }).expect(400);
      }
    } finally {
      await db.query('DELETE FROM candidates WHERE id=ANY($1::uuid[])', [createdIds]);
    }
  },
);

check('candidate writes enforce ownership and preserve tenant boundaries', async () => {
  await post(userA, '/api/candidates', candidateData(ids.userB)).expect(403);
  await post(userA, '/api/candidates', candidateData(ids.userA2)).expect(403);
  await put(userA, `/api/candidates/${ids.candidates[1]}`, candidateData(ids.userA)).expect(404);
  await userA.agent
    .delete(`/api/candidates/${ids.candidates[1]}`)
    .set('X-CSRF-Token', userA.csrf)
    .expect(404);
  await put(adminA, `/api/candidates/${ids.candidates[3]}`, candidateData(ids.userA)).expect(404);
  await put(root, `/api/candidates/${ids.candidates[0]}`, candidateData(ids.userB)).expect(400);
  const created = await post(userA, '/api/candidates', {
    ...candidateData(ids.userA),
    photo: largeSvgData,
  }).expect(201);
  assert.equal(
    (await db.query('SELECT photo FROM candidates WHERE id=$1', [created.body.id])).rows[0].photo,
    largeSvgData,
  );
  await put(userA, `/api/candidates/${created.body.id}`, {
    ...candidateData(ids.userA),
    status: 'VERIFIED',
    photo: 'data:text/html;base64,PHN2Zz4=',
  }).expect(400);
  await put(userA, `/api/candidates/${created.body.id}`, {
    ...candidateData(ids.userA),
    photo: gifData,
  }).expect(200);
  const photo = largeSvgData;
  await put(userA, `/api/candidates/${created.body.id}`, {
    ...candidateData(ids.userA),
    status: 'VERIFIED',
    photo,
    whatsappNumber: '+1 202 555 0199',
    whatsappNumber2: '+1 202 555 0100',
    telegramId: '@qa',
  }).expect(200);
  const saved = (await userA.agent.get('/api/candidates').expect(200)).body.find(
    (c: { id: string }) => c.id === created.body.id,
  );
  assert.equal(saved.photo, photo);
  assert.equal(saved.whatsappNumber, '+1 202 555 0199');
  assert.equal(saved.whatsappNumber2, '+1 202 555 0100');
  assert.equal(saved.telegramId, '@qa');
  const shared = await userA2.agent.get('/api/candidates').expect(200);
  assert.deepEqual(
    shared.body.find((c: { id: string }) => c.id === created.body.id),
    saved,
  );
  await put(userA2, `/api/candidates/${created.body.id}`, {
    ...candidateData(ids.userA),
    whatsappNumber2: '+1 202 555 0111',
  }).expect(404);
  await put(userB, `/api/candidates/${created.body.id}`, {
    ...candidateData(ids.userA),
    whatsappNumber2: '+1 202 555 0122',
  }).expect(404);
  await put(userA, `/api/candidates/${created.body.id}`, {
    ...saved,
    whatsappNumber2: 'x'.repeat(41),
  }).expect(400);
  // Older clients can edit other fields without clearing the newly added contact.
  const { whatsappNumber2: _whatsappNumber2, ...legacyPayload } = saved;
  await put(userA, `/api/candidates/${created.body.id}`, legacyPayload).expect(200);
  const contacts = async () =>
    (
      await db.query(
        'SELECT whatsapp_number,whatsapp_number_2,telegram_id FROM candidates WHERE id=$1',
        [created.body.id],
      )
    ).rows[0];
  assert.deepEqual(await contacts(), {
    whatsapp_number: '+1 202 555 0199',
    whatsapp_number_2: '+1 202 555 0100',
    telegram_id: '@qa',
  });
  await put(userA, `/api/candidates/${created.body.id}`, {
    ...saved,
    whatsappNumber2: '',
  }).expect(200);
  assert.deepEqual(await contacts(), {
    whatsapp_number: '+1 202 555 0199',
    whatsapp_number_2: '',
    telegram_id: '@qa',
  });
  await userA.agent
    .delete(`/api/candidates/${created.body.id}`)
    .set('X-CSRF-Token', userA.csrf)
    .expect(200);
});
check(
  'users can schedule teammates’ candidates but never candidates in another admin team',
  async () => {
    const result = await post(
      userA,
      '/api/interviews',
      interviewData(ids.candidates[1], ids.userA),
    ).expect(201);
    await post(userA, '/api/interviews', interviewData(ids.candidates[3], ids.userA)).expect(403);
    await post(userA, '/api/interviews', interviewData(ids.candidates[1], ids.userA2)).expect(403);
    await post(root, '/api/interviews', interviewData(ids.candidates[3], ids.userA)).expect(403);
    await put(userA, `/api/interviews/${result.body.id}`, {
      ...interviewData(ids.candidates[1], ids.userA),
      meetingUrl: 'javascript:alert(1)',
    }).expect(400);
    await put(
      userB,
      `/api/interviews/${result.body.id}`,
      interviewData(ids.candidates[3], ids.userB),
    ).expect(404);
    await userA.agent
      .delete(`/api/interviews/${result.body.id}`)
      .set('X-CSRF-Token', userA.csrf)
      .expect(200);
  },
);
check('candidate activation enforces ownership and survives ordinary profile edits', async () => {
  const created = await post(userA, '/api/candidates', candidateData(ids.userA)).expect(201);
  const id = created.body.id;
  const route = `/api/candidates/${id}/active`;
  const activate = (login: Login, active: boolean) =>
    login.agent.patch(route).set('X-CSRF-Token', login.csrf).send({ active });
  try {
    const initial = (await userA.agent.get('/api/candidates').expect(200)).body.find(
      (c: { id: string }) => c.id === id,
    );
    assert.equal(initial.active, true);
    await userA.agent.patch(route).send({ active: false }).expect(403);
    for (const login of [userA2, userB]) await activate(login, false).expect(404);
    await adminA.agent
      .patch(`/api/candidates/${ids.candidates[3]}/active`)
      .set('X-CSRF-Token', adminA.csrf)
      .send({ active: false })
      .expect(404);
    for (const body of [{}, { active: 'false' }, { active: false, ownerId: ids.userB }]) {
      await userA.agent.patch(route).set('X-CSRF-Token', userA.csrf).send(body).expect(400);
    }
    for (const login of [userA, adminA, root]) {
      assert.equal((await activate(login, false).expect(200)).body.active, false);
      // Editing an inactive profile must not implicitly reactivate it.
      await put(userA, `/api/candidates/${id}`, {
        ...candidateData(ids.userA),
        name: 'Inactive profile updated',
      }).expect(200);
      for (const path of ['/api/candidates', '/api/options']) {
        const response = await userA2.agent.get(path).expect(200);
        const candidates = path === '/api/options' ? response.body.candidates : response.body;
        const saved = candidates.find((c: { id: string }) => c.id === id);
        assert.equal(saved.active, false);
        assert.equal(saved.name, 'Inactive profile updated');
      }
      await activate(login, true).expect(200);
    }
  } finally {
    await userA.agent.delete(`/api/candidates/${id}`).set('X-CSRF-Token', userA.csrf).expect(200);
  }
});

check(
  'inactive candidates cannot be booked or rescheduled, while interview history stays editable',
  async () => {
    const candidate = (await post(userA, '/api/candidates', candidateData(ids.userA)).expect(201))
      .body.id;
    const input = { ...interviewData(candidate, ids.userA), confirmAvailability: true };
    const interviewIds: string[] = [];
    const setActive = (active: boolean) =>
      userA.agent
        .patch(`/api/candidates/${candidate}/active`)
        .set('X-CSRF-Token', userA.csrf)
        .send({ active })
        .expect(200);
    try {
      const existing = (await post(userA, '/api/interviews', input).expect(201)).body.id;
      const other = (
        await post(userA, '/api/interviews', { ...input, candidateId: ids.candidates[0] }).expect(
          201,
        )
      ).body.id;
      interviewIds.push(existing, other);
      await setActive(false);
      for (const login of [userA, userA2, adminA, root]) {
        const ownerId = login === userA2 ? ids.userA2 : ids.userA;
        const rejected = await post(login, '/api/interviews', { ...input, ownerId }).expect(400);
        assert.match(rejected.body.error, /candidate is inactive/i);
      }
      // Reject attempts using a stale picker or changing an unrelated interview's candidate.
      await put(userA, `/api/interviews/${other}`, input).expect(400);
      await put(userA, `/api/interviews/${existing}`, {
        ...input,
        startsAt: '2026-12-13T15:00:00.000Z',
      }).expect(400);
      await put(userA, `/api/interviews/${existing}`, { ...input, durationMinutes: 90 }).expect(
        400,
      );
      await put(root, `/api/interviews/${existing}`, { ...input, ownerId: ids.userA2 }).expect(400);
      await put(userA, `/api/interviews/${existing}`, {
        ...input,
        note: 'History can still be updated.',
      }).expect(200);
      const history = await userA.agent.get(`/api/interviews?candidateId=${candidate}`).expect(200);
      assert.equal(history.body.length, 1);
      assert.equal(history.body[0].candidateName, 'Test candidate');
      assert.equal(history.body[0].note, 'History can still be updated.');
      await put(userA, `/api/interviews/${existing}`, { ...input, status: 'COMPLETED' }).expect(
        200,
      );
      await put(userA, `/api/interviews/${existing}`, input).expect(400);
      await put(userA, `/api/interviews/${existing}`, { ...input, status: 'CANCELLED' }).expect(
        200,
      );
      // Scheduling oneself remains available even while candidates are inactive.
      interviewIds.push(
        (await post(userA, '/api/interviews', interviewData(null, ids.userA)).expect(201)).body.id,
      );
      await setActive(true);
      await put(userA, `/api/interviews/${existing}`, input).expect(200);
      interviewIds.push(
        (await post(userA2, '/api/interviews', { ...input, ownerId: ids.userA2 }).expect(201)).body
          .id,
      );
    } finally {
      for (const id of interviewIds)
        await root.agent.delete(`/api/interviews/${id}`).set('X-CSRF-Token', root.csrf).expect(200);
      await userA.agent
        .delete(`/api/candidates/${candidate}`)
        .set('X-CSRF-Token', userA.csrf)
        .expect(200);
    }
  },
);

check('admin and user calendar links have the correct scope', async () => {
  const adminCalendar = await root.agent.get(`/api/interviews?adminId=${ids.adminA}`).expect(200);
  assert.equal(adminCalendar.body.length, 5);
  assert.ok(adminCalendar.body.every((i: { adminId: string }) => i.adminId === ids.adminA));
  const individual = await root.agent.get(`/api/interviews?ownerId=${ids.userA2}`).expect(200);
  assert.equal(individual.body.length, 2);
  assert.ok(individual.body.every((i: { ownerId: string }) => i.ownerId === ids.userA2));
  const denied = await adminA.agent.get(`/api/interviews?adminId=${ids.adminB}`).expect(200);
  assert.deepEqual(denied.body, []);
  const own = await userA2.agent.get('/api/interviews').expect(200);
  assert.equal(own.body.length, 2);
  await root.agent.get('/api/interviews?from=not-a-date').expect(400);
});

check(
  'candidate calendars filter by candidate while preserving scheduler, date, and team access',
  async () => {
    const personal = await post(userA, '/api/interviews', interviewData(null, ids.userA)).expect(
      201,
    );
    const route = `/api/interviews?candidateId=${ids.candidates[0]}`;
    try {
      for (const [login, count] of [
        [root, 2],
        [adminA, 2],
        [userA, 1],
        [userA2, 1],
        [userB, 0],
      ] as const) {
        const result = await login.agent.get(route).expect(200);
        assert.equal(result.body.length, count);
        assert.ok(
          result.body.every((i: { candidateId: string }) => i.candidateId === ids.candidates[0]),
        );
        assert.ok(!result.body.some((i: { id: string }) => i.id === personal.body.id));
      }
      const owner = await root.agent.get(`${route}&ownerId=${ids.userA2}`).expect(200);
      assert.equal(owner.body.length, 1);
      assert.equal(owner.body[0].ownerId, ids.userA2);
      const all = await root.agent.get(route).expect(200);
      const first = all.body[0];
      const range = new URLSearchParams({
        from: new Date(first.startsAt).toISOString(),
        to: new Date(Date.parse(first.startsAt) + first.durationMinutes * 60_000).toISOString(),
      });
      const dated = await root.agent.get(`${route}&${range}`).expect(200);
      assert.deepEqual(
        dated.body.map((i: { id: string }) => i.id),
        [first.id],
      );
      for (const [login, query] of [
        [root, `/api/interviews?candidateId=${ids.candidates[2]}`],
        [root, `/api/interviews?candidateId=${crypto.randomUUID()}`],
        [root, `${route}&adminId=${ids.adminB}`],
        [adminA, `/api/interviews?candidateId=${ids.candidates[3]}`],
        [userA, `${route}&ownerId=${ids.userA2}`],
      ] as const) {
        assert.deepEqual((await login.agent.get(query).expect(200)).body, []);
      }
      await root.agent.get('/api/interviews?candidateId=not-a-uuid').expect(400);
    } finally {
      await userA.agent
        .delete(`/api/interviews/${personal.body.id}`)
        .set('X-CSRF-Token', userA.csrf)
        .expect(200);
    }
  },
);

check(
  'calendar handler filters combine with admin, scheduler, candidate, and date scopes',
  async () => {
    const own = await post(userA, '/api/interviews', interviewData(null, ids.userA)).expect(201);
    const otherTeam = await post(userB, '/api/interviews', interviewData(null, ids.userB)).expect(
      201,
    );
    try {
      for (const [login, expected] of [
        [root, [own.body.id, otherTeam.body.id]],
        [adminA, [own.body.id]],
        [userA, [own.body.id]],
        [userA2, []],
        [userB, [otherTeam.body.id]],
      ] as const) {
        const result = await login.agent.get('/api/interviews?handler=MEMBER').expect(200);
        assert.deepEqual(
          result.body.map((interview: { id: string }) => interview.id).sort(),
          [...expected].sort(),
        );
        assert.ok(
          result.body.every(
            (interview: { candidateId: string | null; handler: string }) =>
              interview.candidateId === null && interview.handler === 'MEMBER',
          ),
        );
      }
      const personal = await root.agent
        .get(`/api/interviews?handler=MEMBER&adminId=${ids.adminA}&ownerId=${ids.userA}`)
        .expect(200);
      assert.deepEqual(
        personal.body.map((interview: { id: string }) => interview.id),
        [own.body.id],
      );
      const candidate = await root.agent
        .get(
          `/api/interviews?handler=CANDIDATE&adminId=${ids.adminA}&ownerId=${ids.userA2}&candidateId=${ids.candidates[0]}`,
        )
        .expect(200);
      assert.equal(candidate.body.length, 1);
      assert.equal(candidate.body[0].candidateId, ids.candidates[0]);
      assert.equal(candidate.body[0].handler, 'CANDIDATE');
      for (const [login, query] of [
        [root, `handler=MEMBER&candidateId=${ids.candidates[0]}`],
        [root, 'handler=MEMBER&from=2027-01-01T00:00:00Z'],
        [userA, `handler=MEMBER&ownerId=${ids.userB}`],
        [adminA, `handler=MEMBER&adminId=${ids.adminB}`],
      ] as const)
        assert.deepEqual((await login.agent.get(`/api/interviews?${query}`).expect(200)).body, []);
      await root.agent.get('/api/interviews?handler=INVALID').expect(400);
      await root.agent.get('/api/interviews?handler=MEMBER&handler=CANDIDATE').expect(400);
    } finally {
      await userA.agent
        .delete(`/api/interviews/${own.body.id}`)
        .set('X-CSRF-Token', userA.csrf)
        .expect(200);
      await userB.agent
        .delete(`/api/interviews/${otherTeam.body.id}`)
        .set('X-CSRF-Token', userB.csrf)
        .expect(200);
    }
  },
);

check(
  'only the default super admin adds shared interview steps, and scheduling rejects unconfigured steps',
  async () => {
    const initial = await userA.agent.get('/api/interview-steps').expect(200);
    for (const name of ['Phone call', 'Intro', 'Tech', 'Final'])
      assert.ok(initial.body.includes(name));
    const step = { name: 'Portfolio review' };
    await supertest(app).post('/api/interview-steps').send(step).expect(403);
    await post(userA, '/api/interview-steps', step).expect(403);
    await post(adminA, '/api/interview-steps', step).expect(403);
    await post(root, '/api/interview-steps', { name: '  ' }).expect(400);
    await post(root, '/api/interview-steps', { name: 'x'.repeat(101) }).expect(400);
    await post(root, '/api/interview-steps', step).expect(201);
    await post(root, '/api/interview-steps', { name: ' portfolio REVIEW ' }).expect(409);
    for (const member of [userA, userB]) {
      const options = await member.agent.get('/api/options').expect(200);
      assert.ok(options.body.interviewSteps.includes(step.name));
    }
    await post(userA, '/api/interviews', {
      ...interviewData(null, ids.userA),
      step: 'Unconfigured step',
    }).expect(400);
    const created = await post(userA, '/api/interviews', {
      ...interviewData(null, ids.userA),
      step: 'portfolio review',
    }).expect(201);
    try {
      const saved = (await userA.agent.get('/api/interviews').expect(200)).body.find(
        (i: { id: string }) => i.id === created.body.id,
      );
      assert.equal(saved.step, step.name);
    } finally {
      await userA.agent
        .delete(`/api/interviews/${created.body.id}`)
        .set('X-CSRF-Token', userA.csrf)
        .expect(200);
    }
  },
);

check(
  'member handlers need no candidate, and company, role, scheduler, and failed status persist',
  async () => {
    const input = interviewData(null, ids.userA);
    await post(userA, '/api/interviews', { ...input, company: '' }).expect(400);
    await post(userA, '/api/interviews', { ...input, role: '' }).expect(400);
    await post(userA, '/api/interviews', { ...input, handler: 'CANDIDATE' }).expect(400);
    await post(userA, '/api/interviews', { ...input, candidateId: ids.candidates[0] }).expect(400);
    await post(userA, '/api/interviews', { ...input, ownerId: ids.userA2 }).expect(403);
    await post(adminA, '/api/interviews', { ...input, ownerId: ids.userB }).expect(403);
    const created = await post(userA, '/api/interviews', input).expect(201);
    const route = `/api/interviews/${created.body.id}`;
    const mark = (login: Login, data = { status: 'FAILED' }) =>
      login.agent.patch(`${route}/status`).set('X-CSRF-Token', login.csrf).send(data);
    try {
      const saved = (await userA.agent.get('/api/interviews').expect(200)).body.find(
        (i: { id: string }) => i.id === created.body.id,
      );
      assert.equal(saved.handler, 'MEMBER');
      assert.equal(saved.candidateId, null);
      assert.equal(saved.candidateName, null);
      assert.equal(saved.ownerId, ids.userA);
      assert.equal(saved.company, input.company);
      assert.equal(saved.role, input.role);
      assert.ok(
        (await adminA.agent.get('/api/interviews').expect(200)).body.some(
          (i: { id: string }) => i.id === created.body.id,
        ),
      );
      assert.ok(
        !(await userB.agent.get('/api/interviews').expect(200)).body.some(
          (i: { id: string }) => i.id === created.body.id,
        ),
      );
      await userA.agent.patch(`${route}/status`).send({ status: 'FAILED' }).expect(403);
      await mark(userA2).expect(404);
      await mark(userB).expect(404);
      await mark(userA, { status: 'SCHEDULED' }).expect(400);
      await put(userA, route, { ...input, status: 'FAILED' }).expect(200);
      await put(userA, route, {
        ...interviewData(ids.candidates[1], ids.userA),
        status: 'FAILED',
      }).expect(200);
      await put(userA, route, input).expect(200);
      for (const manager of [userA, adminA, root]) await mark(manager).expect(200);
      const failed = (await userA.agent.get('/api/interviews').expect(200)).body.find(
        (i: { id: string }) => i.id === created.body.id,
      );
      assert.equal(failed.status, 'FAILED');
      assert.equal(failed.handler, 'MEMBER');
      assert.equal(failed.company, input.company);
      assert.equal(failed.role, input.role);
      assert.ok(
        !(await userA.agent.get('/api/dashboard').expect(200)).body.upcomingInterviews.some(
          (i: { id: string }) => i.id === created.body.id,
        ),
      );
      // The quick action also works for pre-upgrade records without company/role details.
      await db.query("UPDATE interviews SET company='',role='',status='SCHEDULED' WHERE id=$1", [
        created.body.id,
      ]);
      await mark(userA).expect(200);
    } finally {
      await userA.agent.delete(route).set('X-CSRF-Token', userA.csrf).expect(200);
    }
  },
);

check(
  'the default super admin renames and removes steps without losing interview history',
  async () => {
    const original = 'Management test step';
    const renamed = 'Renamed management step';
    const step = await post(root, '/api/interview-steps', { name: original }).expect(201);
    const route = `/api/interview-steps/${step.body.id}`;
    const data = { ...interviewData(null, ids.userA), step: original };
    const created = await post(userA, '/api/interviews', data).expect(201);
    const interviewRoute = `/api/interviews/${created.body.id}`;
    try {
      await supertest(app).get('/api/interview-steps/manage').expect(401);
      for (const member of [userA, adminA]) {
        await member.agent.get('/api/interview-steps/manage').expect(403);
        await put(member, route, { name: renamed }).expect(403);
        await member.agent.delete(route).set('X-CSRF-Token', member.csrf).expect(403);
      }
      const directory = await root.agent.get('/api/interview-steps/manage').expect(200);
      assert.equal(
        directory.body.find((s: { id: string }) => s.id === step.body.id).interviewCount,
        1,
      );
      await put(root, route, { name: '  ' }).expect(400);
      await put(root, route, { name: 'Tech' }).expect(409);
      await put(root, route, { name: renamed }).expect(200);
      let saved = (await userA.agent.get('/api/interviews').expect(200)).body.find(
        (i: { id: string }) => i.id === created.body.id,
      );
      assert.equal(saved.step, renamed);
      assert.ok(
        !(await userA.agent.get('/api/options').expect(200)).body.interviewSteps.includes(original),
      );
      await root.agent.delete(route).set('X-CSRF-Token', root.csrf).expect(200);
      assert.ok(
        !(await root.agent.get('/api/interview-steps/manage').expect(200)).body.some(
          (s: { id: string }) => s.id === step.body.id,
        ),
      );
      assert.ok(
        !(await userA.agent.get('/api/options').expect(200)).body.interviewSteps.includes(renamed),
      );
      await post(userA, '/api/interviews', { ...data, step: renamed }).expect(400);
      await put(userA, interviewRoute, {
        ...data,
        step: renamed,
        note: 'History preserved.',
      }).expect(200);
      saved = (await userA.agent.get('/api/interviews').expect(200)).body.find(
        (i: { id: string }) => i.id === created.body.id,
      );
      assert.equal(saved.step, renamed);
      assert.equal(saved.note, 'History preserved.');
      const restored = await post(root, '/api/interview-steps', {
        name: renamed.toLowerCase(),
      }).expect(201);
      assert.equal(restored.body.id, step.body.id);
      assert.equal(restored.body.name, renamed);
      assert.ok(
        (await userA.agent.get('/api/options').expect(200)).body.interviewSteps.includes(renamed),
      );
    } finally {
      await userA.agent.delete(interviewRoute).set('X-CSRF-Token', userA.csrf).expect(200);
      await root.agent.delete(route).set('X-CSRF-Token', root.csrf).expect(200);
    }
  },
);

check(
  'availability warnings require confirmation without bypassing ownership or saving early',
  async () => {
    const created = await post(userA, '/api/candidates', {
      ...candidateData(ids.userA),
      workingHours: 'Mon-Fri 09:00-17:00, America/New_York',
    }).expect(201);
    const candidateId = created.body.id;
    const records: string[] = [];
    const outside = { ...interviewData(candidateId, ids.userA), startsAt: '2026-11-12T21:30:00Z' };
    try {
      for (const login of [userA, adminA, root]) {
        const warning = await post(login, '/api/interviews', outside).expect(409);
        assert.equal(warning.body.code, 'AVAILABILITY_WARNING');
        assert.equal(warning.body.warning.status, 'outside');
        assert.equal(warning.body.warning.timeZone, 'America/New_York');
        const saved = await post(login, '/api/interviews', {
          ...outside,
          confirmAvailability: true,
        }).expect(201);
        records.push(saved.body.id);
        await put(login, `/api/interviews/${saved.body.id}`, {
          ...outside,
          note: 'Notes only.',
        }).expect(200);
        await put(login, `/api/interviews/${saved.body.id}`, {
          ...outside,
          startsAt: '2026-11-12T23:00:00Z',
        }).expect(409);
        assert.equal(
          new Date(
            (await db.query('SELECT starts_at FROM interviews WHERE id=$1', [saved.body.id]))
              .rows[0].starts_at,
          ).toISOString(),
          '2026-11-12T21:30:00.000Z',
        );
      }
      assert.equal(
        (
          await db.query('SELECT count(*)::int AS count FROM interviews WHERE candidate_id=$1', [
            candidateId,
          ])
        ).rows[0].count,
        3,
      );
      const inside = await post(userA, '/api/interviews', {
        ...outside,
        startsAt: '2026-11-12T21:00:00Z',
      }).expect(201);
      records.push(inside.body.id);
      await post(userB, '/api/interviews', {
        ...outside,
        ownerId: ids.userB,
        confirmAvailability: true,
      }).expect(403);
      await post(userA, '/api/interviews', { ...outside, confirmAvailability: 'true' }).expect(400);
      await put(userA, `/api/candidates/${candidateId}`, {
        ...candidateData(ids.userA),
        workingHours: '',
      }).expect(200);
      const unknown = await post(userA, '/api/interviews', outside).expect(409);
      assert.equal(unknown.body.warning.status, 'unknown');
    } finally {
      for (const id of records)
        await root.agent.delete(`/api/interviews/${id}`).set('X-CSRF-Token', root.csrf).expect(200);
      await root.agent
        .delete(`/api/candidates/${candidateId}`)
        .set('X-CSRF-Token', root.csrf)
        .expect(200);
    }
  },
);
check('jobs reject cross-team candidates and preserve validated payroll schedules', async () => {
  await post(userA, '/api/jobs', jobData(ids.candidates[3], ids.userA)).expect(403);
  const created = await post(userA, '/api/jobs', jobData(ids.candidates[1], ids.userA)).expect(201);
  const own = await userA.agent.get('/api/jobs').expect(200);
  const job = own.body.find((j: { id: string }) => j.id === created.body.id);
  assert.equal(job.laptopAddress, '123 Test Street');
  assert.equal(job.bankName, 'Citi Bank');
  assert.equal(job.payFrequency, 'BI_WEEKLY');
  assert.match(job.nextPayDate, /^\d{4}-\d{2}-\d{2}$/);
  await put(userB, `/api/jobs/${created.body.id}`, jobData(ids.candidates[3], ids.userB)).expect(
    404,
  );
  await put(userA, `/api/jobs/${created.body.id}`, {
    ...jobData(ids.candidates[1], ids.userA),
    payFrequency: 'SEMI_MONTHLY',
    payDay1: 25,
    payDay2: 15,
    payAnchor: null,
  }).expect(400);
  await put(userA, `/api/jobs/${created.body.id}`, {
    ...jobData(ids.candidates[1], ids.userA),
    payFrequency: 'MONTHLY',
    payDay1: 31,
    payAnchor: null,
    bankName: 'Cross Bank',
  }).expect(200);
  const updatedJobs = await userA.agent.get('/api/jobs').expect(200);
  assert.equal(
    updatedJobs.body.find((j: { id: string }) => j.id === created.body.id).bankName,
    'Cross Bank',
  );
  await userA.agent
    .delete(`/api/jobs/${created.body.id}`)
    .set('X-CSRF-Token', userA.csrf)
    .expect(200);
});
check(
  'dashboard retains every payment schedule and unresolved rejection within the viewer scope',
  async () => {
    const created: string[] = [];
    const input = {
      ...jobData(null, ids.userA),
      payFrequency: 'BI_WEEKLY',
      payAnchor: '2026-11-19',
    };
    try {
      for (let n = 0; n < 6; n++) {
        created.push(
          (await post(userA, '/api/jobs', { ...input, company: `Overdue ${n}` }).expect(201)).body
            .id,
        );
      }
      await put(root, `/api/jobs/${created[0]}/payments/2026-11-19`, {
        status: 'REJECTED',
        expectedStatus: 'PENDING',
        rejectionComment: 'The bank transfer has not arrived.',
      }).expect(200);
      await put(userA, `/api/jobs/${created[0]}`, { ...input, status: 'ENDED' }).expect(200);
      for (const login of [root, userA]) {
        const overview = (await login.agent.get(`/api/dashboard?ownerId=${ids.userA}`).expect(200))
          .body;
        const jobs = overview.paymentJobs.filter((job: { id: string }) => created.includes(job.id));
        assert.equal(jobs.length, 6);
        assert.ok(
          jobs.every(
            (job: { paymentTrackingStartDate: string }) =>
              job.paymentTrackingStartDate === '2026-11-16',
          ),
        );
        const rejected = jobs.find((job: { id: string }) => job.id === created[0]);
        assert.equal(rejected.payments[0].status, 'REJECTED');
        assert.equal(rejected.payments[0].payDate, '2026-11-19');
      }
      for (const login of [adminA, userB]) {
        const overview = (await login.agent.get('/api/dashboard').expect(200)).body;
        assert.ok(overview.paymentJobs.every((job: { id: string }) => !created.includes(job.id)));
      }
    } finally {
      for (const id of created)
        await root.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', root.csrf).expect(200);
    }
  },
);

check(
  'only super admins can decide payments; reads stay scoped and conflicting updates are rejected',
  async () => {
    const input = { ...jobData(null, ids.userA), payFrequency: 'WEEKLY', payAnchor: '2026-11-06' };
    const { id } = (await post(userA, '/api/jobs', input).expect(201)).body;
    const route = (date = '2026-11-13') => `/api/jobs/${id}/payments/${date}`;
    const read = async (login = userA) =>
      (await login.agent.get('/api/jobs').expect(200)).body.find(
        (job: { id: string }) => job.id === id,
      );
    const inbox = async (login = userA) =>
      (await login.agent.get('/api/notifications').expect(200)).body.items.filter(
        (notification: { jobId: string | null }) => notification.jobId === id,
      );
    try {
      const rejectionComment =
        'The bank details are incorrect.\nPlease send the corrected account number.';
      const reject = { status: 'REJECTED', expectedStatus: 'PENDING', rejectionComment };
      await supertest(app).put(route()).send(reject).expect(403);
      await userA.agent.put(route()).send(reject).expect(403);
      for (const login of [userA, userA2, userB, adminA]) {
        for (const status of ['CONFIRMED', 'REJECTED']) {
          const denied = await put(login, route(), {
            status,
            expectedStatus: 'PENDING',
            rejectionComment,
          }).expect(403);
          assert.match(denied.body.error, /Only super admins/);
        }
      }
      await put(root, route('2026-02-30'), reject).expect(400);
      await put(root, route('2026-11-14'), reject).expect(400);
      await put(root, route(), { ...reject, status: 'PAID' }).expect(400);
      await put(root, route(), { status: 'CONFIRMED' }).expect(400);
      for (const comment of [undefined, null, '', '  \n ', 'x'.repeat(2001)]) {
        await put(root, route(), { ...reject, rejectionComment: comment }).expect(400);
      }
      assert.deepEqual((await read()).payments, []);
      assert.deepEqual(await inbox(), []);
      const results = await Promise.all([
        put(root, route(), reject),
        put(root, route(), { status: 'CONFIRMED', expectedStatus: 'PENDING' }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      const first = (await read()).payments[0];
      assert.equal((await read()).payments.length, 1);
      assert.equal((await inbox()).length, 1);
      for (const login of [root, adminA, userA2, userB]) assert.deepEqual(await inbox(login), []);
      await put(root, route(), {
        status: first.status,
        expectedStatus: 'PENDING',
        rejectionComment,
      }).expect(200);
      assert.equal((await read()).payments[0].updatedAt, first.updatedAt);
      assert.equal((await inbox()).length, 1);
      await put(root, route(), { ...reject, expectedStatus: first.status }).expect(200);
      const rejectedInbox = await inbox();
      const rejectionNotice = rejectedInbox[0];
      assert.equal(rejectionNotice.title, 'Job payment rejected');
      assert.equal(rejectionNotice.jobPayDate, '2026-11-13');
      assert.equal(rejectionNotice.requestId, null);
      assert.equal(rejectionNotice.readAt, null);
      assert.ok(rejectionNotice.message.includes(rejectionComment));
      assert.ok(rejectionNotice.message.includes(input.company));
      assert.equal((await read()).payments[0].rejectionComment, rejectionComment);
      await put(root, route(), { ...reject, rejectionComment: 'Different reason' }).expect(409);
      assert.deepEqual(await inbox(), rejectedInbox);
      await post(userA2, `/api/notifications/${rejectionNotice.id}/read`, {}).expect(404);
      await post(userA, `/api/notifications/${rejectionNotice.id}/read`, {}).expect(200);
      assert.ok((await inbox())[0].readAt);
      for (const login of [userA, adminA])
        await put(login, route(), { status: 'CONFIRMED', expectedStatus: 'REJECTED' }).expect(403);
      assert.equal((await read()).payments[0].status, 'REJECTED');
      await put(root, route(), { status: 'CONFIRMED', expectedStatus: 'REJECTED' }).expect(200);
      const confirmedInbox = await inbox();
      assert.equal(confirmedInbox.length, rejectedInbox.length + 1);
      assert.equal(confirmedInbox[0].title, 'Job payment confirmed');
      assert.equal(confirmedInbox[0].jobPayDate, '2026-11-13');
      assert.ok(confirmedInbox[0].message.includes(input.company));
      assert.ok(confirmedInbox[0].message.includes('2026-11-13'));
      assert.ok(!confirmedInbox[0].message.includes(rejectionComment));
      assert.ok(
        confirmedInbox
          .find((item: { id: string }) => item.id === rejectionNotice.id)
          .message.includes(rejectionComment),
      );
      for (const login of [userA, adminA, root]) {
        const payment = (await read(login)).payments[0];
        assert.equal(payment.payDate, '2026-11-13');
        assert.equal(payment.status, 'CONFIRMED');
        assert.equal(payment.rejectionComment, null);
        assert.equal(
          payment.updatedByName,
          (await root.agent.get('/api/auth/session')).body.user.name,
        );
      }
      const confirmed = (await read()).payments;
      for (const login of [userA, adminA]) {
        // Neither corrections nor repeated confirmations are allowed for read-only reviewers.
        for (const status of ['CONFIRMED', 'REJECTED'])
          await put(login, route(), {
            status,
            expectedStatus: 'CONFIRMED',
            rejectionComment,
          }).expect(403);
      }
      assert.deepEqual((await read()).payments, confirmed);
      await put(root, route(), reject).expect(409);
      assert.deepEqual(await inbox(), confirmedInbox);
      await put(root, route('2026-11-06'), reject).expect(200);
      await put(userA, `/api/jobs/${id}`, {
        ...input,
        status: 'ON_HOLD',
        payFrequency: 'MONTHLY',
        payDay1: 31,
        payAnchor: null,
      }).expect(200);
      assert.equal((await read()).payments.length, 2);
      // A schedule change must not prevent resolving an older rejected payment.
      await put(root, route('2026-11-06'), {
        status: 'CONFIRMED',
        expectedStatus: 'REJECTED',
      }).expect(200);
      await put(adminA, `/api/jobs/${id}`, { ...input, ownerId: ids.userA2 }).expect(200);
      await put(userA, route(), { ...reject, expectedStatus: 'CONFIRMED' }).expect(403);
      assert.equal((await read(userA2)).payments.length, 2);
      const previousOwnerInbox = await inbox();
      await put(root, route(), { ...reject, expectedStatus: 'CONFIRMED' }).expect(200);
      assert.deepEqual(await inbox(), previousOwnerInbox);
      assert.equal((await inbox(userA2)).length, 1);
      assert.ok((await inbox(userA2))[0].message.includes(rejectionComment));
    } finally {
      await root.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', root.csrf).expect(200);
    }
    assert.equal(
      (await db.query('SELECT count(*)::integer AS count FROM jobs WHERE id=$1', [id])).rows[0]
        .count,
      0,
    );
  },
);
check(
  'weekly jobs preserve profile and employment details across edits and scoped reads',
  async () => {
    const createdProfiles = [];
    for (const name of ['Alex Morgan', 'Alex Morgan - Employee']) {
      createdProfiles.push(
        (await post(userA, '/api/profiles', { name, ownerId: ids.userA }).expect(201)).body.id,
      );
    }
    const input = {
      ...jobData(null, ids.userA),
      profileName: '  Alex Morgan  ',
      employmentType: 'CONTRACT',
      payFrequency: 'WEEKLY',
      payAnchor: '2026-11-13',
    };
    const { id } = (await post(userA, '/api/jobs', input).expect(201)).body;
    try {
      for (const login of [userA, adminA, root]) {
        const records = (await login.agent.get('/api/jobs').expect(200)).body;
        const job = records.find((j: { id: string }) => j.id === id);
        assert.equal(job.profileName, 'Alex Morgan');
        assert.equal(job.employmentType, 'CONTRACT');
        assert.equal(job.payFrequency, 'WEEKLY');
        assert.equal(job.payAnchor, '2026-11-13');
        assert.equal(job.payDay1, null);
        assert.equal(job.payDay2, null);
        assert.equal(new Date(`${job.nextPayDate}T00:00:00Z`).getUTCDay(), 5);
      }
      assert.ok(
        !(await userB.agent.get('/api/jobs')).body.some((j: { id: string }) => j.id === id),
      );
      await put(userB, `/api/jobs/${id}`, { ...input, ownerId: ids.userB }).expect(404);
      for (const fields of [
        { employmentType: 'INVALID' },
        { profileName: 'x'.repeat(161) },
        { payAnchor: null },
        { payDay1: 15 },
      ])
        await put(userA, `/api/jobs/${id}`, { ...input, ...fields }).expect(400);
      await put(userA, `/api/jobs/${id}`, {
        ...input,
        profileName: 'Alex Morgan - Employee',
        employmentType: 'EMPLOYEE',
        payFrequency: 'MONTHLY',
        payDay1: 15,
        payAnchor: null,
      }).expect(200);
      // Older clients omit the new fields; their edits must preserve the saved values.
      await put(userA, `/api/jobs/${id}`, jobData(null, ids.userA)).expect(200);
      let job = (await userA.agent.get('/api/jobs')).body.find((j: { id: string }) => j.id === id);
      assert.equal(job.profileName, 'Alex Morgan - Employee');
      assert.equal(job.employmentType, 'EMPLOYEE');
      assert.equal(job.payFrequency, 'BI_WEEKLY');
      await put(userA, `/api/jobs/${id}`, {
        ...input,
        profileName: '',
        employmentType: null,
      }).expect(200);
      job = (await userA.agent.get('/api/jobs')).body.find((j: { id: string }) => j.id === id);
      assert.equal(job.profileName, '');
      assert.equal(job.employmentType, null);
      assert.equal(job.payFrequency, 'WEEKLY');
    } finally {
      await userA.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', userA.csrf).expect(200);
      await db.query('DELETE FROM profiles WHERE id=ANY($1::uuid[])', [createdProfiles]);
    }
  },
);
check('job broker addresses follow edits across teams and preserve legacy addresses', async () => {
  const brokers: string[] = [];
  const jobs: string[] = [];
  const read = async (login: Login, id: string) => {
    const job = (await login.agent.get('/api/jobs').expect(200)).body.find(
      (row: Job) => row.id === id,
    ) as Job;
    assert.ok(job);
    return job;
  };
  try {
    for (const name of ['Address test broker', 'Other address broker']) {
      brokers.push(
        (
          await post(adminA, '/api/assets/brokers', {
            name,
            location: 'Chicago, IL',
          }).expect(201)
        ).body.id,
      );
    }
    const [brokerId, otherBrokerId] = brokers;
    const oldAddress = 'Address test broker - Chicago, IL';
    for (const [login, ownerId] of [
      [userA, ids.userA],
      [userB, ids.userB],
    ] as const) {
      jobs.push(
        (
          await post(login, '/api/jobs', {
            ...jobData(null, ownerId),
            laptopBrokerId: brokerId,
            laptopAddress: oldAddress,
          }).expect(201)
        ).body.id,
      );
    }
    // Older clients send just the label; an unambiguous match becomes a link.
    jobs.push(
      (
        await post(userA, '/api/jobs', {
          ...jobData(null, ids.userA),
          laptopAddress: oldAddress,
        }).expect(201)
      ).body.id,
    );
    assert.equal((await read(userA, jobs[2])).laptopBrokerId, brokerId);
    jobs.push(
      (
        await post(userA, '/api/jobs', {
          ...jobData(null, ids.userA),
          laptopBrokerId: otherBrokerId,
          laptopAddress: '',
        }).expect(201)
      ).body.id,
    );
    jobs.push((await post(userA, '/api/jobs', jobData(null, ids.userA)).expect(201)).body.id);
    for (const laptopBrokerId of [crypto.randomUUID(), 'invalid']) {
      await put(userA, `/api/jobs/${jobs[0]}`, {
        ...jobData(null, ids.userA),
        laptopBrokerId,
      }).expect(400);
    }
    await put(userA, `/api/jobs/${jobs[1]}`, {
      ...jobData(null, ids.userA),
      laptopBrokerId: brokerId,
    }).expect(404);
    await put(userA, `/api/assets/brokers/${brokerId}`, {
      name: 'Forbidden',
      location: '',
    }).expect(403);
    await put(adminA, `/api/assets/brokers/${brokerId}`, {
      name: 'Renamed address broker',
      location: '123 New Street, Boston, MA',
    }).expect(200);
    const newAddress = 'Renamed address broker - 123 New Street, Boston, MA';
    for (const [login, id] of [
      [root, jobs[0]],
      [adminA, jobs[0]],
      [userA, jobs[0]],
      [userB, jobs[1]],
    ] as const) {
      const job = await read(login, id);
      assert.equal(job.laptopBrokerId, brokerId);
      assert.equal(job.laptopAddress, newAddress);
    }
    assert.equal((await read(userA, jobs[3])).laptopAddress, 'Other address broker - Chicago, IL');
    assert.equal((await read(userA, jobs[4])).laptopAddress, '123 Test Street');

    // A stale open form cannot replace the live broker address with its old label.
    await put(userA, `/api/jobs/${jobs[0]}`, {
      ...jobData(null, ids.userA),
      laptopBrokerId: brokerId,
      laptopAddress: oldAddress,
    }).expect(200);
    assert.equal((await read(userA, jobs[0])).laptopAddress, newAddress);
    await put(userA, `/api/jobs/${jobs[2]}`, {
      ...jobData(null, ids.userA),
      laptopAddress: oldAddress,
    }).expect(200);
    assert.equal((await read(userA, jobs[2])).laptopBrokerId, brokerId);
    assert.equal((await read(userA, jobs[2])).laptopAddress, newAddress);

    await put(userA, `/api/jobs/${jobs[0]}`, {
      ...jobData(null, ids.userA),
      laptopBrokerId: otherBrokerId,
      laptopAddress: newAddress,
    }).expect(200);
    assert.equal((await read(userA, jobs[0])).laptopAddress, 'Other address broker - Chicago, IL');
    await put(userA, `/api/jobs/${jobs[2]}`, {
      ...jobData(null, ids.userA),
      laptopBrokerId: null,
      laptopAddress: '',
    }).expect(200);
    await put(adminA, `/api/assets/brokers/${brokerId}`, {
      name: 'Final address broker',
      location: '',
    }).expect(200);
    assert.equal(
      (await read(userB, jobs[1])).laptopAddress,
      'Final address broker - Location not added',
    );
    assert.equal((await read(userA, jobs[2])).laptopBrokerId, null);
    assert.equal((await read(userA, jobs[2])).laptopAddress, '');

    // Removing a broker retains its final address, even after several renames.
    await adminA.agent
      .delete(`/api/assets/brokers/${brokerId}`)
      .set('X-CSRF-Token', adminA.csrf)
      .expect(200);
    const removed = await read(userB, jobs[1]);
    assert.equal(removed.laptopBrokerId, null);
    assert.equal(removed.laptopAddress, 'Final address broker - Location not added');
    assert.equal((await read(userA, jobs[0])).laptopBrokerId, otherBrokerId);
  } finally {
    await db.query('DELETE FROM jobs WHERE id=ANY($1::uuid[])', [jobs]);
    await db.query('DELETE FROM asset_brokers WHERE id=ANY($1::uuid[])', [brokers]);
  }
});

check(
  'laptop payments require a superadmin and persist the latest confirmation on the laptop',
  async () => {
    let brokerId: string | undefined;
    let jobId: string | undefined;
    try {
      jobId = (await post(userA, '/api/jobs', jobData(null, ids.userA)).expect(201)).body.id;
      brokerId = (
        await post(adminA, '/api/assets/brokers', { name: 'Payment broker', location: '' }).expect(
          201,
        )
      ).body.id;
      const base = `/api/assets/brokers/${brokerId}/company-laptops`;
      const input = {
        name: 'Payment laptop',
        jobId,
        personalLaptopId: null,
        setupDate: '2026-01-31',
      };
      const laptopId = (await post(adminA, base, input).expect(201)).body.id;
      const read = async () =>
        (await adminA.agent.get('/api/assets').expect(200)).body
          .find((broker: { id: string }) => broker.id === brokerId)
          .companyLaptops.find((laptop: { id: string }) => laptop.id === laptopId);
      const payment = `${base}/${laptopId}/payments/2026-11-30`;
      assert.deepEqual((await read()).confirmedPayDates, []);
      for (const login of [adminA, userA, userB]) await put(login, payment, {}).expect(403);
      await root.agent.put(payment).send({}).expect(403);
      assert.deepEqual((await read()).confirmedPayDates, []);
      // Confirmation is not writable through the general laptop editor.
      await put(adminA, `${base}/${laptopId}`, {
        ...input,
        confirmedPayDates: ['2026-11-30'],
      }).expect(400);
      for (const payDate of ['invalid', '2026-11-31', '2026-11-29', '2025-12-31'])
        await put(root, `${base}/${laptopId}/payments/${payDate}`, {}).expect(400);
      await put(root, `${base}/${crypto.randomUUID()}/payments/2026-11-30`, {}).expect(404);
      await put(
        root,
        `/api/assets/brokers/${crypto.randomUUID()}/company-laptops/${laptopId}/payments/2026-11-30`,
        {},
      ).expect(404);
      await put(root, payment, {}).expect(200);
      assert.deepEqual((await read()).confirmedPayDates, ['2026-11-30']);
      const saved = (
        await db.query(
          'SELECT payment_confirmed_by,payment_confirmed_at FROM laptops WHERE id=$1',
          [laptopId],
        )
      ).rows;
      assert.equal(saved[0].payment_confirmed_by, ids.root);
      await Promise.all([put(root, payment, {}).expect(200), put(root, payment, {}).expect(200)]);
      assert.deepEqual(
        (
          await db.query(
            'SELECT payment_confirmed_by,payment_confirmed_at FROM laptops WHERE id=$1',
            [laptopId],
          )
        ).rows,
        saved,
      );
      await put(root, `${base}/${laptopId}/payments/2026-12-31`, {}).expect(200);
      assert.deepEqual((await read()).confirmedPayDates, ['2026-12-31']);
      // Recheck the saved schedule rather than trusting a reminder from a stale page.
      await put(adminA, `${base}/${laptopId}`, { ...input, setupDate: '2026-01-15' }).expect(200);
      await put(root, `${base}/${laptopId}/payments/2027-01-31`, {}).expect(400);
      await put(root, `${base}/${laptopId}/payments/2027-01-15`, {}).expect(200);
      await put(adminA, `${base}/${laptopId}`, { ...input, setupDate: null }).expect(200);
      await put(root, `${base}/${laptopId}/payments/2027-02-15`, {}).expect(400);
      await root.agent.delete(`${base}/${laptopId}`).set('X-CSRF-Token', root.csrf).expect(200);
      assert.equal(
        (await db.query('SELECT 1 FROM laptops WHERE id=$1', [laptopId])).rowCount,
        0,
      );
    } finally {
      await db.query('DELETE FROM laptops WHERE broker_id=$1', [brokerId]);
      await db.query('DELETE FROM asset_brokers WHERE id=$1', [brokerId]);
      await db.query('DELETE FROM jobs WHERE id=$1', [jobId]);
    }
  },
);

check(
  'broker assets are shared across admins while preserving assignments and laptop connections',
  async () => {
    const brokers: string[] = [];
    const jobIds: string[] = [];
    const originalMember = (
      await db.query('SELECT name,avatar FROM users WHERE id=$1', [ids.userA])
    ).rows[0];
    const adminOwner = (await db.query('SELECT name FROM users WHERE id=$1', [ids.adminA])).rows[0];
    const originalCandidate = (
      await db.query('SELECT photo FROM candidates WHERE id=$1', [ids.candidates[1]])
    ).rows[0];
    const [memberAvatar, candidatePhoto, jobPhoto] = ['red', 'green', 'blue'].map(
      (color) =>
        `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="${color}"/></svg>`).toString('base64')}`,
    );
    const remove = (login: Login, path: string) =>
      login.agent.delete(path).set('X-CSRF-Token', login.csrf);
    try {
      await db.query('UPDATE users SET avatar=$1 WHERE id=$2', [memberAvatar, ids.userA]);
      await db.query('UPDATE candidates SET photo=$1 WHERE id=$2', [
        candidatePhoto,
        ids.candidates[1],
      ]);
      if (existsSync('dist/client/index.html')) {
        await root.agent.get('/assets').redirects(0).expect(200).expect('Content-Type', /html/);
      }
      for (const login of [userA, userB]) {
        await login.agent.get('/api/assets').expect(403);
        await login.agent.get('/api/assets/options').expect(403);
        await post(login, '/api/assets/brokers', {
          name: 'Forbidden',
          location: '',
          adminId: ids.adminA,
        }).expect(403);
      }
      await post(adminA, '/api/assets/brokers', {
        name: '',
        location: '',
      }).expect(400);
      for (const [login, name] of [
        [adminA, 'Boston broker'],
        [root, 'Seattle broker'],
      ] as const) {
        brokers.push(
          (
            await post(login, '/api/assets/brokers', {
              name,
              location: 'Test location',
            }).expect(201)
          ).body.id,
        );
      }
      const [brokerA, brokerB] = brokers;
      const base = `/api/assets/brokers/${brokerA}`;
      await put(adminA, `/api/assets/brokers/${brokerB}`, {
        name: 'Seattle broker',
        location: 'Seattle, USA',
      }).expect(200);
      for (const login of [userA, userB]) {
        await put(login, base, { name: 'Cannot edit', location: '' }).expect(403);
        await remove(login, base).expect(403);
      }
      await put(adminA, base, { name: 'Boston broker updated', location: 'Boston, USA' }).expect(
        200,
      );
      for (const login of [root, adminA, userA, userB]) {
        const choices = (await login.agent.get('/api/options').expect(200)).body.brokers;
        assert.deepEqual(
          choices.map((broker: { id: string }) => broker.id),
          [brokerA, brokerB],
        );
        for (const broker of choices) {
          assert.deepEqual(Object.keys(broker).sort(), ['id', 'location', 'name']);
        }
        assert.equal(choices[0].name, 'Boston broker updated');
        assert.equal(choices[0].location, 'Boston, USA');
      }
      for (const ownerId of [ids.userA, ids.userB, ids.adminA])
        jobIds.push(
          (
            await post(root, '/api/jobs', { ...jobData(null, ownerId), photo: jobPhoto }).expect(
              201,
            )
          ).body.id,
        );
      const personalInput = {
        name: 'Personal ThinkPad',
        memberId: ids.userA,
        candidateId: null,
      };
      const personal = (await post(adminA, `${base}/personal-laptops`, personalInput).expect(201))
        .body.id;
      const readPersonal = async () =>
        (await adminA.agent.get('/api/assets').expect(200)).body[0].personalLaptops.find(
          (laptop: { id: string }) => laptop.id === personal,
        );
      assert.equal((await readPersonal()).jobId, null);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        jobId: jobIds[0],
      }).expect(200);
      const direct = await readPersonal();
      assert.equal(direct.jobId, jobIds[0]);
      assert.equal(direct.jobCompany, 'Test Company');
      assert.equal(direct.jobRole, jobData(null, ids.userA).role);
      assert.equal(direct.memberId, ids.userA);
      assert.equal(direct.memberAvatar, memberAvatar);
      assert.equal(direct.candidatePhoto, null);
      assert.equal(direct.jobPhoto, jobPhoto);
      assert.equal(direct.jobOwnerName, originalMember.name);
      assert.equal(direct.jobOwnerRole, 'USER');
      assert.equal(
        (await adminA.agent.get('/api/assets').expect(200)).body[0].companyLaptops.length,
        0,
      );
      const directJobDelete = await remove(userA, `/api/jobs/${jobIds[0]}`).expect(409);
      assert.match(directJobDelete.body.error, /personal laptop/i);
      for (const login of [adminA, root]) {
        await put(login, `${base}/personal-laptops/${personal}`, {
          ...personalInput,
          jobId: jobIds[1],
        }).expect(200);
        assert.equal((await readPersonal()).jobId, jobIds[1]);
        assert.equal((await readPersonal()).jobCompany, 'Test Company');
      }
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        jobId: jobIds[0],
      }).expect(200);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        jobId: crypto.randomUUID(),
      }).expect(400);
      await put(userA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        jobId: jobIds[0],
      }).expect(403);
      // Older forms omitting the optional job must preserve an existing link.
      await put(adminA, `${base}/personal-laptops/${personal}`, personalInput).expect(200);
      assert.equal((await readPersonal()).jobId, jobIds[0]);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        memberId: null,
        candidateId: ids.candidates[1],
        jobId: jobIds[2],
      }).expect(200);
      assert.equal((await readPersonal()).candidateId, ids.candidates[1]);
      assert.equal((await readPersonal()).candidatePhoto, candidatePhoto);
      assert.equal((await readPersonal()).memberAvatar, null);
      assert.equal((await readPersonal()).jobId, jobIds[2]);
      assert.equal((await readPersonal()).jobOwnerName, adminOwner.name);
      assert.equal((await readPersonal()).jobOwnerRole, 'ADMIN');
      await put(root, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        jobId: null,
      }).expect(200);
      assert.equal((await readPersonal()).jobId, null);
      assert.equal((await readPersonal()).jobCompany, null);
      assert.equal((await readPersonal()).jobPhoto, null);
      assert.equal((await readPersonal()).jobOwnerName, null);
      assert.equal((await readPersonal()).jobOwnerRole, null);
      for (const login of [adminA, root]) {
        await put(login, `${base}/personal-laptops/${personal}`, {
          ...personalInput,
          memberId: ids.userB,
        }).expect(200);
        assert.equal((await readPersonal()).memberId, ids.userB);
        assert.ok((await readPersonal()).memberName);
      }
      await post(adminA, `${base}/personal-laptops`, {
        ...personalInput,
        candidateId: ids.candidates[1],
      }).expect(400);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        memberId: null,
        candidateId: ids.candidates[3],
      }).expect(200);
      assert.equal((await readPersonal()).candidateId, ids.candidates[3]);
      assert.ok((await readPersonal()).candidateName);
      await put(adminA, `${base}/personal-laptops/${personal}`, personalInput).expect(200);
      const otherPersonal = (
        await post(adminA, `/api/assets/brokers/${brokerB}/personal-laptops`, {
          ...personalInput,
          memberId: ids.userB,
          jobId: jobIds[1],
        }).expect(201)
      ).body.id;
      const rootBrokers = (await root.agent.get('/api/assets').expect(200)).body;
      assert.equal(
        rootBrokers.find((b: { id: string }) => b.id === brokerB).personalLaptops[0].jobId,
        jobIds[1],
      );
      const parentPersonalInput = {
        ...personalInput,
        name: 'Parent personal laptop',
        memberId: ids.userB,
        jobId: jobIds[1],
      };
      const parentPersonal = (
        await post(adminA, `${base}/personal-laptops`, parentPersonalInput).expect(201)
      ).body.id;
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        personalLaptopId: parentPersonal,
        jobId: jobIds[0],
      }).expect(200);
      const connectedPersonal = await readPersonal();
      assert.equal(connectedPersonal.personalLaptopId, parentPersonal);
      assert.equal(connectedPersonal.memberId, null);
      assert.equal(connectedPersonal.candidateId, null);
      assert.equal(connectedPersonal.jobId, jobIds[0]);
      await put(adminA, `${base}/personal-laptops/${parentPersonal}`, {
        ...parentPersonalInput,
        personalLaptopId: personal,
      }).expect(400);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        personalLaptopId: otherPersonal,
      }).expect(400);
      await remove(adminA, `${base}/personal-laptops/${parentPersonal}`).expect(409);
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        personalLaptopId: null,
      }).expect(200);
      assert.equal((await readPersonal()).personalLaptopId, null);
      await remove(adminA, `${base}/personal-laptops/${parentPersonal}`).expect(200);
      const companyInput = {
        name: 'Company Dell',
        jobId: jobIds[0],
        personalLaptopId: personal,
      };
      const company = (await post(adminA, `${base}/company-laptops`, companyInput).expect(201)).body
        .id;
      const readCompany = async () =>
        (await adminA.agent.get('/api/assets').expect(200)).body[0].companyLaptops.find(
          (laptop: { id: string }) => laptop.id === company,
        );
      for (const [kind, id, input, read] of [
        ['personal', personal, personalInput, readPersonal],
        ['company', company, companyInput, readCompany],
      ] as const) {
        assert.equal((await read()).note, '');
        const url = `${base}/${kind}-laptops/${id}`;
        const note = `${kind} laptop note\nKeep <b>this</b> as plain text.`;
        await put(root, url, { ...input, note: `  ${note}  ` }).expect(200);
        assert.equal((await read()).note, note);
        await put(adminA, url, input).expect(200);
        assert.equal((await read()).note, note, 'Older forms must preserve saved notes.');
        for (const invalid of ['x'.repeat(5001), null, 123])
          await put(adminA, url, { ...input, note: invalid }).expect(400);
        assert.equal((await read()).note, note);
        await put(userA, url, { ...input, note: 'Forbidden' }).expect(403);
        await put(adminA, url, { ...input, note: '' }).expect(200);
        assert.equal((await read()).note, '');
      }
      assert.equal((await readCompany()).setupDate, null);
      await put(adminA, `${base}/company-laptops/${company}`, {
        ...companyInput,
        setupDate: '2026-11-23',
      }).expect(200);
      assert.equal((await readCompany()).setupDate, '2026-11-23');
      // An already-open form that omits setupDate must preserve the saved date.
      await put(adminA, `${base}/company-laptops/${company}`, companyInput).expect(200);
      assert.equal((await readCompany()).setupDate, '2026-11-23');
      for (const setupDate of [
        '2026-02-30',
        '2026-13-01',
        '11/23/2026',
        '2026-11-23T00:00:00Z',
        '0000-01-01',
      ]) {
        await put(adminA, `${base}/company-laptops/${company}`, {
          ...companyInput,
          setupDate,
        }).expect(400);
      }
      await put(root, `${base}/company-laptops/${company}`, {
        ...companyInput,
        setupDate: '2024-02-29',
      }).expect(200);
      assert.equal((await readCompany()).setupDate, '2024-02-29');
      await put(adminA, `${base}/company-laptops/${company}`, {
        ...companyInput,
        setupDate: null,
      }).expect(200);
      assert.equal((await readCompany()).setupDate, null);
      const secondCompany = (
        await post(adminA, `${base}/company-laptops`, {
          ...companyInput,
          name: 'Second company laptop',
          jobId: jobIds[2],
          setupDate: '2026-11-12',
        }).expect(201)
      ).body.id;
      const linkedJob = await remove(userA, `/api/jobs/${jobIds[0]}`).expect(409);
      assert.match(linkedJob.body.error, /company laptop/i);
      await put(adminA, `${base}/company-laptops/${company}`, {
        ...companyInput,
        jobId: jobIds[1],
      }).expect(200);
      assert.equal((await readCompany()).jobId, jobIds[1]);
      assert.equal((await readCompany()).company, 'Test Company');
      await put(adminA, `${base}/company-laptops/${company}`, companyInput).expect(200);
      await put(adminA, `${base}/company-laptops/${company}`, {
        ...companyInput,
        jobId: null,
      }).expect(200);
      assert.equal((await readCompany()).jobId, null);
      assert.equal((await readCompany()).company, 'No job assigned');
      await put(adminA, `${base}/company-laptops/${company}`, companyInput).expect(200);
      for (const jobInput of [{ jobId: null }, {}]) {
        const { jobId: _jobId, ...withoutJob } = companyInput;
        const jobless = (
          await post(adminA, `${base}/company-laptops`, {
            ...withoutJob,
            ...jobInput,
          }).expect(201)
        ).body.id;
        const saved = (
          await adminA.agent.get('/api/assets').expect(200)
        ).body[0].companyLaptops.find((laptop: { id: string }) => laptop.id === jobless);
        assert.equal(saved.jobId, null);
        assert.equal(saved.company, 'No job assigned');
        await remove(adminA, `${base}/company-laptops/${jobless}`).expect(200);
      }
      await post(root, `${base}/company-laptops`, {
        ...companyInput,
        personalLaptopId: otherPersonal,
      }).expect(400);
      await post(adminA, `/api/assets/brokers/${brokerB}/company-laptops`, companyInput).expect(
        400,
      );
      const standaloneInput = {
        ...companyInput,
        jobId: jobIds[1],
        personalLaptopId: null,
        memberId: ids.userA,
        candidateId: null,
      };
      const sharedCompany = (
        await post(adminA, `/api/assets/brokers/${brokerB}/company-laptops`, {
          ...standaloneInput,
        }).expect(201)
      ).body.id;
      const standalonePath = `/api/assets/brokers/${brokerB}/company-laptops/${sharedCompany}`;
      const readStandalone = async (login: Login = adminA) =>
        (await login.agent.get('/api/assets').expect(200)).body
          .find((broker: { id: string }) => broker.id === brokerB)
          .companyLaptops.find((laptop: { id: string }) => laptop.id === sharedCompany);
      for (const login of [adminA, root]) {
        const assigned = await readStandalone(login);
        assert.equal(assigned.personalLaptopId, null);
        assert.equal(assigned.memberId, ids.userA);
        assert.equal(assigned.memberName, originalMember.name);
        assert.equal(assigned.memberAvatar, memberAvatar);
        assert.equal(assigned.candidateId, null);
        assert.equal(assigned.jobId, jobIds[1]);
      }
      for (const invalid of [
        { memberId: crypto.randomUUID() },
        { memberId: ids.root },
        { candidateId: ids.candidates[1] },
        { memberId: null, candidateId: crypto.randomUUID() },
        { candidateId: undefined },
        { personalLaptopId: otherPersonal },
      ]) {
        await put(adminA, standalonePath, { ...standaloneInput, ...invalid }).expect(400);
      }
      await put(root, standalonePath, {
        ...standaloneInput,
        memberId: null,
        candidateId: ids.candidates[1],
      }).expect(200);
      assert.equal((await readStandalone()).memberId, null);
      assert.equal((await readStandalone()).memberAvatar, null);
      assert.equal((await readStandalone()).candidateId, ids.candidates[1]);
      assert.equal((await readStandalone()).candidatePhoto, candidatePhoto);
      // Older open forms must not clear a standalone assignment during unrelated edits.
      await put(adminA, standalonePath, {
        ...companyInput,
        personalLaptopId: null,
        setupDate: '2026-11-23',
      }).expect(200);
      assert.equal((await readStandalone()).candidateId, ids.candidates[1]);
      assert.equal((await readStandalone()).setupDate, '2026-11-23');
      await put(adminA, standalonePath, {
        ...standaloneInput,
        memberId: null,
        candidateId: null,
      }).expect(200);
      assert.equal((await readStandalone()).candidateId, null);
      assert.equal((await readStandalone()).candidatePhoto, null);
      await put(adminA, standalonePath, standaloneInput).expect(200);
      // Connecting switches to the personal laptop's user and clears the direct assignment.
      await put(adminA, `/api/assets/brokers/${brokerB}/company-laptops/${sharedCompany}`, {
        ...companyInput,
        personalLaptopId: otherPersonal,
      }).expect(200);
      assert.equal((await readStandalone()).personalLaptopId, otherPersonal);
      assert.equal((await readStandalone()).memberId, null);
      assert.equal((await readStandalone()).memberAvatar, null);
      await put(adminA, standalonePath, { ...companyInput, personalLaptopId: null }).expect(200);
      assert.equal((await readStandalone()).memberId, null);
      assert.equal((await readStandalone()).candidateId, null);
      for (const login of [userA, userB]) {
        await put(login, standalonePath, standaloneInput).expect(403);
      }
      await remove(
        adminA,
        `/api/assets/brokers/${brokerB}/company-laptops/${sharedCompany}`,
      ).expect(200);
      await put(adminA, `${base}/company-laptops/${crypto.randomUUID()}`, companyInput).expect(404);
      for (const login of [userA, userB]) {
        await post(login, `${base}/personal-laptops`, personalInput).expect(403);
        await put(login, `${base}/company-laptops/${company}`, companyInput).expect(403);
        await remove(login, `${base}/personal-laptops/${personal}`).expect(403);
      }
      for (const login of [adminA, root]) {
        const all = (await login.agent.get('/api/assets').expect(200)).body;
        assert.equal(all.length, 2);
        for (const broker of all) {
          assert.equal(Object.hasOwn(broker, 'adminId'), false);
          assert.equal(Object.hasOwn(broker, 'adminName'), false);
        }
        const broker = all.find((b: { id: string }) => b.id === brokerA);
        assert.equal(broker.name, 'Boston broker updated');
        assert.equal(broker.location, 'Boston, USA');
        assert.equal(broker.personalLaptops[0].memberId, ids.userA);
        assert.ok(broker.personalLaptops[0].memberName);
        assert.equal(broker.personalLaptops[0].memberAvatar, memberAvatar);
        assert.equal(broker.companyLaptops.length, 2);
        for (const laptop of broker.companyLaptops) {
          assert.equal(laptop.setupDate, laptop.id === company ? null : '2026-11-12');
          assert.equal(
            laptop.jobOwnerName,
            laptop.jobId === jobIds[0] ? originalMember.name : adminOwner.name,
          );
          assert.equal(laptop.jobOwnerRole, laptop.jobId === jobIds[0] ? 'USER' : 'ADMIN');
        }
        assert.ok(
          broker.companyLaptops.every(
            (l: { personalLaptopId: string; company: string; jobPhoto: string }) =>
              l.personalLaptopId === personal &&
              l.company === 'Test Company' &&
              l.jobPhoto === jobPhoto,
          ),
        );
      }
      assert.deepEqual(
        (await adminA.agent.get('/api/assets').expect(200)).body,
        (await root.agent.get('/api/assets').expect(200)).body,
      );
      const options = (await adminA.agent.get('/api/assets/options').expect(200)).body;
      assert.deepEqual(options, (await root.agent.get('/api/assets/options').expect(200)).body);
      assert.equal(Object.hasOwn(options, 'admins'), false);
      assert.ok(options.members.some((m: { id: string }) => m.id === ids.userB));
      assert.ok(options.candidates.some((c: { id: string }) => c.id === ids.candidates[3]));
      assert.ok(options.jobs.some((j: { id: string }) => j.id === jobIds[1]));
      // Only asset assignments use global options; full job access remains scoped.
      assert.ok(
        !(await adminA.agent.get('/api/jobs').expect(200)).body.some(
          (j: { id: string }) => j.id === jobIds[1],
        ),
      );
      assert.equal(
        options.jobs.find((j: { id: string }) => j.id === jobIds[0]).ownerName,
        originalMember.name,
      );
      assert.equal(options.jobs.find((j: { id: string }) => j.id === jobIds[0]).ownerRole, 'USER');
      assert.equal(
        options.jobs.find((j: { id: string }) => j.id === jobIds[2]).ownerName,
        adminOwner.name,
      );
      assert.equal(options.jobs.find((j: { id: string }) => j.id === jobIds[2]).ownerRole, 'ADMIN');
      await put(adminA, `${base}/personal-laptops/${personal}`, {
        ...personalInput,
        memberId: null,
        candidateId: ids.candidates[1],
      }).expect(200);
      const assigned = (await adminA.agent.get('/api/assets').expect(200)).body[0]
        .personalLaptops[0];
      assert.equal(assigned.memberId, null);
      assert.equal(assigned.candidateId, ids.candidates[1]);
      assert.ok(assigned.candidateName);
      assert.equal(assigned.candidatePhoto, candidatePhoto);
      assert.equal(assigned.memberAvatar, null);
      await remove(adminA, `${base}/personal-laptops/${personal}`).expect(409);
      await remove(adminA, base).expect(409);
      await put(adminA, `${base}/company-laptops/${company}`, {
        ...companyInput,
        personalLaptopId: null,
      }).expect(200);
      await put(root, `${base}/company-laptops/${secondCompany}`, {
        ...companyInput,
        personalLaptopId: null,
      }).expect(200);
      await remove(adminA, `${base}/personal-laptops/${personal}`).expect(200);
      const disconnected = (await adminA.agent.get('/api/assets').expect(200)).body[0];
      assert.equal(disconnected.personalLaptops.length, 0);
      assert.ok(
        disconnected.companyLaptops.every(
          (l: { personalLaptopId: string | null }) => l.personalLaptopId === null,
        ),
      );
      await remove(adminA, `${base}/company-laptops/${company}`).expect(200);
      await remove(adminA, `${base}/company-laptops/${secondCompany}`).expect(200);
      await remove(adminA, base).expect(200);
      assert.equal((await adminA.agent.get('/api/assets').expect(200)).body.length, 1);
      await remove(
        adminA,
        `/api/assets/brokers/${brokerB}/personal-laptops/${otherPersonal}`,
      ).expect(200);
      await remove(adminA, `/api/assets/brokers/${brokerB}`).expect(200);
      assert.equal((await adminA.agent.get('/api/assets').expect(200)).body.length, 0);
    } finally {
      await db.query('DELETE FROM laptops WHERE broker_id=ANY($1::uuid[])', [brokers]);
      await db.query('DELETE FROM asset_brokers WHERE id=ANY($1::uuid[])', [brokers]);
      await db.query('DELETE FROM jobs WHERE id=ANY($1::uuid[])', [jobIds]);
      await db.query('UPDATE users SET avatar=$1 WHERE id=$2', [originalMember.avatar, ids.userA]);
      await db.query('UPDATE candidates SET photo=$1 WHERE id=$2', [
        originalCandidate.photo,
        ids.candidates[1],
      ]);
    }
  },
);

check('job company details persist across edits, legacy clients, and scoped reads', async () => {
  const input = jobData(null, ids.userA);
  const { id } = (await post(userA, '/api/jobs', input).expect(201)).body;
  const read = async (login: Login = userA) =>
    (await login.agent.get('/api/jobs').expect(200)).body.find(
      (job: { id: string }) => job.id === id,
    );
  try {
    assert.equal((await read()).companyDomain, '');
    assert.equal((await read()).headquartersAddress, '');
    const details = {
      companyDomain: '  example.com  ',
      headquartersAddress: '  123 Main Street, Suite 400\nBoston, MA 02110, USA  ',
    };
    await put(userA, `/api/jobs/${id}`, { ...input, ...details }).expect(200);
    for (const login of [userA, adminA, root]) {
      const job = await read(login);
      assert.equal(job.companyDomain, 'example.com');
      assert.equal(job.headquartersAddress, details.headquartersAddress.trim());
    }
    for (const login of [userA2, userB]) {
      assert.equal(await read(login), undefined);
      await put(login, `/api/jobs/${id}`, { ...input, ...details }).expect(404);
    }
    // A legacy form omits these fields and must preserve the saved company details.
    await put(userA, `/api/jobs/${id}`, input).expect(200);
    assert.equal((await read()).companyDomain, 'example.com');
    assert.equal((await read()).headquartersAddress, details.headquartersAddress.trim());
    for (const invalid of [
      { companyDomain: 'x'.repeat(254) },
      { headquartersAddress: 'x'.repeat(1001) },
    ])
      await put(userA, `/api/jobs/${id}`, { ...input, ...invalid }).expect(400);
    await put(adminA, `/api/jobs/${id}`, {
      ...input,
      companyDomain: 'new.example.com',
      headquartersAddress: '456 Market Street',
    }).expect(200);
    assert.equal((await read()).companyDomain, 'new.example.com');
    assert.equal((await read()).headquartersAddress, '456 Market Street');
    await put(root, `/api/jobs/${id}`, {
      ...input,
      companyDomain: '',
      headquartersAddress: '',
    }).expect(200);
    assert.equal((await read()).companyDomain, '');
    assert.equal((await read()).headquartersAddress, '');
  } finally {
    await userA.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', userA.csrf).expect(200);
  }
});
check('job images persist, can be replaced or removed, and respect job permissions', async () => {
  const input = jobData(null, ids.userA);
  const { id } = (await post(userA, '/api/jobs', { ...input, photo: largeSvgData }).expect(201))
    .body;
  try {
    for (const login of [userA, adminA, root]) {
      const records = (await login.agent.get('/api/jobs').expect(200)).body;
      assert.equal(records.find((job: { id: string }) => job.id === id).photo, largeSvgData);
    }
    await put(userB, `/api/jobs/${id}`, { ...jobData(null, ids.userB), photo: '' }).expect(404);
    await put(userA2, `/api/jobs/${id}`, { ...jobData(null, ids.userA2), photo: gifData }).expect(
      404,
    );
    await put(userA, `/api/jobs/${id}`, {
      ...input,
      photo: 'https://example.com/image.png',
    }).expect(400);
    await put(adminA, `/api/jobs/${id}`, { ...input, photo: gifData }).expect(200);
    // Edits by an older client must keep the existing image.
    await put(userA, `/api/jobs/${id}`, input).expect(200);
    assert.equal(
      (await db.query('SELECT photo FROM jobs WHERE id=$1', [id])).rows[0].photo,
      gifData,
    );
    await put(root, `/api/jobs/${id}`, { ...input, photo: largeSvgData }).expect(200);
    assert.equal(
      (await db.query('SELECT photo FROM jobs WHERE id=$1', [id])).rows[0].photo,
      largeSvgData,
    );
    await put(userA, `/api/jobs/${id}`, { ...input, photo: '' }).expect(200);
    assert.equal((await db.query('SELECT photo FROM jobs WHERE id=$1', [id])).rows[0].photo, '');
  } finally {
    await userA.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', userA.csrf).expect(200);
  }
});
check(
  'jobs can belong to a user without a candidate while preserving owner and team permissions',
  async () => {
    const records: string[] = [];
    const { candidateId, ...withoutCandidate } = jobData(null, ids.userA);
    try {
      for (const input of [jobData(null, ids.userA), withoutCandidate]) {
        const created = await post(userA, '/api/jobs', input).expect(201);
        records.push(created.body.id);
        for (const login of [root, adminA, userA]) {
          const jobs = await login.agent.get('/api/jobs').expect(200);
          const job = jobs.body.find((j: { id: string }) => j.id === created.body.id);
          assert.equal(job.ownerId, ids.userA);
          assert.equal(job.candidateId, null);
          assert.equal(job.candidateName, null);
          assert.equal(job.bankName, 'Citi Bank');
        }
        for (const login of [userA2, userB]) {
          const jobs = await login.agent.get('/api/jobs').expect(200);
          assert.ok(!jobs.body.some((j: { id: string }) => j.id === created.body.id));
        }
      }
      const id = records[0];
      const overview = await userA.agent.get('/api/dashboard').expect(200);
      assert.ok(overview.body.paymentJobs.some((j: { id: string }) => j.id === id));
      await post(userA, '/api/jobs', { ...withoutCandidate, ownerId: ids.userB }).expect(403);
      await post(adminA, '/api/jobs', { ...withoutCandidate, ownerId: ids.userB }).expect(403);
      await post(userA, '/api/jobs', { ...withoutCandidate, ownerId: undefined }).expect(400);
      await put(userB, `/api/jobs/${id}`, jobData(null, ids.userB)).expect(404);
      await put(userA, `/api/jobs/${id}`, jobData(ids.candidates[3], ids.userA)).expect(403);
      await put(userA, `/api/jobs/${id}`, jobData(ids.candidates[1], ids.userA)).expect(200);
      await put(userA, `/api/jobs/${id}`, withoutCandidate).expect(200);
      let jobs = await userA.agent.get('/api/jobs').expect(200);
      assert.equal(
        jobs.body.find((j: { id: string }) => j.id === id).candidateId,
        ids.candidates[1],
      );
      // Changing owner must still validate a candidate link omitted from the update.
      await put(root, `/api/jobs/${id}`, { ...withoutCandidate, ownerId: ids.userB }).expect(403);
      await put(userA, `/api/jobs/${id}`, jobData(null, ids.userA)).expect(200);
      jobs = await userA.agent.get('/api/jobs').expect(200);
      assert.equal(jobs.body.find((j: { id: string }) => j.id === id).candidateId, null);
      await put(adminA, `/api/jobs/${id}`, jobData(null, ids.userA2)).expect(200);
      await put(userA, `/api/jobs/${id}`, withoutCandidate).expect(404);
      const reassigned = await userA2.agent.get('/api/jobs').expect(200);
      assert.ok(reassigned.body.some((j: { id: string }) => j.id === id));
    } finally {
      for (const id of records)
        await root.agent.delete(`/api/jobs/${id}`).set('X-CSRF-Token', root.csrf).expect(200);
    }
  },
);
check('account hierarchy cannot be escalated or changed through update payloads', async () => {
  const input = {
    name: 'New user',
    email: 'new@example.com',
    password: pass,
    role: 'USER',
    adminId: ids.adminA,
  };
  await post(userA, '/api/users', input).expect(403);
  await post(adminA, '/api/users', { ...input, role: 'ADMIN', adminId: null }).expect(403);
  await post(adminA, '/api/users', { ...input, role: 'SUPER_ADMIN', adminId: null }).expect(403);
  const created = await post(adminA, '/api/users', { ...input, adminId: ids.adminB }).expect(201);
  const row = (await db.query('SELECT role,admin_id FROM users WHERE id=$1', [created.body.id]))
    .rows[0];
  assert.equal(row.admin_id, ids.adminA);
  await put(adminA, `/api/users/${created.body.id}`, {
    ...input,
    role: 'SUPER_ADMIN',
    adminId: ids.adminB,
  }).expect(400);
  await put(adminA, `/api/users/${created.body.id}`, { ...input, role: 'ADMIN' }).expect(403);
  await put(adminA, `/api/users/${created.body.id}`, { ...input, adminId: ids.adminB }).expect(403);
  await put(adminA, `/api/users/${created.body.id}`, input).expect(200);
  const updated = (await db.query('SELECT role,admin_id FROM users WHERE id=$1', [created.body.id]))
    .rows[0];
  assert.equal(updated.role, 'USER');
  assert.equal(updated.admin_id, ids.adminA);
  await adminA.agent
    .delete(`/api/users/${created.body.id}`)
    .set('X-CSRF-Token', adminA.csrf)
    .expect(200);
  await root.agent.delete(`/api/users/${ids.root}`).set('X-CSRF-Token', root.csrf).expect(403);
  const newAdmin = await post(root, '/api/users', {
    name: 'New Admin',
    email: 'new.admin@example.com',
    password: pass,
    role: 'ADMIN',
  }).expect(201);
  const subordinate = await post(root, '/api/users', {
    ...input,
    email: 'subordinate@example.com',
    adminId: newAdmin.body.id,
  }).expect(201);
  const existingTeam = await adminA.agent.get('/api/users').expect(200);
  assert.ok(!existingTeam.body.some((u: { id: string }) => u.id === subordinate.body.id));
  await root.agent
    .delete(`/api/users/${subordinate.body.id}`)
    .set('X-CSRF-Token', root.csrf)
    .expect(200);
  await root.agent
    .delete(`/api/users/${newAdmin.body.id}`)
    .set('X-CSRF-Token', root.csrf)
    .expect(200);
});
check(
  'member password resets enforce account access, preserve details, and revoke sessions',
  async () => {
    const resetApp = (await import('../server/app')).createApp();
    const created = await post(root, '/api/users', {
      name: 'Password Reset User',
      email: 'password.reset.user@example.com',
      password: pass,
      role: 'USER',
      adminId: ids.adminA,
    }).expect(201);
    const id = created.body.id;
    const endpoint = `/api/users/${id}/password`;
    const firstSession = await signIn('password.reset.user@example.com', pass, resetApp);
    const secondSession = await signIn('password.reset.user@example.com', pass, resetApp);
    const details = async () =>
      (
        await db.query("SELECT to_jsonb(u)-'password_hash' AS details FROM users u WHERE id=$1", [
          id,
        ])
      ).rows[0].details;
    const original = await details();
    const nextPassword = 'Reset-only-password-2026!';
    for (const [reviewer, target] of [
      [userA, id],
      [firstSession, id],
      [adminA, ids.userB],
      [adminA, ids.adminB],
      [adminA, ids.root],
      [root, ids.root],
      [root, crypto.randomUUID()],
    ] as const) {
      await put(reviewer, `/api/users/${target}/password`, { password: nextPassword }).expect(403);
    }
    for (const password of ['', 'short', 'x'.repeat(73), '😀'.repeat(30)]) {
      await put(root, endpoint, { password }).expect(400);
    }
    await put(root, endpoint, { password: nextPassword, role: 'ADMIN' }).expect(400);
    await put(root, '/api/users/not-a-uuid/password', { password: nextPassword }).expect(400);
    await root.agent.put(endpoint).send({ password: nextPassword }).expect(403);
    await firstSession.agent.get('/api/candidates').expect(200);

    await put(adminA, endpoint, { password: nextPassword }).expect(200);
    assert.deepEqual(await details(), original);
    await firstSession.agent.get('/api/candidates').expect(401);
    await secondSession.agent.get('/api/candidates').expect(401);
    const applicant = await visitor(resetApp);
    await post(applicant, '/api/auth/login', { email: original.email, password: pass }).expect(401);
    const newSession = await signIn(original.email, nextPassword, resetApp);
    await newSession.agent.get('/api/candidates').expect(200);

    await put(root, endpoint, { password: pass }).expect(200);
    await newSession.agent.get('/api/candidates').expect(401);
    assert.deepEqual(await details(), original);
    for (const status of ['PENDING', 'REJECTED']) {
      await db.query('UPDATE users SET account_status=$1 WHERE id=$2', [status, id]);
      await put(root, endpoint, { password: nextPassword }).expect(200);
      assert.equal((await details()).account_status, status);
      await post(applicant, '/api/auth/login', {
        email: original.email,
        password: nextPassword,
      }).expect(403);
    }
    const createdAdmin = await post(root, '/api/users', {
      name: 'Password Reset Admin',
      email: 'password.reset.admin@example.com',
      password: pass,
      role: 'ADMIN',
    }).expect(201);
    const adminSession = await signIn('password.reset.admin@example.com', pass, resetApp);
    await put(root, `/api/users/${createdAdmin.body.id}/password`, {
      password: nextPassword,
    }).expect(200);
    await adminSession.agent.get('/api/users').expect(401);
    await signIn('password.reset.admin@example.com', nextPassword, resetApp);
    for (const target of [id, createdAdmin.body.id]) {
      await root.agent.delete(`/api/users/${target}`).set('X-CSRF-Token', root.csrf).expect(200);
    }
  },
);
check('referenced records cannot be deleted and malformed IDs fail cleanly', async () => {
  await root.agent.delete(`/api/users/${ids.adminA}`).set('X-CSRF-Token', root.csrf).expect(409);
  await userA.agent
    .delete(`/api/candidates/${ids.candidates[0]}`)
    .set('X-CSRF-Token', userA.csrf)
    .expect(409);
  await userA.agent
    .delete('/api/candidates/not-a-uuid')
    .set('X-CSRF-Token', userA.csrf)
    .expect(400);
});
check('logout ends the authenticated session', async () => {
  const login = await signIn('james@workspace.local');
  await post(login, '/api/auth/logout', {}).expect(200);
  await login.agent.get('/api/jobs').expect(401);
});

async function visitor(targetApp = app) {
  const agent = supertest.agent(targetApp);
  const session = await agent.get('/api/auth/session').expect(200);
  return { agent, csrf: session.body.csrfToken } as Login;
}
check(
  'admin self-registration requires super admin approval and cannot elevate its own status',
  async () => {
    const applicant = await visitor();
    const registration = {
      name: 'Pending Admin',
      email: 'pending.admin@example.com',
      password: pass,
      role: 'ADMIN',
      adminId: null,
    };
    await post(applicant, '/api/auth/register', { ...registration, role: 'SUPER_ADMIN' }).expect(
      400,
    );
    await post(applicant, '/api/auth/register', {
      ...registration,
      accountStatus: 'ACTIVE',
      reviewedBy: ids.root,
    }).expect(201);
    const target = (await root.agent.get('/api/users').expect(200)).body.find(
      (u: UserRow) => u.email === registration.email,
    );
    assert.equal(target.accountStatus, 'PENDING');
    const login = await post(applicant, '/api/auth/login', {
      email: registration.email,
      password: pass,
    }).expect(403);
    assert.match(login.body.error, /super admin approval/);
    await applicant.agent.get('/api/candidates').expect(401);
    const choices = await applicant.agent.get('/api/auth/admins').expect(200);
    assert.ok(!choices.body.some((u: UserRow) => u.id === target.id));
    assert.ok(choices.body.every((u: object) => Object.keys(u).sort().join(',') === 'id,name'));
    assert.ok(
      !(await root.agent.get('/api/options')).body.admins.some((u: UserRow) => u.id === target.id),
    );
    await post(adminA, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(403);
    await post(userA, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(403);
    await post(root, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(200);
    await post(root, `/api/users/${target.id}/approval`, { decision: 'REJECT' }).expect(409);
    const approved = await signIn(registration.email);
    assert.equal((await approved.agent.get('/api/auth/session')).body.user.role, 'ADMIN');
    await root.agent.delete(`/api/users/${target.id}`).set('X-CSRF-Token', root.csrf).expect(200);
  },
);
type UserRow = { id: string; email: string; accountStatus: string };
check(
  'users choose an approved admin who can approve their registration; other teams and users cannot',
  async () => {
    const applicant = await visitor();
    const registration = {
      name: 'Pending User',
      email: 'pending.user@example.com',
      password: pass,
      role: 'USER',
      adminId: ids.adminA,
    };
    await post(applicant, '/api/auth/register', { ...registration, adminId: null }).expect(400);
    await post(applicant, '/api/auth/register', { ...registration, adminId: ids.userA }).expect(
      400,
    );
    await post(applicant, '/api/auth/register', registration).expect(201);
    await post(applicant, '/api/auth/login', { email: registration.email, password: pass }).expect(
      403,
    );
    const target = (await adminA.agent.get('/api/users')).body.find(
      (u: UserRow) => u.email === registration.email,
    );
    assert.ok(
      !(await userA.agent.get('/api/options').expect(200)).body.users.some(
        (u: UserRow) => u.id === target.id,
      ),
    );
    assert.ok(
      !(await root.agent.get('/api/options')).body.users.some((u: UserRow) => u.id === target.id),
    );
    await post(root, '/api/candidates', candidateData(target.id)).expect(403);
    const otherAdmin = await signIn('oliver@workspace.local');
    await post(otherAdmin, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(403);
    await post(userA, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(403);
    await put(adminA, `/api/users/${target.id}`, {
      name: registration.name,
      email: registration.email,
      accountStatus: 'ACTIVE',
    }).expect(200);
    assert.equal(
      (await db.query('SELECT account_status FROM users WHERE id=$1', [target.id])).rows[0]
        .account_status,
      'PENDING',
    );
    await post(adminA, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(200);
    const approved = await signIn(registration.email);
    assert.equal((await approved.agent.get('/api/auth/session')).body.user.adminId, ids.adminA);
    await db.query("UPDATE users SET account_status='PENDING' WHERE id=$1", [target.id]);
    await approved.agent.get('/api/candidates').expect(401);
    await root.agent.delete(`/api/users/${target.id}`).set('X-CSRF-Token', root.csrf).expect(200);
  },
);
check('every super admin can approve or reject user registrations across admin teams', async () => {
  // This scenario makes several login attempts; give it its own rate-limit window.
  const reviewApp = (await import('../server/app')).createApp();
  const peerAccount = await post(root, '/api/users', {
    name: 'Registration Reviewer',
    email: 'registration.reviewer@example.com',
    password: pass,
    role: 'SUPER_ADMIN',
  }).expect(201);
  const peer = await signIn('registration.reviewer@example.com', pass, reviewApp);
  const otherAdmin = await signIn('oliver@workspace.local', pass, reviewApp);
  for (const [reviewer, reviewerId] of [
    [root, ids.root],
    [peer, peerAccount.body.id],
  ] as const) {
    await post(reviewer, `/api/users/${ids.root}/approval`, { decision: 'APPROVE' }).expect(403);
    for (const decision of ['APPROVE', 'REJECT'] as const) {
      const assignedAdmin = decision === 'APPROVE' ? adminA : otherAdmin;
      const adminId = decision === 'APPROVE' ? ids.adminA : ids.adminB;
      const applicant = await visitor(reviewApp);
      const email = `registration.${reviewerId}.${decision.toLowerCase()}@example.com`;
      await post(applicant, '/api/auth/register', {
        name: 'User Awaiting Review',
        email,
        password: pass,
        role: 'USER',
        adminId,
      }).expect(201);
      const target = (await reviewer.agent.get('/api/users').expect(200)).body.find(
        (u: UserRow) => u.email === email,
      );
      assert.equal(target.accountStatus, 'PENDING');
      await post(applicant, '/api/auth/login', { email, password: pass }).expect(403);
      const result = await post(reviewer, `/api/users/${target.id}/approval`, { decision }).expect(
        200,
      );
      assert.equal(result.body.accountStatus, decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED');
      const reviewed = (
        await db.query(
          'SELECT account_status,admin_id,reviewed_by,reviewed_at FROM users WHERE id=$1',
          [target.id],
        )
      ).rows[0];
      assert.equal(reviewed.account_status, result.body.accountStatus);
      assert.equal(reviewed.admin_id, adminId);
      assert.equal(reviewed.reviewed_by, reviewerId);
      assert.ok(reviewed.reviewed_at);
      await post(applicant, '/api/auth/login', { email, password: pass }).expect(
        decision === 'APPROVE' ? 200 : 403,
      );
      await post(assignedAdmin, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(
        409,
      );
      await post(reviewer, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(409);
      await root.agent.delete(`/api/users/${target.id}`).set('X-CSRF-Token', root.csrf).expect(200);
    }
  }
  await db.query("DELETE FROM sessions WHERE sess->>'userId'=$1", [peerAccount.body.id]);
  await db.query('DELETE FROM users WHERE id=$1', [peerAccount.body.id]);
});
check('rejected registrations cannot sign in or be silently re-approved', async () => {
  const applicant = await visitor();
  const registration = {
    name: 'Rejected User',
    email: 'rejected.user@example.com',
    password: pass,
    role: 'USER',
    adminId: ids.adminA,
  };
  await post(applicant, '/api/auth/register', registration).expect(201);
  const target = (await adminA.agent.get('/api/users')).body.find(
    (u: UserRow) => u.email === registration.email,
  );
  await post(adminA, `/api/users/${target.id}/approval`, { decision: 'REJECT' }).expect(200);
  const denied = await post(applicant, '/api/auth/login', {
    email: registration.email,
    password: pass,
  }).expect(403);
  assert.match(denied.body.error, /rejected/);
  await post(adminA, `/api/users/${target.id}/approval`, { decision: 'APPROVE' }).expect(409);
  await post(applicant, '/api/auth/register', registration).expect(409);
  const row = (
    await db.query('SELECT account_status,reviewed_by,reviewed_at FROM users WHERE id=$1', [
      target.id,
    ])
  ).rows[0];
  assert.equal(row.account_status, 'REJECTED');
  assert.equal(row.reviewed_by, ids.adminA);
  assert.ok(row.reviewed_at);
  await root.agent.delete(`/api/users/${target.id}`).set('X-CSRF-Token', root.csrf).expect(200);
});

check(
  'super admins can create peers with global record access and eight-character passwords',
  async () => {
    const peerInput = {
      name: 'Second Super Admin',
      email: 'second.super@example.com',
      password: 'Test123!',
      role: 'SUPER_ADMIN',
      adminId: ids.adminA,
    };
    await post(userA, '/api/users', peerInput).expect(403);
    await post(adminA, '/api/users', peerInput).expect(403);
    await post(root, '/api/users', { ...peerInput, password: 'short!' }).expect(400);
    const created = await post(root, '/api/users', peerInput).expect(201);
    const row = (
      await db.query('SELECT role,account_status,admin_id,password_hash FROM users WHERE id=$1', [
        created.body.id,
      ])
    ).rows[0];
    assert.equal(row.role, 'SUPER_ADMIN');
    assert.equal(row.account_status, 'ACTIVE');
    assert.equal(row.admin_id, null);
    assert.notEqual(row.password_hash, peerInput.password);
    const peer = await signIn(peerInput.email, peerInput.password);
    assert.equal((await peer.agent.get('/api/auth/session')).body.user.role, 'SUPER_ADMIN');
    assert.equal((await peer.agent.get('/api/auth/session')).body.user.isDefaultSuperAdmin, false);
    assert.equal((await root.agent.get('/api/auth/session')).body.user.isDefaultSuperAdmin, true);
    const steps = (await root.agent.get('/api/interview-steps/manage').expect(200)).body;
    for (const member of [peer, adminA, userA]) {
      await member.agent.get('/api/interview-steps/manage').expect(403);
      await post(member, '/api/interview-steps', {
        name: 'Unauthorized step',
        isDefaultSuperAdmin: true,
      }).expect(403);
      await put(member, `/api/interview-steps/${steps[0].id}`, {
        name: 'Unauthorized rename',
      }).expect(403);
      await member.agent
        .delete(`/api/interview-steps/${steps[0].id}`)
        .set('X-CSRF-Token', member.csrf)
        .expect(403);
      const options = (await member.agent.get('/api/options').expect(200)).body;
      assert.ok(options.interviewSteps.includes(steps[0].name));
    }
    for (const route of ['/api/candidates', '/api/interviews', '/api/jobs', '/api/users']) {
      const expected = await root.agent.get(route).expect(200);
      const actual = await peer.agent.get(route).expect(200);
      assert.deepEqual(
        actual.body.map((r: { id: string }) => r.id).sort(),
        expected.body.map((r: { id: string }) => r.id).sort(),
      );
    }
    const third = await post(peer, '/api/users', {
      ...peerInput,
      name: 'Third Super Admin',
      email: 'third.super@example.com',
      adminId: null,
    }).expect(201);
    // Admins created by different super admins share one global directory.
    const adminFromRoot = await post(root, '/api/users', {
      name: 'Global Admin A',
      email: 'global.admin.a@example.com',
      password: pass,
      role: 'ADMIN',
    }).expect(201);
    const adminFromPeer = await post(peer, '/api/users', {
      name: 'Global Admin B',
      email: 'global.admin.b@example.com',
      password: pass,
      role: 'ADMIN',
    }).expect(201);
    const adminIds = [adminFromRoot.body.id, adminFromPeer.body.id];
    const ownership = (
      await db.query('SELECT id,admin_id,reviewed_by FROM users WHERE id=ANY($1::uuid[])', [
        adminIds,
      ])
    ).rows;
    assert.ok(ownership.every((admin) => admin.admin_id === null));
    assert.equal(
      ownership.find((admin) => admin.id === adminFromRoot.body.id).reviewed_by,
      ids.root,
    );
    assert.equal(
      ownership.find((admin) => admin.id === adminFromPeer.body.id).reviewed_by,
      created.body.id,
    );
    for (const superAdmin of [root, peer]) {
      const directory = await superAdmin.agent.get('/api/users').expect(200);
      assert.ok(directory.body.every((user: UserRow) => user.id !== ids.root));
      for (const id of [created.body.id, third.body.id]) {
        assert.ok(directory.body.some((user: UserRow) => user.id === id));
      }
      const options = await superAdmin.agent.get('/api/options').expect(200);
      for (const id of adminIds) {
        assert.ok(directory.body.some((admin: UserRow) => admin.id === id));
        assert.ok(options.body.admins.some((admin: UserRow) => admin.id === id));
      }
    }
    await put(root, `/api/users/${adminFromPeer.body.id}`, {
      name: 'Managed by any super admin',
      email: 'global.admin.b@example.com',
    }).expect(200);
    await put(peer, `/api/users/${adminFromRoot.body.id}`, {
      name: 'Managed by another super admin',
      email: 'global.admin.a@example.com',
    }).expect(200);
    await root.agent
      .delete(`/api/users/${adminFromPeer.body.id}`)
      .set('X-CSRF-Token', root.csrf)
      .expect(200);
    await peer.agent
      .delete(`/api/users/${adminFromRoot.body.id}`)
      .set('X-CSRF-Token', peer.csrf)
      .expect(200);
    const { deployTestMigrations } = await import('./helpers/migrations');
    await deployTestMigrations(db);
    assert.equal(
      (await db.query("SELECT count(*)::integer AS count FROM users WHERE role='SUPER_ADMIN'"))
        .rows[0].count,
      3,
    );
    const applicant = await visitor();
    await post(applicant, '/api/auth/register', {
      name: 'Peer Approved Admin',
      email: 'peer.approved@example.com',
      password: pass,
      role: 'ADMIN',
    }).expect(201);
    const pending = (await peer.agent.get('/api/users')).body.find(
      (u: UserRow) => u.email === 'peer.approved@example.com',
    );
    await post(peer, `/api/users/${pending.id}/approval`, { decision: 'APPROVE' }).expect(200);
    // Approval by one super admin does not restrict another super admin's access.
    await root.agent.delete(`/api/users/${pending.id}`).set('X-CSRF-Token', root.csrf).expect(200);
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [
      [created.body.id, third.body.id],
    ]);
  },
);

check(
  'role changes require super-admin access and transfer all owned records atomically',
  async () => {
    const roleApp = (await import('../server/app')).createApp();
    const createUser = async (name: string) =>
      (
        await post(root, '/api/users', {
          name,
          email: `${name}@roles.example.com`,
          password: pass,
          role: 'USER',
          adminId: ids.adminA,
        }).expect(201)
      ).body.id as string;
    const promoted = await createUser('promoted');
    const replacement = await createUser('replacement');
    const profileId = (
      await post(root, '/api/profiles', { name: 'Transferred profile', ownerId: promoted }).expect(
        201,
      )
    ).body.id;
    const login = await signIn('promoted@roles.example.com', pass, roleApp);
    await put(login, '/api/bids', {
      profileId,
      date: '2026-11-18',
      count: 7,
      expectedCount: null,
    }).expect(200);
    const c = (
      await post(root, '/api/candidates', {
        ...candidateData(promoted),
        workingHours: '00:00-24:00, UTC',
      }).expect(201)
    ).body.id;
    const i = (
      await post(root, '/api/interviews', {
        ...interviewData(c, promoted),
        profileId,
        confirmAvailability: true,
      }).expect(201)
    ).body.id;
    const j = (await post(root, '/api/jobs', { ...jobData(null, promoted), profileId }).expect(201))
      .body.id;
    const change = {
      name: 'Promoted',
      email: 'promoted@roles.example.com',
      role: 'ADMIN',
      adminId: null,
      expectedRole: 'USER',
    };
    await put(adminA, `/api/users/${promoted}`, change).expect(403);
    await put(login, `/api/users/${promoted}`, change).expect(403);
    await put(root, `/api/users/${promoted}`, change).expect(400);
    await put(root, `/api/users/${promoted}`, { ...change, replacementOwnerId: promoted }).expect(
      400,
    );
    await put(root, `/api/users/${promoted}`, { ...change, replacementOwnerId: ids.userB }).expect(
      400,
    );
    await put(root, `/api/users/${promoted}`, {
      ...change,
      replacementOwnerId: replacement,
      email: 'replacement@roles.example.com',
    }).expect(409);
    assert.equal(
      (await db.query('SELECT owner_id FROM candidates WHERE id=$1', [c])).rows[0].owner_id,
      promoted,
    );
    const before = (
      await db.query('SELECT calendar_color,account_status FROM users WHERE id=$1', [promoted])
    ).rows[0];
    await put(root, `/api/users/${promoted}`, {
      ...change,
      replacementOwnerId: replacement,
    }).expect(200);
    for (const [table, id] of [
      ['candidates', c],
      ['interviews', i],
      ['jobs', j],
      ['profiles', profileId],
    ]) {
      assert.equal(
        (await db.query(`SELECT owner_id FROM ${table} WHERE id=$1`, [id])).rows[0].owner_id,
        replacement,
      );
    }
    const after = (
      await db.query('SELECT role,admin_id,calendar_color,account_status FROM users WHERE id=$1', [
        promoted,
      ])
    ).rows[0];
    assert.equal(after.role, 'ADMIN');
    assert.equal(after.admin_id, null);
    assert.equal(after.calendar_color, before.calendar_color);
    assert.equal(after.account_status, before.account_status);
    await login.agent.get('/api/users').expect(401);
    await put(root, `/api/users/${promoted}`, {
      ...change,
      role: 'USER',
      adminId: ids.adminA,
    }).expect(409);
  },
);

check(
  'demoting an admin moves the whole team and preserves record links and approval statuses',
  async () => {
    const roleApp = (await import('../server/app')).createApp();
    const admin = (
      await post(root, '/api/users', {
        name: 'Demote admin',
        email: 'demote@roles.example.com',
        password: pass,
        role: 'ADMIN',
      }).expect(201)
    ).body.id;
    const member = (
      await post(root, '/api/users', {
        name: 'Moved member',
        email: 'moved@roles.example.com',
        password: pass,
        role: 'USER',
        adminId: admin,
      }).expect(201)
    ).body.id;
    const adminLogin = await signIn('demote@roles.example.com', pass, roleApp);
    const memberLogin = await signIn('moved@roles.example.com', pass, roleApp);
    const c = (await post(root, '/api/candidates', candidateData(member)).expect(201)).body.id;
    const adminCandidate = (
      await post(adminLogin, '/api/candidates', candidateData(admin)).expect(201)
    ).body.id;
    const adminJob = (
      await post(adminLogin, '/api/jobs', jobData(adminCandidate, admin)).expect(201)
    ).body.id;
    const adminInterview = (
      await post(adminLogin, '/api/interviews', {
        ...interviewData(adminCandidate, admin),
        confirmAvailability: true,
      }).expect(201)
    ).body.id;
    const change = {
      name: 'Demoted',
      email: 'demote@roles.example.com',
      role: 'USER',
      expectedRole: 'ADMIN',
    };
    await put(root, `/api/users/${admin}`, change).expect(400);
    await put(root, `/api/users/${admin}`, { ...change, adminId: admin }).expect(400);
    await put(root, `/api/users/${admin}`, { ...change, adminId: member }).expect(400);
    await put(root, `/api/users/${admin}`, { ...change, adminId: ids.adminB }).expect(200);
    const rows = (
      await db.query('SELECT id,role,admin_id,account_status FROM users WHERE id=ANY($1::uuid[])', [
        [admin, member],
      ])
    ).rows;
    assert.ok(
      rows.every(
        (row) =>
          row.role === 'USER' && row.admin_id === ids.adminB && row.account_status === 'ACTIVE',
      ),
    );
    assert.equal(
      (await db.query('SELECT owner_id FROM candidates WHERE id=$1', [c])).rows[0].owner_id,
      member,
    );
    await adminLogin.agent.get('/api/users').expect(401);
    await memberLogin.agent.get('/api/candidates').expect(401);
    const newLogin = await signIn('demote@roles.example.com', pass, roleApp);
    await newLogin.agent.get('/api/users').expect(403);
    const options = await newLogin.agent.get('/api/options').expect(200);
    assert.ok(options.body.candidates.some((candidate: { id: string }) => candidate.id === c));
    const retainedCandidate = options.body.candidates.find(
      (candidate: { id: string }) => candidate.id === adminCandidate,
    );
    assert.equal(retainedCandidate.ownerId, admin);
    assert.equal(retainedCandidate.adminId, ids.adminB);
    const retainedJob = (await newLogin.agent.get('/api/jobs').expect(200)).body.find(
      (job: { id: string }) => job.id === adminJob,
    );
    assert.equal(retainedJob.ownerId, admin);
    assert.equal(retainedJob.adminId, ids.adminB);
    assert.equal(retainedJob.candidateId, adminCandidate);
    const retainedInterview = (await newLogin.agent.get('/api/interviews').expect(200)).body.find(
      (interview: { id: string }) => interview.id === adminInterview,
    );
    assert.equal(retainedInterview.ownerId, admin);
    assert.equal(retainedInterview.adminId, ids.adminB);
    assert.equal(retainedInterview.candidateId, adminCandidate);
  },
);
