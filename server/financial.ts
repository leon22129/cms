import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { BidPaymentRequest, User } from '../shared/types';
import { canViewFinancial, paymentAmount } from '../shared/financial';
import { pool } from './db';
import { HttpError } from './data';
import {
  bidPaymentRequestSchema,
  financialMemberSchema,
  processBidPaymentSchema,
  rejectBidPaymentSchema,
} from './validation';

const paymentSelect = `SELECT r.id,r.requester_id AS "requesterId",r.requester_name AS "requesterName",
  r.requester_email AS "requesterEmail",r.reason,r.wallet_address AS "walletAddress",r.amount::text AS amount,
  r.currency,r.network,r.created_at AS "createdAt",
  CASE WHEN t.id IS NOT NULL THEN 'PROCESSED' WHEN d.id IS NOT NULL THEN 'DENIED' ELSE 'PENDING' END AS status,
  t.id AS "transactionId",t.processed_by_name AS "processedByName",t.processed_at AS "processedAt",
  t.transaction_reference AS "transactionReference",d.denied_by_name AS "deniedByName",
  d.denied_at AS "deniedAt",d.note AS "denialNote"
  FROM bid_payment_requests r LEFT JOIN bid_payment_transactions t ON t.request_id=r.id
  LEFT JOIN bid_payment_rejections d ON d.request_id=r.id`;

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
  'id' | 'requesterId' | 'amount' | 'currency' | 'reason'
>;
async function lockRequest(client: PoolClient, id: string) {
  const request = (
    await client.query<PaymentToDecide>(
      `SELECT id,requester_id AS "requesterId",amount::text,currency,reason
     FROM bid_payment_requests WHERE id=$1 FOR UPDATE`,
      [id],
    )
  ).rows[0];
  if (!request) throw new HttpError(404, 'Payment request not found.');
  return request;
}

async function notifyDecision(
  client: PoolClient,
  request: PaymentToDecide,
  name: string,
  note?: string,
) {
  // Deleted requesters retain their payment audit history but have no inbox.
  if (!request.requesterId) return;
  const outcome = note === undefined ? 'processed' : 'denied';
  await client.query(
    'INSERT INTO user_notifications(user_id,request_id,title,message) VALUES($1,$2,$3,$4)',
    [
      request.requesterId,
      request.id,
      `Bid payment ${outcome}`,
      `${paymentAmount(request.amount, request.currency)} for “${request.reason}” was ${outcome} by ${name}.${note === undefined ? '' : `\nNote: ${note}`}`,
    ],
  );
}

function requireFinancial(actor: User) {
  if (!canViewFinancial(actor))
    throw new HttpError(
      403,
      'Financial access is restricted to super admins and the designated finance member.',
    );
}

export const financialRoutes = Router();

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
        `${paymentSelect} WHERE r.requester_id=$1 ORDER BY r.created_at DESC,r.id`,
        [req.actor!.id],
      )
    ).rows,
  );
});

financialRoutes.post('/bid-payment-requests', async (req, res) => {
  const actor = req.actor!;
  if (actor.role !== 'ADMIN' && actor.role !== 'USER')
    throw new HttpError(403, 'Only admins and users can request bid payments.');
  const data = bidPaymentRequestSchema.parse(req.body);
  // The caller generates one ID per form. Retries cannot create a second payment request.
  const inserted = await pool.query(
    `INSERT INTO bid_payment_requests(id,requester_id,requester_name,requester_email,reason,wallet_address,amount,currency,network)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING RETURNING id`,
    [
      data.requestId,
      actor.id,
      actor.name,
      actor.email,
      data.reason,
      data.walletAddress,
      data.amount,
      data.currency,
      data.network,
    ],
  );
  const request = (
    await pool.query<BidPaymentRequest>(`${paymentSelect} WHERE r.id=$1 AND r.requester_id=$2`, [
      data.requestId,
      actor.id,
    ])
  ).rows[0];
  if (
    !request ||
    request.reason !== data.reason ||
    request.walletAddress !== data.walletAddress ||
    paymentAmount(request.amount, request.currency) !== paymentAmount(data.amount, data.currency) ||
    request.network !== data.network
  ) {
    throw new HttpError(409, 'This request ID has already been used. Open a new payment request.');
  }
  res.status(inserted.rowCount ? 201 : 200).json(request);
});

financialRoutes.get('/financial/bid-payment-requests', async (req, res) => {
  if (!canViewFinancial(req.actor!) || !req.actor!.isFinancial)
    throw new HttpError(403, 'Only the designated finance member can view bid payment reminders.');
  res.json(
    (
      await pool.query<BidPaymentRequest>(
        `${paymentSelect} WHERE t.id IS NULL AND d.id IS NULL ORDER BY r.created_at,r.id`,
      )
    ).rows,
  );
});

financialRoutes.get('/financial/bid-payment-transactions', async (req, res) => {
  requireFinancial(req.actor!);
  res.json(
    (
      await pool.query<BidPaymentRequest>(
        `${paymentSelect} WHERE t.id IS NOT NULL ORDER BY t.processed_at DESC,t.id`,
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
    if (
      (await client.query('SELECT id FROM bid_payment_rejections WHERE request_id=$1', [id]))
        .rowCount
    )
      throw new HttpError(409, 'This payment request has already been denied.');
    const previous = (
      await client.query(
        'SELECT id,processed_by_id,transaction_reference FROM bid_payment_transactions WHERE request_id=$1',
        [id],
      )
    ).rows[0];
    if (previous) {
      if (
        previous.processed_by_id !== req.actor!.id ||
        previous.transaction_reference !== data.transactionReference
      ) {
        throw new HttpError(
          409,
          'This payment has already been processed. Refresh to see its transaction.',
        );
      }
      await client.query('COMMIT');
      res.json({ id: previous.id });
      return;
    }
    const transaction = (
      await client.query(
        `INSERT INTO bid_payment_transactions(request_id,processed_by_id,processed_by_name,transaction_reference)
       VALUES($1,$2,$3,$4) RETURNING id`,
        [id, req.actor!.id, name, data.transactionReference],
      )
    ).rows[0];
    await notifyDecision(client, request, name);
    await client.query('COMMIT');
    res.status(201).json(transaction);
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
    if (
      (await client.query('SELECT id FROM bid_payment_transactions WHERE request_id=$1', [id]))
        .rowCount
    )
      throw new HttpError(409, 'This payment has already been processed.');
    const previous = (
      await client.query(
        'SELECT id,denied_by_id,note FROM bid_payment_rejections WHERE request_id=$1',
        [id],
      )
    ).rows[0];
    if (previous) {
      if (previous.denied_by_id !== req.actor!.id || previous.note !== data.note)
        throw new HttpError(409, 'This payment request has already been denied.');
      await client.query('COMMIT');
      res.json({ id: previous.id });
      return;
    }
    const rejection = (
      await client.query(
        'INSERT INTO bid_payment_rejections(request_id,denied_by_id,denied_by_name,note) VALUES($1,$2,$3,$4) RETURNING id',
        [id, req.actor!.id, name, data.note],
      )
    ).rows[0];
    await notifyDecision(client, request, name, data.note);
    await client.query('COMMIT');
    res.status(201).json(rejection);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});
