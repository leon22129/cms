import { Router } from 'express';
import { z } from 'zod';
import type { Profile, ProfileOption, User, BidEntry } from '../shared/types';
import {
  buildProfileAnalytics,
  type AnalyticsFact,
  type AnalyticsProfile,
} from '../shared/profile-analytics';
import { dateInZone, resolveTimeZone } from '../shared/time';
import { pool } from './db';
import { assertOwner, assertRecord, HttpError, scope, type Filters } from './data';
import { inlineImage } from './media';
import {
  profileSchema,
  bidSchema,
  bulkBidSchema,
  bidFiltersSchema,
  filtersSchema,
  analyticsFiltersSchema,
} from './validation';

const profileSelect = `SELECT p.id, p.name, p.owner_id AS "ownerId", o.name AS "ownerName",
  COALESCE(o.admin_id,o.id) AS "adminId", a.name AS "adminName", p.address,
  to_char(p.dob, 'YYYY-MM-DD') AS dob, p.origin_dl AS "originDl", p.note, p.status, p.hired, p.uses_bidder AS "usesBidder",
  (SELECT count(*)::integer FROM interviews i WHERE i.profile_id=p.id AND i.status<>'CANCELLED') AS "interviewCount",
  (SELECT count(*)::integer FROM jobs j WHERE j.profile_id=p.id) AS "jobCount"
  FROM profiles p JOIN users o ON o.id=p.owner_id JOIN users a ON a.id=COALESCE(o.admin_id,o.id)`;

export async function profiles(user: User, filters: Filters = {}) {
  const s = scope(user, filters);
  return (
    await pool.query<Profile>(`${profileSelect} WHERE ${s.where} ORDER BY p.name, p.id`, s.values)
  ).rows;
}
export async function profileOptions(user: User) {
  const s = scope(user);
  return (
    await pool.query<ProfileOption>(
      `SELECT p.id,p.name,p.owner_id AS "ownerId",p.status,p.uses_bidder AS "usesBidder"
    FROM profiles p JOIN users o ON o.id=p.owner_id WHERE ${s.where} ORDER BY p.name,p.id`,
      s.values,
    )
  ).rows;
}
export async function assertProfileOwner(profileId: string | null | undefined, ownerId: string) {
  if (!profileId) return null;
  const row = (
    await pool.query<{ name: string }>('SELECT name FROM profiles WHERE id=$1 AND owner_id=$2', [
      profileId,
      ownerId,
    ])
  ).rows[0];
  if (!row) throw new HttpError(403, 'Choose a profile belonging to the selected owner.');
  return row;
}
/** Older clients can select an existing profile by name, but cannot create free-text job names. */
export async function resolveJobProfile(
  data: { profileId?: string | null; profileName?: string; ownerId: string },
  previous?: { profile_id: string | null },
) {
  let id = data.profileId === undefined ? previous?.profile_id || null : data.profileId;
  if (data.profileId === undefined && data.profileName !== undefined) {
    id = data.profileName
      ? (
          await pool.query(
            'SELECT id FROM profiles WHERE owner_id=$1 AND name=$2 ORDER BY created_at,id LIMIT 1',
            [data.ownerId, data.profileName],
          )
        ).rows[0]?.id
      : null;
    if (data.profileName && !id)
      throw new HttpError(
        400,
        'Create the profile on the Profiles page, then select it for this job.',
      );
  }
  const profile = await assertProfileOwner(id, data.ownerId);
  return { profileId: id, profileName: profile?.name || '' };
}

export const profileRoutes = Router();
profileRoutes.get('/profiles', async (req, res) => {
  res.json(await profiles(req.actor!, filtersSchema.parse(req.query)));
});
profileRoutes.get('/profiles/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const s = scope(req.actor!);
  const profile = (
    await pool.query<Profile>(
      `${profileSelect} WHERE ${s.where} AND p.id=$${s.values.length + 1}`,
      [...s.values, id],
    )
  ).rows[0];
  if (!profile) throw new HttpError(404, 'Profile not found.');
  res.json(profile);
});
profileRoutes.delete('/profiles/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const s = scope(req.actor!);
  try {
    // Existing foreign keys also protect activity added concurrently with deletion.
    const result = await pool.query(
      `DELETE FROM profiles p USING users o
       WHERE o.id=p.owner_id AND ${s.where} AND p.id=$${s.values.length + 1} RETURNING p.id`,
      [...s.values, id],
    );
    if (!result.rowCount) throw new HttpError(404, 'Profile not found.');
    res.json({ ok: true });
  } catch (error) {
    if ((error as { code?: string }).code === '23503')
      throw new HttpError(
        409,
        'This profile has saved bids, interviews, or jobs. Set its status to Deprecated instead to keep its history.',
      );
    throw error;
  }
});
for (const method of ['post', 'put'] as const) {
  profileRoutes[method](method === 'post' ? '/profiles' : '/profiles/:id', async (req, res) => {
    const id =
      method === 'put'
        ? z
            .string()
            .uuid()
            .parse((req.params as Record<string, string>).id)
        : null;
    const data = profileSchema.parse(req.body);
    const previous = id ? await assertRecord(req.actor!, 'profiles', id) : null;
    await assertOwner(req.actor!, data.ownerId);
    if (previous && previous.owner_id !== data.ownerId)
      throw new HttpError(400, 'A profile keeps its original owner.');
    if (data.dob && data.dob > dateInZone(new Date(), resolveTimeZone(req.actor!.timeZone)))
      throw new HttpError(400, 'Date of birth cannot be in the future.');
    const values = [
      data.name,
      data.ownerId,
      data.address,
      data.dob,
      data.originDl,
      data.note,
      data.status,
      data.hired,
      data.usesBidder ?? null,
    ];
    const result = id
      ? await pool.query(
          `UPDATE profiles SET name=$1,owner_id=$2,address=$3,dob=$4,origin_dl=$5,note=$6,status=$7,hired=$8,uses_bidder=COALESCE($9,uses_bidder),updated_at=now() WHERE id=$10 RETURNING id`,
          [...values, id],
        )
      : await pool.query(
          `INSERT INTO profiles(name,owner_id,address,dob,origin_dl,note,status,hired,uses_bidder) VALUES($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,false)) RETURNING id`,
          values,
        );
    res.status(id ? 200 : 201).json(result.rows[0]);
  });
}
profileRoutes.get('/bids', async (req, res) => {
  const filters = bidFiltersSchema.parse(req.query);
  const actor = req.actor!;
  if (actor.role === 'SUPER_ADMIN') {
    res.json([]);
    return;
  }
  // Daily entry is personal. Team filters belong to the analytics report and must
  // never expand this list to profiles assigned to another owner.
  const s = scope(actor, { ownerId: actor.id });
  res.json(
    (
      await pool.query<BidEntry>(
        `SELECT p.id AS "profileId",p.name AS "profileName",p.owner_id AS "ownerId",o.name AS "ownerName",p.status,p.uses_bidder AS "usesBidder",
    $${s.values.length + 1}::text AS date,b.count FROM profiles p JOIN users o ON o.id=p.owner_id
    LEFT JOIN profile_bids b ON b.profile_id=p.id AND b.bid_date=$${s.values.length + 1}::date
    WHERE ${s.where} AND (lower(p.status)='active' OR b.profile_id IS NOT NULL)
      AND ($${s.values.length + 2}::boolean IS NULL OR p.uses_bidder=$${s.values.length + 2}::boolean) ORDER BY p.name,p.id`,
        [...s.values, filters.date, filters.usesBidder ?? null],
      )
    ).rows,
  );
});
async function saveBids(actor: User, entries: z.infer<typeof bidSchema>[]) {
  if (!['ADMIN', 'USER'].includes(actor.role))
    throw new HttpError(403, 'Only profile owners can add or edit bids.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock profiles in a stable order for both single and multi-profile saves.
    for (const data of [...entries].sort((a, b) => a.profileId.localeCompare(b.profileId))) {
      const s = scope(actor);
      const profile = (
        await client.query(
          `SELECT p.status,p.owner_id AS "ownerId" FROM profiles p JOIN users o ON o.id=p.owner_id
      WHERE ${s.where} AND p.id=$${s.values.length + 1} FOR UPDATE OF p`,
          [...s.values, data.profileId],
        )
      ).rows[0];
      if (!profile) throw new HttpError(404, 'Profile not found.');
      if (profile.ownerId !== actor.id)
        throw new HttpError(403, 'Only the profile owner can add or edit bids.');
      if (profile.status.trim().toLowerCase() !== 'active')
        throw new HttpError(400, 'Only active profiles accept bid entries.');
      const previous = (
        await client.query('SELECT count FROM profile_bids WHERE profile_id=$1 AND bid_date=$2', [
          data.profileId,
          data.date,
        ])
      ).rows[0];
      if ((previous?.count ?? null) !== data.expectedCount)
        throw new HttpError(
          409,
          'This bid count has changed. Refresh the page before saving again.',
        );
      await client.query(
        `INSERT INTO profile_bids(profile_id,bid_date,count,updated_by) VALUES($1,$2,$3,$4)
      ON CONFLICT(profile_id,bid_date) DO UPDATE SET count=EXCLUDED.count,updated_by=EXCLUDED.updated_by,updated_at=now()`,
        [data.profileId, data.date, data.count, actor.id],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
profileRoutes.put('/bids', async (req, res) => {
  const data = bidSchema.parse(req.body);
  await saveBids(req.actor!, [data]);
  res.json({ profileId: data.profileId, date: data.date, count: data.count });
});
profileRoutes.put('/bids/bulk', async (req, res) => {
  const data = bulkBidSchema.parse(req.body);
  await saveBids(
    req.actor!,
    data.entries.map((entry) => ({ ...entry, date: data.date })),
  );
  res.json({ date: data.date, saved: data.entries.length });
});
profileRoutes.get('/profile-analytics', async (req, res) => {
  const filters = analyticsFiltersSchema.parse(req.query);
  const s = scope(req.actor!, filters);
  if (filters.ownerRole === 'ADMIN') s.where += " AND o.role='ADMIN'";
  const visibleProfiles = (
    await pool.query<AnalyticsProfile>(
      `SELECT p.id,p.name,p.owner_id AS "ownerId",o.name AS "ownerName",
        COALESCE(o.admin_id,o.id) AS "adminId",COALESCE(a.name,o.name) AS "adminName",p.uses_bidder AS "usesBidder",p.status
     FROM profiles p JOIN users o ON o.id=p.owner_id LEFT JOIN users a ON a.id=o.admin_id
     WHERE ${s.where}
       AND ($${s.values.length + 1}::uuid IS NULL OR p.id=$${s.values.length + 1}::uuid)
       AND ($${s.values.length + 2}::boolean IS NULL OR p.uses_bidder=$${s.values.length + 2}::boolean) ORDER BY p.name,p.id`,
      [...s.values, filters.profileId || null, filters.usesBidder ?? null],
    )
  ).rows;
  const visible = [...visibleProfiles];
  const facts = (
    await pool.query<AnalyticsFact>(
      `SELECT profile_id AS "profileId",to_char(bid_date,'YYYY-MM-DD') AS date,count AS bids,0 AS interviews,NULL::text AS handler
    FROM profile_bids WHERE profile_id=ANY($1::uuid[]) AND bid_date BETWEEN $2::date AND $3::date
    UNION ALL
    SELECT profile_id AS "profileId",to_char(scheduled_date,'YYYY-MM-DD') AS date,0 AS bids,count(*)::integer AS interviews,handler
    FROM interviews WHERE profile_id=ANY($1::uuid[]) AND scheduled_date BETWEEN $2::date AND $3::date AND status<>'CANCELLED'
    GROUP BY profile_id,date,handler`,
      [visible.map((p) => p.id), filters.from, filters.to],
    )
  ).rows;
  if (!filters.profileId && filters.usesBidder === undefined) {
    const unlinked = (
      await pool.query<
        AnalyticsFact & Omit<AnalyticsProfile, 'usesBidder'> & { usesBidder: false }
      >(
        `SELECT 'unlinked:' || o.id AS id,'Unlinked interviews' AS name,
          o.id AS "ownerId",o.name AS "ownerName",
          COALESCE(o.admin_id,o.id) AS "adminId",COALESCE(a.name,o.name) AS "adminName",
          false AS "usesBidder",'active' AS status,true AS unlinked,
          'unlinked:' || o.id AS "profileId",to_char(i.scheduled_date,'YYYY-MM-DD') AS date,
          0 AS bids,count(*)::integer AS interviews,i.handler
         FROM interviews i JOIN users o ON o.id=i.owner_id LEFT JOIN users a ON a.id=o.admin_id
         WHERE ${s.where} AND i.profile_id IS NULL AND i.status<>'CANCELLED'
           AND i.scheduled_date BETWEEN $${s.values.length + 1}::date AND $${s.values.length + 2}::date
         GROUP BY o.id,o.name,o.admin_id,a.name,date,i.handler
         ORDER BY o.name,o.id,date`,
        [...s.values, filters.from, filters.to],
      )
    ).rows;
    const unlinkedProfiles = new Map<string, AnalyticsProfile>();
    for (const row of unlinked) {
      unlinkedProfiles.set(row.id, {
        id: row.id,
        name: row.name,
        ownerId: row.ownerId,
        ownerName: row.ownerName,
        adminId: row.adminId,
        adminName: row.adminName,
        usesBidder: false,
        status: row.status,
        unlinked: true,
      });
      facts.push({
        profileId: row.profileId,
        date: row.date,
        bids: row.bids,
        interviews: row.interviews,
        handler: row.handler,
      });
    }
    visible.push(...unlinkedProfiles.values());
  }
  const result = buildProfileAnalytics(visible, facts, filters.from, filters.to, filters.period);
  // Return each visible owner's saved image once, even when they have many profiles.
  if (visible.length) {
    const { rows: owners } = await pool.query<{ id: string; avatar: string }>(
      `SELECT id,${inlineImage('avatar')} AS avatar FROM users WHERE id=ANY($1::uuid[]) AND avatar<>''`,
      [[...new Set(visible.map((profile) => profile.ownerId))]],
    );
    result.ownerAvatars = Object.fromEntries(owners.map((owner) => [owner.id, owner.avatar]));
  }
  if (!filters.profileId) {
    result.unlinkedInterviews = (
      await pool.query(
        `SELECT count(*)::integer AS count FROM interviews i JOIN users o ON o.id=i.owner_id
      WHERE ${s.where} AND i.profile_id IS NULL AND i.status<>'CANCELLED' AND i.scheduled_date BETWEEN $${s.values.length + 1}::date
      AND $${s.values.length + 2}::date`,
        [...s.values, filters.from, filters.to],
      )
    ).rows[0].count;
  }
  res.json(result);
});
