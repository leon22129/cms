import 'dotenv/config';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { runBrowserCheck } from '../scripts/browser-check';

test(
  'browser: simple login, registration approvals, CRUD, calendar scopes, responsive views',
  {
    skip: !process.env.TEST_DATABASE_URL || !existsSync('dist/client/index.html'),
    timeout: 180_000,
  },
  async () => {
    await runBrowserCheck();
  },
);
