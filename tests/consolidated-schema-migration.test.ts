import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'consolidated storage migration preserves payments, bid decisions and laptops',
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
      const base = '20261210000000_consolidate_payment_asset_tables';
      const upgrade = '20261210040000_trim_asset_and_bid_payment_columns';
      for (const entry of (await readdir(migrations, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name < base) {
          await db.query(
            await readFile(path.join(migrations, entry.name, 'migration.sql'), 'utf8'),
          );
        }
      }

      const owner = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role) VALUES('Owner','owner@example.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const job = (
        await db.query(
          `INSERT INTO jobs(company,role,owner_id,pay_frequency,pay_day_1,start_date)
           VALUES('Migration job','Engineer',$1,'MONTHLY',1,'2026-11-01') RETURNING id`,
          [owner],
        )
      ).rows[0].id;
      await db.query(
        `INSERT INTO job_payments(job_id,pay_date,status,updated_by,rejection_comment)
         VALUES($1,'2026-11-01','REJECTED',$2,'Missing invoice')`,
        [job, owner],
      );

      const broker = (
        await db.query(
          "INSERT INTO asset_brokers(admin_id,name,location) VALUES($1,'Broker','Austin') RETURNING id",
          [owner],
        )
      ).rows[0].id;
      const personal = (
        await db.query(
          `INSERT INTO personal_laptops(broker_id,name,member_id,job_id,note)
           VALUES($1,'Personal laptop',$2,$3,'Personal note') RETURNING id`,
          [broker, owner, job],
        )
      ).rows[0].id;
      const company = (
        await db.query(
          `INSERT INTO company_laptops(broker_id,name,job_id,personal_laptop_id,setup_date,note)
           VALUES($1,'Company laptop',$2,$3,'2026-11-30','Company note') RETURNING id`,
          [broker, job, personal],
        )
      ).rows[0].id;
      await db.query(
        "INSERT INTO company_laptop_payments(laptop_id,pay_date,confirmed_by) VALUES($1,'2026-11-30',$2)",
        [company, owner],
      );

      const createBid = async (status: 'REQUESTED' | 'ALLOCATED' | 'REJECTED') => {
        const request = (
          await db.query(
            `INSERT INTO bid_payment_requests(id,requester_id,requester_name,requester_email,reason,wallet_address,amount,currency,network)
             VALUES($1,$2,'Owner','owner@example.invalid',$3,'wallet',10,'USDT','TRC20') RETURNING id`,
            [crypto.randomUUID(), owner, `${status} request`],
          )
        ).rows[0].id;
        const allocation = (
          await db.query(
            `INSERT INTO bid_payment_allocations(request_id,member_id,member_key,member_name,member_email,amount,position)
             VALUES($1,$2,$2,'Owner','owner@example.invalid',10,0) RETURNING id`,
            [request, owner],
          )
        ).rows[0].id;
        if (status === 'ALLOCATED') {
          await db.query(
            `INSERT INTO bid_payment_transactions(request_id,allocation_id,processed_by_id,processed_by_name,transaction_reference)
             VALUES($1,$2,$3,'Processor','tx-ref')`,
            [request, allocation, owner],
          );
        }
        if (status === 'REJECTED') {
          await db.query(
            `INSERT INTO bid_payment_rejections(request_id,denied_by_id,denied_by_name,note)
             VALUES($1,$2,'Processor','No receipt')`,
            [request, owner],
          );
        }
        return request;
      };
      const requested = await createBid('REQUESTED');
      const allocated = await createBid('ALLOCATED');
      const rejected = await createBid('REJECTED');

      for (const entry of (await readdir(migrations, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name >= base && entry.name <= upgrade) {
          await db.query(
            await readFile(path.join(migrations, entry.name, 'migration.sql'), 'utf8'),
          );
        }
      }

      const payment = (await db.query('SELECT payments FROM jobs WHERE id=$1', [job])).rows[0]
        .payments[0];
      assert.equal(payment.payDate, '2026-11-01');
      assert.equal(payment.status, 'REJECTED');
      assert.equal(payment.rejectionComment, 'Missing invoice');
      assert.equal(
        (await db.query("SELECT to_regclass('job_payments')")).rows[0].to_regclass,
        null,
      );

      const bidRows = (
        await db.query(
          `SELECT request_id,status,member_id,amount::text,transaction_reference,note
           FROM bid_payment_transactions ORDER BY request_id`,
        )
      ).rows;
      assert.deepEqual(
        new Map(bidRows.map((row) => [row.request_id, row.status])),
        new Map([
          [requested, 1],
          [allocated, 2],
          [rejected, 3],
        ]),
      );
      assert.ok(
        bidRows.every((row) => row.member_id === owner && row.amount === '10.000000000000000000'),
      );
      assert.equal(
        (await db.query("SELECT to_regclass('bid_payment_allocations')")).rows[0].to_regclass,
        null,
      );
      assert.equal(
        (await db.query("SELECT to_regclass('bid_payment_rejections')")).rows[0].to_regclass,
        null,
      );

      const laptops = (
        await db.query(
          `SELECT id,kind,note,personal_laptop_id,to_char(payment_date,'YYYY-MM-DD') AS payment_date
           FROM laptops ORDER BY kind DESC`,
        )
      ).rows;
      assert.deepEqual(
        laptops.map((row) => [
          row.id,
          row.kind,
          row.note,
          row.personal_laptop_id,
          row.payment_date,
        ]),
        [
          [personal, 'PERSONAL', 'Personal note', null, null],
          [company, 'COMPANY', 'Company note', personal, '2026-11-30'],
        ],
      );
      assert.equal(
        (await db.query("SELECT to_regclass('company_laptop_payments')")).rows[0].to_regclass,
        null,
      );
      assert.equal(
        (await db.query("SELECT to_regclass('personal_laptops')")).rows[0].to_regclass,
        null,
      );
      assert.equal(
        (await db.query("SELECT to_regclass('company_laptops')")).rows[0].to_regclass,
        null,
      );
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
