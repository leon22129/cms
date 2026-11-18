import type { z } from 'zod';
import type { Job, User } from '../shared/types';
import { nextPayDate } from '../shared/pay';
import { pool } from './db';
import { HttpError, jobSelect, scope } from './data';
import { jobPaymentSchema } from './validation';

export async function saveJobPayment(
  actor: User,
  jobId: string,
  input: z.infer<typeof jobPaymentSchema>,
) {
  if (actor.role !== 'SUPER_ADMIN' || actor.accountStatus !== 'ACTIVE')
    throw new HttpError(403, 'Only super admins can confirm or reject payments.');
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const s = scope(actor);
    s.values.push(jobId);
    // Lock the job so concurrent decisions and changes to ownership/schedule serialize.
    const job = (
      await db.query<Job>(
        `${jobSelect} WHERE ${s.where} AND j.id=$${s.values.length} FOR UPDATE OF j`,
        s.values,
      )
    ).rows[0];
    if (!job) throw new HttpError(404, 'Record not found.');
    // Read after acquiring the lock so a waiting request sees the preceding decision.
    const previous = (
      await db.query('SELECT status FROM job_payments WHERE job_id=$1 AND pay_date=$2', [
        jobId,
        input.payDate,
      ])
    ).rows[0];
    if (!previous && nextPayDate(job, input.payDate) !== input.payDate)
      throw new HttpError(400, 'Choose a payday from this job’s pay schedule.');
    if (previous?.status !== input.status) {
      if ((previous?.status || 'PENDING') !== input.expectedStatus)
        throw new HttpError(
          409,
          'This payment was updated by another member. Refresh and try again.',
        );
      await db.query(
        `INSERT INTO job_payments(job_id,pay_date,status,updated_by)
        VALUES($1,$2,$3,$4)
        ON CONFLICT(job_id,pay_date) DO UPDATE SET status=EXCLUDED.status, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [jobId, input.payDate, input.status, actor.id],
      );
    }
    await db.query('COMMIT');
    return { ok: true };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
