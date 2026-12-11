import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { BidPaymentRequest, BidPaymentTransaction, User } from '../shared/types';
import { canViewFinancial, paymentAmount, sumPaymentAmounts } from '../shared/financial';
import {
  addDays,
  addMonths,
  dateInZone,
  dayBoundary,
  isTimeZone,
  validDateKey,
  weekStart,
} from '../shared/time';
import { adminTeamId } from '../shared/ownership';
import { pool } from './db';
import { HttpError, userOptions } from './data';
import {
  bidPaymentRequestSchema,
  editBidPaymentRequestSchema,
  financialMemberSchema,
  pendingBidPaymentSchema,
  processBidPaymentSchema,
  rejectBidPaymentSchema,
} from './validation';

const bidPaymentStatus = {
  requested: 1,
  allocated: 2,
  rejected: 3,
} as const;

const paymentColumns = (
  amount = `(SELECT sum(total.amount) FROM bid_payment_transactions total WHERE total.request_id=r.request_id)`,
  allocationScope = 'TRUE',
) => `r.request_id AS id,r.version,r.requester_id AS "requesterId",
  COALESCE(requester.name,'Member unavailable') AS "requesterName",
  COALESCE(requester.email,'') AS "requesterEmail",
  r.reason,r.wallet_address AS "walletAddress",${amount}::text AS amount,
  r.currency,r.network,r.created_at AS "createdAt",
  CASE WHEN t.status=${bidPaymentStatus.allocated} THEN 'PROCESSED' WHEN t.status=${bidPaymentStatus.rejected} THEN 'DENIED' ELSE 'PENDING' END AS status,
  CASE WHEN t.status=${bidPaymentStatus.allocated} THEN t.id END AS "transactionId",
  (SELECT u.name FROM users u WHERE u.id=t.processed_by_id) AS "processedByName",
  t.processed_at AS "processedAt",t.transaction_reference AS "transactionReference",
  (SELECT u.name FROM users u WHERE u.id=t.processed_by_id) AS "deniedByName",
  t.note AS "denialNote",
  (SELECT jsonb_agg(jsonb_build_object('id',a.id,'memberId',a.member_id,
    'memberName',COALESCE(member_user.name,'Member unavailable'),
    'memberEmail',COALESCE(member_user.email,''),'amount',a.amount::text) ORDER BY a.position)
   FROM bid_payment_transactions a LEFT JOIN users member_user ON member_user.id=a.member_id
   WHERE a.request_id=r.request_id AND ${allocationScope}) AS allocations`;

// A combined request appears once in the queue and personal request history.
const paymentSelect = `SELECT ${paymentColumns()} FROM (
    SELECT DISTINCT ON (request_id) * FROM bid_payment_transactions ORDER BY request_id, position
  ) r
  LEFT JOIN users requester ON requester.id=r.requester_id
  LEFT JOIN LATERAL (
    SELECT t.* FROM bid_payment_transactions t
    WHERE t.request_id=r.request_id ORDER BY t.position LIMIT 1
  ) t ON TRUE`;

const teamAllocationScope = 'a.member_id IN (SELECT id FROM users WHERE id=$1 OR admin_id=$1)';
function transactionSelect(scope: 'all' | 'group' | 'own') {
  const allocationScope =
    scope === 'group' ? teamAllocationScope : scope === 'own' ? 'a.member_id=$1' : 'TRUE';
  // A member may move teams after a combined payment. Apply the same scope to
  // the rows, breakdown and total so an admin cannot see another team's shares.
  const requestAmount =
    scope !== 'all'
      ? `(SELECT sum(a.amount) FROM bid_payment_transactions a WHERE a.request_id=r.request_id AND ${allocationScope})`
      : `(SELECT sum(total.amount) FROM bid_payment_transactions total WHERE total.request_id=r.request_id)`;
  return `SELECT ${paymentColumns('a.amount', allocationScope)},${requestAmount}::text AS "requestAmount",
  a.id AS "allocationId",a.member_id AS "memberId",
  COALESCE(member_user.name,'Member unavailable') AS "memberName",
  COALESCE(member_user.email,'') AS "memberEmail"
  FROM bid_payment_transactions a
  JOIN LATERAL (SELECT a.*) r ON TRUE
  LEFT JOIN users requester ON requester.id=a.requester_id
  LEFT JOIN users member_user ON member_user.id=a.member_id
  LEFT JOIN LATERAL (SELECT a.*) t ON TRUE
  WHERE a.status IN (${bidPaymentStatus.allocated},${bidPaymentStatus.rejected}) AND ${allocationScope}`;
}

async function processorName(client: PoolClient, userId: string) {
  // Lock the designation so a stale browser cannot race finance reassignment.
  const processor = (
    await client.query<{ name: string }>(
      `SELECT u.name FROM financial_settings f JOIN users u ON u.id=f.member_id LEFT JOIN users a ON a.id=u.admin_id
       WHERE f.id=1 AND u.id=$1 AND u.account_status='ACTIVE' AND (u.role<>'USER' OR a.account_status='ACTIVE') FOR SHARE OF f`,
      [userId],
    )
  ).rows[0];
  if (!processor)
    throw new HttpError(
      403,
      'Only the designated finance member can process or reject bid payments.',
    );
  return processor.name;
}

type PaymentToDecide = Pick<
  BidPaymentRequest,
  'id' | 'version' | 'requesterId' | 'amount' | 'currency' | 'reason' | 'createdAt'
>;
async function lockRequest(client: PoolClient, id: string) {
  await client.query('SELECT id FROM bid_payment_transactions WHERE request_id=$1 FOR UPDATE', [
    id,
  ]);
  const request = (
    await client.query<PaymentToDecide>(
      `SELECT request_id AS id,max(version) AS version,max(requester_id::text)::uuid AS "requesterId",
        sum(amount)::text AS amount,max(currency) AS currency,max(reason) AS reason,
        max(created_at) AS "createdAt"
       FROM bid_payment_transactions WHERE request_id=$1 GROUP BY request_id`,
      [id],
    )
  ).rows[0];
  if (!request) throw new HttpError(404, 'Payment request not found.');
  return request;
}

function checkVersion(request: PaymentToDecide, expectedVersion?: number) {
  if (expectedVersion !== undefined && request.version !== expectedVersion)
    throw new HttpError(409, 'This payment request has changed. Refresh and open it again.');
}

async function lockOwnPendingRequest(
  client: PoolClient,
  id: string,
  actor: User,
  expectedVersion: number,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'USER')
    throw new HttpError(
      403,
      'Only admins and users can change their own pending payment requests.',
    );
  const request = await lockRequest(client, id);
  if (request.requesterId !== actor.id) throw new HttpError(404, 'Payment request not found.');
  const decided = await client.query(
    `SELECT id FROM bid_payment_transactions WHERE request_id=$1 AND status<>${bidPaymentStatus.requested}`,
    [id],
  );
  if (decided.rowCount)
    throw new HttpError(409, 'Only pending payment requests can be edited or removed.');
  checkVersion(request, expectedVersion);
  return request;
}

function requestAmounts(
  actor: User,
  data: z.infer<typeof editBidPaymentRequestSchema> | z.infer<typeof bidPaymentRequestSchema>,
) {
  const members = [{ memberId: actor.id, amount: data.amount }, ...data.members];
  if (new Set(members.map((member) => member.memberId)).size !== members.length)
    throw new HttpError(400, 'Include each member only once. Your own amount is already included.');
  const total = sumPaymentAmounts(members.map((member) => member.amount));
  if (!total) throw new HttpError(400, 'The combined payment amount is too large.');
  return { members, total };
}

async function insertAllocations(
  client: PoolClient,
  requestId: string,
  actor: User,
  members: { memberId: string; amount: string }[],
  header: {
    version?: number;
    reason: string;
    walletAddress: string;
    currency: string;
    network: string;
    createdAt?: string | Date;
  },
) {
  const allowed = await client.query(
    `SELECT id FROM users WHERE id=ANY($1::uuid[]) AND role IN ('ADMIN','USER')
     AND account_status='ACTIVE' AND (id=$2 OR admin_id=$2) ORDER BY id FOR SHARE`,
    [members.map((member) => member.memberId), adminTeamId(actor)],
  );
  if (allowed.rowCount !== members.length)
    throw new HttpError(400, 'Choose active members from your team.');
  await client.query(
    `INSERT INTO bid_payment_transactions(request_id,version,requester_id,
       reason,wallet_address,currency,network,created_at,
       member_id,amount,position,status)
     SELECT $1,$4,$5,$6,$7,$8,$9,COALESCE($10::timestamptz,now()),
       u.id,items.amount,items.position-1,${bidPaymentStatus.requested}
     FROM unnest($2::uuid[],$3::numeric[]) WITH ORDINALITY AS items(member_id,amount,position)
     JOIN users u ON u.id=items.member_id`,
    [
      requestId,
      members.map((member) => member.memberId),
      members.map((member) => member.amount),
      header.version ?? 1,
      actor.id,
      header.reason,
      header.walletAddress,
      header.currency,
      header.network,
      header.createdAt ?? null,
    ],
  );
}

async function notifyDecision(
  client: PoolClient,
  request: PaymentToDecide,
  name: string,
  note?: string,
) {
  // Every included member receives their amount and outcome. Deleted accounts
  // retain the audit history but no longer have an inbox.
  const members = (
    await client.query<{ memberId: string; amount: string }>(
      'SELECT member_id AS "memberId",amount::text FROM bid_payment_transactions WHERE request_id=$1 AND member_id IS NOT NULL ORDER BY position',
      [request.id],
    )
  ).rows;
  const outcome = note === undefined ? 'processed' : 'denied';
  for (const member of members)
    await client.query(
      'INSERT INTO user_notifications(user_id,request_id,title,message) VALUES($1,$2,$3,$4)',
      [
        member.memberId,
        request.id,
        `Bid payment ${outcome}`,
        `${paymentAmount(member.amount, request.currency)} for “${request.reason}” was ${outcome} by ${name}.${note === undefined ? '' : `\nNote: ${note}`}`,
      ],
    );
}

export const financialRoutes = Router();

const spendingPeriods = [
  'today',
  'yesterday',
  'this-week',
  'last-week',
  'this-month',
  'last-month',
  'custom',
] as const;
type SpendingPeriod = (typeof spendingPeriods)[number];

function spendingRange(period: SpendingPeriod, timeZone: string, from?: string, to?: string) {
  if (period === 'custom') {
    if (!validDateKey(from ?? '') || !validDateKey(to ?? ''))
      throw new HttpError(400, 'Choose a valid custom date range.');
    if (from! > to!) throw new HttpError(400, 'The custom start date must be before the end date.');
    return [dayBoundary(from!, timeZone), dayBoundary(addDays(to!, 1), timeZone)] as const;
  }
  const today = dateInZone(new Date(), timeZone);
  const month = `${today.slice(0, 8)}01`;
  let start: string;
  let end: string;
  switch (period) {
    case 'yesterday':
      start = addDays(today, -1);
      end = today;
      break;
    case 'this-week':
      start = weekStart(today);
      end = addDays(today, 1);
      break;
    case 'last-week':
      end = weekStart(today);
      start = addDays(end, -7);
      break;
    case 'this-month':
      start = month;
      end = addMonths(month, 1);
      break;
    case 'last-month':
      end = month;
      start = addMonths(month, -1);
      break;
    default:
      start = today;
      end = addDays(today, 1);
  }
  return [dayBoundary(start, timeZone), dayBoundary(end, timeZone)] as const;
}

function financeOverviewAccess(actor: User) {
  return actor.role === 'SUPER_ADMIN' || actor.isFinancial === true;
}

function readSpendingQuery(query: Record<string, unknown>) {
  const period = z.enum(spendingPeriods).catch('this-month').parse(query.period);
  const timeZone = z.string().catch('UTC').parse(query.timeZone);
  if (!isTimeZone(timeZone)) throw new HttpError(400, 'Choose a valid time zone.');
  const from = z.string().optional().parse(query.from);
  const to = z.string().optional().parse(query.to);
  return { period, timeZone, range: spendingRange(period, timeZone, from, to) };
}

financialRoutes.put('/financial-member', async (req, res) => {
  if (req.actor!.role !== 'SUPER_ADMIN')
    throw new HttpError(403, 'Only super admins can select the finance member.');
  const data = financialMemberSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = (
      await client.query('SELECT member_id FROM financial_settings WHERE id=1 FOR UPDATE')
    ).rows[0];
    if (current.member_id !== data.expectedMemberId)
      throw new HttpError(409, 'The finance member has changed. Refresh Members and try again.');
    if (data.memberId) {
      const member = await client.query(
        `SELECT u.id FROM users u LEFT JOIN users a ON a.id=u.admin_id
        WHERE u.id=$1 AND u.role IN ('ADMIN','USER') AND u.account_status='ACTIVE'
          AND (u.role='ADMIN' OR a.account_status='ACTIVE') FOR SHARE OF u`,
        [data.memberId],
      );
      if (!member.rowCount)
        throw new HttpError(400, 'Choose an active admin or user as the finance member.');
    }
    await client.query('UPDATE financial_settings SET member_id=$1,updated_at=now() WHERE id=1', [
      data.memberId,
    ]);
    await client.query('COMMIT');
    res.json({ memberId: data.memberId });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

financialRoutes.get('/bid-payment-requests', async (req, res) => {
  res.json(
    (
      await pool.query<BidPaymentRequest>(
        `${paymentSelect} WHERE r.requester_id=$1 OR EXISTS (
          SELECT 1 FROM bid_payment_transactions a WHERE a.request_id=r.request_id AND a.member_id=$1
        ) ORDER BY r.created_at DESC,r.request_id`,
        [req.actor!.id],
      )
    ).rows,
  );
});

financialRoutes.get('/bid-payment-members', async (req, res) => {
  if (!['ADMIN', 'USER'].includes(req.actor!.role))
    throw new HttpError(403, 'Only admins and users can request bid payments.');
  res.json(
    (await userOptions(req.actor!))
      .filter((member) => member.id !== req.actor!.id)
      .map(({ id, name }) => ({ id, name })),
  );
});

financialRoutes.post('/bid-payment-requests', async (req, res) => {
  const actor = req.actor!;
  if (actor.role !== 'ADMIN' && actor.role !== 'USER')
    throw new HttpError(403, 'Only admins and users can request bid payments.');
  const data = bidPaymentRequestSchema.parse(req.body);
  const { members, total } = requestAmounts(actor, data);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [data.requestId]);
    // The caller generates one ID per form. Retries cannot create a second payment request.
    const existing = await client.query(
      'SELECT 1 FROM bid_payment_transactions WHERE request_id=$1 LIMIT 1',
      [data.requestId],
    );
    if (!existing.rowCount) {
      await insertAllocations(client, data.requestId, actor, members, {
        reason: data.reason,
        walletAddress: data.walletAddress,
        currency: data.currency,
        network: data.network,
      });
    }
    const request = (
      await client.query<BidPaymentRequest>(
        `${paymentSelect} WHERE r.request_id=$1 AND r.requester_id=$2`,
        [data.requestId, actor.id],
      )
    ).rows[0];
    const saved = (
      await client.query<{ memberId: string | null; amount: string }>(
        'SELECT member_id AS "memberId",amount::text FROM bid_payment_transactions WHERE request_id=$1 ORDER BY position',
        [data.requestId],
      )
    ).rows;
    if (
      !request ||
      request.reason !== data.reason ||
      request.walletAddress !== data.walletAddress ||
      paymentAmount(request.amount, request.currency) !== paymentAmount(total, data.currency) ||
      request.network !== data.network ||
      saved.length !== members.length ||
      saved.some(
        (row, index) =>
          row.memberId !== members[index].memberId ||
          paymentAmount(row.amount, '') !== paymentAmount(members[index].amount, ''),
      )
    ) {
      throw new HttpError(
        409,
        'This request ID has already been used. Open a new payment request.',
      );
    }
    await client.query('COMMIT');
    res.status(existing.rowCount ? 200 : 201).json(request);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

financialRoutes.put('/bid-payment-requests/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = editBidPaymentRequestSchema.parse(req.body);
  const actor = req.actor!;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const previous = await lockOwnPendingRequest(client, id, actor, data.expectedVersion);
    const { members } = requestAmounts(actor, data);
    await client.query('DELETE FROM bid_payment_transactions WHERE request_id=$1', [id]);
    await insertAllocations(client, id, actor, members, {
      version: previous.version + 1,
      reason: data.reason,
      walletAddress: data.walletAddress,
      currency: data.currency,
      network: data.network,
      createdAt: previous.createdAt,
    });
    const request = (
      await client.query<BidPaymentRequest>(`${paymentSelect} WHERE r.request_id=$1`, [id])
    ).rows[0];
    await client.query('COMMIT');
    res.json(request);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

financialRoutes.delete('/bid-payment-requests/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = pendingBidPaymentSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockOwnPendingRequest(client, id, req.actor!, data.expectedVersion);
    await client.query('DELETE FROM bid_payment_transactions WHERE request_id=$1', [id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

financialRoutes.get('/financial/bid-payment-requests', async (req, res) => {
  if (!canViewFinancial(req.actor!) || !req.actor!.isFinancial)
    throw new HttpError(403, 'Only the designated finance member can view bid payment reminders.');
  res.json(
    (
      await pool.query<BidPaymentRequest>(
        `${paymentSelect} WHERE t.status=${bidPaymentStatus.requested} ORDER BY r.created_at,r.request_id`,
      )
    ).rows,
  );
});

financialRoutes.get('/financial/bid-payment-transactions', async (req, res) => {
  const actor = req.actor!;
  const scope = canViewFinancial(actor)
    ? actor.role === 'ADMIN' && !actor.isFinancial
      ? 'group'
      : 'all'
    : 'own';
  res.json(
    (
      await pool.query<BidPaymentTransaction>(
        `${transactionSelect(scope)} ORDER BY a.processed_at DESC,r.request_id,a.position`,
        scope === 'all' ? [] : [actor.id],
      )
    ).rows,
  );
});

financialRoutes.get('/financial/member-spending', async (req, res) => {
  if (!financeOverviewAccess(req.actor!))
    throw new HttpError(403, 'Only super admins and the finance manager can view member spending.');
  const { range } = readSpendingQuery(req.query);
  res.json(
    (
      await pool.query(
        `SELECT u.id AS "memberId",u.name AS "memberName",u.email AS "memberEmail",u.role,
          COALESCE(jsonb_agg(jsonb_build_object('currency',s.currency,'amount',s.amount)
            ORDER BY s.currency) FILTER (WHERE s.currency IS NOT NULL), '[]'::jsonb) AS spending
         FROM users u
         LEFT JOIN LATERAL (
           SELECT a.currency,sum(a.amount)::text AS amount
           FROM bid_payment_transactions a
           WHERE a.member_id=u.id AND a.status=${bidPaymentStatus.allocated}
             AND a.processed_at >= $1 AND a.processed_at < $2
           GROUP BY a.currency
         ) s ON TRUE
         WHERE u.role IN ('ADMIN','USER') AND u.account_status='ACTIVE'
         GROUP BY u.id,u.name,u.email,u.role ORDER BY u.name,u.id`,
        [...range],
      )
    ).rows,
  );
});

financialRoutes.get('/financial/member-spending/:memberId', async (req, res) => {
  if (!financeOverviewAccess(req.actor!))
    throw new HttpError(403, 'Only super admins and the finance manager can view member spending.');
  const memberId = z.string().uuid().parse(req.params.memberId);
  const { range } = readSpendingQuery(req.query);
  res.json(
    (
      await pool.query<BidPaymentTransaction>(
        `${transactionSelect('all')} AND a.member_id=$3 AND a.status=${bidPaymentStatus.allocated}
         AND a.processed_at >= $1 AND a.processed_at < $2
         ORDER BY a.processed_at DESC,r.request_id,a.position`,
        [...range, memberId],
      )
    ).rows,
  );
});

financialRoutes.post('/financial/bid-payment-requests/:id/process', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = processBidPaymentSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const name = await processorName(client, req.actor!.id);
    const request = await lockRequest(client, id);
    checkVersion(request, data.expectedVersion);
    if (
      (
        await client.query(
          `SELECT id FROM bid_payment_transactions WHERE request_id=$1 AND status=${bidPaymentStatus.rejected}`,
          [id],
        )
      ).rowCount
    )
      throw new HttpError(409, 'This payment request has already been denied.');
    const previous = (
      await client.query(
        `SELECT id,processed_by_id,transaction_reference,status
         FROM bid_payment_transactions WHERE request_id=$1 ORDER BY position`,
        [id],
      )
    ).rows;
    const processed = previous.filter((row) => row.status === bidPaymentStatus.allocated);
    if (processed.length) {
      if (
        processed.some(
          (row) =>
            row.processed_by_id !== req.actor!.id ||
            row.transaction_reference !== data.transactionReference,
        )
      ) {
        throw new HttpError(
          409,
          'This payment has already been processed. Refresh to see its transaction.',
        );
      }
      await client.query('COMMIT');
      res.json({ id: processed[0].id, transactionIds: processed.map((row) => row.id) });
      return;
    }
    if (previous.some((row) => row.status !== bidPaymentStatus.requested))
      throw new HttpError(409, 'This payment request has already changed.');
    const transaction = (
      await client.query(
        `UPDATE bid_payment_transactions
         SET status=${bidPaymentStatus.allocated},processed_by_id=$2,
           transaction_reference=$3,processed_at=now()
         WHERE request_id=$1 AND status=${bidPaymentStatus.requested}
         RETURNING id`,
        [id, req.actor!.id, data.transactionReference],
      )
    ).rows;
    if (!transaction.length)
      throw new HttpError(409, 'This request has no member amounts. Refresh and try again.');
    await notifyDecision(client, request, name);
    await client.query('COMMIT');
    res
      .status(201)
      .json({ id: transaction[0].id, transactionIds: transaction.map((row) => row.id) });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

financialRoutes.post('/financial/bid-payment-requests/:id/reject', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = rejectBidPaymentSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const name = await processorName(client, req.actor!.id);
    const request = await lockRequest(client, id);
    checkVersion(request, data.expectedVersion);
    if (
      (
        await client.query(
          `SELECT id FROM bid_payment_transactions WHERE request_id=$1 AND status=${bidPaymentStatus.allocated}`,
          [id],
        )
      ).rowCount
    )
      throw new HttpError(409, 'This payment has already been processed.');
    const previous = (
      await client.query(
        `SELECT id,processed_by_id,note
         FROM bid_payment_transactions WHERE request_id=$1 AND status=${bidPaymentStatus.rejected} ORDER BY position`,
        [id],
      )
    ).rows;
    if (previous.length) {
      if (
        previous.some((row) => row.processed_by_id !== req.actor!.id || row.note !== data.note)
      )
        throw new HttpError(409, 'This payment request has already been denied.');
      await client.query('COMMIT');
      res.json({ id: previous[0].id });
      return;
    }
    const rejection = (
      await client.query(
        `UPDATE bid_payment_transactions
         SET status=${bidPaymentStatus.rejected},processed_by_id=$2,note=$3,processed_at=now()
         WHERE request_id=$1 AND status=${bidPaymentStatus.requested}
         RETURNING id`,
        [id, req.actor!.id, data.note],
      )
    ).rows;
    if (!rejection.length)
      throw new HttpError(409, 'This request has no member amounts. Refresh and try again.');
    await notifyDecision(client, request, name, data.note);
    await client.query('COMMIT');
    res.status(201).json({ id: rejection[0].id });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});
