import 'dotenv/config';
import { pool } from '../db';
import { migrate } from '../schema';
import { seedDemo } from '../demo-data';
import { password } from '../validation';

async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Demo data cannot be seeded in production.');
  if (!process.env.DEMO_PASSWORD)
    throw new Error(
      'Set DEMO_PASSWORD to a private password of at least 8 characters before creating demo accounts.',
    );
  password.parse(process.env.DEMO_PASSWORD);
  await migrate(pool);
  await seedDemo(pool, process.env.DEMO_PASSWORD);
  console.log(
    'Demo workspace created. Sign in as superadmin@gather.local using your DEMO_PASSWORD. Demo data is fictional.',
  );
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
