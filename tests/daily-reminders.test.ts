import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyReminders } from '../shared/daily-reminders';

test('daily reminders start at 9 AM and 6 PM in the account timezone', () => {
  const zone = 'America/New_York';
  assert.deepEqual(dailyReminders('2026-11-23T13:59:59Z', zone), []);
  assert.deepEqual(dailyReminders('2026-11-23T14:00:00Z', zone), [
    { date: '2026-11-23', period: 'MORNING', scheduledAt: '2026-11-23T14:00:00.000Z' },
  ]);
  assert.equal(dailyReminders('2026-11-23T22:59:59Z', zone).length, 1);
  assert.deepEqual(dailyReminders('2026-11-23T23:00:00Z', zone).at(-1), {
    date: '2026-11-23',
    period: 'EVENING',
    scheduledAt: '2026-11-23T23:00:00.000Z',
  });
  assert.deepEqual(dailyReminders('2026-11-24T05:00:00Z', zone), []);
});
test('daily reminders follow daylight saving and local dates instead of the server clock', () => {
  assert.equal(
    dailyReminders('2026-03-08T13:00:00Z', 'America/New_York')[0].scheduledAt,
    '2026-03-08T13:00:00.000Z',
  );
  assert.equal(
    dailyReminders('2026-11-01T14:00:00Z', 'America/New_York')[0].scheduledAt,
    '2026-11-01T14:00:00.000Z',
  );
  assert.equal(dailyReminders('2026-12-31T23:00:00Z', 'Australia/Sydney')[0].date, '2027-01-01');
  assert.deepEqual(dailyReminders('2026-11-23T00:00:00Z', 'Asia/Tokyo')[0], {
    date: '2026-11-23',
    period: 'MORNING',
    scheduledAt: '2026-11-23T00:00:00.000Z',
  });
});
