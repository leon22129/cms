import { Router, type Request } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { AssetBroker, CompanyLaptop, PersonalLaptop } from '../shared/assets';
import { pool } from './db';
import { HttpError } from './data';

export const assetRoutes = Router();
assetRoutes.use((req, _res, next) => {
  if (!['ADMIN', 'SUPER_ADMIN'].includes(req.actor!.role)) {
    throw new HttpError(403, 'Only admins and super admins can manage assets.');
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
  // Accept the retired field from forms that were already open before the update.
  serialNumber: text(160).optional(),
});
const personalFields = laptopFields
  .extend({
    memberId: uuid.nullable(),
    candidateId: uuid.nullable(),
    jobId: uuid.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => !value.memberId || !value.candidateId,
    'Assign a member or a candidate, not both.',
  );
const companyFields = laptopFields
  .extend({ jobId: uuid, personalLaptopId: uuid.nullable() })
  .strict();
const adminScope = (req: Request) => (req.actor!.role === 'SUPER_ADMIN' ? null : req.actor!.id);

// Serialize changes within a broker, and validate references in the same transaction.
async function withBroker<T>(
  req: Request,
  action: (db: PoolClient, broker: { id: string; admin_id: string }) => Promise<T>,
) {
  const id = uuid.parse(req.params.brokerId);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const broker = (
      await db.query(
        'SELECT id,admin_id FROM asset_brokers WHERE id=$1 AND ($2::uuid IS NULL OR admin_id=$2) FOR UPDATE',
        [id, adminScope(req)],
      )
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

assetRoutes.get('/', async (req, res) => {
  const values = [adminScope(req)];
  const brokers = (
    await pool.query<Omit<AssetBroker, 'personalLaptops' | 'companyLaptops'>>(
      `SELECT b.id,b.admin_id AS "adminId",a.name AS "adminName",b.name,b.location
     FROM asset_brokers b JOIN users a ON a.id=b.admin_id
     WHERE ($1::uuid IS NULL OR b.admin_id=$1) ORDER BY b.name,b.id`,
      values,
    )
  ).rows;
  const personal = (
    await pool.query<PersonalLaptop>(
      `SELECT p.id,p.broker_id AS "brokerId",p.name,
      p.member_id AS "memberId",m.name AS "memberName",m.avatar AS "memberAvatar",
      p.candidate_id AS "candidateId",c.name AS "candidateName",c.photo AS "candidatePhoto",
      p.job_id AS "jobId",COALESCE(j.company,CASE WHEN p.job_id IS NOT NULL THEN 'Job unavailable' END) AS "jobCompany",
      j.role AS "jobRole",j.photo AS "jobPhoto",jo.name AS "jobOwnerName",jo.role AS "jobOwnerRole"
     FROM personal_laptops p JOIN asset_brokers b ON b.id=p.broker_id
     LEFT JOIN users m ON m.id=p.member_id AND ($1::uuid IS NULL OR COALESCE(m.admin_id,m.id)=b.admin_id)
     LEFT JOIN candidates c ON c.id=p.candidate_id AND ($1::uuid IS NULL OR EXISTS(
       SELECT 1 FROM users o WHERE o.id=c.owner_id AND COALESCE(o.admin_id,o.id)=b.admin_id))
     LEFT JOIN jobs j ON j.id=p.job_id AND ($1::uuid IS NULL OR EXISTS(
       SELECT 1 FROM users o WHERE o.id=j.owner_id AND COALESCE(o.admin_id,o.id)=b.admin_id))
     LEFT JOIN users jo ON jo.id=j.owner_id
     WHERE ($1::uuid IS NULL OR b.admin_id=$1) ORDER BY p.name,p.id`,
      values,
    )
  ).rows;
  const company = (
    await pool.query<CompanyLaptop>(
      `SELECT l.id,l.broker_id AS "brokerId",l.name,
      l.job_id AS "jobId",COALESCE(j.company,'Job unavailable') AS company,COALESCE(j.role,'') AS role,j.photo AS "jobPhoto",
      jo.name AS "jobOwnerName",jo.role AS "jobOwnerRole",
      l.personal_laptop_id AS "personalLaptopId"
     FROM company_laptops l JOIN asset_brokers b ON b.id=l.broker_id
     LEFT JOIN jobs j ON j.id=l.job_id AND ($1::uuid IS NULL OR EXISTS(
       SELECT 1 FROM users o WHERE o.id=j.owner_id AND COALESCE(o.admin_id,o.id)=b.admin_id))
     LEFT JOIN users jo ON jo.id=j.owner_id
     WHERE ($1::uuid IS NULL OR b.admin_id=$1) ORDER BY l.name,l.id`,
      values,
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

assetRoutes.get('/options', async (req, res) => {
  const values = [adminScope(req)];
  const admins = (
    await pool.query(
      `SELECT id,name FROM users WHERE role='ADMIN' AND account_status='ACTIVE'
    AND ($1::uuid IS NULL OR id=$1) ORDER BY name,id`,
      values,
    )
  ).rows;
  const members = (
    await pool.query(
      `SELECT o.id,o.name,COALESCE(o.admin_id,o.id) AS "adminId" FROM users o
    WHERE o.role IN ('ADMIN','USER') AND o.account_status='ACTIVE'
    AND ($1::uuid IS NULL OR COALESCE(o.admin_id,o.id)=$1) ORDER BY o.name,o.id`,
      values,
    )
  ).rows;
  const candidates = (
    await pool.query(
      `SELECT c.id,c.name,o.name AS "ownerName",COALESCE(o.admin_id,o.id) AS "adminId"
    FROM candidates c JOIN users o ON o.id=c.owner_id
    WHERE ($1::uuid IS NULL OR COALESCE(o.admin_id,o.id)=$1) ORDER BY c.name,c.id`,
      values,
    )
  ).rows;
  const jobs = (
    await pool.query(
      `SELECT j.id,j.company,j.role,j.status,o.name AS "ownerName",o.role AS "ownerRole",
    COALESCE(p.name,j.profile_name) AS "profileName",COALESCE(o.admin_id,o.id) AS "adminId"
    FROM jobs j JOIN users o ON o.id=j.owner_id LEFT JOIN profiles p ON p.id=j.profile_id
    WHERE ($1::uuid IS NULL OR COALESCE(o.admin_id,o.id)=$1) ORDER BY j.company,j.role,j.id`,
      values,
    )
  ).rows;
  res.json({ admins, members, candidates, jobs });
});

assetRoutes.post('/brokers', async (req, res) => {
  const data = brokerFields.extend({ adminId: uuid }).parse(req.body);
  if (req.actor!.role === 'ADMIN' && data.adminId !== req.actor!.id)
    throw new HttpError(403, 'Choose your own team.');
  const result = await pool.query(
    `INSERT INTO asset_brokers(name,location,admin_id)
    SELECT $1,$2,id FROM users WHERE id=$3 AND role='ADMIN' AND account_status='ACTIVE' RETURNING id`,
    [data.name, data.location, data.adminId],
  );
  if (!result.rowCount) throw new HttpError(400, 'Choose an active admin team.');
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
    const used = (
      await db.query(
        `SELECT 1 FROM personal_laptops WHERE broker_id=$1
      UNION ALL SELECT 1 FROM company_laptops WHERE broker_id=$1 LIMIT 1`,
        [broker.id],
      )
    ).rowCount;
    if (used) throw new HttpError(409, 'Remove the laptops from this broker before deleting it.');
    await db.query('DELETE FROM asset_brokers WHERE id=$1', [broker.id]);
  });
  res.json({ ok: true });
});

for (const kind of ['personal', 'company'] as const) {
  const table = kind === 'personal' ? 'personal_laptops' : 'company_laptops';
  const save = async (req: Request, id?: string) =>
    withBroker(req, async (db, broker) => {
      if (
        id &&
        !(await db.query(`SELECT id FROM ${table} WHERE id=$1 AND broker_id=$2`, [id, broker.id]))
          .rowCount
      ) {
        throw new HttpError(404, 'Laptop not found.');
      }
      const data =
        kind === 'personal' ? personalFields.parse(req.body) : companyFields.parse(req.body);
      if ('memberId' in data && data.memberId) {
        const member = await db.query(
          `SELECT id FROM users WHERE id=$1 AND role IN ('ADMIN','USER')
        AND account_status='ACTIVE' AND COALESCE(admin_id,id)=$2 FOR SHARE`,
          [data.memberId, broker.admin_id],
        );
        if (!member.rowCount) throw new HttpError(400, "Choose a member from the broker's team.");
      }
      if ('candidateId' in data && data.candidateId) {
        const candidate = await db.query(
          `SELECT c.id FROM candidates c JOIN users o ON o.id=c.owner_id
        WHERE c.id=$1 AND COALESCE(o.admin_id,o.id)=$2 FOR SHARE OF c,o`,
          [data.candidateId, broker.admin_id],
        );
        if (!candidate.rowCount)
          throw new HttpError(400, "Choose a candidate from the broker's team.");
      }
      if (data.jobId) {
        const job = await db.query(
          `SELECT j.id FROM jobs j JOIN users o ON o.id=j.owner_id
        WHERE j.id=$1 AND COALESCE(o.admin_id,o.id)=$2 FOR SHARE OF j,o`,
          [data.jobId, broker.admin_id],
        );
        if (!job.rowCount) throw new HttpError(400, "Choose a job from the broker's team.");
      }
      if (
        'personalLaptopId' in data &&
        data.personalLaptopId &&
        !(
          await db.query('SELECT id FROM personal_laptops WHERE id=$1 AND broker_id=$2 FOR SHARE', [
            data.personalLaptopId,
            broker.id,
          ])
        ).rowCount
      )
        throw new HttpError(400, 'Choose a personal laptop at this broker.');
      const entries = Object.entries(data);
      const columns = entries.map(([key]) =>
        key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      );
      const values = entries.map(([, value]) => value);
      const result = id
        ? await db.query(
            `UPDATE ${table} SET ${columns.map((column, i) => `${column}=$${i + 1}`).join(',')}
          WHERE id=$${values.length + 1} AND broker_id=$${values.length + 2} RETURNING id`,
            [...values, id, broker.id],
          )
        : await db.query(
            `INSERT INTO ${table} (${columns.join(',')},broker_id)
          VALUES (${values.map((_, i) => `$${i + 1}`).join(',')},$${values.length + 1}) RETURNING id`,
            [...values, broker.id],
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
            'SELECT id FROM company_laptops WHERE personal_laptop_id=$1 AND broker_id=$2',
            [id, broker.id],
          )
        ).rowCount
      ) {
        throw new HttpError(
          409,
          'Disconnect the company laptops before deleting this personal laptop.',
        );
      }
      const result = await db.query(`DELETE FROM ${table} WHERE id=$1 AND broker_id=$2`, [
        id,
        broker.id,
      ]);
      if (!result.rowCount) throw new HttpError(404, 'Laptop not found.');
    });
    res.json({ ok: true });
  });
}
