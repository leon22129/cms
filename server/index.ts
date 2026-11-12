import 'dotenv/config';
import { createApp } from './app';
import { pool } from './db';
import { migrate } from './schema';
import { ensureSuperAdmin } from './bootstrap';

async function start() {
  if (!process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is missing. Copy .env.example to .env and configure PostgreSQL.');
  await migrate(pool);
  await ensureSuperAdmin(pool);
  const host = process.env.HOST || '127.0.0.1';
  const server = createApp().listen(Number(process.env.PORT || 4000), host, () =>
    console.log(`Gather API ready at http://${host}:${process.env.PORT || 4000}`),
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => server.close(() => void pool.end().then(() => process.exit(0))));
}
start().catch((error) => {
  console.error(`Startup failed: ${error.message}`);
  void pool.end().then(() => process.exit(1));
});
