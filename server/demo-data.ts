import type { Pool } from 'pg';
import bcrypt from 'bcryptjs';

/** Explicit, optional demo data. Never called during ordinary startup. */
export async function seedDemo(db: Pool, password: string) {
  const hash = await bcrypt.hash(password, 12);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(6800422)');
    if ((await client.query('SELECT 1 FROM users LIMIT 1')).rowCount)
      throw new Error(
        'Demo seeding requires an empty workspace. Existing data will not be changed.',
      );
    const addUser = async (name: string, email: string, role: string, adminId?: string) =>
      (
        await client.query(
          'INSERT INTO users(name,email,password_hash,role,admin_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [name, email, hash, role, adminId || null],
        )
      ).rows[0].id as string;
    const root = await addUser('Alex Morgan', 'superadmin@workspace.local', 'SUPER_ADMIN');
    const adminA = await addUser('Maya Chen', 'maya@workspace.local', 'ADMIN');
    const adminB = await addUser('Oliver Reed', 'oliver@workspace.local', 'ADMIN');
    const userA = await addUser('Nora Williams', 'nora@workspace.local', 'USER', adminA);
    const userA2 = await addUser('Eli Bennett', 'eli@workspace.local', 'USER', adminA);
    const userB = await addUser('Sofia Patel', 'sofia@workspace.local', 'USER', adminB);
    const userB2 = await addUser('James Wilson', 'james@workspace.local', 'USER', adminB);
    const profiles = [
      [
        'Jordan Lee',
        'Austin, United States',
        'Senior frontend engineer',
        ['React', 'TypeScript', 'Next.js'],
        'SENIOR_VERIFIED',
        'IN_INTERVIEW',
        userA,
      ],
      [
        'Amelia Brooks',
        'London, United Kingdom',
        'Product designer',
        ['Figma', 'Design systems', 'Research'],
        'VERIFIED',
        'AVAILABLE',
        userA2,
      ],
      [
        'Lucas Oliveira',
        'São Paulo, Brazil',
        'Full stack developer',
        ['Node.js', 'React', 'PostgreSQL'],
        'VERIFIED',
        'HIRED',
        userA,
      ],
      [
        'Priya Sharma',
        'Bengaluru, India',
        'Backend engineer',
        ['Python', 'Django', 'AWS'],
        'TESTING',
        'AVAILABLE',
        userB,
      ],
      [
        'Ethan Park',
        'Toronto, Canada',
        'DevOps engineer',
        ['Docker', 'Kubernetes', 'Terraform'],
        'SENIOR_VERIFIED',
        'HIRED',
        userB2,
      ],
      [
        'Isabella Rossi',
        'Milan, Italy',
        'Frontend developer',
        ['Vue', 'TypeScript', 'CSS'],
        'VERIFIED',
        'IN_INTERVIEW',
        userA2,
      ],
      [
        'Noah Anderson',
        'Denver, United States',
        'Data engineer',
        ['Python', 'SQL', 'Snowflake'],
        'TESTING',
        'AVAILABLE',
        userA,
      ],
      [
        'Chloe Martin',
        'Paris, France',
        'Mobile developer',
        ['React Native', 'Swift', 'Firebase'],
        'VERIFIED',
        'HIRED',
        userB,
      ],
    ] as const;
    const candidates: string[] = [];
    for (const [index, p] of profiles.entries())
      candidates.push(
        (
          await client.query(
            `INSERT INTO candidates(name,location,position,stacks,status,job_status,owner_id,whatsapp_number,telegram_id,working_hours,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()-($11*interval '1 hour')) RETURNING id`,
            [
              p[0],
              p[1],
              p[2],
              [...p[3]],
              p[4],
              p[5],
              p[6],
              `+1 202 555 01${String(index).padStart(2, '0')}`,
              `@${p[0].toLowerCase().replaceAll(' ', '.')}`,
              '9:00 AM – 5:00 PM, America/New_York',
              index,
            ],
          )
        ).rows[0].id,
      );
    const interviewIds: string[] = [];
    const interviewSpecs = [
      ['Technical conversation', 0, userA, 'Tech', 0, 14],
      ['Design portfolio review', 1, userA2, 'Intro', 0, 16],
      ['Meet the team', 5, userA, 'Final', 1, 11],
      ['Backend screening', 3, userB, 'Phone call', 2, 10],
      ['A new opportunity', 0, userA2, 'Phone call', 3, 13],
      ['Data engineering chat', 6, userA, 'Tech', 5, 15],
    ] as const;
    for (const [name, index, owner, step, offset, hour] of interviewSpecs) {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      date.setHours(hour, 0, 0, 0);
      interviewIds.push(
        (
          await client.query(
            'INSERT INTO interviews(name,candidate_id,owner_id,step,starts_at,duration_minutes,meeting_url,note,company,role) VALUES($1,$2,$3,$4,$5,60,$6,$7,$8,$9) RETURNING id',
            [
              name,
              candidates[index],
              owner,
              step,
              date.toISOString(),
              'https://meet.google.com/',
              'Review the candidate’s background and prepare a few thoughtful questions.',
              'Example Company',
              profiles[index][2],
            ],
          )
        ).rows[0].id,
      );
    }
    const jobIds: string[] = [];
    for (const [company, role, index, owner, frequency, day1, day2, anchor] of [
      ['Northstar', 'Full stack developer', 2, userA, 'SEMI_MONTHLY', 15, 31, null],
      ['Linear Labs', 'DevOps engineer', 4, userB2, 'BI_WEEKLY', null, null, '2026-01-02'],
      ['Bloom Studio', 'Mobile developer', 7, userB, 'MONTHLY', 25, null, null],
    ] as const)
      jobIds.push(
        (
          await client.query(
            `INSERT INTO jobs(company,role,candidate_id,owner_id,background_check,laptop_status,laptop_address,pay_frequency,pay_day_1,pay_day_2,pay_anchor,start_date) VALUES($1,$2,$3,$4,'CLEARED','DELIVERED',$5,$6,$7,$8,$9,CURRENT_DATE-30) RETURNING id`,
            [
              company,
              role,
              candidates[index],
              owner,
              '100 Example Avenue, Suite 4, Austin, TX 78701',
              frequency,
              day1,
              day2,
              anchor,
            ],
          )
        ).rows[0].id,
      );
    await client.query('COMMIT');
    return { root, adminA, adminB, userA, userA2, userB, userB2, candidates, interviewIds, jobIds };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
