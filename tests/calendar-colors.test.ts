import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Interview } from '../shared/types';
import { calendarColorLegend, interviewColorGroup } from '../shared/calendar-colors';
import { interviewAppearance } from '../src/calendar-colors';
import { failedInterviewColor } from '../shared/calendar-colors';

const meeting = (changes: Partial<Interview> = {}): Interview => ({
  id: 'interview-1',
  name: 'Interview',
  handler: 'CANDIDATE',
  company: 'Example Company',
  role: 'Developer',
  candidateId: 'candidate-1',
  candidateName: 'Candidate',
  candidatePosition: 'Developer',
  ownerId: 'user-1',
  ownerName: 'User One',
  adminId: 'admin-1',
  adminName: 'Admin One',
  ownerCalendarColor: 3,
  adminCalendarColor: 2,
  step: 'Screening',
  startsAt: '2026-11-13T15:00:00Z',
  scheduledDate: '2026-11-13',
  durationMinutes: 60,
  meetingUrl: '',
  note: '',
  status: 'SCHEDULED',
  ...changes,
});

test('super admins see one color per admin across all users in that team', () => {
  const first = meeting();
  const teammate = meeting({ ownerId: 'user-2', ownerName: 'User Two', ownerCalendarColor: 4 });
  const otherTeam = meeting({ adminId: 'admin-2', adminName: 'Admin Two', adminCalendarColor: 5 });
  assert.deepEqual(
    interviewColorGroup(first, 'SUPER_ADMIN'),
    interviewColorGroup(teammate, 'SUPER_ADMIN'),
  );
  assert.notDeepEqual(
    interviewColorGroup(first, 'SUPER_ADMIN')?.color,
    interviewColorGroup(otherTeam, 'SUPER_ADMIN')?.color,
  );
  assert.equal(interviewColorGroup(first, 'SUPER_ADMIN')?.id, first.adminId);
});

test('admins see one color per interview owner, even for a shared candidate', () => {
  const first = meeting();
  const teammate = meeting({ ownerId: 'user-2', ownerName: 'User Two', ownerCalendarColor: 4 });
  assert.notDeepEqual(
    interviewColorGroup(first, 'ADMIN')?.color,
    interviewColorGroup(teammate, 'ADMIN')?.color,
  );
  assert.equal(interviewColorGroup(first, 'ADMIN')?.id, first.ownerId);
});

test('renaming, rescheduling, status, and interview step cannot change account colors', () => {
  const first = meeting();
  const changed = meeting({
    name: 'New name',
    ownerName: 'Renamed owner',
    adminName: 'Renamed admin',
    startsAt: '2027-01-05T18:00:00Z',
    status: 'CANCELLED',
    step: 'Final interview',
  });
  for (const role of ['SUPER_ADMIN', 'ADMIN'] as const) {
    assert.deepEqual(
      interviewColorGroup(first, role)?.color,
      interviewColorGroup(changed, role)?.color,
    );
    assert.deepEqual(
      interviewAppearance(first, role).style,
      interviewAppearance(changed, role).style,
    );
    assert.match(interviewAppearance(changed, role).className, /event-cancelled/);
  }
});

test('filtering and adding accounts do not reassign colors; legend deduplicates by account ID', () => {
  const events = [
    meeting(),
    meeting({ id: 'interview-2' }),
    meeting({ id: 'interview-3', ownerId: 'user-2', ownerCalendarColor: 4 }),
    meeting({
      id: 'interview-4',
      adminId: 'admin-2',
      adminCalendarColor: 5,
      ownerId: 'user-3',
      ownerCalendarColor: 6,
    }),
  ];
  assert.equal(calendarColorLegend(events, 'SUPER_ADMIN').length, 2);
  assert.equal(calendarColorLegend(events, 'ADMIN').length, 3);
  assert.deepEqual(
    calendarColorLegend([...events].reverse(), 'ADMIN'),
    calendarColorLegend(events, 'ADMIN'),
  );
  for (const role of ['SUPER_ADMIN', 'ADMIN'] as const) {
    const filtered = calendarColorLegend([events[2]], role)[0];
    assert.deepEqual(
      filtered.color,
      calendarColorLegend(events, role).find((group) => group.id === filtered.id)?.color,
    );
    const added = [
      ...events,
      meeting({
        ownerId: 'new-user',
        ownerCalendarColor: 999,
        adminId: 'new-admin',
        adminCalendarColor: 1000,
      }),
    ];
    assert.deepEqual(
      filtered.color,
      calendarColorLegend(added, role).find((group) => group.id === filtered.id)?.color,
    );
    assert.deepEqual(calendarColorLegend([], role), []);
  }
});

test('regular users retain interview-step colors and no team legend', () => {
  for (const [step, expected] of [
    ['Screening', 'event-green'],
    ['Technical interview', 'event-purple'],
    ['Client interview', 'event-orange'],
  ]) {
    const event = meeting({ step });
    assert.deepEqual(interviewAppearance(event, 'USER'), { className: expected, style: undefined });
    assert.equal(interviewColorGroup(event, 'USER'), null);
  }
  assert.equal(
    interviewAppearance(meeting({ status: 'CANCELLED' }), 'USER').className,
    'event-cancelled',
  );
  assert.deepEqual(calendarColorLegend([meeting()], 'USER'), []);
});

test('failed interviews use a consistent red treatment for every role', () => {
  for (const role of ['USER', 'ADMIN', 'SUPER_ADMIN'] as const) {
    const failed = interviewAppearance(meeting({ status: 'FAILED' }), role);
    assert.match(failed.className, /event-failed/);
    assert.deepEqual(failed.style, {
      '--event-background': failedInterviewColor.background,
      '--event-text': failedInterviewColor.text,
      '--event-accent': failedInterviewColor.accent,
    });
    assert.notDeepEqual(failed.style, interviewAppearance(meeting(), role).style);
  }
});
