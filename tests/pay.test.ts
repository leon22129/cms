import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPayDate, paydayAlert } from '../shared/pay';
import { dateInZone } from '../shared/time';
import { jobSchema } from '../server/validation';

test('semi-monthly includes today and moves to the second pay date', () => {
  const schedule = {
    payFrequency: 'SEMI_MONTHLY' as const,
    payDay1: 15,
    payDay2: 31,
    payAnchor: null,
  };
  assert.equal(nextPayDate(schedule, '2026-11-15'), '2026-11-15');
  assert.equal(nextPayDate(schedule, '2026-11-16'), '2026-11-30');
  assert.equal(nextPayDate(schedule, '2026-12-31'), '2026-12-31');
});
test('monthly handles month end, leap years, and the year boundary', () => {
  const schedule = {
    payFrequency: 'MONTHLY' as const,
    payDay1: 31,
    payDay2: null,
    payAnchor: null,
  };
  assert.equal(nextPayDate(schedule, '2027-02-01'), '2027-02-28');
  assert.equal(nextPayDate(schedule, '2028-02-01'), '2028-02-29');
  assert.equal(nextPayDate({ ...schedule, payDay1: 5 }, '2026-12-06'), '2027-01-05');
});
test('bi-weekly is a 14-day cycle across DST and years', () => {
  const schedule = {
    payFrequency: 'BI_WEEKLY' as const,
    payDay1: null,
    payDay2: null,
    payAnchor: '2026-03-01',
  };
  assert.equal(nextPayDate(schedule, '2026-03-02'), '2026-03-15');
  assert.equal(nextPayDate(schedule, '2026-03-15'), '2026-03-15');
  assert.equal(nextPayDate({ ...schedule, payAnchor: '2026-12-25' }, '2026-12-26'), '2027-01-08');
  assert.equal(nextPayDate(schedule, '2026-02-25'), '2026-03-01');
});
test('weekly follows a seven-day cycle across DST, leap days, and years', () => {
  const schedule = {
    payFrequency: 'WEEKLY' as const,
    payDay1: null,
    payDay2: null,
    payAnchor: '2026-03-06',
  };
  assert.equal(nextPayDate(schedule, '2026-03-05'), '2026-03-06');
  assert.equal(nextPayDate(schedule, '2026-03-06'), '2026-03-06');
  assert.equal(nextPayDate(schedule, '2026-03-07'), '2026-03-13');
  assert.equal(nextPayDate(schedule, '2026-03-13'), '2026-03-13');
  for (const [anchor, from, expected] of [
    ['2026-10-30', '2026-10-31', '2026-11-06'],
    ['2026-12-25', '2026-12-26', '2027-01-01'],
    ['2028-02-25', '2028-02-26', '2028-03-03'],
  ]) {
    assert.equal(nextPayDate({ ...schedule, payAnchor: anchor }, from), expected);
  }
  assert.equal(nextPayDate({ ...schedule, startDate: '2026-03-14' }, '2026-03-01'), '2026-03-20');
  for (const payAnchor of [null, '', '2026-02-30'])
    assert.equal(nextPayDate({ ...schedule, payAnchor }, '2026-03-01'), null);
});
test('payments cannot precede the job start date', () => {
  assert.equal(
    nextPayDate(
      {
        payFrequency: 'MONTHLY',
        payDay1: 5,
        payDay2: null,
        payAnchor: null,
        startDate: '2026-12-10',
      },
      '2026-11-01',
    ),
    '2027-01-05',
  );
});

test('payday alerts include overdue dates and today through day seven with distinct labels', () => {
  const check = (nextPayDate: string | null) =>
    paydayAlert({ status: 'ACTIVE', nextPayDate }, '2026-11-12');
  assert.deepEqual(check('2026-11-12'), { daysUntil: 0, label: 'Payment today', tone: 'today' });
  assert.deepEqual(check('2026-11-13'), {
    daysUntil: 1,
    label: 'Payment tomorrow',
    tone: 'tomorrow',
  });
  assert.deepEqual(check('2026-11-19'), { daysUntil: 7, label: 'Payment in 7 days', tone: 'soon' });
  assert.deepEqual(check('2026-11-11'), {
    daysUntil: -1,
    label: 'Payment overdue by 1 day',
    tone: 'overdue',
  });
  assert.deepEqual(check('2026-10-01'), {
    daysUntil: -42,
    label: 'Payment overdue by 42 days',
    tone: 'overdue',
  });
  for (const date of ['2026-11-20', null, '2026-02-30', 'not-a-date'])
    assert.equal(check(date), null);
  for (const status of ['ON_HOLD', 'ENDED'] as const)
    assert.equal(paydayAlert({ status, nextPayDate: '2026-11-12' }, '2026-11-12'), null);
});

test('payday alerts use each recurring schedule, including start dates and month/year boundaries', () => {
  const schedules = [
    { payFrequency: 'MONTHLY', payDay1: 31, payDay2: null, payAnchor: null },
    { payFrequency: 'SEMI_MONTHLY', payDay1: 15, payDay2: 31, payAnchor: null },
    { payFrequency: 'BI_WEEKLY', payDay1: null, payDay2: null, payAnchor: '2028-02-15' },
    { payFrequency: 'WEEKLY', payDay1: null, payDay2: null, payAnchor: '2028-02-29' },
  ] as const;
  for (const schedule of schedules) {
    const due = nextPayDate(schedule, '2028-02-22');
    assert.equal(due, '2028-02-29');
    assert.equal(paydayAlert({ status: 'ACTIVE', nextPayDate: due }, '2028-02-22')?.daysUntil, 7);
    const futureStart = nextPayDate({ ...schedule, startDate: '2028-03-01' }, '2028-02-22');
    assert.equal(paydayAlert({ status: 'ACTIVE', nextPayDate: futureStart }, '2028-02-22'), null);
  }
  assert.equal(
    paydayAlert({ status: 'ACTIVE', nextPayDate: '2027-01-01' }, '2026-12-25')?.daysUntil,
    7,
  );
});

test('upcoming scheduled dates follow the selected local date and advance after midnight', () => {
  const schedule = {
    payFrequency: 'MONTHLY' as const,
    payDay1: 12,
    payDay2: null,
    payAnchor: null,
  };
  const instant = '2026-11-13T01:00:00Z';
  const localDate = dateInZone(instant, 'America/New_York');
  const utcDate = dateInZone(instant, 'UTC');
  assert.equal(
    paydayAlert({ status: 'ACTIVE', nextPayDate: nextPayDate(schedule, localDate) }, localDate)
      ?.label,
    'Payment today',
  );
  assert.equal(
    paydayAlert({ status: 'ACTIVE', nextPayDate: nextPayDate(schedule, utcDate) }, utcDate),
    null,
  );
  for (const [from, to] of [
    ['2026-03-07', '2026-03-14'],
    ['2026-10-31', '2026-11-07'],
  ])
    assert.equal(paydayAlert({ status: 'ACTIVE', nextPayDate: to }, from)?.daysUntil, 7);
});
test('invalid payroll dates and mixed frequency fields are rejected', () => {
  const base = {
    company: 'Acme',
    role: 'Engineer',
    candidateId: '11111111-1111-4111-8111-111111111111',
    ownerId: '22222222-2222-4222-8222-222222222222',
    status: 'ACTIVE',
    backgroundCheck: 'PENDING',
    laptopStatus: 'NOT_REQUESTED',
    laptopBrokerId: null,
    laptopAddress: '',
    payFrequency: 'SEMI_MONTHLY',
    payDay1: 15,
    payDay2: 31,
    payAnchor: null,
    startDate: '2026-11-12',
    note: '',
  };
  assert.ok(jobSchema.safeParse(base).success);
  assert.ok(!jobSchema.safeParse({ ...base, payDay1: 20, payDay2: 15 }).success);
  assert.ok(
    !jobSchema.safeParse({
      ...base,
      payFrequency: 'BI_WEEKLY',
      payAnchor: '2026-02-30',
      payDay1: null,
      payDay2: null,
    }).success,
  );
  assert.ok(!jobSchema.safeParse({ ...base, payFrequency: 'MONTHLY' }).success);
  assert.ok(!jobSchema.safeParse({ ...base, startDate: '2026-02-30' }).success);
  const weekly = {
    ...base,
    payFrequency: 'WEEKLY',
    payDay1: null,
    payDay2: null,
    payAnchor: '2026-11-13',
    profileName: '  Alex Morgan  ',
    employmentType: 'CONTRACT',
  };
  assert.equal(jobSchema.parse(weekly).profileName, 'Alex Morgan');
  assert.ok(jobSchema.safeParse({ ...weekly, employmentType: 'EMPLOYEE' }).success);
  for (const fields of [
    { payAnchor: null },
    { payAnchor: '2026-02-30' },
    { payDay1: 13 },
    { payDay2: 20 },
    { employmentType: 'FREELANCE' },
    { profileName: 'a'.repeat(161) },
  ])
    assert.ok(!jobSchema.safeParse({ ...weekly, ...fields }).success);
});
