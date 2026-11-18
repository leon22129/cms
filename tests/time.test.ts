import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonths,
  dateInZone,
  dayBoundary,
  formatInZone,
  isTimeZone,
  possibleInstants,
  validDateKey,
  weekStart,
  zonedInput,
} from '../shared/time';
import { eventsOnDay, weekSegments } from '../shared/calendar';
import type { Interview } from '../shared/types';

test('calendar arithmetic handles weeks across years and short months', () => {
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', -1), '2025-12-31');
  assert.equal(validDateKey('2026-02-30'), false);
});
test('formatting and input conversion use the chosen timezone, including fractional offsets', () => {
  assert.equal(dateInZone('2026-11-13T01:00:00Z', 'America/New_York'), '2026-11-12');
  assert.equal(zonedInput('2026-11-13T01:00:00Z', 'Asia/Kathmandu'), '2026-11-13T06:45');
  assert.deepEqual(possibleInstants('2026-11-13T06:45', 'Asia/Kathmandu'), [
    '2026-11-13T01:00:00.000Z',
  ]);
  assert.deepEqual(possibleInstants('2026-02-30T10:00', 'UTC'), []);
  assert.equal(isTimeZone('Invalid/Place'), false);
  assert.equal(isTimeZone('UTC'), true);
});
test('daylight saving gaps and repeated times are distinguished', () => {
  assert.deepEqual(possibleInstants('2026-03-08T02:30', 'America/New_York'), []);
  assert.deepEqual(possibleInstants('2026-11-01T01:30', 'America/New_York'), [
    '2026-11-01T05:30:00.000Z',
    '2026-11-01T06:30:00.000Z',
  ]);
  assert.deepEqual(possibleInstants('2026-10-04T02:15', 'Australia/Lord_Howe'), []);
});
test('calendar query boundaries handle 23/25-hour days and midnight transitions', () => {
  const length = (date: string) =>
    (Date.parse(dayBoundary(addDays(date, 1), 'America/New_York')) -
      Date.parse(dayBoundary(date, 'America/New_York'))) /
    3_600_000;
  assert.equal(length('2026-03-08'), 23);
  assert.equal(length('2026-11-01'), 25);
  assert.equal(dayBoundary('2018-11-04', 'America/Sao_Paulo'), '2018-11-04T03:00:00.000Z');
  assert.equal(
    dayBoundary('2011-12-30', 'Pacific/Apia'),
    dayBoundary('2011-12-31', 'Pacific/Apia'),
  );
});
const interview = (id: string, startsAt: string, durationMinutes = 60) =>
  ({ id, startsAt, durationMinutes }) as Interview;

test('large calendars reuse date formatters while preserving options and timezone output', (t) => {
  const Original = Intl.DateTimeFormat;
  let created = 0;
  t.mock.method(
    Intl,
    'DateTimeFormat',
    new Proxy(Original, {
      construct(target, args) {
        created++;
        return Reflect.construct(target, args);
      },
    }),
  );
  const instant = '2026-11-18T15:00:00Z';
  const options = { month: 'long', day: '2-digit', weekday: 'long' } as const;
  for (const zone of ['Asia/Kathmandu', 'America/New_York']) {
    const expected = new Original('en-US', { ...options, timeZone: zone }).format(
      new Date(instant),
    );
    for (let index = 0; index < 1000; index++)
      assert.equal(formatInZone(instant, zone, options), expected);
  }
  assert.ok(created <= 2, `Created ${created} formatters for two display formats`);
});
test('overnight interviews appear on both dates and clip to the week boundary', () => {
  const events = [interview('night', '2026-11-16T04:30:00Z', 90)];
  assert.equal(eventsOnDay(events, '2026-11-15', 'America/New_York').length, 1);
  assert.equal(eventsOnDay(events, '2026-11-16', 'America/New_York').length, 1);
  assert.equal(eventsOnDay(events, '2026-11-17', 'America/New_York').length, 0);
  const segments = weekSegments(events, '2026-11-16', 'America/New_York');
  assert.equal(segments[0].top, 0);
  assert.equal(segments[0].end, 60);
});
test('overlapping interviews remain independently selectable; separate events reclaim width', () => {
  const segments = weekSegments(
    [
      interview('a', '2026-11-12T10:00:00Z'),
      interview('b', '2026-11-12T10:30:00Z'),
      interview('c', '2026-11-12T12:00:00Z'),
    ],
    '2026-11-12',
    'UTC',
  );
  assert.deepEqual(
    segments.map((s) => [s.column, s.columns]),
    [
      [0, 2],
      [1, 2],
      [0, 1],
    ],
  );
});
