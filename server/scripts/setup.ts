import 'dotenv/config';
import pg from 'pg';
import { pool } from '../db';
import { migrate } from '../schema';
import { ensureSuperAdmin } from '../bootstrap';

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env first.');
  const url = new URL(process.env.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (database !== 'cms')
    throw new Error(
      'This setup command creates the requested database named cms. DATABASE_URL must end with /cms.',
    );
  url.pathname = '/postgres';
  const admin = new pg.Client({
    connectionString: url.toString(),
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  try {
    await admin.connect();
    if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount) {
      await admin.query('CREATE DATABASE cms');
      console.log('Created PostgreSQL database cms.');
    }
  } finally {
    await admin.end();
  }
  await migrate(pool);
  await ensureSuperAdmin(pool);
  console.log('cms is ready. Start the app and sign in with your super admin account.');
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
