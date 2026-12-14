import { Router, type Request } from 'express';
import { z } from 'zod';
import type {
  ReportField,
  ReportAnswerSnapshot,
  ReportFieldType,
  ReportScope,
  ReportSettings,
  ReportSubmission,
  ReportType,
  ReportsDashboard,
  User,
} from '../shared/types';
import { dateInZone, resolveTimeZone, validDateKey } from '../shared/time';
import { pool } from './db';
import { HttpError } from './data';

const uuid = z.string().uuid();
const reportScope = z.enum(['MEMBER', 'ADMIN']);
const reportType = z.enum(['DAILY', 'WEEKLY']);
const fieldType = z.enum(['TEXT', 'NUMBER', 'BOOLEAN']);
const dueTime = z
  .string()
  .regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/, 'Use a valid 24-hour time.');
const reportDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
  .refine(validDateKey, 'Use a valid calendar date.');
const settingSchema = z.object({ dueTime }).strict();
const fieldSchema = z
  .object({
    reportType,
    label: z.string().trim().min(1, 'Field label is required.').max(160),
    helpText: z.string().trim().max(300).default(''),
    fieldType: fieldType.default('TEXT'),
    required: z.boolean().default(true),
  })
  .strict();
const fieldOrderSchema = z
  .object({
    direction: z.enum(['UP', 'DOWN']),
  })
  .strict();
const submissionSchema = z
  .object({
    reportType,
    reportDate,
    answers: z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean()])),
  })
  .strict();

const defaultFields: Record<ReportScope, Record<ReportType, string[]>> = {
  MEMBER: {
    DAILY: ['Completed today', 'Plans for tomorrow', 'Blockers'],
    WEEKLY: ['Weekly summary', 'Wins', 'Next week priorities', 'Support needed'],
  },
  ADMIN: {
    DAILY: ['Team summary', 'Member follow-ups', 'Blockers'],
    WEEKLY: ['Weekly team summary', 'Admin priorities', 'Support needed from super admin'],
  },
};
const setupPromises = new Map<string, Promise<void>>();

const actor = (req: Request) => req.actor!;

function scopedOwner(scope: ReportScope, ownerId: string | null) {
  if (scope === 'ADMIN') return null;
  if (!ownerId) throw new HttpError(400, 'Choose the admin who owns this report setup.');
  return ownerId;
}

async function ensureSettings(scope: ReportScope, ownerId: string | null) {
  const owner = scopedOwner(scope, ownerId);
  await pool.query(
    `INSERT INTO report_settings(scope, owner_id)
     VALUES($1::varchar(10), $2::uuid)
     ON CONFLICT DO NOTHING`,
    [scope, owner],
  );
}

async function ensureDefaultFields(scope: ReportScope, ownerId: string | null) {
  const owner = scopedOwner(scope, ownerId);
  const existing = await pool.query(
    `SELECT 1 FROM report_fields
     WHERE scope=$1::varchar(10) AND owner_id IS NOT DISTINCT FROM $2::uuid
     LIMIT 1`,
    [scope, owner],
  );
  if (existing.rowCount) return;
  const rows = Object.entries(defaultFields[scope]).flatMap(([type, labels]) =>
    labels.map((label, index) => ({
      report_type: type,
      label,
      sort_order: type === 'DAILY' ? index : index + 100,
    })),
  );
  await pool.query(
    `INSERT INTO report_fields(scope, owner_id, report_type, label, sort_order)
     SELECT $1::varchar(10), $2::uuid, item.report_type::varchar(10),
       item.label::varchar(160), item.sort_order
     FROM jsonb_to_recordset($3::jsonb) AS item(report_type text, label text, sort_order integer)`,
    [scope, owner, JSON.stringify(rows)],
  );
}

async function createReportSetup(scope: ReportScope, ownerId: string | null) {
  await ensureSettings(scope, ownerId);
  await ensureDefaultFields(scope, ownerId);
}

async function ensureReportSetup(scope: ReportScope, ownerId: string | null) {
  const owner = scopedOwner(scope, ownerId);
  const key = `${scope}:${owner || 'global'}`;
  const existing = setupPromises.get(key);
  if (existing) return existing;
  const created = createReportSetup(scope, owner).finally(() => setupPromises.delete(key));
  setupPromises.set(key, created);
  return created;
}

async function reportSettings(scope: ReportScope, ownerId: string | null) {
  await ensureReportSetup(scope, ownerId);
  const result = await pool.query<ReportSettings>(
    `SELECT s.scope, s.owner_id AS "ownerId", o.name AS "ownerName", s.due_time AS "dueTime",
      s.updated_at AS "updatedAt"
     FROM report_settings s LEFT JOIN users o ON o.id=s.owner_id
     WHERE s.scope=$1::varchar(10) AND s.owner_id IS NOT DISTINCT FROM $2::uuid`,
    [scope, scopedOwner(scope, ownerId)],
  );
  return result.rows[0] || null;
}

async function reportFields(scope: ReportScope, ownerId: string | null, activeOnly = true) {
  await ensureReportSetup(scope, ownerId);
  return (
    await pool.query<ReportField>(
      `SELECT id, scope, owner_id AS "ownerId", report_type AS "reportType", label,
        help_text AS "helpText", field_type AS "fieldType", required, sort_order AS "sortOrder",
        active
       FROM report_fields
       WHERE scope=$1::varchar(10) AND owner_id IS NOT DISTINCT FROM $2::uuid ${activeOnly ? 'AND active' : ''}
       ORDER BY report_type, sort_order, created_at`,
      [scope, scopedOwner(scope, ownerId)],
    )
  ).rows;
}

async function fieldDirectory(me: User) {
  if (me.role === 'SUPER_ADMIN') {
    return (
      await pool.query<ReportField>(
        `SELECT id, scope, owner_id AS "ownerId", report_type AS "reportType", label,
          help_text AS "helpText", field_type AS "fieldType", required, sort_order AS "sortOrder",
          active
         FROM report_fields
         ORDER BY scope, owner_id NULLS FIRST, report_type, sort_order, created_at`,
      )
    ).rows;
  }
  if (me.role === 'ADMIN') {
    const [memberFields, adminFields] = await Promise.all([
      reportFields('MEMBER', me.id, false),
      reportFields('ADMIN', null, false),
    ]);
    return [...memberFields, ...adminFields];
  }
  return reportFields('MEMBER', me.adminId, false);
}

async function visibleSubmissions(me: User) {
  const values: string[] = [];
  let where = 'TRUE';
  if (me.role === 'USER') {
    values.push(me.id);
    where = `rs.submitter_id=$1`;
  } else if (me.role === 'ADMIN') {
    values.push(me.id);
    where = `(rs.submitter_id=$1 OR rs.recipient_id=$1)`;
  }
  return (
    await pool.query<ReportSubmission>(
      `SELECT rs.id, rs.submitter_id AS "submitterId", s.name AS "submitterName",
        s.avatar AS "submitterAvatar", s.role AS "submitterRole",
        rs.recipient_id AS "recipientId", r.name AS "recipientName",
        rs.report_type AS "reportType", to_char(rs.report_date, 'YYYY-MM-DD') AS "reportDate",
        rs.answers, rs.created_at AS "createdAt", rs.updated_at AS "updatedAt"
       FROM report_submissions rs
       JOIN users s ON s.id=rs.submitter_id
       LEFT JOIN users r ON r.id=rs.recipient_id
       WHERE ${where}
       ORDER BY rs.report_date DESC, rs.updated_at DESC
       LIMIT 200`,
      values,
    )
  ).rows;
}

function assertReportDay(type: ReportType, date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (type === 'DAILY' && (day === 0 || day === 6)) {
    throw new HttpError(400, 'Daily reports are only available on weekdays.');
  }
  if (type === 'WEEKLY' && day !== 5) {
    throw new HttpError(400, 'Weekly reports are only available on Friday.');
  }
}

function normalizeAnswers(
  fields: ReportField[],
  answers: Record<string, string | number | boolean>,
): ReportAnswerSnapshot[] {
  const normalized: ReportAnswerSnapshot[] = [];
  for (const field of fields) {
    const raw = answers[field.id];
    if (field.fieldType === 'BOOLEAN') {
      if (typeof raw === 'boolean') {
        normalized.push({
          fieldId: field.id,
          label: field.label,
          value: raw,
          sortOrder: field.sortOrder,
        });
      }
      else if (field.required) throw new HttpError(400, `${field.label} is required.`);
      continue;
    }
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!value) {
      if (field.required) throw new HttpError(400, `${field.label} is required.`);
      continue;
    }
    if (field.fieldType === 'NUMBER' && !Number.isFinite(Number(value))) {
      throw new HttpError(400, `${field.label} must be a number.`);
    }
    if (value.length > 5000) throw new HttpError(400, `${field.label} is too long.`);
    normalized.push({
      fieldId: field.id,
      label: field.label,
      value,
      sortOrder: field.sortOrder,
    });
  }
  return normalized;
}

async function assertManagedField(me: User, id: string) {
  const field = (
    await pool.query<ReportField>(
      `SELECT id, scope, owner_id AS "ownerId", report_type AS "reportType", label,
        help_text AS "helpText", field_type AS "fieldType", required, sort_order AS "sortOrder",
        active
       FROM report_fields WHERE id=$1`,
      [id],
    )
  ).rows[0];
  if (!field) throw new HttpError(404, 'Report field not found.');
  const canManage =
    (field.scope === 'ADMIN' && me.role === 'SUPER_ADMIN') ||
    (field.scope === 'MEMBER' && me.role === 'ADMIN' && field.ownerId === me.id);
  if (!canManage) throw new HttpError(403, 'You cannot manage this report field.');
  return field;
}

function managedScope(me: User, scope: ReportScope) {
  if (scope === 'MEMBER' && me.role === 'ADMIN') return me.id;
  if (scope === 'ADMIN' && me.role === 'SUPER_ADMIN') return null;
  throw new HttpError(
    403,
    scope === 'MEMBER'
      ? 'Only admins can manage member report fields.'
      : 'Only super admins can manage admin report fields.',
  );
}

export const reportRoutes = Router();

reportRoutes.get('/', async (req, res) => {
  const me = actor(req);
  const timeZone = resolveTimeZone(me.timeZone);
  const [memberSettings, adminSettings, memberFields, adminFields, directory, submissions] =
    await Promise.all([
      me.role === 'USER' || me.role === 'ADMIN'
        ? reportSettings('MEMBER', me.role === 'USER' ? me.adminId : me.id)
        : Promise.resolve(null),
      me.role === 'ADMIN' || me.role === 'SUPER_ADMIN'
        ? reportSettings('ADMIN', null)
        : Promise.resolve(null),
      me.role === 'USER' || me.role === 'ADMIN'
        ? reportFields('MEMBER', me.role === 'USER' ? me.adminId : me.id)
        : Promise.resolve([]),
      me.role === 'ADMIN' || me.role === 'SUPER_ADMIN'
        ? reportFields('ADMIN', null)
        : Promise.resolve([]),
      fieldDirectory(me),
      visibleSubmissions(me),
    ]);
  const payload: ReportsDashboard = {
    today: dateInZone(Date.now(), timeZone),
    timeZone,
    memberSettings,
    adminSettings,
    memberFields,
    adminFields,
    fieldDirectory: directory,
    submissions,
  };
  res.json(payload);
});

reportRoutes.put('/settings/:scope', async (req, res) => {
  const me = actor(req);
  const scope = reportScope.parse(String(req.params.scope).toUpperCase());
  const ownerId = managedScope(me, scope);
  const data = settingSchema.parse(req.body);
  await ensureSettings(scope, ownerId);
  const updated = await pool.query<ReportSettings>(
    `UPDATE report_settings SET due_time=$1, updated_at=now()
     WHERE scope=$2::varchar(10) AND owner_id IS NOT DISTINCT FROM $3::uuid
     RETURNING scope, owner_id AS "ownerId", NULL::text AS "ownerName", due_time AS "dueTime",
       updated_at AS "updatedAt"`,
    [data.dueTime, scope, ownerId],
  );
  res.json(updated.rows[0]);
});

reportRoutes.post('/fields/:scope', async (req, res) => {
  const me = actor(req);
  const scope = reportScope.parse(String(req.params.scope).toUpperCase());
  const ownerId = managedScope(me, scope);
  await ensureReportSetup(scope, ownerId);
  const data = fieldSchema.parse(req.body);
  const created = await pool.query<ReportField>(
    `INSERT INTO report_fields(scope, owner_id, report_type, label, help_text, field_type, required, sort_order)
     VALUES(
       $1::varchar(10), $2::uuid, $3::varchar(10), $4, $5, $6::varchar(12), $7,
       COALESCE((SELECT max(sort_order) + 1 FROM report_fields
         WHERE scope=$1::varchar(10)
           AND owner_id IS NOT DISTINCT FROM $2::uuid
           AND report_type=$3::varchar(10)), 0)
     )
     RETURNING id, scope, owner_id AS "ownerId", report_type AS "reportType", label,
       help_text AS "helpText", field_type AS "fieldType", required, sort_order AS "sortOrder",
       active`,
    [scope, ownerId, data.reportType, data.label, data.helpText, data.fieldType, data.required],
  );
  res.status(201).json(created.rows[0]);
});

reportRoutes.put('/fields/:id', async (req, res) => {
  const me = actor(req);
  const id = uuid.parse(req.params.id);
  await assertManagedField(me, id);
  const data = fieldSchema.parse(req.body);
  const updated = await pool.query<ReportField>(
    `UPDATE report_fields SET report_type=$1::varchar(10), label=$2, help_text=$3,
      field_type=$4::varchar(12),
      required=$5, updated_at=now()
     WHERE id=$6
     RETURNING id, scope, owner_id AS "ownerId", report_type AS "reportType", label,
       help_text AS "helpText", field_type AS "fieldType", required, sort_order AS "sortOrder",
       active`,
    [data.reportType, data.label, data.helpText, data.fieldType, data.required, id],
  );
  res.json(updated.rows[0]);
});

reportRoutes.post('/fields/:id/order', async (req, res) => {
  const me = actor(req);
  const id = uuid.parse(req.params.id);
  const data = fieldOrderSchema.parse(req.body);
  const field = await assertManagedField(me, id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const adjacent = (
      await client.query<Pick<ReportField, 'id' | 'sortOrder'>>(
        `SELECT id, sort_order AS "sortOrder"
         FROM report_fields
         WHERE active
           AND id<>$1
           AND scope=$2::varchar(10)
           AND owner_id IS NOT DISTINCT FROM $3::uuid
           AND report_type=$4::varchar(10)
           AND sort_order ${data.direction === 'UP' ? '<' : '>'} $5
         ORDER BY sort_order ${data.direction === 'UP' ? 'DESC' : 'ASC'}, created_at ${
           data.direction === 'UP' ? 'DESC' : 'ASC'
         }
         LIMIT 1
         FOR UPDATE`,
        [field.id, field.scope, field.ownerId, field.reportType, field.sortOrder],
      )
    ).rows[0];
    if (adjacent) {
      await client.query(
        `UPDATE report_fields
         SET sort_order = CASE
             WHEN id=$1 THEN $4
             WHEN id=$2 THEN $3
             ELSE sort_order
           END,
           updated_at=now()
         WHERE id IN ($1,$2)`,
        [field.id, adjacent.id, field.sortOrder, adjacent.sortOrder],
      );
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

reportRoutes.delete('/fields/:id', async (req, res) => {
  const me = actor(req);
  const id = uuid.parse(req.params.id);
  await assertManagedField(me, id);
  await pool.query('UPDATE report_fields SET active=false, updated_at=now() WHERE id=$1', [id]);
  res.json({ ok: true });
});

reportRoutes.post('/submissions', async (req, res) => {
  const me = actor(req);
  if (me.role === 'SUPER_ADMIN') throw new HttpError(403, 'Super admins review reports.');
  const data = submissionSchema.parse(req.body);
  assertReportDay(data.reportType, data.reportDate);
  const scope: ReportScope = me.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
  const ownerId = scope === 'MEMBER' ? me.adminId : null;
  const recipientId = scope === 'MEMBER' ? me.adminId : null;
  const fields = (await reportFields(scope, ownerId)).filter(
    (field) => field.reportType === data.reportType,
  );
  if (!fields.length) throw new HttpError(400, 'No report fields are available yet.');
  const answers = normalizeAnswers(fields, data.answers);
  const saved = await pool.query<ReportSubmission>(
    `INSERT INTO report_submissions(submitter_id, recipient_id, report_type, report_date, answers)
     VALUES($1, $2::uuid, $3, $4::date, $5::jsonb)
     ON CONFLICT (submitter_id, report_type, report_date)
     DO UPDATE SET answers=EXCLUDED.answers, recipient_id=EXCLUDED.recipient_id, updated_at=now()
     RETURNING id, submitter_id AS "submitterId",
       (SELECT name FROM users WHERE id=submitter_id) AS "submitterName",
       (SELECT avatar FROM users WHERE id=submitter_id) AS "submitterAvatar",
       (SELECT role FROM users WHERE id=submitter_id) AS "submitterRole",
       recipient_id AS "recipientId",
       (SELECT name FROM users WHERE id=recipient_id) AS "recipientName",
       report_type AS "reportType", to_char(report_date, 'YYYY-MM-DD') AS "reportDate",
       answers, created_at AS "createdAt", updated_at AS "updatedAt"`,
    [me.id, recipientId, data.reportType, data.reportDate, JSON.stringify(answers)],
  );
  res.status(201).json(saved.rows[0]);
});
