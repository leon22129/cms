import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';

// A workspace-owned development cluster. Does not change any installed PostgreSQL service.
const root = path.resolve('.local');
const data = path.join(root, 'postgres');
const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL');
const version = existsSync(base)
  ? readdirSync(base)
      .filter((v) => /^\d+$/.test(v))
      .sort((a, b) => Number(b) - Number(a))[0]
  : undefined;
const bin = process.env.PG_BIN || (version ? path.join(base, version, 'bin') : '');
if (!bin || !existsSync(path.join(bin, 'pg_ctl.exe')))
  throw new Error('Set PG_BIN to the bin directory of an installed PostgreSQL version (Windows).');
const run = (tool: string, args: string[], allowFailure = false) => {
  const result = spawnSync(path.join(bin, `${tool}.exe`), args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  if (result.error) throw result.error;
  if (result.status && !allowFailure)
    throw new Error(result.stderr || result.stdout || `${tool} failed`);
  return result;
};
async function main() {
  if (process.argv.includes('--stop')) {
    if (existsSync(data)) run('pg_ctl', ['-D', data, 'stop', '-m', 'fast', '-w']);
    console.log('Workspace PostgreSQL stopped.');
    return;
  }
  mkdirSync(root, { recursive: true });
  const configFile = path.join(root, 'database.json');
  const config = existsSync(configFile)
    ? (JSON.parse(readFileSync(configFile, 'utf8')) as { password: string; port: number })
    : { password: crypto.randomBytes(24).toString('hex'), port: 55432 };
  if (!existsSync(configFile)) writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
  if (!existsSync(path.join(data, 'PG_VERSION'))) {
    const passwordFile = path.join(root, 'init-password');
    writeFileSync(passwordFile, config.password, { mode: 0o600 });
    try {
      run('initdb', [
        '-D',
        data,
        '-U',
        'cms_app',
        '--encoding=UTF8',
        '--locale=C',
        '--auth-host=scram-sha-256',
        '--auth-local=trust',
        `--pwfile=${passwordFile}`,
      ]);
    } finally {
      unlinkSync(passwordFile);
    }
  }
  if (run('pg_ctl', ['-D', data, 'status'], true).status !== 0) {
    const start = run(
      'pg_ctl',
      [
        '-D',
        data,
        '-l',
        path.join(root, 'postgres.log'),
        '-o',
        `-p ${config.port} -h 127.0.0.1`,
        '-w',
        'start',
      ],
      true,
    );
    if (start.status !== 0) {
      if (!/could not create restricted token/.test(start.stderr))
        throw new Error(start.stderr || start.stdout);
      // In an already restricted Windows process, start the server with the existing token.
      const log = openSync(path.join(root, 'postgres.log'), 'a');
      const child = spawn(
        path.join(bin, 'postgres.exe'),
        ['-D', data, '-p', String(config.port), '-h', '127.0.0.1'],
        { detached: true, windowsHide: true, stdio: ['ignore', log, log] },
      );
      child.unref();
      closeSync(log);
      let ready = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (run('pg_isready', ['-h', '127.0.0.1', '-p', String(config.port)], true).status === 0) {
          ready = true;
          break;
        }
      }
      if (!ready) throw new Error('PostgreSQL did not start. See .local/postgres.log.');
    }
  }
  const connectionString = `postgresql://cms_app:${config.password}@127.0.0.1:${config.port}/cms`;
  const client = new pg.Client({
    connectionString: connectionString.replace(/\/cms$/, '/postgres'),
  });
  try {
    await client.connect();
    for (const database of ['cms', 'cms_test'])
      if (!(await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount)
        await client.query(`CREATE DATABASE ${database}`);
  } finally {
    await client.end();
  }
  if (!existsSync('.env'))
    writeFileSync(
      '.env',
      `DATABASE_URL=${connectionString}\nTEST_DATABASE_URL=${connectionString.replace(/\/cms$/, '/cms_test')}\nSESSION_SECRET=${crypto.randomBytes(48).toString('hex')}\nPORT=4000\nAPP_ORIGIN=http://127.0.0.1:5173\n`,
      { mode: 0o600 },
    );
  console.log(
    `Workspace PostgreSQL is running on 127.0.0.1:${config.port}. Databases: cms, cms_test. Existing .env files are preserved.`,
  );
  console.log(
    'Next: npm run db:setup, then npm run dev. Sign in with the provisioned super admin account.',
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
