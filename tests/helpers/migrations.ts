import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Pool } from 'pg';

const run = promisify(execFile);

/** Exercise the real Prisma migration history inside a disposable test schema. */
export async function deployTestMigrations(db: Pool) {
  const { database, schema } = (
    await db.query('SELECT current_database() AS database, current_schema() AS schema')
  ).rows[0];
  if (database !== 'cms_test' || !/^cms_(verify|browser)_[a-f0-9]{16}$/.test(schema)) {
    throw new Error('Test migrations require a disposable schema in cms_test.');
  }
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (decodeURIComponent(url.pathname) !== '/cms_test') {
    throw new Error('TEST_DATABASE_URL must point to cms_test.');
  }
  url.searchParams.set('schema', schema);
  url.searchParams.delete('options');
  await run(
    process.execPath,
    [path.resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url.toString() },
      windowsHide: true,
      timeout: 60_000,
    },
  );
}
