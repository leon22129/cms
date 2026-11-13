import test from 'node:test';
import assert from 'node:assert/strict';
import { nextUnconfirmedPayDate, paymentReminders } from '../shared/pay';
import type { JobPayment } from '../shared/types';

const weekly = {
  payFrequency: 'WEEKLY' as const,
  payDay1: null,
  payDay2: null,
  payAnchor: '2026-11-06',
  startDate: '2026-11-01',
  status: 'ACTIVE' as const,
};
const decision = (payDate: string, status: JobPayment['status']): JobPayment => ({
  payDate,
  status,
  updatedAt: '2026-11-13T15:00:00Z',
  updatedByName: 'Team member',
});

test('confirming one payday advances to the next unpaid occurrence without confirming future weeks', () => {
  const job = { ...weekly, payments: [decision('2026-11-13', 'CONFIRMED')] };
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-13'), '2026-11-20');
  assert.deepEqual(paymentReminders(job, '2026-11-13'), [
    { payDate: '2026-11-20', status: 'PENDING', label: 'Payment in 7 days', tone: 'soon' },
  ]);
  job.payments.push(decision('2026-11-20', 'CONFIRMED'));
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-13'), '2026-11-27');
  assert.deepEqual(paymentReminders(job, '2026-11-13'), []);
});

test('rejected payments persist after midnight, through later cycles and schedule/status changes', () => {
  const job = { ...weekly, payments: [decision('2026-11-13', 'REJECTED')] };
  const rejected = {
    payDate: '2026-11-13',
    status: 'REJECTED',
    label: 'Payment rejected',
    tone: 'rejected',
  };
  assert.deepEqual(paymentReminders(job, '2026-11-13'), [rejected]);
  for (const date of ['2026-11-14', '2026-12-01', '2027-01-01']) {
    const reminders = paymentReminders(job, date);
    assert.deepEqual(reminders[0], rejected);
    assert.equal(reminders[1].status, 'PENDING');
  }
  for (const status of ['ON_HOLD', 'ENDED'] as const)
    assert.deepEqual(paymentReminders({ ...job, status }, '2027-01-01'), [rejected]);
  assert.deepEqual(
    paymentReminders(
      { ...job, payFrequency: 'MONTHLY', payDay1: 31, payAnchor: null },
      '2026-12-01',
    ),
    [rejected],
  );
});

test('confirming a previously rejected payment removes only that failure', () => {
  const job = {
    ...weekly,
    payments: [decision('2026-11-06', 'REJECTED'), decision('2026-11-13', 'CONFIRMED')],
  };
  assert.deepEqual(
    paymentReminders(job, '2026-11-13').map((p) => [p.payDate, p.status]),
    [
      ['2026-11-06', 'REJECTED'],
      ['2026-11-20', 'PENDING'],
    ],
  );
  job.payments[0] = decision('2026-11-06', 'CONFIRMED');
  assert.deepEqual(
    paymentReminders(job, '2026-11-13').map((p) => p.payDate),
    ['2026-11-20'],
  );
});

test('confirmed month-end payments advance correctly across leap days and duplicate clamped days', () => {
  const schedule = {
    payFrequency: 'SEMI_MONTHLY' as const,
    payDay1: 30,
    payDay2: 31,
    payAnchor: null,
    payments: [decision('2028-02-29', 'CONFIRMED')],
  };
  assert.equal(nextUnconfirmedPayDate(schedule, '2028-02-29'), '2028-03-30');
});
