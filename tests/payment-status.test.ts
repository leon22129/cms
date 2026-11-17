import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedPaymentsForDay, nextUnconfirmedPayDate, paymentReminders } from '../shared/pay';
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

test('confirmed payments are shown only on their confirmation day, even when paid early or late', () => {
  const early = decision('2026-11-20', 'CONFIRMED');
  const late = decision('2026-11-06', 'CONFIRMED');
  const yesterday = { ...decision('2026-11-12', 'CONFIRMED'), updatedAt: '2026-11-12T15:00:00Z' };
  const rejected = decision('2026-11-13', 'REJECTED');
  const payments = [early, late, yesterday, rejected];
  assert.deepEqual(confirmedPaymentsForDay(payments, '2026-11-13', 'UTC'), [early, late]);
  assert.deepEqual(confirmedPaymentsForDay(payments, '2026-11-14', 'UTC'), []);
  assert.deepEqual(confirmedPaymentsForDay(payments, '2026-11-20', 'UTC'), []);
  assert.deepEqual(payments, [early, late, yesterday, rejected]);
});

test('confirmation visibility follows local midnight and daylight-saving dates, not UTC or a 24-hour timer', () => {
  const nearMidnight = {
    ...decision('2026-11-13', 'CONFIRMED'),
    updatedAt: '2026-11-14T04:59:00Z',
  };
  assert.deepEqual(confirmedPaymentsForDay([nearMidnight], '2026-11-13', 'America/New_York'), [
    nearMidnight,
  ]);
  assert.deepEqual(confirmedPaymentsForDay([nearMidnight], '2026-11-14', 'America/New_York'), []);
  assert.deepEqual(confirmedPaymentsForDay([nearMidnight], '2026-11-14', 'UTC'), [nearMidnight]);
  const spring = { ...decision('2026-03-08', 'CONFIRMED'), updatedAt: '2026-03-08T05:01:00Z' };
  const fall = { ...decision('2026-11-01', 'CONFIRMED'), updatedAt: '2026-11-01T04:01:00Z' };
  for (const [payment, today, tomorrow] of [
    [spring, '2026-03-08', '2026-03-09'],
    [fall, '2026-11-01', '2026-11-02'],
  ] as const) {
    assert.deepEqual(confirmedPaymentsForDay([payment], today, 'America/New_York'), [payment]);
    assert.deepEqual(confirmedPaymentsForDay([payment], tomorrow, 'America/New_York'), []);
  }
});

test('hiding an old confirmation does not restore the payment or clear unresolved rejections', () => {
  const job = {
    ...weekly,
    payments: [decision('2026-11-20', 'CONFIRMED'), decision('2026-11-06', 'REJECTED')],
  };
  assert.deepEqual(confirmedPaymentsForDay(job.payments, '2026-11-14', 'UTC'), []);
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-14'), '2026-11-27');
  assert.deepEqual(paymentReminders(job, '2026-11-14'), [
    { payDate: '2026-11-06', status: 'REJECTED', label: 'Payment rejected', tone: 'rejected' },
  ]);
  assert.equal(job.payments[0].status, 'CONFIRMED');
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
