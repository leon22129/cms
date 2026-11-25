import bcrypt from 'bcryptjs';
import type { z } from 'zod';
import type { PoolClient } from 'pg';
import type { User } from '../shared/types';
import { pool } from './db';
import { HttpError } from './data';
import type { userUpdateSchema } from './validation';

type Account = Pick<User, 'id' | 'role' | 'adminId' | 'accountStatus' | 'isAssetManager'>;
const accountColumns =
  'id, role, admin_id AS "adminId", account_status AS "accountStatus", is_asset_manager AS "isAssetManager"';

async function lockEditableAccount(
  client: PoolClient,
  actorId: string,
  id: string,
  changeFinance = false,
) {
  const financial = (
    await client.query(
      `SELECT member_id FROM financial_settings WHERE id=1 FOR ${changeFinance ? 'UPDATE' : 'SHARE'}`,
    )
  ).rows[0];
  const accounts = (
    await client.query<Account>(
      `SELECT ${accountColumns} FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [[actorId, id]],
    )
  ).rows;
  const me = accounts.find((account) => account.id === actorId);
  const target = accounts.find((account) => account.id === id);
  if (
    !me ||
    me.accountStatus !== 'ACTIVE' ||
    me.role === 'USER' ||
    !target ||
    target.role === 'SUPER_ADMIN' ||
    (me.role !== 'SUPER_ADMIN' && (target.id === financial.member_id || target.isAssetManager)) ||
    (me.role === 'ADMIN' && (target.role !== 'USER' || target.adminId !== me.id))
  ) {
    throw new HttpError(403, 'You cannot edit this account.');
  }
  return { me, target, financialMemberId: financial.member_id as string | null };
}

export async function deleteUser(actorId: string, id: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Deletion may clear the designation through its foreign key. Lock it in the
    // same order as assignment before checking account access.
    await client.query('SELECT id FROM financial_settings WHERE id=1 FOR UPDATE');
    await lockEditableAccount(client, actorId, id);
    await client.query('DELETE FROM users WHERE id=$1', [id]);
    await client.query("DELETE FROM sessions WHERE sess->>'userId'=$1", [id]);
    await client.query('COMMIT');
    return { ok: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Keep role changes, dependent ownership, account edits, and session revocation atomic. */
export async function updateUser(
  actorId: string,
  id: string,
  data: z.infer<typeof userUpdateSchema>,
) {
  const passwordHash = data.password ? await bcrypt.hash(data.password, 12) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { me, target, financialMemberId } = await lockEditableAccount(
      client,
      actorId,
      id,
      data.isFinancial !== undefined,
    );
    if (
      me.role !== 'SUPER_ADMIN' &&
      (data.isFinancial !== undefined || data.isAssetManager !== undefined)
    )
      throw new HttpError(403, 'Only super admins can assign manager access.');
    if (data.isFinancial !== undefined) {
      if (
        data.expectedFinanceMemberId === undefined ||
        data.expectedFinanceMemberId !== financialMemberId
      )
        throw new HttpError(409, 'The finance manager has changed. Refresh Members and try again.');
      if (data.isFinancial) {
        const eligible = await client.query(
          `SELECT u.id FROM users u LEFT JOIN users a ON a.id=u.admin_id
           WHERE u.id=$1 AND u.account_status='ACTIVE'
             AND (u.role='ADMIN' OR a.account_status='ACTIVE')`,
          [id],
        );
        if (!eligible.rowCount)
          throw new HttpError(400, 'Choose an active admin or user as finance manager.');
      } else if (financialMemberId !== id) {
        throw new HttpError(
          409,
          'This member is no longer the finance manager. Refresh Members and try again.',
        );
      }
    }
    if (
      data.isAssetManager !== undefined &&
      (data.expectedAssetManager === undefined ||
        data.expectedAssetManager !== target.isAssetManager)
    )
      throw new HttpError(409, 'Asset manager access has changed. Refresh Members and try again.');
    if (data.expectedRole && data.expectedRole !== target.role)
      throw new HttpError(
        409,
        'This account’s role has changed. Refresh the Members page and try again.',
      );
    const role = data.role || target.role;
    const changed = role !== target.role;
    if (changed && me.role !== 'SUPER_ADMIN')
      throw new HttpError(403, 'Only super admins can change account roles.');
    let adminId = target.adminId;
    const signOut = new Set<string>();

    if (changed && role === 'ADMIN') {
      if (data.adminId) throw new HttpError(400, 'Admins do not have an assigned admin.');
      const ownsRecords = (
        await client.query<{ owns: boolean }>(
          `SELECT EXISTS(SELECT 1 FROM candidates WHERE owner_id=$1)
          OR EXISTS(SELECT 1 FROM interviews WHERE owner_id=$1)
          OR EXISTS(SELECT 1 FROM jobs WHERE owner_id=$1)
          OR EXISTS(SELECT 1 FROM profiles WHERE owner_id=$1) AS owns`,
          [id],
        )
      ).rows[0].owns;
      if (ownsRecords || data.replacementOwnerId) {
        if (!data.replacementOwnerId || data.replacementOwnerId === id)
          throw new HttpError(
            400,
            'Choose another user in the same team to take ownership of this user’s candidates, interviews, and jobs.',
          );
        const replacement = (
          await client.query(
            `SELECT u.id FROM users u JOIN users a ON a.id=u.admin_id
            WHERE u.id=$1 AND u.role='USER' AND u.account_status='ACTIVE'
              AND u.admin_id=$2 AND a.role='ADMIN' AND a.account_status='ACTIVE' FOR UPDATE OF u`,
            [data.replacementOwnerId, target.adminId],
          )
        ).rows[0];
        if (!replacement)
          throw new HttpError(
            400,
            'The replacement owner must be an active user in the same admin team.',
          );
        await client.query('UPDATE candidates SET owner_id=$1,updated_at=now() WHERE owner_id=$2', [
          replacement.id,
          id,
        ]);
        await client.query('UPDATE interviews SET owner_id=$1 WHERE owner_id=$2', [
          replacement.id,
          id,
        ]);
        await client.query('UPDATE jobs SET owner_id=$1 WHERE owner_id=$2', [replacement.id, id]);
        await client.query('UPDATE profiles SET owner_id=$1,updated_at=now() WHERE owner_id=$2', [
          replacement.id,
          id,
        ]);
      }
      adminId = null;
    } else if (changed && role === 'USER') {
      if (!data.adminId || data.adminId === id)
        throw new HttpError(400, 'Choose another admin for this account and its existing team.');
      if (data.replacementOwnerId)
        throw new HttpError(400, 'A replacement owner is only needed when promoting a user.');
      const admin = (
        await client.query(
          `SELECT id FROM users WHERE id=$1 AND role='ADMIN' AND account_status='ACTIVE' FOR UPDATE`,
          [data.adminId],
        )
      ).rows[0];
      if (!admin)
        throw new HttpError(400, 'Choose an active admin for this account and its existing team.');
      const moved = await client.query<{ id: string }>(
        'UPDATE users SET admin_id=$1 WHERE admin_id=$2 RETURNING id',
        [admin.id, id],
      );
      for (const member of moved.rows) signOut.add(member.id);
      adminId = admin.id;
    } else {
      if (data.adminId !== undefined && data.adminId !== target.adminId)
        throw new HttpError(403, 'The assigned admin cannot be changed without a role change.');
      if (data.replacementOwnerId)
        throw new HttpError(400, 'A replacement owner is only needed when promoting a user.');
    }

    await client.query(
      'UPDATE users SET name=$1,email=$2,role=$3,admin_id=$4,password_hash=COALESCE($5,password_hash),avatar=COALESCE($7,avatar),is_asset_manager=COALESCE($8,is_asset_manager) WHERE id=$6',
      [
        data.name,
        data.email,
        role,
        adminId,
        passwordHash,
        id,
        data.avatar ?? null,
        data.isAssetManager ?? null,
      ],
    );
    if (data.isFinancial !== undefined)
      await client.query('UPDATE financial_settings SET member_id=$1,updated_at=now() WHERE id=1', [
        data.isFinancial ? id : null,
      ]);
    if (changed || passwordHash) signOut.add(id);
    if (signOut.size)
      await client.query(`DELETE FROM sessions WHERE sess->>'userId'=ANY($1::text[])`, [
        [...signOut],
      ]);
    await client.query('COMMIT');
    return { id, role, adminId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Reset credentials and revoke sessions together without overwriting account details. */
export async function resetUserPassword(actorId: string, id: string, password: string) {
  const passwordHash = await bcrypt.hash(password, 12);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockEditableAccount(client, actorId, id);
    await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash, id]);
    await client.query("DELETE FROM sessions WHERE sess->>'userId'=$1", [id]);
    await client.query('COMMIT');
    return { id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Avatar-only changes allow self-service for every role without opening account/role editing. */
export async function updateUserAvatar(actorId: string, id: string, avatar: string) {
  const result = await pool.query(
    `UPDATE users target SET avatar=$1 WHERE target.id=$2
    AND EXISTS (SELECT 1 FROM users manager WHERE manager.id=$3 AND manager.account_status='ACTIVE'
      AND (manager.id=target.id OR manager.role='SUPER_ADMIN'
        OR (manager.role='ADMIN' AND target.role='USER' AND target.admin_id=manager.id))) RETURNING target.id`,
    [avatar, id, actorId],
  );
  if (!result.rowCount) throw new HttpError(403, 'You cannot change this member’s avatar.');
  return { id };
}
