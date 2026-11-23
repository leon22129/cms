import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

test(
  'job upgrade preserves existing schedules and enforces weekly and employment constraints',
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
      const upgrade = '20261113050000_job_profile_employment_weekly_pay';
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
      const member = (
        await db.query(
          "INSERT INTO users(name,email,password_hash,role,admin_id) VALUES('Member','member@example.invalid','unused','USER',$1) RETURNING id",
          [admin],
        )
      ).rows[0].id;
      const before = (
        await db.query(
          `INSERT INTO jobs(company,role,owner_id,pay_frequency,pay_day_1,pay_day_2,pay_anchor,start_date)
      VALUES ('Monthly job','Engineer',$1,'MONTHLY',31,NULL,NULL,'2026-11-01'),
        ('Semi-monthly job','Engineer',$1,'SEMI_MONTHLY',15,31,NULL,'2026-11-01'),
        ('Bi-weekly job','Engineer',$1,'BI_WEEKLY',NULL,NULL,'2026-11-13','2026-11-01') RETURNING *`,
          [member],
        )
      ).rows;
      await db.query(await readFile(path.join(migrations, upgrade, 'migration.sql'), 'utf8'));
      for (const previous of before) {
        const current = (await db.query('SELECT * FROM jobs WHERE id=$1', [previous.id])).rows[0];
        for (const key of Object.keys(previous)) assert.deepEqual(current[key], previous[key]);
        assert.equal(current.profile_name, '');
        assert.equal(current.employment_type, null);
      }
      const id = before[2].id;
      await db.query(
        "UPDATE jobs SET profile_name='Alex Morgan', employment_type='CONTRACT', pay_frequency='WEEKLY' WHERE id=$1",
        [id],
      );
      await db.query("UPDATE jobs SET employment_type='EMPLOYEE' WHERE id=$1", [id]);
      for (const assignment of [
        "employment_type='OTHER'",
        "pay_frequency='DAILY'",
        'pay_anchor=NULL',
        'pay_day_1=15',
        'pay_day_2=22',
      ])
        await assert.rejects(db.query(`UPDATE jobs SET ${assignment} WHERE id=$1`, [id]), {
          code: '23514',
        });
      const weekly = (await db.query('SELECT * FROM jobs WHERE id=$1', [id])).rows[0];
      assert.equal(weekly.profile_name, 'Alex Morgan');
      assert.equal(weekly.employment_type, 'EMPLOYEE');
      assert.equal(weekly.pay_frequency, 'WEEKLY');
      await db.query(
        await readFile(path.join(migrations, '20261117020000_job_images', 'migration.sql'), 'utf8'),
      );
      const withImage = (await db.query('SELECT * FROM jobs WHERE id=$1', [id])).rows[0];
      for (const key of Object.keys(weekly)) assert.deepEqual(withImage[key], weekly[key]);
      assert.equal(withImage.photo, '');
      await db.query(
        await readFile(
          path.join(migrations, '20261120000000_payment_tracking_start', 'migration.sql'),
          'utf8',
        ),
      );
      const withTracking = (
        await db.query(
          "SELECT *, to_char(payment_tracking_start_date, 'YYYY-MM-DD') AS tracking_date FROM jobs WHERE id=$1",
          [id],
        )
      ).rows[0];
      for (const key of Object.keys(withImage)) assert.deepEqual(withTracking[key], withImage[key]);
      assert.equal(withTracking.tracking_date, '2026-11-16');
      await db.query(
        await readFile(
          path.join(migrations, '20261123000000_job_company_details', 'migration.sql'),
          'utf8',
        ),
      );
      const withCompanyDetails = (
        await db.query(
          "SELECT *, to_char(payment_tracking_start_date, 'YYYY-MM-DD') AS tracking_date FROM jobs WHERE id=$1",
          [id],
        )
      ).rows[0];
      for (const key of Object.keys(withTracking))
        assert.deepEqual(withCompanyDetails[key], withTracking[key]);
      assert.equal(withCompanyDetails.company_domain, '');
      assert.equal(withCompanyDetails.headquarters_address, '');
    } finally {
      await db.query('ROLLBACK');
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.end();
    }
  },
);
