import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'job broker migration repairs unique selections without guessing ambiguous addresses',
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
      const upgrade = '20261123060000_job_laptop_broker';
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
          "INSERT INTO users(name,email,password_hash,role) VALUES('Admin','broker-migration@example.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const brokers = (
        await db.query(
          `INSERT INTO asset_brokers(name,location) VALUES
        ('K','New address'), ('J',''), ('Same','Chicago'), ('Same','Seattle'),
        ('Duplicate','Boston'), ('Duplicate','Boston') RETURNING id`,
        )
      ).rows;
      const cases = [
        ['K - New address', brokers[0].id],
        ['K - Old home address', brokers[0].id],
        ['J - Location not added', brokers[1].id],
        ['Same - Seattle', brokers[3].id],
        ['Same - Old address', null],
        ['Duplicate - Boston', null],
        ['123 Legacy Street', null],
        ['', null],
      ] as const;
      const jobs: string[] = [];
      for (const [address] of cases) {
        jobs.push(
          (
            await db.query(
              `INSERT INTO jobs(company,role,owner_id,laptop_address,pay_frequency,pay_day_1,start_date)
         VALUES ('Migration job','Engineer',$1,$2,'MONTHLY',15,'2026-11-01') RETURNING id`,
              [owner, address],
            )
          ).rows[0].id,
        );
      }
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      for (const [index, [address, brokerId]] of cases.entries()) {
        const saved = (
          await db.query('SELECT laptop_address,laptop_broker_id FROM jobs WHERE id=$1', [
            jobs[index],
          ])
        ).rows[0];
        assert.equal(saved.laptop_address, address, 'Retain the original address as a fallback.');
        assert.equal(saved.laptop_broker_id, brokerId, address);
      }
      await assert.rejects(
        db.query('UPDATE jobs SET laptop_broker_id=$1 WHERE id=$2', [crypto.randomUUID(), jobs[0]]),
        { code: '23503' },
      );
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
