import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'job payment notification upgrade preserves legacy decisions and existing bid notifications',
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
      const directory = path.resolve('prisma/migrations');
      const upgrade = '20261120030000_job_payment_notifications';
      for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name < upgrade)
          await db.query(await readFile(path.join(directory, entry.name, 'migration.sql'), 'utf8'));
      }
      const owner = (
        await db.query(`INSERT INTO users(name,email,password_hash,role)
      VALUES('Owner','owner@example.invalid','unused','ADMIN') RETURNING id`)
      ).rows[0].id;
      const job = (
        await db.query(
          `INSERT INTO jobs(company,role,owner_id,pay_frequency,pay_day_1,start_date)
      VALUES('Legacy job','Engineer',$1,'MONTHLY',1,'2026-11-01') RETURNING id`,
          [owner],
        )
      ).rows[0].id;
      await db.query(
        `INSERT INTO job_payments(job_id,pay_date,status,updated_by)
      VALUES($1,'2026-11-01','REJECTED',$2)`,
        [job, owner],
      );
      const requestId = crypto.randomUUID();
      await db.query(
        `INSERT INTO bid_payment_requests(id,requester_id,requester_name,requester_email,reason,wallet_address,amount,currency,network)
      VALUES($1,$2,'Owner','owner@example.invalid','Bid credits','wallet',10,'USDT','TRC20')`,
        [requestId, owner],
      );
      const original = (
        await db.query(
          `INSERT INTO user_notifications(user_id,request_id,title,message)
      VALUES($1,$2,'Bid payment processed','Existing notification') RETURNING *`,
          [owner, requestId],
        )
      ).rows[0];
      await db.query(await readFile(path.join(directory, upgrade, 'migration.sql'), 'utf8'));
      const legacy = (await db.query('SELECT * FROM job_payments WHERE job_id=$1', [job])).rows[0];
      assert.equal(legacy.status, 'REJECTED');
      assert.equal(legacy.rejection_comment, null);
      const preserved = (
        await db.query('SELECT * FROM user_notifications WHERE id=$1', [original.id])
      ).rows[0];
      for (const key of Object.keys(original)) assert.deepEqual(preserved[key], original[key]);
      assert.equal(preserved.job_id, null);
      assert.equal(preserved.job_pay_date, null);
      await assert.rejects(
        db.query(
          `INSERT INTO job_payments(job_id,pay_date,status,rejection_comment)
      VALUES($1,'2026-12-01','REJECTED','   ')`,
          [job],
        ),
        { code: '23514' },
      );
      await db.query(
        `INSERT INTO job_payments(job_id,pay_date,status,rejection_comment)
      VALUES($1,'2026-12-01','REJECTED','Correct the account number.')`,
        [job],
      );
      await db.query(
        `INSERT INTO user_notifications(user_id,job_id,job_pay_date,title,message)
      VALUES($1,$2,'2026-12-01','Job payment rejected','Correct the account number.')`,
        [owner, job],
      );
      await assert.rejects(
        db.query(
          `INSERT INTO user_notifications(user_id,title,message)
      VALUES($1,'No source','Invalid notification')`,
          [owner],
        ),
        { code: '23514' },
      );
      await assert.rejects(
        db.query(
          `UPDATE user_notifications SET job_id=$1,job_pay_date='2026-12-01'
      WHERE id=$2`,
          [job, original.id],
        ),
        { code: '23514' },
      );
      // Older rejections can still be resolved without inventing a historical comment.
      await db.query(
        `UPDATE job_payments SET updated_by=NULL WHERE job_id=$1 AND pay_date='2026-11-01'`,
        [job],
      );
      await db.query(
        `UPDATE job_payments SET status='CONFIRMED' WHERE job_id=$1 AND pay_date='2026-11-01'`,
        [job],
      );
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
