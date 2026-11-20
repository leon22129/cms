import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db';
import { HttpError } from './data';

export const notificationRoutes = Router();

notificationRoutes.get('/notifications', async (req, res) => {
  const userId = req.actor!.id;
  const [items, unread] = await Promise.all([
    pool.query(
      `SELECT id,request_id AS "requestId",job_id AS "jobId",
       to_char(job_pay_date,'YYYY-MM-DD') AS "jobPayDate",title,message,created_at AS "createdAt",read_at AS "readAt"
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
  res.json({ ok: true });
});
