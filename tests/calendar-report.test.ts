import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarReport } from '../shared/calendar-report';
import type { Interview } from '../shared/types';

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
  durationMinutes: 60,
  meetingUrl: '',
  note: '',
  status: 'SCHEDULED',
  ...changes,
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
    byCaller: 3,
    byUser: 2,
    phoneCall: 1,
    intro: 1,
    tech: 1,
    final: 1,
    other: 1,
  });
  assert.deepEqual(
    report.byAdmin.map(({ id, counts }) => [id, counts.total]),
    [
      ['admin-1', 4],
      ['admin-2', 1],
    ],
  );
  assert.deepEqual(report.byUser.find(({ id }) => id === 'user-2')?.counts, {
    total: 2,
    byCaller: 2,
    byUser: 0,
    phoneCall: 0,
    intro: 0,
    tech: 1,
    final: 1,
    other: 0,
  });
  assert.equal(report.byUser.find(({ id }) => id === 'user-3')?.adminName, 'Admin Two');
  // Each column reconciles at both grouping levels, including failed and cancelled interviews.
  for (const groups of [report.byAdmin, report.byUser]) {
    for (const key of Object.keys(report.totals) as (keyof typeof report.totals)[]) {
      assert.equal(
        groups.reduce((sum, group) => sum + group.counts[key], 0),
        report.totals[key],
      );
    }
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
    report.byUser.map(({ id }) => id),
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
    byCaller: 7,
    byUser: 0,
    phoneCall: 1,
    intro: 1,
    tech: 1,
    final: 1,
    other: 3,
  });
});

test('filtered input does not add other users or admins to the report', () => {
  const records = [interview('1'), interview('2', { ownerId: 'user-2', adminId: 'admin-2' })];
  const report = calendarReport(records.filter(({ ownerId }) => ownerId === 'user-1'));
  assert.equal(report.totals.total, 1);
  assert.deepEqual(
    report.byUser.map(({ id }) => id),
    ['user-1'],
  );
  assert.deepEqual(
    report.byAdmin.map(({ id }) => id),
    ['admin-1'],
  );
});

test('an empty calendar produces zero counts and no groups', () => {
  assert.deepEqual(calendarReport([]), {
    totals: {
      total: 0,
      byCaller: 0,
      byUser: 0,
      phoneCall: 0,
      intro: 0,
      tech: 0,
      final: 0,
      other: 0,
    },
    byAdmin: [],
    byUser: [],
  });
});
