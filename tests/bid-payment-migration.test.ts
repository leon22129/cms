import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'combined bid payment migration preserves existing requests, transactions and notifications',
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    assert.ok(['/workspace_test', '/cms_test'].includes(url.pathname));
    const schema = `workspace_verify_${crypto.randomBytes(8).toString('hex')}`;
    const db = new pg.Client({ connectionString: url.toString() });
    await db.connect();
    try {
      await db.query(`CREATE SCHEMA ${schema}`);
      await db.query(`SET search_path TO ${schema}`);
      const migrations = path.resolve('prisma/migrations');
      const upgrade = '20261123070000_bid_payment_allocations';
      for (const entry of (await readdir(migrations, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name < upgrade)
          await db.query(
            await readFile(path.join(migrations, entry.name, 'migration.sql'), 'utf8'),
          );
      }
      const owner = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role) VALUES('Owner','payments@example.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const requests = [];
      for (const requesterId of [owner, null, owner]) {
        requests.push(
          (
            await db.query(
              `INSERT INTO bid_payment_requests(id,requester_id,requester_name,requester_email,reason,wallet_address,amount,currency,network)
         VALUES($1,$2,'Historical member','old@example.invalid','Historical reason','TestWallet','1.123456789123456789','USDT','TRC20') RETURNING *`,
              [crypto.randomUUID(), requesterId],
            )
          ).rows[0],
        );
      }
      const transactions = (
        await db.query(
          `INSERT INTO bid_payment_transactions(request_id,processed_by_name,transaction_reference)
       VALUES($1,'Original processor','ref-one'),($2,'Original processor','ref-two') RETURNING *`,
          [requests[0].id, requests[1].id],
        )
      ).rows;
      const notification = (
        await db.query(
          "INSERT INTO user_notifications(user_id,request_id,title,message) VALUES($1,$2,'Bid payment processed','Original message') RETURNING *",
          [owner, requests[0].id],
        )
      ).rows[0];
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      for (const request of requests) {
        assert.deepEqual(
          (await db.query('SELECT * FROM bid_payment_requests WHERE id=$1', [request.id])).rows[0],
          request,
        );
        const rows = (
          await db.query('SELECT * FROM bid_payment_allocations WHERE request_id=$1', [request.id])
        ).rows;
        assert.equal(rows.length, 1);
        assert.equal(rows[0].member_id, request.requester_id);
        assert.equal(rows[0].member_name, request.requester_name);
        assert.equal(rows[0].amount, request.amount);
      }
      for (const previous of transactions) {
        const current = (
          await db.query('SELECT * FROM bid_payment_transactions WHERE id=$1', [previous.id])
        ).rows[0];
        for (const key of Object.keys(previous)) assert.deepEqual(current[key], previous[key]);
        assert.ok(current.allocation_id);
        await assert.rejects(
          db.query(
            "INSERT INTO bid_payment_transactions(request_id,allocation_id,processed_by_name) VALUES($1,$2,'Duplicate')",
            [current.request_id, current.allocation_id],
          ),
          { code: '23505' },
        );
      }
      assert.deepEqual(
        (await db.query('SELECT * FROM user_notifications WHERE id=$1', [notification.id])).rows[0],
        notification,
      );
      assert.equal(
        (await db.query('SELECT count(*)::int AS count FROM bid_payment_transactions')).rows[0]
          .count,
        2,
      );
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
