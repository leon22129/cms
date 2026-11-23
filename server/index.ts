import 'dotenv/config';
import { once } from 'node:events';
import { createApp } from './app';
import { pool } from './db';
import { ensureSuperAdmin } from './bootstrap';
import { localNetworkAddresses } from './network';

async function start() {
  if (!process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is missing. Copy .env.example to .env and configure PostgreSQL.');
  await ensureSuperAdmin(pool);
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4000);
  const server = createApp().listen(port, host);
  await once(server, 'listening');
  const bindAll = host === '0.0.0.0' || host === '::';
  console.log(`Workspace API ready at http://${bindAll ? '127.0.0.1' : host}:${port}`);
  for (const address of localNetworkAddresses()) {
    if (bindAll || address === host)
      console.log(`Open from another device: http://${address}:${port}`);
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => server.close(() => void pool.end().then(() => process.exit(0))));
}
start().catch((error) => {
  console.error(`Startup failed: ${error.message}`);
  void pool.end().then(() => process.exit(1));
});
