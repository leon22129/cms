import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db';
import { HttpError } from './data';
import type { User } from '../shared/types';
import { dailyReminders } from '../shared/daily-reminders';
import { isTimeZone } from '../shared/time';

export async function ensureDailyReminders(user: User, timeZone: string, now: Date = new Date()) {
  if (!['ADMIN', 'USER'].includes(user.role) || user.accountStatus !== 'ACTIVE') return;
  for (const reminder of dailyReminders(now, user.timeZone || timeZone)) {
    await pool.query(
      `INSERT INTO user_notifications(user_id,reminder_date,reminder_period,title,message,created_at)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(user_id,reminder_date,reminder_period) DO NOTHING`,
      [
        user.id,
        reminder.date,
        reminder.period,
        `${reminder.period === 'MORNING' ? 'Morning' : 'Evening'} update reminder`,
        'Add or update your daily bid counts and add your interviews to the calendar.',
        reminder.scheduledAt,
      ],
    );
  }
}

async function pruneReadNotifications(userId: string) {
  await pool.query(
    `DELETE FROM user_notifications
     WHERE user_id=$1 AND read_at IS NOT NULL AND read_at < now() - interval '7 days'`,
    [userId],
  );
}

export const notificationRoutes = Router();

notificationRoutes.get('/notifications', async (req, res) => {
  const userId = req.actor!.id;
  // The browser supplies its timezone when the account has no saved preference.
  const timeZone = z
    .string()
    .refine(isTimeZone, 'Choose a valid timezone.')
    .optional()
    .parse(req.query.timeZone);
  if (timeZone) await ensureDailyReminders(req.actor!, timeZone);
  await pruneReadNotifications(userId);
  const [items, unread] = await Promise.all([
    pool.query(
      `SELECT id,request_id AS "requestId",job_id AS "jobId",
       to_char(job_pay_date,'YYYY-MM-DD') AS "jobPayDate",
       to_char(reminder_date,'YYYY-MM-DD') AS "reminderDate",reminder_period AS "reminderPeriod",
       title,message,created_at AS "createdAt",read_at AS "readAt"
       FROM user_notifications WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50`,
      [userId],
    ),
    pool.query(
      'SELECT count(*)::integer AS count FROM user_notifications WHERE user_id=$1 AND read_at IS NULL',
      [userId],
    ),
  ]);
  res.json({ items: items.rows, unreadCount: unread.rows[0].count });
});

notificationRoutes.post('/notifications/read-all', async (req, res) => {
  z.object({})
    .strict()
    .parse(req.body ?? {});
  await pool.query(
    'UPDATE user_notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL',
    [req.actor!.id],
  );
  await pruneReadNotifications(req.actor!.id);
  res.json({ ok: true });
});

notificationRoutes.post('/notifications/:id/read', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  z.object({})
    .strict()
    .parse(req.body ?? {});
  const result = await pool.query(
    'UPDATE user_notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND user_id=$2 RETURNING id',
    [id, req.actor!.id],
  );
  if (!result.rowCount) throw new HttpError(404, 'Notification not found.');
  await pruneReadNotifications(req.actor!.id);
  res.json({ ok: true });
});
