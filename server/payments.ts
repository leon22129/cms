import type { z } from 'zod';
import type { Job, JobPayment, User } from '../shared/types';
import { nextPayDate } from '../shared/pay';
import { pool } from './db';
import { HttpError, jobSelect, scope } from './data';
import { jobPaymentSchema } from './validation';

type StoredJobPayment = JobPayment & {
  updatedBy?: string | null;
  createdAt?: string;
};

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
    const rawPayments = (
      await db.query<{ payments: StoredJobPayment[] }>('SELECT payments FROM jobs WHERE id=$1', [
        jobId,
      ])
    ).rows[0].payments;
    const previous = rawPayments.find((payment) => payment.payDate === input.payDate);
    const rejectionComment = input.status === 'REJECTED' ? input.rejectionComment! : null;
    if (
      previous?.status === 'REJECTED' &&
      input.status === 'REJECTED' &&
      previous.rejectionComment !== rejectionComment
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
      const now = new Date().toISOString();
      const payment: JobPayment & { updatedBy: string; createdAt: string } = {
        payDate: input.payDate,
        status: input.status,
        rejectionComment,
        updatedBy: actor.id,
        updatedAt: now,
        updatedByName: actor.name,
        createdAt: previous?.createdAt || now,
      };
      const payments = [
        payment,
        ...rawPayments.filter((item) => item.payDate !== input.payDate),
      ].sort((a, b) => b.payDate.localeCompare(a.payDate));
      await db.query('UPDATE jobs SET payments=$2::jsonb WHERE id=$1', [
        jobId,
        JSON.stringify(payments),
      ]);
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
