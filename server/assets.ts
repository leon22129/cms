import { Router, type Request } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { AssetBroker, CompanyLaptop, PersonalLaptop } from '../shared/assets';
import { formatBrokerAddress } from '../shared/assets';
import { laptopPaymentReminder } from '../shared/asset-payments';
import { pool } from './db';
import { HttpError } from './data';
import { inlineImage } from './media';
import { date as calendarDate } from './validation';

export const assetRoutes = Router();
assetRoutes.use((req, _res, next) => {
  if (!['ADMIN', 'SUPER_ADMIN'].includes(req.actor!.role) && !req.actor!.isAssetManager) {
    throw new HttpError(403, 'Only admins, super admins and asset managers can manage assets.');
  }
  next();
});

const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max);
const brokerFields = z
  .object({ name: text(160).min(1, 'Enter a broker name.'), location: text(500) })
  .strict();
const laptopFields = z.object({
  name: text(160).min(1, 'Enter a laptop name or model.'),
  note: text(5000).optional(),
  // Accept the retired field from forms that were already open before the update.
  serialNumber: text(160).optional(),
});
const personalFields = laptopFields
  .extend({
    memberId: uuid.nullable(),
    candidateId: uuid.nullable(),
    personalLaptopId: uuid.nullable().optional(),
    jobId: uuid.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => !value.memberId || !value.candidateId,
    'Assign a member or a candidate, not both.',
  );
const companyFields = laptopFields
  .extend({
    jobId: uuid.nullable().optional(),
    personalLaptopId: uuid.nullable(),
    memberId: uuid.nullable().optional(),
    candidateId: uuid.nullable().optional(),
    setupDate: calendarDate
      .refine((value) => value >= '0001-01-01', 'Use a valid calendar date.')
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (value) => (value.memberId === undefined) === (value.candidateId === undefined),
    'Provide both member and candidate assignment fields.',
  )
  .refine(
    (value) => !value.memberId || !value.candidateId,
    'Assign a member or a candidate, not both.',
  )
  .refine(
    (value) => !value.personalLaptopId || (!value.memberId && !value.candidateId),
    "A connected company laptop uses the personal laptop's assigned person.",
  );

// Serialize changes within a broker, and validate references in the same transaction.
async function withBroker<T>(
  req: Request,
  action: (db: PoolClient, broker: { id: string; name: string; location: string }) => Promise<T>,
) {
  const id = uuid.parse(req.params.brokerId);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const broker = (
      await db.query('SELECT id,name,location FROM asset_brokers WHERE id=$1 FOR UPDATE', [id])
    ).rows[0];
    if (!broker) throw new HttpError(404, 'Broker not found.');
    const result = await action(db, broker);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

assetRoutes.get('/', async (_req, res) => {
  const brokers = (
    await pool.query<Omit<AssetBroker, 'personalLaptops' | 'companyLaptops'>>(
      'SELECT id,name,location FROM asset_brokers ORDER BY name,id',
    )
  ).rows;
  const personal = (
    await pool.query<PersonalLaptop>(
      `SELECT p.id,p.broker_id AS "brokerId",p.name,p.note,
      p.member_id AS "memberId",m.name AS "memberName",${inlineImage('m.avatar')} AS "memberAvatar",
      p.candidate_id AS "candidateId",c.name AS "candidateName",${inlineImage('c.photo')} AS "candidatePhoto",
      p.personal_laptop_id AS "personalLaptopId",
      p.job_id AS "jobId",COALESCE(j.company,CASE WHEN p.job_id IS NOT NULL THEN 'Job unavailable' END) AS "jobCompany",
      j.role AS "jobRole",${inlineImage('j.photo')} AS "jobPhoto",jo.name AS "jobOwnerName",jo.role AS "jobOwnerRole"
     FROM laptops p
     LEFT JOIN users m ON m.id=p.member_id
     LEFT JOIN candidates c ON c.id=p.candidate_id
     LEFT JOIN jobs j ON j.id=p.job_id
     LEFT JOIN users jo ON jo.id=j.owner_id
     WHERE p.kind='PERSONAL'
     ORDER BY p.name,p.id`,
    )
  ).rows;
  const company = (
    await pool.query<CompanyLaptop>(
      `SELECT l.id,l.broker_id AS "brokerId",l.name,l.note,
      l.member_id AS "memberId",m.name AS "memberName",${inlineImage('m.avatar')} AS "memberAvatar",
      l.candidate_id AS "candidateId",c.name AS "candidateName",${inlineImage('c.photo')} AS "candidatePhoto",
      l.job_id AS "jobId",COALESCE(j.company,CASE WHEN l.job_id IS NULL THEN 'No job assigned' ELSE 'Job unavailable' END) AS company,COALESCE(j.role,'') AS role,${inlineImage('j.photo')} AS "jobPhoto",
      jo.name AS "jobOwnerName",jo.role AS "jobOwnerRole",
      l.personal_laptop_id AS "personalLaptopId",to_char(l.setup_date,'YYYY-MM-DD') AS "setupDate",
      CASE
        WHEN l.payment_date IS NULL THEN ARRAY[]::text[]
        ELSE ARRAY[to_char(l.payment_date,'YYYY-MM-DD')]
      END AS "confirmedPayDates"
     FROM laptops l
     LEFT JOIN users m ON m.id=l.member_id
     LEFT JOIN candidates c ON c.id=l.candidate_id
     LEFT JOIN jobs j ON j.id=l.job_id
     LEFT JOIN users jo ON jo.id=j.owner_id
     WHERE l.kind='COMPANY'
     ORDER BY l.name,l.id`,
    )
  ).rows;
  res.json(
    brokers.map((broker) => ({
      ...broker,
      personalLaptops: personal.filter((laptop) => laptop.brokerId === broker.id),
      companyLaptops: company.filter((laptop) => laptop.brokerId === broker.id),
    })),
  );
});

assetRoutes.get('/options', async (_req, res) => {
  const members = (
    await pool.query(
      `SELECT o.id,o.name,COALESCE(o.admin_id,o.id) AS "adminId" FROM users o
    WHERE o.role IN ('ADMIN','USER') AND o.account_status='ACTIVE'
    ORDER BY o.name,o.id`,
    )
  ).rows;
  const candidates = (
    await pool.query(
      `SELECT c.id,c.name,o.name AS "ownerName",COALESCE(o.admin_id,o.id) AS "adminId"
    FROM candidates c JOIN users o ON o.id=c.owner_id
    ORDER BY c.name,c.id`,
    )
  ).rows;
  const jobs = (
    await pool.query(
      `SELECT j.id,j.company,j.role,j.status,o.name AS "ownerName",o.role AS "ownerRole",
    COALESCE(p.name,j.profile_name) AS "profileName",COALESCE(o.admin_id,o.id) AS "adminId"
    FROM jobs j JOIN users o ON o.id=j.owner_id LEFT JOIN profiles p ON p.id=j.profile_id
    ORDER BY j.company,j.role,j.id`,
    )
  ).rows;
  res.json({ members, candidates, jobs });
});

assetRoutes.post('/brokers', async (req, res) => {
  // Accept the retired team field from forms opened before this update.
  const data = brokerFields.extend({ adminId: uuid.optional() }).parse(req.body);
  const result = await pool.query(
    'INSERT INTO asset_brokers(name,location) VALUES ($1,$2) RETURNING id',
    [data.name, data.location],
  );
  res.status(201).json(result.rows[0]);
});

assetRoutes.put('/brokers/:brokerId', async (req, res) => {
  const data = brokerFields.parse(req.body);
  res.json(
    await withBroker(
      req,
      async (db, broker) =>
        (
          await db.query('UPDATE asset_brokers SET name=$1,location=$2 WHERE id=$3 RETURNING id', [
            data.name,
            data.location,
            broker.id,
          ])
        ).rows[0],
    ),
  );
});
assetRoutes.delete('/brokers/:brokerId', async (req, res) => {
  await withBroker(req, async (db, broker) => {
    const used = (await db.query('SELECT 1 FROM laptops WHERE broker_id=$1 LIMIT 1', [broker.id]))
      .rowCount;
    if (used) throw new HttpError(409, 'Remove the laptops from this broker before deleting it.');
    // Keep the final address when deletion clears the optional broker link.
    await db.query('UPDATE jobs SET laptop_address=$1 WHERE laptop_broker_id=$2', [
      formatBrokerAddress(broker),
      broker.id,
    ]);
    await db.query('DELETE FROM asset_brokers WHERE id=$1', [broker.id]);
  });
  res.json({ ok: true });
});

assetRoutes.put('/brokers/:brokerId/company-laptops/:id/payments/:payDate', async (req, res) => {
  if (req.actor!.role !== 'SUPER_ADMIN' || req.actor!.accountStatus !== 'ACTIVE')
    throw new HttpError(403, 'Only super admins can confirm laptop payments.');
  const id = uuid.parse(req.params.id);
  const payDate = calendarDate.parse(req.params.payDate);
  await withBroker(req, async (db, broker) => {
    const laptop = (
      await db.query(
        `SELECT to_char(setup_date,'YYYY-MM-DD') AS "setupDate"
         FROM laptops WHERE id=$1 AND broker_id=$2 AND kind='COMPANY' FOR UPDATE`,
        [id, broker.id],
      )
    ).rows[0];
    if (!laptop) throw new HttpError(404, 'Laptop not found.');
    if (!laptopPaymentReminder(laptop.setupDate, payDate)?.dueToday)
      throw new HttpError(400, 'Choose a payment date from this laptop’s monthly schedule.');
    await db.query(
      `UPDATE laptops
       SET payment_date=GREATEST(COALESCE(payment_date,$3::date),$3::date),
           payment_confirmed_by=CASE WHEN payment_date IS NULL OR payment_date < $3::date THEN $4 ELSE payment_confirmed_by END,
           payment_confirmed_at=CASE WHEN payment_date IS NULL OR payment_date < $3::date THEN now() ELSE payment_confirmed_at END
       WHERE id=$1 AND broker_id=$2 AND kind='COMPANY'`,
      [id, broker.id, payDate, req.actor!.id],
    );
  });
  res.json({ ok: true });
});

for (const kind of ['personal', 'company'] as const) {
  const laptopKind = kind === 'personal' ? 'PERSONAL' : 'COMPANY';
  const save = async (req: Request, id?: string) =>
    withBroker(req, async (db, broker) => {
      if (
        id &&
        !(
          await db.query('SELECT id FROM laptops WHERE id=$1 AND broker_id=$2 AND kind=$3', [
            id,
            broker.id,
            laptopKind,
          ])
        ).rowCount
      ) {
        throw new HttpError(404, 'Laptop not found.');
      }
      const data =
        kind === 'personal' ? personalFields.parse(req.body) : companyFields.parse(req.body);
      if ('personalLaptopId' in data && data.personalLaptopId) {
        // Connecting replaces a standalone assignment, including for older open forms.
        data.memberId = null;
        data.candidateId = null;
      }
      if ('memberId' in data && data.memberId) {
        const member = await db.query(
          `SELECT id FROM users WHERE id=$1 AND role IN ('ADMIN','USER')
        AND account_status='ACTIVE' FOR SHARE`,
          [data.memberId],
        );
        if (!member.rowCount) throw new HttpError(400, 'Choose an active member.');
      }
      if ('candidateId' in data && data.candidateId) {
        const candidate = await db.query('SELECT id FROM candidates WHERE id=$1 FOR SHARE', [
          data.candidateId,
        ]);
        if (!candidate.rowCount) throw new HttpError(400, 'Choose an available candidate.');
      }
      if (data.jobId) {
        const job = await db.query('SELECT id FROM jobs WHERE id=$1 FOR SHARE', [data.jobId]);
        if (!job.rowCount) throw new HttpError(400, 'Choose an available job.');
      }
      if (
        'personalLaptopId' in data &&
        data.personalLaptopId &&
        !(
          await db.query(
            "SELECT id FROM laptops WHERE id=$1 AND broker_id=$2 AND kind='PERSONAL' FOR SHARE",
            [data.personalLaptopId, broker.id],
          )
        ).rowCount
      )
        throw new HttpError(400, 'Choose a personal laptop at this broker.');
      if ('personalLaptopId' in data && data.personalLaptopId && id) {
        const cycle = await db.query(
          `WITH RECURSIVE ancestors AS (
             SELECT id,personal_laptop_id FROM laptops
             WHERE id=$1 AND broker_id=$2 AND kind='PERSONAL'
             UNION ALL
             SELECT l.id,l.personal_laptop_id FROM laptops l
             JOIN ancestors a ON l.id=a.personal_laptop_id
             WHERE l.broker_id=$2 AND l.kind='PERSONAL'
           )
           SELECT 1 FROM ancestors WHERE id=$3`,
          [data.personalLaptopId, broker.id, id],
        );
        if (cycle.rowCount) throw new HttpError(400, 'Choose a different personal laptop.');
      }
      const entries = Object.entries(data);
      const columns = entries.map(([key]) =>
        key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      );
      const values = entries.map(([, value]) => value);
      const result = id
        ? await db.query(
            `UPDATE laptops SET ${columns.map((column, i) => `${column}=$${i + 1}`).join(',')}
          WHERE id=$${values.length + 1} AND broker_id=$${values.length + 2} AND kind=$${values.length + 3} RETURNING id`,
            [...values, id, broker.id, laptopKind],
          )
        : await db.query(
            `INSERT INTO laptops (${columns.join(',')},broker_id,kind)
          VALUES (${values.map((_, i) => `$${i + 1}`).join(',')},$${values.length + 1},$${values.length + 2}) RETURNING id`,
            [...values, broker.id, laptopKind],
          );
      return result.rows[0];
    });
  assetRoutes.post(`/brokers/:brokerId/${kind}-laptops`, async (req, res) =>
    res.status(201).json(await save(req)),
  );
  assetRoutes.put(`/brokers/:brokerId/${kind}-laptops/:id`, async (req, res) =>
    res.json(await save(req, uuid.parse(req.params.id))),
  );
  assetRoutes.delete(`/brokers/:brokerId/${kind}-laptops/:id`, async (req, res) => {
    const id = uuid.parse(req.params.id);
    await withBroker(req, async (db, broker) => {
      if (
        kind === 'personal' &&
        (
          await db.query(
            "SELECT id FROM laptops WHERE personal_laptop_id=$1 AND broker_id=$2 AND kind='COMPANY'",
            [id, broker.id],
          )
        ).rowCount
      ) {
        throw new HttpError(
          409,
          'Disconnect the linked laptops before deleting this personal laptop.',
        );
      }
      if (
        kind === 'personal' &&
        (
          await db.query(
            "SELECT id FROM laptops WHERE personal_laptop_id=$1 AND broker_id=$2 AND kind='PERSONAL'",
            [id, broker.id],
          )
        ).rowCount
      ) {
        throw new HttpError(
          409,
          'Disconnect the linked laptops before deleting this personal laptop.',
        );
      }
      const result = await db.query(
        'DELETE FROM laptops WHERE id=$1 AND broker_id=$2 AND kind=$3',
        [id, broker.id, laptopKind],
      );
      if (!result.rowCount) throw new HttpError(404, 'Laptop not found.');
    });
    res.json({ ok: true });
  });
}
