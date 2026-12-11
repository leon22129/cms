import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Interview } from '../shared/types';
import { interviewProgress } from '../shared/interview-progress';

const now = Date.parse('2026-11-17T15:00:00Z');
const meeting = (id: string, changes: Partial<Interview> = {}): Interview => ({
  id,
  name: `Meeting ${id}`,
  company: 'Acme',
  role: 'Software Engineer',
  ownerId: 'user-1',
  ownerName: 'User One',
  adminId: 'admin-1',
  adminName: 'Admin One',
  ownerCalendarColor: 2,
  adminCalendarColor: 1,
  handler: 'MEMBER',
  candidateId: null,
  candidateName: null,
  candidatePosition: null,
  step: 'Intro',
  startsAt: '2026-11-16T15:00:00Z',
  scheduledDate: '2026-11-16',
  durationMinutes: 60,
  meetingUrl: 'https://meet.example.com/interview',
  note: 'Discussed the role.',
  status: 'COMPLETED',
  ...changes,
});

test('groups one user/company/role across attendee changes and keeps the last past meeting separate from the next', () => {
  const records = [
    meeting('past', { company: ' ACME  ', role: 'software  engineer' }),
    meeting('future-2', { startsAt: '2026-11-20T16:00:00Z', step: 'Final', status: 'SCHEDULED' }),
    meeting('future-1', {
      startsAt: '2026-11-18T15:00:00Z',
      step: 'Tech',
      status: 'SCHEDULED',
      handler: 'CANDIDATE',
      candidateId: 'candidate-1',
      candidateName: 'Caller',
    }),
  ];
  const [row] = interviewProgress(records, now);
  assert.equal(interviewProgress(records, now).length, 1);
  assert.equal(row.lastMeeting?.id, 'past');
  assert.equal(row.lastMeeting?.note, 'Discussed the role.');
  assert.equal(row.nextMeeting?.id, 'future-1');
  assert.equal(row.nextMeeting?.candidateName, 'Caller');
  assert.equal(row.status, 'UPCOMING');
  assert.equal(row.inProgress, true);
  assert.deepEqual(
    row.meetings.map(({ id }) => id),
    ['future-2', 'future-1', 'past'],
  );
  assert.deepEqual(
    records.map(({ id }) => id),
    ['past', 'future-2', 'future-1'],
  );
  assert.deepEqual(interviewProgress([...records].reverse(), now), [row]);
});

test('different profiles remain separate for the same owner, company and role', () => {
  const rows = interviewProgress(
    [
      meeting('a', { profileId: 'one' }),
      meeting('b', { profileId: 'two' }),
      meeting('c', { profileId: 'one' }),
    ],
    now,
  );
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.meetings.length).sort(), [1, 2]);
});

test('different users and roles remain separate even at the same company', () => {
  const rows = interviewProgress(
    [
      meeting('1'),
      meeting('2', { ownerId: 'user-2', ownerName: 'User Two' }),
      meeting('3', { role: 'Designer' }),
      meeting('4', { company: 'Another Company' }),
    ],
    now,
  );
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map(({ id }) => id)).size, 4);
  assert.ok(rows.every(({ meetings }) => meetings.length === 1));
});

test('records missing a company or role do not merge unrelated interviews', () => {
  const rows = interviewProgress(
    [
      meeting('1', { company: '' }),
      meeting('2', { company: ' ' }),
      meeting('3', { role: '' }),
      meeting('4', { role: '' }),
    ],
    now,
  );
  assert.equal(rows.length, 4);
  assert.ok(rows.every(({ meetings }) => meetings.length === 1));
});

test('the latest failure closes an opportunity, and a scheduled follow-up reopens it', () => {
  const records = [
    meeting('1', { startsAt: '2026-11-13T15:00:00Z' }),
    meeting('2', { status: 'FAILED', step: 'Tech' }),
  ];
  const [failed] = interviewProgress(records, now);
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.inProgress, false);
  assert.equal(failed.lastMeeting?.id, '2');
  const [reopened] = interviewProgress(
    [...records, meeting('3', { startsAt: '2026-11-18T16:00:00Z', status: 'SCHEDULED' })],
    now,
  );
  assert.equal(reopened.status, 'UPCOMING');
  assert.equal(reopened.inProgress, true);
  assert.equal(reopened.lastMeeting?.id, '2');
});

test('cancelled appointments stay in history without replacing the last meeting or becoming the next one', () => {
  const cancelled = meeting('cancelled', { status: 'CANCELLED', startsAt: '2026-11-19T15:00:00Z' });
  const [row] = interviewProgress([meeting('completed'), cancelled], now);
  assert.equal(row.status, 'AWAITING_NEXT_STEP');
  assert.equal(row.inProgress, true);
  assert.equal(row.lastMeeting?.id, 'completed');
  assert.equal(row.nextMeeting, null);
  assert.equal(row.meetings.length, 2);
  const [onlyCancelled] = interviewProgress([cancelled], now);
  assert.equal(onlyCancelled.status, 'CANCELLED');
  assert.equal(onlyCancelled.inProgress, false);
  assert.equal(onlyCancelled.lastMeeting, null);
});

test('meeting completion does not imply a hire, and overdue scheduled meetings need an update', () => {
  const [final] = interviewProgress([meeting('final', { step: 'Final' })], now);
  assert.equal(final.status, 'AWAITING_NEXT_STEP');
  assert.equal(final.inProgress, true);
  const [overdue] = interviewProgress([meeting('overdue', { status: 'SCHEDULED' })], now);
  assert.equal(overdue.status, 'AWAITING_UPDATE');
  assert.equal(overdue.inProgress, true);
});

test('ongoing meetings become the last meeting only after their full duration has elapsed', () => {
  const event = meeting('current', { startsAt: '2026-11-17T14:30:00Z', status: 'SCHEDULED' });
  const [ongoing] = interviewProgress([event], now);
  assert.equal(ongoing.status, 'IN_MEETING');
  assert.equal(ongoing.nextMeeting?.id, 'current');
  assert.equal(ongoing.lastMeeting, null);
  const [finished] = interviewProgress([event], now + 30 * 60_000);
  assert.equal(finished.status, 'AWAITING_UPDATE');
  assert.equal(finished.lastMeeting?.id, 'current');
  assert.equal(finished.nextMeeting, null);
});

test('orders upcoming meetings by soonest start, then other opportunities by recent activity', () => {
  const rows = interviewProgress(
    [
      meeting('recent', { company: 'Recent' }),
      meeting('later', { company: 'Later', status: 'SCHEDULED', startsAt: '2026-11-20T15:00:00Z' }),
      meeting('old', { company: 'Old', startsAt: '2026-10-01T15:00:00Z' }),
      meeting('soon', { company: 'Soon', status: 'SCHEDULED', startsAt: '2026-11-18T15:00:00Z' }),
    ],
    now,
  );
  assert.deepEqual(
    rows.map(({ company }) => company),
    ['Soon', 'Later', 'Recent', 'Old'],
  );
  assert.deepEqual(interviewProgress([], now), []);
});
