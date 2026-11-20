import test from 'node:test';
import assert from 'node:assert/strict';
import {
  comparePaymentReminders,
  confirmedPaymentsForDay,
  nextUnconfirmedPayDate,
  paymentReminders,
  primaryPaymentReminder,
} from '../shared/pay';
import type { JobPayment } from '../shared/types';
import { dateInZone } from '../shared/time';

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

test('the saved tracking start treats earlier weeks as received and carries unpaid dates forward', () => {
  const job = {
    ...weekly,
    payAnchor: '2026-11-09',
    paymentTrackingStartDate: '2026-11-16',
    payments: [decision('2026-11-09', 'REJECTED')],
  };
  assert.deepEqual(
    paymentReminders(job, '2026-11-20').map((p) => p.payDate),
    ['2026-11-16', '2026-11-23'],
  );
  assert.deepEqual(
    paymentReminders(job, '2026-11-30').map((p) => p.payDate),
    ['2026-11-16', '2026-11-23', '2026-11-30'],
  );
  job.payments.push(decision('2026-11-16', 'CONFIRMED'));
  assert.deepEqual(
    paymentReminders(job, '2026-11-30').map((p) => p.payDate),
    ['2026-11-23', '2026-11-30'],
  );
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-01'), '2026-11-23');
  assert.equal(job.paymentTrackingStartDate, '2026-11-16');
});

test('the tracking baseline applies to every schedule without moving the recurrence or job start', () => {
  for (const schedule of [
    { ...weekly, payAnchor: '2026-10-22' },
    { ...weekly, payFrequency: 'BI_WEEKLY' as const, payAnchor: '2026-10-22' },
    { ...weekly, payFrequency: 'MONTHLY' as const, payDay1: 19, payAnchor: null },
    { ...weekly, payFrequency: 'SEMI_MONTHLY' as const, payDay1: 5, payDay2: 19, payAnchor: null },
  ]) {
    const job = {
      ...schedule,
      startDate: '2026-10-01',
      paymentTrackingStartDate: '2026-11-16',
      payments: [],
    };
    const reminders = paymentReminders(job, '2026-11-20');
    assert.equal(reminders[0].payDate, '2026-11-19');
    assert.ok(reminders.every((p) => p.payDate >= '2026-11-16'));
    assert.ok(
      paymentReminders({ ...job, startDate: '2026-11-20' }, '2026-11-20').every(
        (p) => p.payDate > '2026-11-20',
      ),
    );
  }
});

test('settled history stays out of the confirmation display even when reviewed today', () => {
  const payments = [
    { ...decision('2026-11-13', 'CONFIRMED'), updatedAt: '2026-11-20T15:00:00Z' },
    { ...decision('2026-11-19', 'CONFIRMED'), updatedAt: '2026-11-20T15:00:00Z' },
  ];
  assert.deepEqual(
    confirmedPaymentsForDay(payments, '2026-11-20', 'America/New_York', '2026-11-16'),
    [payments[1]],
  );
});

test('recent unconfirmed dates stay ahead of a large historical backlog without removing it', () => {
  const job = { ...weekly, startDate: '2023-01-01', payAnchor: '2023-01-05', payments: [] };
  const reminders = paymentReminders(job, '2026-11-20');
  assert.ok(reminders.length > 199);
  const ordered = [...reminders].sort((a, b) => comparePaymentReminders(a, b, '2026-11-20'));
  assert.equal(ordered[0].payDate, '2026-11-19');
  assert.equal(ordered[0].label, 'Payment overdue by 1 day');
  assert.equal(ordered[1].payDate, '2026-11-26');
  assert.equal(ordered.at(-1)?.payDate, '2023-01-05');
  assert.equal(ordered.length, reminders.length);
  assert.equal(reminders[0].payDate, '2023-01-05');
});

test('failures stay first and job summaries show a due payment even when the next payday is closer', () => {
  const job = { ...weekly, payments: [decision('2026-11-06', 'REJECTED')] };
  const reminders = paymentReminders(job, '2026-11-19');
  assert.equal(primaryPaymentReminder(reminders, '2026-11-19')?.status, 'REJECTED');
  const pending = reminders.filter((payment) => payment.status === 'PENDING');
  assert.equal(primaryPaymentReminder(pending, '2026-11-19')?.payDate, '2026-11-13');
  const ordered = [...reminders].sort((a, b) => comparePaymentReminders(a, b, '2026-11-19'));
  assert.deepEqual(
    ordered.map((payment) => payment.payDate),
    ['2026-11-06', '2026-11-20', '2026-11-13'],
  );
  assert.equal(primaryPaymentReminder([], '2026-11-19'), undefined);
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
    {
      payDate: '2026-11-13',
      status: 'PENDING',
      label: 'Payment overdue by 1 day',
      tone: 'overdue',
    },
  ]);
  assert.equal(job.payments[0].status, 'CONFIRMED');
});

test('confirming one payday advances to the next unpaid occurrence without confirming future weeks', () => {
  const job = {
    ...weekly,
    payments: [decision('2026-11-06', 'CONFIRMED'), decision('2026-11-13', 'CONFIRMED')],
  };
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-13'), '2026-11-20');
  assert.deepEqual(paymentReminders(job, '2026-11-13'), [
    { payDate: '2026-11-20', status: 'PENDING', label: 'Payment in 7 days', tone: 'soon' },
  ]);
  job.payments.push(decision('2026-11-20', 'CONFIRMED'));
  assert.equal(nextUnconfirmedPayDate(job, '2026-11-13'), '2026-11-27');
  assert.deepEqual(paymentReminders(job, '2026-11-13'), []);
});

test('rejected payments persist after midnight, through later cycles and schedule/status changes', () => {
  const job = {
    ...weekly,
    payments: [decision('2026-11-06', 'CONFIRMED'), decision('2026-11-13', 'REJECTED')],
  };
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
    [
      rejected,
      {
        payDate: '2026-11-30',
        status: 'PENDING',
        label: 'Payment overdue by 1 day',
        tone: 'overdue',
      },
    ],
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

test('an unconfirmed payday stays visible after midnight for every pay frequency', () => {
  const schedules = [
    { ...weekly, payAnchor: '2026-11-19' },
    { ...weekly, payFrequency: 'BI_WEEKLY' as const, payAnchor: '2026-11-19' },
    { ...weekly, payFrequency: 'MONTHLY' as const, payDay1: 19, payAnchor: null },
    { ...weekly, payFrequency: 'SEMI_MONTHLY' as const, payDay1: 19, payDay2: 30, payAnchor: null },
  ];
  for (const schedule of schedules) {
    const job = { ...schedule, payments: [] };
    assert.deepEqual(paymentReminders(job, '2026-11-19')[0], {
      payDate: '2026-11-19',
      status: 'PENDING',
      label: 'Payment today',
      tone: 'today',
    });
    assert.deepEqual(paymentReminders(job, '2026-11-20')[0], {
      payDate: '2026-11-19',
      status: 'PENDING',
      label: 'Payment overdue by 1 day',
      tone: 'overdue',
    });
  }
});

test('all missed paydays persist across later cycles and reloads alongside the upcoming payday', () => {
  const job = { ...weekly, payments: [] as JobPayment[] };
  const reminders = paymentReminders(job, '2026-11-28');
  assert.deepEqual(
    reminders.map(({ payDate, tone }) => [payDate, tone]),
    [
      ['2026-11-06', 'overdue'],
      ['2026-11-13', 'overdue'],
      ['2026-11-20', 'overdue'],
      ['2026-11-27', 'overdue'],
      ['2026-12-04', 'soon'],
    ],
  );
  assert.deepEqual(paymentReminders(JSON.parse(JSON.stringify(job)), '2026-11-28'), reminders);
  assert.deepEqual(job.payments, []);
  assert.equal(paymentReminders(job, '2027-01-01')[0].payDate, '2026-11-06');
});

test('confirming a late payment clears only that payday and rejecting it never duplicates it', () => {
  const job = {
    ...weekly,
    payments: [decision('2026-11-13', 'CONFIRMED')],
  };
  const dates = () => paymentReminders(job, '2026-11-21').map(({ payDate }) => payDate);
  assert.deepEqual(dates(), ['2026-11-06', '2026-11-20', '2026-11-27']);
  job.payments.push(decision('2026-11-06', 'REJECTED'));
  assert.deepEqual(dates(), ['2026-11-06', '2026-11-20', '2026-11-27']);
  assert.equal(paymentReminders(job, '2026-11-21')[0].status, 'REJECTED');
  job.payments[1] = decision('2026-11-06', 'CONFIRMED');
  assert.deepEqual(dates(), ['2026-11-20', '2026-11-27']);
  // Its confirmation is no longer displayed, but the overdue reminder must stay cleared.
  assert.deepEqual(confirmedPaymentsForDay(job.payments, '2026-11-21', 'UTC'), []);
});

test('overdue reminders respect job starts, reference dates, and clamped month-end dates', () => {
  assert.deepEqual(
    paymentReminders({ ...weekly, startDate: '2026-11-14', payments: [] }, '2026-11-28').map(
      ({ payDate }) => payDate,
    ),
    ['2026-11-20', '2026-11-27', '2026-12-04'],
  );
  assert.deepEqual(
    paymentReminders({ ...weekly, startDate: '2026-12-01', payments: [] }, '2026-11-20'),
    [],
  );
  const monthEnd = {
    ...weekly,
    payFrequency: 'SEMI_MONTHLY' as const,
    payDay1: 30,
    payDay2: 31,
    payAnchor: null,
    startDate: '2028-02-01',
    payments: [],
  };
  assert.deepEqual(paymentReminders(monthEnd, '2028-03-01'), [
    {
      payDate: '2028-02-29',
      status: 'PENDING',
      label: 'Payment overdue by 1 day',
      tone: 'overdue',
    },
  ]);
  for (const status of ['ON_HOLD', 'ENDED'] as const)
    assert.deepEqual(paymentReminders({ ...weekly, status, payments: [] }, '2026-11-28'), []);
});

test('overdue reminders follow local midnight and calendar days across daylight saving', () => {
  const job = { ...weekly, startDate: '2026-11-13', payments: [] };
  const beforeMidnight = '2026-11-14T04:59:00Z';
  assert.equal(
    paymentReminders(job, dateInZone(beforeMidnight, 'America/New_York'))[0].tone,
    'today',
  );
  assert.equal(paymentReminders(job, dateInZone(beforeMidnight, 'UTC'))[0].tone, 'overdue');
  assert.equal(
    paymentReminders(job, dateInZone('2026-11-14T05:00:00Z', 'America/New_York'))[0].label,
    'Payment overdue by 1 day',
  );
  for (const [payAnchor, startDate, instant] of [
    ['2026-03-08', '2026-03-01', '2026-03-09T04:00:00Z'],
    ['2026-11-01', '2026-11-01', '2026-11-02T05:00:00Z'],
  ]) {
    assert.equal(
      paymentReminders(
        { ...weekly, payAnchor, startDate, payments: [] },
        dateInZone(instant, 'America/New_York'),
      )[0].label,
      'Payment overdue by 1 day',
    );
  }
});
