import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPayDate } from '../shared/pay';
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
test('invalid payroll dates and mixed frequency fields are rejected', () => {
  const base = {
    company: 'Acme',
    role: 'Engineer',
    candidateId: '11111111-1111-4111-8111-111111111111',
    ownerId: '22222222-2222-4222-8222-222222222222',
    status: 'ACTIVE',
    backgroundCheck: 'PENDING',
    laptopStatus: 'NOT_REQUESTED',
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
});
