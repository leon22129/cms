import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { User } from '../shared/types';
import { canReviewRegistration } from '../shared/registration';
import { adminTeamId, paymentReminderJobs } from '../shared/ownership';
import { dateInZone, isTimeZone, resolveTimeZone } from '../shared/time';
import { themePreferences } from '../shared/theme';
import { checkAvailability } from '../shared/availability';
import { pool } from './db';
import { deleteUser, resetUserPassword, updateUser, updateUserAvatar } from './user-management';
import { saveJobPayment } from './payments';
import { financialRoutes } from './financial';
import { notificationRoutes } from './notifications';
import { dashboardActivity } from './dashboard';
import { assetRoutes } from './assets';
import { resolveJobBroker } from './job-brokers';
import { profileRoutes, profileOptions, assertProfileOwner, resolveJobProfile } from './profiles';
import { trustedOrigins } from './network';
import {
  candidates,
  candidatesWithInterviewCounts,
  candidateOptions,
  userOptions,
  brokerOptions,
  interviews,
  interviewSteps,
  assertInterviewStep,
  jobs,
  visibleUsers,
  userColumns,
  HttpError,
  assertOwner,
  assertCandidateTeam,
  assertRecord,
} from './data';
import {
  candidateSchema,
  candidateFiltersSchema,
  dashboardFiltersSchema,
  interviewSchema,
  interviewStepSchema,
  jobSchema,
  jobPaymentSchema,
  userCreateSchema,
  userUpdateSchema,
  loginSchema,
  registrationSchema,
  filtersSchema,
  interviewFiltersSchema,
  password,
  avatarUpdateSchema,
} from './validation';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    csrfToken?: string;
  }
}
declare global {
  namespace Express {
    interface Request {
      actor?: User;
    }
  }
}

const regenerate = (req: Request) =>
  new Promise<void>((resolve, reject) =>
    req.session.regenerate((err) => (err ? reject(err) : resolve())),
  );
const saveSession = (req: Request) =>
  new Promise<void>((resolve, reject) =>
    req.session.save((err) => (err ? reject(err) : resolve())),
  );
const secureEqual = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const actor = (req: Request) => req.actor!;
const recordId = (req: Request) => z.string().uuid().parse(req.params.id);

async function saveRecord(
  table: 'candidates' | 'interviews' | 'jobs',
  data: Record<string, unknown>,
  id?: string,
) {
  // Only objects parsed by the strict field schemas are passed here; column identifiers are never request inputs.
  const entries = Object.entries(data);
  const columns = entries.map(([key]) => key.replace(/([a-z])([A-Z0-9])/g, '$1_$2').toLowerCase());
  const values = entries.map(([, value]) => value);
  const result = id
    ? await pool.query(
        `UPDATE ${table} SET ${columns.map((c, i) => `${c}=$${i + 1}`).join(',')} ${table === 'candidates' ? ', updated_at=now()' : ''} WHERE id=$${values.length + 1} RETURNING id`,
        [...values, id],
      )
    : await pool.query(
        `INSERT INTO ${table} (${columns.join(',')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`,
        values,
      );
  return result.rows[0];
}

export function createApp() {
  const app = express();
  const production = process.env.NODE_ENV === 'production';
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)
    throw new Error('Set SESSION_SECRET to at least 32 random characters in .env.');
  if (production && !process.env.APP_ORIGIN?.startsWith('https://'))
    throw new Error('Production requires an https:// APP_ORIGIN.');
  const allowedOrigins = trustedOrigins(production);
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: production
        ? {
            directives: {
              'img-src': ["'self'", 'data:'],
              'style-src': ["'self'", "'unsafe-inline'"],
              'script-src': ["'self'"],
            },
          }
        : false,
      strictTransportSecurity: production ? undefined : false,
    }),
  );
  const PgStore = connectPgSimple(session);
  app.use(
    '/api',
    session({
      name: 'workspace.sid',
      secret: process.env.SESSION_SECRET,
      store: new PgStore({ pool, tableName: 'sessions', createTableIfMissing: false }),
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: 'lax', secure: production, maxAge: 1000 * 60 * 60 * 12 },
    }),
  );
  app.use('/api', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.session.userId) {
      req.actor = (
        await pool.query<User>(
          `SELECT ${userColumns} FROM users u LEFT JOIN users a ON a.id=u.admin_id WHERE u.id=$1 AND u.account_status='ACTIVE' AND (u.role<>'USER' OR a.account_status='ACTIVE')`,
          [req.session.userId],
        )
      ).rows[0];
      if (!req.actor) delete req.session.userId;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      if (origin && !allowedOrigins.has(origin))
        throw new HttpError(403, 'This request came from an untrusted origin.');
      const csrf = req.get('x-csrf-token') || '';
      if (!req.session.csrfToken || !secureEqual(csrf, req.session.csrfToken))
        throw new HttpError(403, 'Your session expired. Refresh the page and try again.');
    }
    next();
  });
  const json = express.json({ limit: '2mb' });
  const imageJson = express.json({ limit: Infinity });
  app.use('/api', (req, res, next) => {
    const imageUpload =
      req.actor &&
      ['POST', 'PUT'].includes(req.method) &&
      /^\/(?:auth\/avatar|users(?:\/[^/]+(?:\/avatar)?)?|(?:candidates|jobs)(?:\/[^/]+)?)\/?$/.test(
        req.path,
      );
    (imageUpload ? imageJson : json)(req, res, next);
  });
  const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Try again in 15 minutes.' },
  });
  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  });
  app.get('/api/auth/session', async (req, res) => {
    req.session.csrfToken ||= crypto.randomBytes(32).toString('hex');
    await saveSession(req);
    res.json({
      user: req.actor || null,
      csrfToken: req.session.csrfToken,
    });
  });
  app.get('/api/auth/admins', async (_req, res) => {
    res.json(
      (
        await pool.query(
          "SELECT id,name FROM users WHERE role='ADMIN' AND account_status='ACTIVE' ORDER BY name",
        )
      ).rows,
    );
  });
  const registrationLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many registration attempts. Please try again later.' },
  });
  app.post('/api/auth/register', registrationLimit, async (req, res) => {
    const data = registrationSchema.parse(req.body);
    if (
      data.role === 'USER' &&
      !(
        await pool.query(
          "SELECT 1 FROM users WHERE id=$1 AND role='ADMIN' AND account_status='ACTIVE'",
          [data.adminId],
        )
      ).rowCount
    ) {
      throw new HttpError(400, 'Choose an approved admin.');
    }
    // Never accept approval state or reviewer identity from a registration payload.
    await pool.query(
      "INSERT INTO users(name,email,password_hash,role,admin_id,account_status) VALUES($1,$2,$3,$4,$5,'PENDING')",
      [
        data.name,
        data.email,
        await bcrypt.hash(data.password, 12),
        data.role,
        data.role === 'USER' ? data.adminId : null,
      ],
    );
    res.status(201).json({
      accountStatus: 'PENDING',
      message:
        data.role === 'ADMIN'
          ? 'Your account is waiting for super admin approval.'
          : 'Your account is waiting for approval from your selected admin or a super admin.',
    });
  });
  app.post('/api/auth/login', loginLimit, async (req, res) => {
    const data = loginSchema.parse(req.body);
    const user = (
      await pool.query(
        'SELECT u.id,u.password_hash,u.account_status,u.role,a.account_status AS admin_status FROM users u LEFT JOIN users a ON a.id=u.admin_id WHERE u.email=$1',
        [data.email],
      )
    ).rows[0];
    const valid = await bcrypt.compare(
      data.password,
      user?.password_hash || '$2b$12$J7UNVncmB1xVEC6a.KX/4.Gg5YoY0.mr89gC0JiJUPKTQhTRZaXKi',
    );
    if (!user || !valid) throw new HttpError(401, 'Email or password is incorrect.');
    if (user.account_status === 'PENDING')
      throw new HttpError(
        403,
        user.role === 'ADMIN'
          ? 'Your account is waiting for super admin approval.'
          : 'Your account is waiting for approval from your selected admin or a super admin.',
      );
    if (user.account_status !== 'ACTIVE')
      throw new HttpError(403, 'Your registration was rejected. Contact your admin for help.');
    if (user.role === 'USER' && user.admin_status !== 'ACTIVE')
      throw new HttpError(403, 'Your admin account is not active. Contact the super admin.');
    await regenerate(req);
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    await saveSession(req);
    res.json({ csrfToken: req.session.csrfToken });
  });
  app.use('/api', (req, _res, next) => {
    if (!req.actor) throw new HttpError(401, 'Please sign in to continue.');
    next();
  });
  app.post('/api/auth/logout', (req, res, next) =>
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('workspace.sid', { path: '/' });
      res.json({ ok: true });
    }),
  );
  app.put('/api/auth/preferences', async (req, res) => {
    const preferences = z
      .object({
        timeZone: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .refine(isTimeZone, 'Choose a valid timezone.')
          .nullable()
          .optional(),
        theme: z.enum(themePreferences).optional(),
      })
      .strict()
      .refine((value) => value.timeZone !== undefined || value.theme !== undefined, {
        message: 'Choose a preference to update.',
      })
      .parse(req.body);
    await pool.query(
      `UPDATE users SET
        time_zone=CASE WHEN $1 THEN $2 ELSE time_zone END,
        theme=COALESCE($3, theme)
       WHERE id=$4`,
      [
        preferences.timeZone !== undefined,
        preferences.timeZone ?? null,
        preferences.theme ?? null,
        actor(req).id,
      ],
    );
    res.json(preferences);
  });
  app.put('/api/auth/avatar', async (req, res) => {
    const { avatar } = avatarUpdateSchema.parse(req.body);
    res.json(await updateUserAvatar(actor(req).id, actor(req).id, avatar));
  });
  app.put('/api/auth/profile', async (req, res) => {
    const data = z
      .object({
        name: z.string().trim().min(1).max(120),
        currentPassword: z.string().min(1).max(200),
        newPassword: z.union([z.literal(''), password]),
      })
      .parse(req.body);
    const row = (await pool.query('SELECT password_hash FROM users WHERE id=$1', [actor(req).id]))
      .rows[0];
    if (!(await bcrypt.compare(data.currentPassword, row.password_hash)))
      throw new HttpError(400, 'Current password is incorrect.');
    await pool.query('UPDATE users SET name=$1, password_hash=$2 WHERE id=$3', [
      data.name,
      data.newPassword ? await bcrypt.hash(data.newPassword, 12) : row.password_hash,
      actor(req).id,
    ]);
    if (data.newPassword)
      await pool.query(`DELETE FROM sessions WHERE sess->>'userId'=$1 AND sid<>$2`, [
        actor(req).id,
        req.sessionID,
      ]);
    res.json({ ok: true });
  });
  app.get('/api/options', async (req, res) => {
    const me = actor(req);
    const [users, teamCandidates, steps, profiles, brokers] = await Promise.all([
      userOptions(me),
      candidateOptions(me),
      interviewSteps(),
      profileOptions(me),
      brokerOptions(),
    ]);
    // Every candidate selector puts the signed-in user's candidates before teammates'.
    // Stable sorting retains the existing newest-first order within each group.
    if (me.role === 'USER') {
      teamCandidates.sort((a, b) => Number(b.ownerId === me.id) - Number(a.ownerId === me.id));
    }
    res.json({
      users: users.filter((u) => u.role === 'USER' && u.accountStatus === 'ACTIVE'),
      admins: users.filter((u) => u.role === 'ADMIN' && u.accountStatus === 'ACTIVE'),
      candidates: teamCandidates,
      interviewSteps: steps,
      profiles,
      brokers,
    });
  });
  app.get('/api/dashboard', async (req, res) => {
    const filters = dashboardFiltersSchema.parse(req.query);
    const timeZone = filters.timeZone || resolveTimeZone(actor(req).timeZone);
    const date = filters.date || dateInZone(Date.now(), timeZone);
    const [c, i, j, u, activity] = await Promise.all([
      candidates(actor(req), filters),
      interviews(actor(req), filters),
      jobs(actor(req), filters),
      visibleUsers(actor(req)),
      dashboardActivity(actor(req), filters, date, timeZone),
    ]);
    const upcoming = i.filter(
      (x) =>
        x.status === 'SCHEDULED' &&
        new Date(x.startsAt).getTime() + x.durationMinutes * 60_000 >= Date.now(),
    );
    res.json({
      activity,
      stats: {
        candidates: c.length,
        verified: c.filter((x) => x.status !== 'TESTING').length,
        interviews: upcoming.length,
        activeJobs: j.filter((x) => x.status === 'ACTIVE').length,
        users: u.filter((x) => x.role === 'USER' && x.accountStatus === 'ACTIVE').length,
      },
      pipeline: {
        inInterview: c.filter((x) => x.jobStatus === 'IN_INTERVIEW').length,
        hired: c.filter((x) => x.jobStatus === 'HIRED').length,
      },
      recentCandidates: c.slice(0, 5),
      upcomingInterviews: upcoming.slice(0, 4),
      // The client needs every scoped schedule and decision to retain overdue
      // payments and update reminders at midnight in the viewer's timezone.
      paymentJobs: paymentReminderJobs(j, actor(req)),
    });
  });
  app.get('/api/users', async (req, res) => {
    if (actor(req).role === 'USER') throw new HttpError(403, 'Only admins can view team members.');
    res.json(await visibleUsers(actor(req), { hideDefaultSuperAdmin: true }));
  });
  app.post('/api/users/:id/approval', async (req, res) => {
    const id = recordId(req);
    const { decision } = z.object({ decision: z.enum(['APPROVE', 'REJECT']) }).parse(req.body);
    const me = actor(req);
    if (me.role === 'USER')
      throw new HttpError(403, 'Only a super admin or the assigned admin can review this request.');
    // Super admins can review all registrations; admins can only review their own team's users.
    const target = (await visibleUsers(me)).find((u) => u.id === id);
    if (!target || !canReviewRegistration(me, target)) {
      throw new HttpError(403, 'Only a super admin or the assigned admin can review this request.');
    }
    const result = await pool.query(
      "UPDATE users SET account_status=$1,reviewed_by=$2,reviewed_at=now() WHERE id=$3 AND account_status='PENDING' RETURNING id",
      [decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED', me.id, id],
    );
    if (!result.rowCount) throw new HttpError(409, 'This registration has already been reviewed.');
    res.json({ id, accountStatus: decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED' });
  });
  app.post('/api/users', async (req, res) => {
    if (actor(req).role === 'USER')
      throw new HttpError(403, 'Only admins can create team members.');
    const data = userCreateSchema.parse(req.body);
    if (actor(req).role === 'ADMIN' && data.role !== 'USER')
      throw new HttpError(403, 'Only a super admin can create admins or super admins.');
    const adminId =
      data.role !== 'USER' ? null : actor(req).role === 'ADMIN' ? actor(req).id : data.adminId;
    if (
      data.role === 'USER' &&
      (!adminId ||
        !(
          await pool.query(
            `SELECT 1 FROM users WHERE id=$1 AND role='ADMIN' AND account_status='ACTIVE'`,
            [adminId],
          )
        ).rowCount)
    )
      throw new HttpError(400, 'Select an admin for this user.');
    const result = await pool.query(
      "INSERT INTO users(name,email,password_hash,role,admin_id,account_status,reviewed_by,reviewed_at,avatar) VALUES($1,$2,$3,$4,$5,'ACTIVE',$6,now(),$7) RETURNING id",
      [
        data.name,
        data.email,
        await bcrypt.hash(data.password, 12),
        data.role,
        adminId,
        actor(req).id,
        data.avatar || '',
      ],
    );
    res.status(201).json(result.rows[0]);
  });
  app.put('/api/users/:id', async (req, res) => {
    const id = recordId(req);
    const me = actor(req);
    if (me.role === 'USER') throw new HttpError(403, 'You cannot edit this account.');
    const data = userUpdateSchema.parse(req.body);
    res.json(await updateUser(me.id, id, data));
  });
  app.put('/api/users/:id/avatar', async (req, res) => {
    const { avatar } = avatarUpdateSchema.parse(req.body);
    res.json(await updateUserAvatar(actor(req).id, recordId(req), avatar));
  });
  app.put('/api/users/:id/password', async (req, res) => {
    const data = z.object({ password }).strict().parse(req.body);
    res.json(await resetUserPassword(actor(req).id, recordId(req), data.password));
  });
  app.delete('/api/users/:id', async (req, res) => {
    res.json(await deleteUser(actor(req).id, recordId(req)));
  });
  app.get('/api/candidates', async (req, res) => {
    const me = actor(req);
    const filters = candidateFiltersSchema.parse(req.query);
    const timeZone = filters.timeZone || resolveTimeZone(me.timeZone);
    const countDate = filters.countDate || dateInZone(new Date(), timeZone);
    res.json(await candidatesWithInterviewCounts(me, filters, countDate, timeZone));
  });
  app.post('/api/candidates', async (req, res) => {
    const data = candidateSchema.parse(req.body);
    await assertOwner(actor(req), data.ownerId);
    res.status(201).json(await saveRecord('candidates', data));
  });
  app.put('/api/candidates/:id', async (req, res) => {
    const id = recordId(req);
    const previous = await assertRecord(actor(req), 'candidates', id);
    const data = candidateSchema.parse(req.body);
    const owner = await assertOwner(actor(req), data.ownerId);
    if (previous.admin_id !== adminTeamId(owner))
      throw new HttpError(
        400,
        'Candidates can only be reassigned within their current admin’s team.',
      );
    res.json(await saveRecord('candidates', data, id));
  });
  app.get('/api/interviews', async (req, res) => {
    res.json(await interviews(actor(req), interviewFiltersSchema.parse(req.query)));
  });
  app.patch('/api/candidates/:id/active', async (req, res) => {
    const id = recordId(req);
    const { active } = z.object({ active: z.boolean() }).strict().parse(req.body);
    await assertRecord(actor(req), 'candidates', id);
    await pool.query('UPDATE candidates SET active=$1, updated_at=now() WHERE id=$2', [active, id]);
    res.json({ id, active });
  });
  app.get('/api/interview-steps', async (_req, res) => {
    res.json(await interviewSteps());
  });
  app.get('/api/interview-steps/manage', async (req, res) => {
    if (!actor(req).isDefaultSuperAdmin)
      throw new HttpError(403, 'Only the default super admin can manage interview steps.');
    res.json(
      (
        await pool.query(`SELECT s.id, s.name, count(i.id)::integer AS "interviewCount"
      FROM interview_steps s LEFT JOIN interviews i ON i.step=s.name
      WHERE s.active GROUP BY s.id,s.name,s.sort_order ORDER BY s.sort_order,s.name`)
      ).rows,
    );
  });
  app.post('/api/interview-steps', async (req, res) => {
    if (!actor(req).isDefaultSuperAdmin)
      throw new HttpError(403, 'Only the default super admin can manage interview steps.');
    const { name } = interviewStepSchema.parse(req.body);
    const created = await pool.query(
      `INSERT INTO interview_steps(name) VALUES($1)
       ON CONFLICT (lower(name)) DO UPDATE SET active=true WHERE NOT interview_steps.active
       RETURNING id,name`,
      [name],
    );
    if (!created.rowCount)
      throw new HttpError(409, 'An interview step with that name already exists.');
    res.status(201).json(created.rows[0]);
  });
  app.put('/api/interview-steps/:id', async (req, res) => {
    if (!actor(req).isDefaultSuperAdmin)
      throw new HttpError(403, 'Only the default super admin can manage interview steps.');
    const id = recordId(req);
    const { name } = interviewStepSchema.parse(req.body);
    const updated = await pool.query(
      'UPDATE interview_steps SET name=$1 WHERE id=$2 AND active RETURNING id,name',
      [name, id],
    );
    if (!updated.rowCount) throw new HttpError(404, 'Interview step not found.');
    res.json(updated.rows[0]);
  });
  app.delete('/api/interview-steps/:id', async (req, res) => {
    if (!actor(req).isDefaultSuperAdmin)
      throw new HttpError(403, 'Only the default super admin can manage interview steps.');
    const id = recordId(req);
    const removed = await pool.query(
      'UPDATE interview_steps SET active=false WHERE id=$1 AND active RETURNING id',
      [id],
    );
    if (!removed.rowCount) throw new HttpError(404, 'Interview step not found.');
    res.json({ ok: true });
  });
  app.patch('/api/interviews/:id/status', async (req, res) => {
    const id = recordId(req);
    const { status } = z
      .object({ status: z.literal('FAILED') })
      .strict()
      .parse(req.body);
    await assertRecord(actor(req), 'interviews', id);
    await pool.query('UPDATE interviews SET status=$1 WHERE id=$2', [status, id]);
    res.json({ id, status });
  });
  app.post('/api/interviews', async (req, res) => {
    const { confirmAvailability, ...data } = interviewSchema.parse(req.body);
    const owner = await assertOwner(actor(req), data.ownerId);
    await assertProfileOwner(data.profileId, data.ownerId);
    data.step = await assertInterviewStep(data.step);
    const candidate = data.candidateId
      ? await assertCandidateTeam(data.candidateId, owner, true)
      : null;
    const availability = candidate
      ? checkAvailability(candidate.working_hours, data.startsAt, data.durationMinutes)
      : null;
    if (
      candidate &&
      availability &&
      data.status === 'SCHEDULED' &&
      !confirmAvailability &&
      availability.status !== 'available'
    ) {
      res.status(409).json({
        code: 'AVAILABILITY_WARNING',
        error: availability.reason,
        warning: {
          ...availability,
          candidateId: data.candidateId,
          candidateName: candidate.name,
          workingHours: candidate.working_hours,
          startsAt: data.startsAt,
          durationMinutes: data.durationMinutes,
        },
      });
      return;
    }
    res.status(201).json(await saveRecord('interviews', data));
  });
  app.put('/api/interviews/:id', async (req, res) => {
    const id = recordId(req);
    const previous = await assertRecord(actor(req), 'interviews', id);
    const { confirmAvailability, ...data } = interviewSchema.parse(req.body);
    const owner = await assertOwner(actor(req), data.ownerId);
    await assertProfileOwner(
      data.profileId === undefined ? previous.profile_id : data.profileId,
      data.ownerId,
    );
    data.step = await assertInterviewStep(data.step, previous.step);
    const rescheduled =
      previous.candidate_id !== data.candidateId ||
      new Date(previous.starts_at).getTime() !== Date.parse(data.startsAt) ||
      previous.duration_minutes !== data.durationMinutes ||
      (previous.status !== 'SCHEDULED' && data.status === 'SCHEDULED');
    const requireActive =
      previous.candidate_id !== data.candidateId ||
      (data.status === 'SCHEDULED' && (rescheduled || previous.owner_id !== data.ownerId));
    const candidate = data.candidateId
      ? await assertCandidateTeam(data.candidateId, owner, requireActive)
      : null;
    if (candidate && data.status === 'SCHEDULED' && rescheduled && !confirmAvailability) {
      const availability = checkAvailability(
        candidate.working_hours,
        data.startsAt,
        data.durationMinutes,
      );
      if (availability.status !== 'available') {
        res.status(409).json({
          code: 'AVAILABILITY_WARNING',
          error: availability.reason,
          warning: {
            ...availability,
            candidateId: data.candidateId,
            candidateName: candidate.name,
            workingHours: candidate.working_hours,
            startsAt: data.startsAt,
            durationMinutes: data.durationMinutes,
          },
        });
        return;
      }
    }
    res.json(await saveRecord('interviews', data, id));
  });
  app.get('/api/jobs', async (req, res) => {
    res.json(await jobs(actor(req), filtersSchema.parse(req.query)));
  });
  app.put('/api/jobs/:id/payments/:payDate', async (req, res) => {
    const input = jobPaymentSchema.parse({ ...req.body, payDate: req.params.payDate });
    res.json(await saveJobPayment(actor(req), recordId(req), input));
  });
  app.post('/api/jobs', async (req, res) => {
    const data = jobSchema.parse(req.body);
    const owner = await assertOwner(actor(req), data.ownerId);
    if (data.candidateId) await assertCandidateTeam(data.candidateId, owner);
    Object.assign(data, await resolveJobProfile(data));
    Object.assign(data, await resolveJobBroker(data));
    res.status(201).json(await saveRecord('jobs', data));
  });
  app.put('/api/jobs/:id', async (req, res) => {
    const id = recordId(req);
    const previous = await assertRecord(actor(req), 'jobs', id);
    const data = jobSchema.parse(req.body);
    const owner = await assertOwner(actor(req), data.ownerId);
    // Omitted means keep the existing link; null explicitly removes it.
    const candidateId = data.candidateId === undefined ? previous.candidate_id : data.candidateId;
    if (candidateId) await assertCandidateTeam(candidateId, owner);
    Object.assign(data, await resolveJobProfile(data, previous));
    Object.assign(data, await resolveJobBroker(data, previous));
    res.json(await saveRecord('jobs', data, id));
  });
  for (const table of ['candidates', 'interviews', 'jobs'] as const) {
    app.delete(`/api/${table}/:id`, async (req, res) => {
      const id = recordId(req);
      await assertRecord(actor(req), table, id);
      await pool.query(`DELETE FROM ${table} WHERE id=$1`, [id]);
      res.json({ ok: true });
    });
  }
  app.use('/api', profileRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api', financialRoutes);
  app.use('/api', notificationRoutes);
  app.use('/api', (_req, _res) => {
    throw new HttpError(404, 'API route not found.');
  });
  // The Assets page shares its path with Vite's asset directory; let SPA routes fall through.
  app.use(express.static(path.resolve('dist/client'), { redirect: false }));
  app.get('/{*path}', (_req, res, next) =>
    res.sendFile(path.resolve('dist/client/index.html'), (error) => {
      if (error) next(error);
    }),
  );
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        error: error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join(' '),
        fields: error.flatten().fieldErrors,
      });
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const pgError = error as {
      code?: string;
      status?: number;
      type?: string;
      constraint?: string;
      message?: string;
    };
    if (pgError.code === '40P01' || pgError.code === '40001') {
      res
        .status(409)
        .json({ error: 'Another account or record is being updated. Please try again.' });
      return;
    }
    if (
      pgError.code === '23514' &&
      ['users_role_relationships', 'records_owner_role'].includes(pgError.constraint || '')
    ) {
      res.status(409).json({ error: pgError.message });
      return;
    }
    if (pgError.code === '23505') {
      res.status(409).json({
        error: pgError.constraint?.startsWith('interview_steps_')
          ? 'An interview step with this name already exists.'
          : 'An account with this email already exists.',
      });
      return;
    }
    if (pgError.code === '23503') {
      res.status(409).json({
        error:
          pgError.constraint === 'company_laptops_job_id_fkey'
            ? 'This job is linked to a company laptop. Reassign or remove the laptop before deleting the job.'
            : pgError.constraint === 'personal_laptops_job_id_fkey'
              ? 'This job is linked to a personal laptop. Unlink or reassign the laptop before deleting the job.'
              : 'This record is still used by team members, candidates, interviews, jobs, or assets. Remove or reassign those records first.',
      });
      return;
    }
    if (pgError.type === 'entity.too.large') {
      res.status(413).json({ error: 'This request is too large.' });
      return;
    }
    if (pgError.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request.' });
      return;
    }
    console.error('Request failed:', error instanceof Error ? error.message : error);
    res
      .status(500)
      .json({ error: 'The server could not complete this request. Please try again.' });
  });
  return app;
}
