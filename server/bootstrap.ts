import crypto from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { Pool } from 'pg';
import { z } from 'zod';
import { password as passwordSchema } from './validation';

/** Provision the initial super admin only. Additional super admins are created by authenticated peers. */
export async function ensureSuperAdmin(
  db: Pool,
  options: { email?: string; password?: string; name?: string } = {},
) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(6800422)');
    const existing = (
      await client.query(
        "SELECT id FROM users WHERE role='SUPER_ADMIN' ORDER BY created_at LIMIT 1",
      )
    ).rows[0];
    if (existing) {
      await client.query('COMMIT');
      return { id: existing.id as string, created: false };
    }
    const configuredEmail = options.email || process.env.SUPER_ADMIN_EMAIL;
    const configuredPassword = options.password || process.env.SUPER_ADMIN_PASSWORD;
    if (process.env.NODE_ENV === 'production' && (!configuredEmail || !configuredPassword)) {
      throw new Error(
        'Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD to provision the initial super admin.',
      );
    }
    const email = z
      .string()
      .trim()
      .email()
      .toLowerCase()
      .parse(configuredEmail || 'superadmin@workspace.com');
    const password = passwordSchema.parse(
      configuredPassword || crypto.randomBytes(20).toString('base64url'),
    );
    const name = z
      .string()
      .trim()
      .min(1)
      .max(120)
      .parse(options.name || process.env.SUPER_ADMIN_NAME || 'Super Admin');
    const account = (
      await client.query(
        "INSERT INTO users(name,email,password_hash,role,account_status) VALUES($1,$2,$3,'SUPER_ADMIN','ACTIVE') RETURNING id",
        [name, email, await bcrypt.hash(password, 12)],
      )
    ).rows[0];
    if (!configuredPassword) {
      const directory = path.resolve('.local');
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        path.join(directory, 'superadmin-credentials.txt'),
        `Workspace super admin\nEmail: ${email}\nPassword: ${password}\n\nSign in and change the password in Settings.\n`,
        { mode: 0o600 },
      );
      console.log('Super admin created. Login details: .local/superadmin-credentials.txt');
    } else {
      console.log(`Super admin created: ${email}`);
    }
    await client.query('COMMIT');
    return { id: account.id as string, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
