import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAvailability,
  parseAvailability,
  serializeAvailability,
} from '../shared/availability';

const hours = 'Mon-Fri 09:00-17:00, America/New_York';
const status = (workingHours: string, start: string, duration = 60) =>
  checkAvailability(workingHours, start, duration).status;

test('availability includes the whole interview and permits ending exactly at closing time', () => {
  assert.equal(status(hours, '2026-11-12T14:00:00Z'), 'available');
  assert.equal(status(hours, '2026-11-12T21:00:00Z'), 'available');
  assert.equal(status(hours, '2026-11-12T21:30:00Z'), 'outside');
  assert.equal(status(hours, '2026-11-12T22:00:00Z', 15), 'outside');
  assert.equal(status(hours, '2026-11-12T13:59:59Z', 15), 'outside');
  assert.equal(status(hours, '2026-11-12T21:00:01Z'), 'outside');
  assert.equal(status(hours, '2026-11-14T15:00:00Z'), 'outside');
});
test('working-hour timezone handles seasonal and fractional offsets independently of the viewer', () => {
  assert.equal(status(hours, '2026-07-01T13:00:00Z'), 'available');
  assert.equal(status(hours, '2026-11-12T13:00:00Z'), 'outside');
  assert.equal(status('9:00 AM – 5:00 PM, America/New_York', '2026-11-14T15:00:00Z'), 'available');
  assert.equal(status('Mon-Fri 09:00-17:00, Asia/Kathmandu', '2026-11-12T03:15:00Z'), 'available');
  assert.equal(status('Mon-Fri 09:00-17:00, Asia/Kathmandu', '2026-11-12T03:14:00Z'), 'outside');
});
test('overnight windows belong to the day on which the shift starts', () => {
  const overnight = 'Mon-Fri 22:00-06:00, UTC';
  assert.equal(status(overnight, '2026-11-13T23:30:00Z', 120), 'available');
  assert.equal(status(overnight, '2026-11-14T05:00:00Z'), 'available');
  assert.equal(status(overnight, '2026-11-14T05:30:00Z'), 'outside');
  assert.equal(status(overnight, '2026-11-16T05:00:00Z'), 'outside');
});
test('split hours reject lunch breaks, but adjacent windows cover a continuous interview', () => {
  const split = 'Mon-Fri 09:00-12:00, 13:00-17:00, UTC';
  assert.equal(status(split, '2026-11-12T11:30:00Z'), 'outside');
  assert.equal(status(split, '2026-11-12T13:00:00Z'), 'available');
  assert.equal(
    status('Mon-Fri 09:00-12:00, 12:00-17:00, UTC', '2026-11-12T11:30:00Z'),
    'available',
  );
  assert.equal(
    status('Mon, Wed, Fri 09:00-12:00; Tue, Thu 13:00-17:00, UTC', '2026-11-12T10:00:00Z'),
    'outside',
  );
  assert.equal(
    status('Mon, Wed, Fri 09:00-12:00; Tue, Thu 13:00-17:00, UTC', '2026-11-12T13:00:00Z'),
    'available',
  );
});
test('daylight-saving gaps and repeated hours are checked using elapsed interview time', () => {
  assert.equal(
    status('Sun 01:00-04:00, America/New_York', '2026-03-08T06:30:00Z', 90),
    'available',
  );
  assert.equal(status('Sun 01:00-03:00, America/New_York', '2026-03-08T06:30:00Z'), 'outside');
  assert.equal(
    status('Sun 01:00-02:00, America/New_York', '2026-11-01T05:30:00Z', 90),
    'available',
  );
  assert.equal(status('Sun 01:00-02:00, America/New_York', '2026-11-01T05:30:00Z', 120), 'outside');
});
test('missing or ambiguous hours are reported as unknown rather than silently approved', () => {
  for (const value of [
    '',
    'Flexible',
    '09:00-17:00',
    '9-5, America/New_York',
    '9-5pm, UTC',
    '25:00-26:00, UTC',
    'Mon-Fri 09:00-17:00, Invalid/Zone',
    '09:00-17:00, UTC except holidays',
  ]) {
    assert.equal(status(value, '2026-11-12T15:00:00Z'), 'unknown', value);
  }
  assert.equal(status(hours, 'invalid'), 'unknown');
  assert.equal(status(hours, '2026-11-12T15:00:00Z', Infinity), 'unknown');
});
test('weekends, full weekdays and midnight boundaries are supported', () => {
  assert.equal(status('Weekends 00:00-24:00, UTC', '2026-11-14T23:30:00Z', 90), 'available');
  assert.equal(status('Monday-Friday 9:00am-5:00pm, UTC', '2026-11-12T16:00:00Z'), 'available');
  assert.equal(status('Fri-Mon 00:00-24:00, UTC', '2026-11-16T12:00:00Z'), 'available');
  assert.equal(parseAvailability('Mon-Fri 09:00-09:00, UTC'), null);
});

test('editable availability rows round-trip legacy schedules without losing days or minute precision', () => {
  for (const text of [
    hours,
    'Mon, Wed 09:10-12:20; Tue, Thu 14:00-17:00, UTC',
    'Every day 00:00-24:00, Asia/Kathmandu',
    'Fri 22:00-06:00, UTC',
  ]) {
    const parsed = parseAvailability(text)!;
    assert.ok(parsed);
    assert.deepEqual(parseAvailability(serializeAvailability(parsed.windows)), parsed);
  }
  assert.equal(serializeAvailability([]), '');
});

test('multiple Central Time ranges allow both shifts and reject a meeting crossing the break', () => {
  const split = serializeAvailability([
    { days: [1, 2, 3, 4, 5], from: 600, to: 720, timeZone: 'America/Chicago' },
    { days: [1, 2, 3, 4, 5], from: 840, to: 1020, timeZone: 'America/Chicago' },
  ]);
  assert.equal(status(split, '2026-11-12T16:00:00Z'), 'available');
  assert.equal(status(split, '2026-11-12T20:00:00Z', 180), 'available');
  assert.equal(status(split, '2026-11-12T17:30:00Z'), 'outside');
  assert.equal(status(split, '2026-11-12T18:00:00Z'), 'outside');
  assert.equal(status(split, '2026-07-01T15:00:00Z'), 'available');
});

test('each availability row uses its own timezone, including adjacent windows and overnight rows', () => {
  const split = 'Every day 10:00-12:00, America/Chicago; Every day 12:00-14:00, America/Denver';
  assert.equal(status(split, '2026-11-12T16:00:00Z'), 'available');
  assert.equal(status(split, '2026-11-12T19:00:00Z'), 'available');
  assert.equal(status(split, '2026-11-12T18:00:00Z'), 'outside');
  assert.equal(parseAvailability(split)?.timeZone, null);
  assert.equal(
    status('Thu 10:00-12:00, America/Chicago; Thu 18:00-20:00, UTC', '2026-11-12T17:30:00Z'),
    'available',
  );
  assert.equal(
    status(
      'Fri 22:00-02:00, America/Chicago; Sat 03:00-05:00, America/New_York',
      '2026-11-14T07:30:00Z',
    ),
    'available',
  );
  assert.equal(parseAvailability('10:00-12:00, Invalid/Zone; 14:00-17:00, UTC'), null);
});
