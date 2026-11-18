import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'candidate status upgrades preserve profiles and support current verification levels',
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
      const upgrade = '20261118010000_remove_candidate_available';
      for (const entry of (await readdir(migrations, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        if (entry.isDirectory() && entry.name < upgrade)
          await db.query(
            await readFile(path.join(migrations, entry.name, 'migration.sql'), 'utf8'),
          );
      }
      const admin = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role) VALUES('Admin','admin@example.invalid','unused','ADMIN') RETURNING id",
        )
      ).rows[0].id;
      const owner = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role,admin_id) VALUES('Member','member@example.invalid','unused','USER',$1) RETURNING id",
          [admin],
        )
      ).rows[0].id;
      const before = (
        await db.query(
          `INSERT INTO candidates(name,position,owner_id,job_status,discord_id,active)
      VALUES ('No stage','Engineer',$1,'AVAILABLE','candidate.discord',false),
        ('Interviewing','Engineer',$1,'IN_INTERVIEW','',true),
        ('Hired','Engineer',$1,'HIRED','',true) RETURNING *`,
          [owner],
        )
      ).rows;
      await db.query(
        "INSERT INTO interviews(name,candidate_id,owner_id,step,starts_at) VALUES('Existing interview',$1,$2,'Tech','2026-12-01T15:00:00Z')",
        [before[0].id, owner],
      );
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      for (const previous of before) {
        const current = (await db.query('SELECT * FROM candidates WHERE id=$1', [previous.id]))
          .rows[0];
        assert.deepEqual(current, {
          ...previous,
          job_status: previous.job_status === 'AVAILABLE' ? null : previous.job_status,
        });
      }
      assert.equal(
        (await db.query('SELECT candidate_id FROM interviews')).rows[0].candidate_id,
        before[0].id,
      );
      assert.equal(
        (
          await db.query(
            "INSERT INTO candidates(name,position,owner_id) VALUES('New candidate','Engineer',$1) RETURNING job_status",
            [owner],
          )
        ).rows[0].job_status,
        null,
      );
      const beforeDefault = (await db.query('SELECT * FROM candidates ORDER BY id')).rows;
      await db.query(
        await readFile(
          path.join(migrations, '20261118020000_candidate_job_status_default', 'migration.sql'),
          'utf8',
        ),
      );
      assert.deepEqual(
        (await db.query('SELECT * FROM candidates ORDER BY id')).rows,
        beforeDefault,
      );
      assert.equal(
        (
          await db.query(
            "INSERT INTO candidates(name,position,owner_id) VALUES('Default interview','Engineer',$1) RETURNING job_status",
            [owner],
          )
        ).rows[0].job_status,
        'IN_INTERVIEW',
      );
      await assert.rejects(
        db.query("UPDATE candidates SET job_status='AVAILABLE' WHERE id=$1", [before[0].id]),
        { code: '23514' },
      );
      await db.query("UPDATE candidates SET status='SENIOR_VERIFIED' WHERE id=$1", [before[2].id]);
      await db.query("UPDATE candidates SET status='VERIFIED' WHERE id=$1", [before[1].id]);
      const beforeVerification = (await db.query('SELECT * FROM candidates ORDER BY id')).rows;
      await db.query(
        await readFile(
          path.join(migrations, '20261118030000_remove_senior_verified', 'migration.sql'),
          'utf8',
        ),
      );
      assert.deepEqual(
        (await db.query('SELECT * FROM candidates ORDER BY id')).rows,
        beforeVerification.map((candidate) => ({
          ...candidate,
          status: candidate.status === 'SENIOR_VERIFIED' ? 'VERIFIED' : candidate.status,
        })),
      );
      assert.equal(
        (await db.query('SELECT candidate_id FROM interviews')).rows[0].candidate_id,
        before[0].id,
      );
      await assert.rejects(
        db.query("UPDATE candidates SET status='SENIOR_VERIFIED' WHERE id=$1", [before[0].id]),
        { code: '23514' },
      );
      const beforeRequired = (await db.query('SELECT * FROM candidates ORDER BY id')).rows;
      await db.query(
        await readFile(
          path.join(migrations, '20261118040000_require_candidate_job_status', 'migration.sql'),
          'utf8',
        ),
      );
      assert.deepEqual(
        (await db.query('SELECT * FROM candidates ORDER BY id')).rows,
        beforeRequired.map((candidate) => ({
          ...candidate,
          job_status: candidate.job_status ?? 'IN_INTERVIEW',
        })),
      );
      assert.equal(
        (await db.query('SELECT candidate_id FROM interviews')).rows[0].candidate_id,
        before[0].id,
      );
      assert.equal(
        (
          await db.query(
            "INSERT INTO candidates(name,position,owner_id) VALUES('Required default','Engineer',$1) RETURNING job_status",
            [owner],
          )
        ).rows[0].job_status,
        'IN_INTERVIEW',
      );
      await assert.rejects(
        db.query('UPDATE candidates SET job_status=NULL WHERE id=$1', [before[0].id]),
        { code: '23502' },
      );
      await assert.rejects(
        db.query("UPDATE candidates SET job_status='' WHERE id=$1", [before[0].id]),
        { code: '23514' },
      );
      const beforeLevels = (await db.query('SELECT * FROM candidates ORDER BY id')).rows;
      await db.query(
        await readFile(
          path.join(migrations, '20261118070000_candidate_verification_levels', 'migration.sql'),
          'utf8',
        ),
      );
      assert.deepEqual((await db.query('SELECT * FROM candidates ORDER BY id')).rows, beforeLevels);
      for (const status of ['TESTING', 'VERIFIED', 'SENIOR_VERIFIED', 'EXPERT_VERIFIED']) {
        assert.equal(
          (
            await db.query('UPDATE candidates SET status=$1 WHERE id=$2 RETURNING status', [
              status,
              before[0].id,
            ])
          ).rows[0].status,
          status,
        );
        assert.equal(
          (
            await db.query(
              "INSERT INTO candidates(name,position,owner_id,status) VALUES('Verification level','Engineer',$1,$2) RETURNING status",
              [owner, status],
            )
          ).rows[0].status,
          status,
        );
      }
      for (const status of ['', 'UNKNOWN'])
        await assert.rejects(
          db.query('UPDATE candidates SET status=$1 WHERE id=$2', [status, before[0].id]),
          { code: '23514' },
        );
      assert.equal(
        (await db.query('SELECT candidate_id FROM interviews')).rows[0].candidate_id,
        before[0].id,
      );
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
