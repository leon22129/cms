import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'interview upgrade preserves existing candidates, schedulers, and custom steps',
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
      const upgrade = '20261113030000_interview_details_and_steps';
      for (const entry of (await readdir(migrations, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name < upgrade) {
          await db.query(
            await readFile(path.join(migrations, entry.name, 'migration.sql'), 'utf8'),
          );
        }
      }
      const admin = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role) VALUES('Admin','admin@example.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const member = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role,admin_id) VALUES('Member','member@example.invalid','unused','USER',$1) RETURNING id",
          [admin],
        )
      ).rows[0].id;
      const candidate = (
        await db.query(
          "INSERT INTO candidates(name,position,owner_id) VALUES('Candidate','Engineer',$1) RETURNING id",
          [member],
        )
      ).rows[0].id;
      const before = (
        await db.query(
          "INSERT INTO interviews(name,candidate_id,owner_id,step,starts_at) VALUES('Existing interview',$1,$2,'Existing custom step','2026-12-01T15:00:00Z') RETURNING *",
          [candidate, member],
        )
      ).rows[0];
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      const after = (await db.query('SELECT * FROM interviews WHERE id=$1', [before.id])).rows[0];
      for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key]);
      assert.equal(after.handler, 'CANDIDATE');
      assert.equal(after.company, '');
      assert.equal(after.role, '');
      const steps = (
        await db.query('SELECT name FROM interview_steps ORDER BY sort_order')
      ).rows.map((row) => row.name);
      assert.deepEqual(steps, ['Phone call', 'Intro', 'Tech', 'Final', 'Existing custom step']);
      await db.query("UPDATE interviews SET status='FAILED' WHERE id=$1", [before.id]);
      await db.query(
        "INSERT INTO interviews(name,owner_id,handler,step,starts_at,company,role) VALUES('Personal interview',$1,'MEMBER','Intro','2026-12-01T16:00:00Z','Company','Engineer')",
        [member],
      );
      await assert.rejects(
        db.query(
          "INSERT INTO interviews(name,owner_id,handler,step,starts_at) VALUES('Missing candidate',$1,'CANDIDATE','Intro','2026-12-01T16:00:00Z')",
          [member],
        ),
        { code: '23514' },
      );
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
