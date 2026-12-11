import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calendarReport,
  calendarReportRange,
  type CalendarReportStageCounts,
} from '../shared/calendar-report';
import { overlaps } from '../shared/calendar';
import type { Interview } from '../shared/types';

const expectedStages = (
  values: Partial<CalendarReportStageCounts> = {},
): CalendarReportStageCounts => ({
  total: 0,
  phoneCall: 0,
  intro: 0,
  tech: 0,
  final: 0,
  other: 0,
  ...values,
});

const interview = (id: string, changes: Partial<Interview> = {}): Interview => ({
  id,
  name: 'Interview',
  candidateId: 'shared-candidate',
  candidateName: 'Candidate',
  candidatePosition: 'Engineer',
  handler: 'CANDIDATE',
  company: 'Company',
  role: 'Engineer',
  ownerId: 'user-1',
  ownerName: 'User One',
  adminId: 'admin-1',
  adminName: 'Admin One',
  ownerCalendarColor: 3,
  adminCalendarColor: 2,
  step: 'Phone call',
  startsAt: '2026-11-17T15:00:00Z',
  scheduledDate: '2026-11-17',
  durationMinutes: 60,
  meetingUrl: '',
  note: '',
  status: 'SCHEDULED',
  ...changes,
});

test('report ranges include both full dates and support periods beyond the calendar view', () => {
  const range = calendarReportRange('2026-10-31', '2026-12-01', 'UTC');
  assert.deepEqual(range, {
    from: '2026-10-31T00:00:00.000Z',
    to: '2026-12-02T00:00:00.000Z',
  });
  const records = [
    interview('ends-at-start', { startsAt: '2026-10-30T23:00:00Z' }),
    interview('overnight', { startsAt: '2026-10-30T23:30:00Z' }),
    interview('first-day', { startsAt: '2026-10-31T00:00:00Z' }),
    interview('last-day', { startsAt: '2026-12-01T23:59:00Z' }),
    interview('after-end', { startsAt: '2026-12-02T00:00:00Z' }),
  ];
  const included = records.filter((event) => overlaps(event, range.from!, range.to!));
  assert.deepEqual(
    included.map(({ id }) => id),
    ['overnight', 'first-day', 'last-day'],
  );
  assert.equal(calendarReport(included).totals.total, 3);
});

test('single-day reports use local date boundaries across daylight-saving transitions', () => {
  assert.deepEqual(calendarReportRange('2026-03-08', '2026-03-08', 'America/New_York'), {
    from: '2026-03-08T05:00:00.000Z',
    to: '2026-03-09T04:00:00.000Z',
  });
  assert.deepEqual(calendarReportRange('2026-11-01', '2026-11-01', 'America/New_York'), {
    from: '2026-11-01T04:00:00.000Z',
    to: '2026-11-02T05:00:00.000Z',
  });
  assert.deepEqual(calendarReportRange('2026-12-31', '2027-01-01', 'Asia/Kolkata'), {
    from: '2026-12-30T18:30:00.000Z',
    to: '2027-01-01T18:30:00.000Z',
  });
});

test('incomplete, invalid, and reversed report dates never produce query boundaries', () => {
  for (const [start, end] of [
    ['', '2026-11-22'],
    ['2026-11-16', ''],
    ['2026-02-30', '2026-11-22'],
    ['2026-11-16', '2026-11-15'],
  ]) {
    const range = calendarReportRange(start, end, 'UTC');
    assert.ok(range.error);
    assert.equal(range.from, undefined);
    assert.equal(range.to, undefined);
  }
});

test('reports each interview under its scheduler and admin, with independent handler and stage totals', () => {
  const records = [
    interview('1'),
    interview('2', { handler: 'MEMBER', candidateId: null, step: 'Intro', status: 'COMPLETED' }),
    interview('3', { ownerId: 'user-2', ownerName: 'User Two', step: 'Tech', status: 'FAILED' }),
    interview('4', {
      ownerId: 'user-2',
      ownerName: 'User Two',
      step: 'Final',
      status: 'CANCELLED',
    }),
    interview('5', {
      ownerId: 'user-3',
      ownerName: 'User Three',
      adminId: 'admin-2',
      adminName: 'Admin Two',
      handler: 'MEMBER',
      candidateId: null,
      step: 'Portfolio review',
    }),
  ];
  const report = calendarReport(records);
  assert.deepEqual(report.totals, {
    total: 5,
    byCaller: expectedStages({ total: 3, phoneCall: 1, tech: 1, final: 1 }),
    byUser: expectedStages({ total: 2, intro: 1, other: 1 }),
  });
  assert.deepEqual(
    report.byAdmin.map(({ id, counts }) => [id, counts.total]),
    [
      ['admin-1', 4],
      ['admin-2', 1],
    ],
  );
  const users = report.byAdmin.flatMap((admin) => admin.users);
  assert.deepEqual(users.find(({ id }) => id === 'user-2')?.counts, {
    total: 2,
    byCaller: expectedStages({ total: 2, tech: 1, final: 1 }),
    byUser: expectedStages(),
  });
  assert.deepEqual(
    report.byAdmin.map(({ id, users }) => [id, users.map((user) => user.id)]),
    [
      ['admin-1', ['user-1', 'user-2']],
      ['admin-2', ['user-3']],
    ],
  );
  // Each column reconciles at both grouping levels, including failed and cancelled interviews.
  for (const [groups, totals] of [
    [report.byAdmin, report.totals],
    [users, report.totals],
    ...report.byAdmin.map((admin) => [admin.users, admin.counts] as const),
  ] as const) {
    assert.equal(
      groups.reduce((sum, group) => sum + group.counts.total, 0),
      totals.total,
    );
    for (const handler of ['byCaller', 'byUser'] as const) {
      for (const key of Object.keys(totals[handler]) as (keyof CalendarReportStageCounts)[]) {
        assert.equal(
          groups.reduce((sum, group) => sum + group.counts[handler][key], 0),
          totals[handler][key],
        );
      }
    }
    for (const { counts } of groups) {
      assert.equal(counts.total, counts.byCaller.total + counts.byUser.total);
      for (const handler of ['byCaller', 'byUser'] as const) {
        const { total, ...stages } = counts[handler];
        assert.equal(
          total,
          Object.values(stages).reduce((sum, count) => sum + count, 0),
        );
      }
    }
  }
});

test('phone call counts require the exact step and stay separate for callers and users', () => {
  const member = { handler: 'MEMBER' as const, candidateId: null };
  const records = [
    interview('1'),
    interview('2', { ...member, step: ' PHONE  CALL ' }),
    interview('3', { ...member, ownerId: 'user-2' }),
    interview('4', { step: 'Intro', name: 'Phone call' }),
    interview('5', { step: 'Tech', note: 'Phone call' }),
    interview('6', { step: 'Phone call follow-up' }),
    interview('7', { step: 'Phonecall' }),
    interview('8', { ...member, step: 'Intro phone call' }),
    interview('9', { ...member, step: 'Final' }),
    interview('10', { ...member, step: 'Intro' }),
    interview('11', { ...member, step: 'Tech' }),
    interview('12', { step: 'Final' }),
  ];
  const report = calendarReport(records);
  assert.deepEqual(report.totals, {
    total: 12,
    byCaller: expectedStages({ total: 6, phoneCall: 1, intro: 1, tech: 1, final: 1, other: 2 }),
    byUser: expectedStages({ total: 6, phoneCall: 2, intro: 1, tech: 1, final: 1, other: 1 }),
  });
  const users = report.byAdmin.flatMap((admin) => admin.users);
  assert.equal(users.find(({ id }) => id === 'user-1')?.counts.byUser.phoneCall, 1);
  assert.equal(users.find(({ id }) => id === 'user-2')?.counts.byUser.phoneCall, 1);
  for (const handler of ['CANDIDATE', 'MEMBER'] as const) {
    const filtered = calendarReport(records.filter((record) => record.handler === handler));
    const included = handler === 'CANDIDATE' ? 'byCaller' : 'byUser';
    const excluded = handler === 'CANDIDATE' ? 'byUser' : 'byCaller';
    assert.equal(filtered.totals.total, 6);
    assert.deepEqual(filtered.totals[included], report.totals[included]);
    assert.deepEqual(filtered.totals[excluded], expectedStages());
  }
});

test('accounts with identical names stay separate and keep a stable order', () => {
  const records = [interview('2', { ownerId: 'user-2', adminId: 'admin-2' }), interview('1')];
  const report = calendarReport(records);
  assert.deepEqual(
    report.byAdmin.map(({ id }) => id),
    ['admin-1', 'admin-2'],
  );
  assert.deepEqual(
    report.byAdmin.flatMap((admin) => admin.users.map(({ id }) => id)),
    ['user-1', 'user-2'],
  );
  assert.deepEqual(calendarReport([...records].reverse()), report);
});

test('standard step names tolerate casing and spacing, while custom steps remain accounted for', () => {
  const report = calendarReport(
    [
      '  PHONE   CALL ',
      'intro',
      'TECH',
      'Final',
      'Technical assessment',
      'Final review',
      'Client',
    ].map((step, index) => interview(String(index), { step })),
  );
  assert.deepEqual(report.totals, {
    total: 7,
    byCaller: expectedStages({ total: 7, phoneCall: 1, intro: 1, tech: 1, final: 1, other: 3 }),
    byUser: expectedStages(),
  });
});

test('filtered input does not add other users or admins to the report', () => {
  const records = [
    interview('1'),
    interview('2', { ownerId: 'user-2', adminId: 'admin-2', candidateId: 'other-candidate' }),
  ];
  const report = calendarReport(records.filter(({ ownerId }) => ownerId === 'user-1'));
  assert.equal(report.totals.total, 1);
  assert.deepEqual(
    report.byAdmin.flatMap((admin) => admin.users.map(({ id }) => id)),
    ['user-1'],
  );
  assert.deepEqual(
    report.byAdmin.map(({ id }) => id),
    ['admin-1'],
  );
  assert.deepEqual(
    report.byCandidate.map(({ id, counts }) => [id, counts.total]),
    [['shared-candidate', 1]],
  );
});

test('candidate totals combine schedulers and statuses without counting member interviews', () => {
  const records = [
    interview('1'),
    interview('2', { ownerId: 'user-2', ownerName: 'User Two', status: 'COMPLETED' }),
    interview('3', { ownerId: 'user-2', ownerName: 'User Two', status: 'CANCELLED' }),
    interview('4', { status: 'FAILED' }),
    interview('5', { handler: 'MEMBER', candidateId: null, candidateName: null }),
    // A stale candidate reference must not count a member-attended interview for that candidate.
    interview('6', { handler: 'MEMBER' }),
    interview('7', { candidateId: null, candidateName: null }),
  ];
  const report = calendarReport(records);
  assert.equal(report.totals.total, 7);
  assert.deepEqual(report.byCandidate, [
    {
      id: 'shared-candidate',
      name: 'Candidate',
      position: 'Engineer',
      counts: expectedStages({ total: 4, phoneCall: 4 }),
    },
  ]);
  assert.deepEqual(
    calendarReport(records.filter(({ handler }) => handler === 'MEMBER')).byCandidate,
    [],
  );
});

test('candidates with identical names stay separate and sort consistently by ID', () => {
  const records = [
    interview('1', { candidateId: 'candidate-b' }),
    interview('2', { candidateId: 'candidate-a', candidatePosition: 'Designer' }),
    interview('3', { candidateId: 'candidate-b' }),
  ];
  const report = calendarReport(records);
  assert.deepEqual(report.byCandidate, [
    {
      id: 'candidate-a',
      name: 'Candidate',
      position: 'Designer',
      counts: expectedStages({ total: 1, phoneCall: 1 }),
    },
    {
      id: 'candidate-b',
      name: 'Candidate',
      position: 'Engineer',
      counts: expectedStages({ total: 2, phoneCall: 2 }),
    },
  ]);
  assert.equal(
    report.byCandidate.reduce((sum, candidate) => sum + candidate.counts.total, 0),
    report.totals.byCaller.total,
  );
  assert.deepEqual(calendarReport([...records].reverse()), report);
});

test('candidate stage counts combine shared schedulers and match exact steps', () => {
  const report = calendarReport([
    interview('1', { step: ' PHONE   CALL ' }),
    interview('2', { ownerId: 'user-2', ownerName: 'User Two', step: 'intro', name: 'Phone call' }),
    interview('3', { step: 'TECH', note: 'Phone call' }),
    interview('4', { step: 'Final', status: 'COMPLETED' }),
    interview('5', { step: 'Phone call follow-up' }),
    interview('6', { candidateId: 'candidate-2', step: 'Intro' }),
    interview('7', { handler: 'MEMBER', step: 'Tech' }),
  ]);
  assert.deepEqual(
    report.byCandidate.find(({ id }) => id === 'shared-candidate')?.counts,
    expectedStages({ total: 5, phoneCall: 1, intro: 1, tech: 1, final: 1, other: 1 }),
  );
  assert.deepEqual(
    report.byCandidate.find(({ id }) => id === 'candidate-2')?.counts,
    expectedStages({ total: 1, intro: 1 }),
  );
  for (const key of Object.keys(report.totals.byCaller) as (keyof CalendarReportStageCounts)[]) {
    assert.equal(
      report.byCandidate.reduce((sum, candidate) => sum + candidate.counts[key], 0),
      report.totals.byCaller[key],
    );
  }
});

test('an empty calendar produces zero counts and no groups', () => {
  assert.deepEqual(calendarReport([]), {
    totals: {
      total: 0,
      byCaller: expectedStages(),
      byUser: expectedStages(),
    },
    byAdmin: [],
    byCandidate: [],
  });
});
