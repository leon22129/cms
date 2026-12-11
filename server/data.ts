import type {
  User,
  Candidate,
  CandidateInterviewCounts,
  CandidateWithInterviewCounts,
  Interview,
  Job,
  UserOption,
  CandidateOption,
  BrokerOption,
} from '../shared/types';
import { nextUnconfirmedPayDate } from '../shared/pay';
import { adminTeamId } from '../shared/ownership';
import { addDays, addMonths, dayBoundary, weekStart } from '../shared/time';
import { pool } from './db';
import { inlineImage } from './media';

const defaultSuperAdminId = `(SELECT id FROM users WHERE role='SUPER_ADMIN' ORDER BY created_at LIMIT 1)`;
export const userColumns = `u.id, u.name, u.email, ${inlineImage('u.avatar')} AS avatar, u.role, u.id IN ${defaultSuperAdminId} AS "isDefaultSuperAdmin", COALESCE(u.id=(SELECT member_id FROM financial_settings WHERE id=1),false) AS "isFinancial", u.is_asset_manager AS "isAssetManager", u.account_status AS "accountStatus", u.admin_id AS "adminId", a.name AS "adminName", u.time_zone AS "timeZone", u.theme, u.calendar_color AS "calendarColor", u.created_at AS "createdAt"`;
export const candidateSelect = `SELECT c.id, c.name, c.location, c.whatsapp_number AS "whatsappNumber", c.whatsapp_number_2 AS "whatsappNumber2", c.telegram_id AS "telegramId",
  c.position, c.stacks, c.owner_id AS "ownerId", o.name AS "ownerName", ${inlineImage('o.avatar')} AS "ownerAvatar", a.id AS "adminId", a.name AS "adminName",
  c.status, c.job_status AS "jobStatus", c.active, c.working_hours AS "workingHours", ${inlineImage('c.photo')} AS photo, c.created_at AS "createdAt"
  FROM candidates c JOIN users o ON o.id=c.owner_id JOIN users a ON a.id=COALESCE(o.admin_id,o.id)`;
export const interviewSelect = `SELECT i.id, i.name, i.candidate_id AS "candidateId", c.name AS "candidateName", c.position AS "candidatePosition", ${inlineImage('c.photo')} AS "candidatePhoto",
  i.handler, i.company, i.role, i.profile_id AS "profileId", p.name AS "profileName", ${inlineImage('o.avatar')} AS "ownerAvatar",
  i.owner_id AS "ownerId", o.name AS "ownerName", a.id AS "adminId", a.name AS "adminName", o.calendar_color AS "ownerCalendarColor", a.calendar_color AS "adminCalendarColor", i.step,
  i.starts_at AS "startsAt", to_char(i.scheduled_date,'YYYY-MM-DD') AS "scheduledDate", i.duration_minutes AS "durationMinutes", i.meeting_url AS "meetingUrl", i.note, i.status
  FROM interviews i LEFT JOIN profiles p ON p.id=i.profile_id LEFT JOIN candidates c ON c.id=i.candidate_id JOIN users o ON o.id=i.owner_id JOIN users a ON a.id=COALESCE(o.admin_id,o.id)`;
export const jobSelect = `SELECT j.id, j.company, ${inlineImage('j.photo')} AS photo, j.role, j.candidate_id AS "candidateId", c.name AS "candidateName", j.owner_id AS "ownerId",
  j.company_domain AS "companyDomain", j.headquarters_address AS "headquartersAddress",
  j.profile_id AS "profileId", COALESCE(p.name,j.profile_name) AS "profileName", j.employment_type AS "employmentType", ${inlineImage('o.avatar')} AS "ownerAvatar",
  o.name AS "ownerName", a.id AS "adminId", a.name AS "adminName", j.status, j.background_check AS "backgroundCheck", j.bank_name AS "bankName",
  j.laptop_status AS "laptopStatus", j.laptop_broker_id AS "laptopBrokerId",
  CASE WHEN b.id IS NOT NULL THEN b.name || ' - ' || COALESCE(NULLIF(b.location,''),'Location not added')
    ELSE j.laptop_address END AS "laptopAddress", j.pay_frequency AS "payFrequency",
  j.pay_day_1 AS "payDay1", j.pay_day_2 AS "payDay2", to_char(j.pay_anchor, 'YYYY-MM-DD') AS "payAnchor",
  to_char(j.start_date, 'YYYY-MM-DD') AS "startDate", j.note,
  to_char(j.payment_tracking_start_date, 'YYYY-MM-DD') AS "paymentTrackingStartDate",
  COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'payDate', payment->>'payDate', 'status', payment->>'status',
    'updatedAt', (payment->>'updatedAt')::timestamptz, 'updatedByName', reviewer.name,
    'rejectionComment', payment->>'rejectionComment'
  ) ORDER BY payment->>'payDate' DESC)
    FROM jsonb_array_elements(j.payments) payment
    LEFT JOIN users reviewer ON reviewer.id=(payment->>'updatedBy')::uuid), '[]'::jsonb) AS payments
  FROM jobs j LEFT JOIN asset_brokers b ON b.id=j.laptop_broker_id
    LEFT JOIN profiles p ON p.id=j.profile_id LEFT JOIN candidates c ON c.id=j.candidate_id JOIN users o ON o.id=j.owner_id JOIN users a ON a.id=COALESCE(o.admin_id,o.id)`;

export type Filters = { adminId?: string; ownerId?: string; from?: string; to?: string };
/** Super admins have global access. Each admin's scope includes their own records and their team's. */
export function scope(user: User, filters: Filters = {}, team = false) {
  const values: string[] = [];
  const conditions: string[] = [];
  const add = (sql: string, value: string) => {
    values.push(value);
    conditions.push(`${sql} $${values.length}`);
  };
  const addTeam = (id: string) => {
    values.push(id);
    conditions.push(`(o.admin_id = $${values.length} OR o.id = $${values.length})`);
  };
  if (user.role === 'ADMIN') addTeam(user.id);
  if (user.role === 'USER') {
    if (team) addTeam(user.adminId!);
    else add('o.id =', user.id);
  }
  if (filters.adminId) addTeam(filters.adminId);
  if (filters.ownerId) add('o.id =', filters.ownerId);
  return { values, conditions, where: conditions.length ? conditions.join(' AND ') : 'TRUE' };
}
export async function candidates(user: User, filters: Filters = {}) {
  // Candidate profiles are shared with the whole admin team; writes still use assertRecord.
  const s = scope(user, filters, true);
  return (
    await pool.query<Candidate>(
      `${candidateSelect} WHERE ${s.where} ORDER BY c.created_at DESC`,
      s.values,
    )
  ).rows;
}
export async function candidatesWithInterviewCounts(
  user: User,
  filters: Filters,
  date: string,
  timeZone: string,
): Promise<CandidateWithInterviewCounts[]> {
  const rows = await candidates(user, filters);
  if (!rows.length) return [];
  // Owner filters select candidate profiles; counts follow each candidate calendar's access scope.
  const s = scope(user);
  const offset = s.values.length;
  const monthStart = `${date.slice(0, 7)}-01`;
  const weekFrom = weekStart(date);
  const counts = await pool.query<CandidateInterviewCounts & { candidateId: string }>(
    `SELECT i.candidate_id AS "candidateId",
      (count(*) FILTER (WHERE i.starts_at >= $${offset + 2}::timestamptz
        AND i.starts_at < $${offset + 3}::timestamptz))::integer AS month,
      (count(*) FILTER (WHERE i.starts_at >= $${offset + 4}::timestamptz
        AND i.starts_at < $${offset + 5}::timestamptz))::integer AS week,
      (count(*) FILTER (WHERE i.starts_at >= $${offset + 6}::timestamptz
        AND i.starts_at < $${offset + 7}::timestamptz))::integer AS day
     FROM interviews i JOIN users o ON o.id=i.owner_id
     WHERE ${s.where} AND i.candidate_id=ANY($${offset + 1}::uuid[])
       AND i.starts_at >= LEAST($${offset + 2}::timestamptz, $${offset + 4}::timestamptz)
       AND i.starts_at < GREATEST($${offset + 3}::timestamptz, $${offset + 5}::timestamptz)
     GROUP BY i.candidate_id`,
    [
      ...s.values,
      rows.map((candidate) => candidate.id),
      dayBoundary(monthStart, timeZone),
      dayBoundary(addMonths(monthStart, 1), timeZone),
      dayBoundary(weekFrom, timeZone),
      dayBoundary(addDays(weekFrom, 7), timeZone),
      dayBoundary(date, timeZone),
      dayBoundary(addDays(date, 1), timeZone),
    ],
  );
  const byCandidate = new Map(
    counts.rows.map(({ candidateId, month, week, day }) => [candidateId, { month, week, day }]),
  );
  return rows.map((candidate) => ({
    ...candidate,
    interviewCounts: byCandidate.get(candidate.id) || { month: 0, week: 0, day: 0 },
  }));
}
export async function candidateOptions(user: User) {
  const s = scope(user, {}, true);
  return (
    await pool.query<CandidateOption>(
      `SELECT c.id, c.name, c.position, c.owner_id AS "ownerId", o.name AS "ownerName", COALESCE(o.admin_id,o.id) AS "adminId",
        c.active, c.working_hours AS "workingHours"
       FROM candidates c JOIN users o ON o.id=c.owner_id
       WHERE ${s.where} ORDER BY c.created_at DESC`,
      s.values,
    )
  ).rows;
}

export async function brokerOptions() {
  // Jobs need broker locations; asset inventories remain restricted to admins.
  return (
    await pool.query<BrokerOption>('SELECT id,name,location FROM asset_brokers ORDER BY name,id')
  ).rows;
}
export async function userOptions(user: User) {
  const teamId = user.role === 'ADMIN' ? user.id : user.adminId;
  return (
    await pool.query<UserOption>(
      `SELECT u.id, u.name, u.role, u.admin_id AS "adminId", a.name AS "adminName",
        u.account_status AS "accountStatus"
       FROM users u LEFT JOIN users a ON a.id=u.admin_id
       WHERE u.account_status='ACTIVE' AND u.role IN ('USER', 'ADMIN')
         ${user.role === 'SUPER_ADMIN' ? '' : 'AND (u.admin_id=$1 OR u.id=$1)'}
       ORDER BY CASE u.role WHEN 'ADMIN' THEN 0 ELSE 1 END, u.name`,
      user.role === 'SUPER_ADMIN' ? [] : [teamId],
    )
  ).rows;
}

export async function interviews(
  user: User,
  filters: Filters & {
    candidateId?: string;
    profileId?: string;
    handler?: Interview['handler'];
  } = {},
) {
  const s = scope(user, filters);
  if (filters.profileId) {
    s.values.push(filters.profileId);
    s.conditions.push(`i.profile_id = $${s.values.length}`);
  }
  if (filters.candidateId) {
    s.values.push(filters.candidateId);
    s.conditions.push(`i.candidate_id = $${s.values.length}`);
  }
  if (filters.handler) {
    s.values.push(filters.handler);
    s.conditions.push(`i.handler = $${s.values.length}`);
  }
  if (filters.from) {
    s.values.push(filters.from);
    s.conditions.push(
      `i.starts_at + i.duration_minutes * interval '1 minute' > $${s.values.length}::timestamptz`,
    );
  }
  if (filters.to) {
    s.values.push(filters.to);
    s.conditions.push(`i.starts_at < $${s.values.length}`);
  }
  return (
    await pool.query<Interview>(
      `${interviewSelect} WHERE ${s.conditions.join(' AND ') || 'TRUE'} ORDER BY i.starts_at`,
      s.values,
    )
  ).rows;
}
export async function interviewSteps() {
  return (
    await pool.query<{ name: string }>(
      'SELECT name FROM interview_steps WHERE active ORDER BY sort_order, name',
    )
  ).rows.map((row) => row.name);
}
export async function assertInterviewStep(name: string, previous?: string) {
  const step = (
    await pool.query<{ name: string }>(
      'SELECT name FROM interview_steps WHERE active AND lower(name)=lower($1)',
      [name],
    )
  ).rows[0];
  // Removed steps remain valid on existing interviews when their step is unchanged.
  if (!step && previous === name) return previous;
  if (!step)
    throw new HttpError(
      400,
      'Choose an interview step from the list. The default super admin can add new steps.',
    );
  return step.name;
}
export async function jobs(user: User, filters: Filters & { profileId?: string } = {}) {
  const s = scope(user, filters);
  if (filters.profileId) {
    s.values.push(filters.profileId);
    s.conditions.push(`j.profile_id=$${s.values.length}`);
    s.where = s.conditions.join(' AND ');
  }
  return (
    await pool.query<Job>(`${jobSelect} WHERE ${s.where} ORDER BY j.created_at DESC`, s.values)
  ).rows.map((j) => ({ ...j, nextPayDate: nextUnconfirmedPayDate(j) }));
}
export async function visibleUsers(user: User, { hideDefaultSuperAdmin = false } = {}) {
  const values: string[] = [];
  let where = 'TRUE';
  // Every super admin sees the same directory, regardless of who created or approved an admin.
  if (user.role !== 'SUPER_ADMIN') {
    values.push(user.role === 'ADMIN' ? user.id : user.adminId!);
    where = '(u.admin_id=$1 OR u.id=$1)';
  }
  if (user.role === 'USER') where += " AND u.account_status='ACTIVE'";
  if (hideDefaultSuperAdmin) {
    // The first super admin is the bootstrap account, even if its name or email changes.
    where += ` AND u.id IS DISTINCT FROM ${defaultSuperAdminId}`;
  }
  return (
    await pool.query<User>(
      `SELECT ${userColumns},
    (SELECT count(*)::integer FROM candidates c JOIN users co ON co.id=c.owner_id WHERE u.role='SUPER_ADMIN' OR co.id=u.id OR (u.role='ADMIN' AND co.admin_id=u.id)) AS "candidateCount",
    (SELECT count(*)::integer FROM interviews i JOIN users io ON io.id=i.owner_id WHERE u.role='SUPER_ADMIN' OR io.id=u.id OR (u.role='ADMIN' AND io.admin_id=u.id)) AS "interviewCount",
    (SELECT count(*)::integer FROM jobs j JOIN users jo ON jo.id=j.owner_id WHERE u.role='SUPER_ADMIN' OR jo.id=u.id OR (u.role='ADMIN' AND jo.admin_id=u.id)) AS "jobCount",
    (SELECT count(*)::integer FROM profiles p JOIN users po ON po.id=p.owner_id WHERE u.role='SUPER_ADMIN' OR po.id=u.id OR (u.role='ADMIN' AND po.admin_id=u.id)) AS "profileCount",
    (SELECT count(*)::integer FROM users member WHERE member.admin_id=u.id) AS "teamMemberCount"
    FROM users u LEFT JOIN users a ON a.id=u.admin_id WHERE ${where} ORDER BY CASE u.role WHEN 'SUPER_ADMIN' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END, u.name`,
      values,
    )
  ).rows;
}
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function assertOwner(actor: User, ownerId: string) {
  const owner = (
    await pool.query<User>(
      `SELECT ${userColumns} FROM users u LEFT JOIN users a ON a.id=u.admin_id
       WHERE u.id=$1 AND u.account_status='ACTIVE'
         AND ((u.role='USER' AND a.account_status='ACTIVE') OR u.role='ADMIN')`,
      [ownerId],
    )
  ).rows[0];
  if (
    !owner ||
    (actor.role === 'ADMIN' && adminTeamId(owner) !== actor.id) ||
    (actor.role === 'USER' && owner.id !== actor.id)
  )
    throw new HttpError(403, 'Choose an owner you are allowed to manage.');
  return owner;
}
export async function assertCandidateTeam(candidateId: string, owner: User, requireActive = false) {
  const row = (
    await pool.query(
      `SELECT COALESCE(o.admin_id,o.id) AS admin_id, c.name, c.working_hours, c.active FROM candidates c JOIN users o ON o.id=c.owner_id WHERE c.id=$1`,
      [candidateId],
    )
  ).rows[0];
  if (!row || row.admin_id !== adminTeamId(owner))
    throw new HttpError(
      403,
      'The candidate and interview or job owner must belong to the same admin.',
    );
  if (requireActive && !row.active)
    throw new HttpError(
      400,
      'This candidate is inactive. Reactivate them before scheduling an interview.',
    );
  return row as { admin_id: string; name: string; working_hours: string; active: boolean };
}
export async function assertRecord(
  actor: User,
  table: 'candidates' | 'interviews' | 'jobs' | 'profiles',
  id: string,
) {
  const s = scope(actor);
  s.values.push(id);
  const row = (
    await pool.query(
      `SELECT r.*, COALESCE(o.admin_id,o.id) AS admin_id FROM ${table} r JOIN users o ON o.id=r.owner_id WHERE ${s.where} AND r.id=$${s.values.length}`,
      s.values,
    )
  ).rows[0];
  if (!row) throw new HttpError(404, 'Record not found.');
  return row;
}
