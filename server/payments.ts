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
      await db.query(
        'SELECT status,rejection_comment FROM job_payments WHERE job_id=$1 AND pay_date=$2',
        [jobId, input.payDate],
      )
    ).rows[0];
    const rejectionComment = input.status === 'REJECTED' ? input.rejectionComment! : null;
    if (
      previous?.status === 'REJECTED' &&
      input.status === 'REJECTED' &&
      previous.rejection_comment !== rejectionComment
    )
      throw new HttpError(
        409,
        'This payment was already rejected with a different comment. Refresh to see the decision.',
      );
    if (!previous && nextPayDate(job, input.payDate) !== input.payDate)
      throw new HttpError(400, 'Choose a payday from this job’s pay schedule.');
    if (previous?.status !== input.status) {
      if ((previous?.status || 'PENDING') !== input.expectedStatus)
        throw new HttpError(
          409,
          'This payment was updated by another member. Refresh and try again.',
        );
      await db.query(
        `INSERT INTO job_payments(job_id,pay_date,status,updated_by,rejection_comment)
        VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(job_id,pay_date) DO UPDATE SET status=EXCLUDED.status, updated_by=EXCLUDED.updated_by,
          rejection_comment=EXCLUDED.rejection_comment, updated_at=now()`,
        [jobId, input.payDate, input.status, actor.id, rejectionComment],
      );
      const outcome = input.status === 'CONFIRMED' ? 'confirmed' : 'rejected';
      await db.query(
        `INSERT INTO user_notifications(user_id,job_id,job_pay_date,title,message) VALUES($1,$2,$3,$4,$5)`,
        [
          job.ownerId,
          jobId,
          input.payDate,
          `Job payment ${outcome}`,
          `Payment for ${job.company} (${job.role}) on ${input.payDate} was ${outcome} by ${actor.name}.${rejectionComment === null ? '' : `\nRejection comment: ${rejectionComment}`}`,
        ],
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
