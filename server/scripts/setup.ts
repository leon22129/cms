import 'dotenv/config';
import { pool } from '../db';
import { ensureSuperAdmin } from '../bootstrap';

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in .env first.');
  const url = new URL(process.env.DATABASE_URL);
  const database = decodeURIComponent(url.pathname.slice(1));
  // Keep existing installations usable after the project rename.
  if (!['workspace', 'cms'].includes(database))
    throw new Error(
      'Super admin setup requires the workspace database (or the legacy cms database).',
    );
  // Prisma Migrate creates the schema before this idempotent account seed runs.
  await ensureSuperAdmin(pool);
  console.log('Workspace is ready. Start the app and sign in with your super admin account.');
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
