import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'profile migration preserves job names, separates owners, and enforces matching ownership',
  { skip: !process.env.TEST_DATABASE_URL },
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
      const upgrade = '20261118080000_profiles_and_bids';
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
          "INSERT INTO users(name,email,password_hash,role) VALUES('Admin','admin@profile.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const member = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role,admin_id) VALUES('Member','member@profile.invalid','unused','USER',$1) RETURNING id",
          [owner],
        )
      ).rows[0].id;
      const before = (
        await db.query(
          `INSERT INTO jobs(company,role,owner_id,profile_name,pay_frequency,pay_day_1,start_date) VALUES
      ('One','Engineer',$1,'Same name','MONTHLY',15,'2026-11-01'),
      ('Two','Engineer',$1,' Same name ','MONTHLY',15,'2026-11-01'),
      ('Three','Engineer',$2,'Same name','MONTHLY',15,'2026-11-01'),
      ('Blank','Engineer',$2,'','MONTHLY',15,'2026-11-01') RETURNING *`,
          [owner, member],
        )
      ).rows;
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      const after = [];
      for (const previous of before) {
        const current = (await db.query('SELECT * FROM jobs WHERE id=$1', [previous.id])).rows[0];
        for (const key of Object.keys(previous)) assert.deepEqual(current[key], previous[key]);
        after.push(current);
      }
      assert.equal(
        (await db.query('SELECT count(*)::integer AS count FROM profiles')).rows[0].count,
        2,
      );
      assert.equal(after[0].profile_id, after[1].profile_id);
      assert.notEqual(after[0].profile_id, after[2].profile_id);
      assert.equal(after[3].profile_id, null);
      await db.query(
        await readFile(
          path.join(migrations, '20261118090000_profile_bidder', 'migration.sql'),
          'utf8',
        ),
      );
      const migrated = (await db.query('SELECT uses_bidder FROM profiles')).rows;
      assert.ok(migrated.every((p) => p.uses_bidder === false));
      await db.query('UPDATE profiles SET uses_bidder=true WHERE id=$1', [after[0].profile_id]);
      assert.equal(
        (await db.query('SELECT profile_id FROM jobs WHERE id=$1', [after[0].id])).rows[0]
          .profile_id,
        after[0].profile_id,
      );
      await assert.rejects(
        db.query('UPDATE jobs SET profile_id=$1 WHERE id=$2', [after[0].profile_id, after[2].id]),
        { code: '23503' },
      );
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
