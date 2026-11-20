import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import supertest from 'supertest';
import type { Role, User } from '../shared/types';
import { pool } from '../server/db';
import { HttpError } from '../server/data';
import { profileRoutes } from '../server/profiles';

const actorId = '00000000-0000-4000-8000-000000000001';
const otherOwnerId = '00000000-0000-4000-8000-000000000002';
const profileId = '00000000-0000-4000-8000-000000000003';
const bid = { profileId, date: '2026-11-20', count: 12, expectedCount: null };

function bidApp(
  t: TestContext,
  role: Role,
  {
    ownerId = actorId,
    status = 'Active',
    count = null,
    visible = true,
  }: { ownerId?: string; status?: string; count?: number | null; visible?: boolean } = {},
) {
  const writes: unknown[][] = [];
  const transactions: string[] = [];
  const release = t.mock.fn();
  const client = {
    async query(sql: string, values: unknown[] = []) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) {
        transactions.push(sql);
        return { rows: [] };
      }
      if (sql.includes('FROM profiles')) return { rows: visible ? [{ ownerId, status }] : [] };
      if (sql.includes('SELECT count FROM profile_bids')) {
        return { rows: count === null ? [] : [{ count }] };
      }
      if (sql.includes('INSERT INTO profile_bids')) {
        writes.push(values);
        count = values[2] as number;
        return { rows: [] };
      }
      throw new Error(`Unexpected bid query: ${sql}`);
    },
    release,
  };
  t.mock.method(pool, 'connect', async () => client as unknown as PoolClient);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = {
      id: actorId,
      name: 'Profile owner',
      email: 'owner@example.test',
      role,
      adminId: role === 'USER' ? otherOwnerId : null,
      avatar: '',
      accountStatus: 'ACTIVE',
      isDefaultSuperAdmin: false,
      timeZone: 'UTC',
      theme: 'light',
      calendarColor: 0,
    } satisfies User;
    next();
  });
  app.use('/api', profileRoutes);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof HttpError ? error.status : 500).json({
      error: error instanceof Error ? error.message : 'Unexpected error',
    });
  });
  return { app, writes, transactions, release };
}

for (const role of ['USER', 'ADMIN', 'SUPER_ADMIN'] as const) {
  test(`${role} can add and edit bids for their own active profile`, async (t) => {
    const { app, writes, release } = bidApp(t, role);
    await supertest(app).put('/api/bids').send(bid).expect(200);
    await supertest(app)
      .put('/api/bids')
      .send({ ...bid, count: 0, expectedCount: 12 })
      .expect(200);
    assert.deepEqual(writes, [
      [profileId, bid.date, 12, actorId],
      [profileId, bid.date, 0, actorId],
    ]);
    assert.equal(release.mock.callCount(), 2);
  });

  test(`${role} cannot add or overwrite bids for another visible owner's profile`, async (t) => {
    for (const count of [null, 5]) {
      await t.test(count === null ? 'new bid' : 'existing bid', async (t) => {
        const { app, writes, transactions, release } = bidApp(t, role, {
          ownerId: otherOwnerId,
          count,
        });
        const response = await supertest(app)
          .put('/api/bids')
          .send({ ...bid, expectedCount: count })
          .expect(403);
        assert.equal(response.body.error, 'Only the profile owner can add or edit bids.');
        assert.deepEqual(writes, []);
        assert.deepEqual(transactions, ['BEGIN', 'ROLLBACK']);
        assert.equal(release.mock.callCount(), 1);
      });
    }
  });

  test(`${role} cannot enter bids for their own inactive profile`, async (t) => {
    const { app, writes } = bidApp(t, role, { status: 'Linkedin issue' });
    await supertest(app).put('/api/bids').send(bid).expect(400);
    assert.deepEqual(writes, []);
  });
}

test('bid entry keeps unavailable profiles hidden and prevents stale owner edits', async (t) => {
  await t.test('out of scope', async (t) => {
    const { app, writes } = bidApp(t, 'USER', { visible: false });
    await supertest(app).put('/api/bids').send(bid).expect(404);
    assert.deepEqual(writes, []);
  });
  await t.test('stale bid total', async (t) => {
    const { app, writes } = bidApp(t, 'ADMIN', { count: 15 });
    await supertest(app)
      .put('/api/bids')
      .send({ ...bid, expectedCount: 12 })
      .expect(409);
    assert.deepEqual(writes, []);
  });
});
