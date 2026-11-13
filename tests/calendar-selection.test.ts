import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectedTimeRange, slotFromRange } from '../shared/calendar-selection';

test('clicking creates an hour; forward and backward drags choose the interval at 15-minute precision', () => {
  assert.deepEqual(selectedTimeRange(607, 607, false), { start: 600, end: 660 });
  assert.deepEqual(selectedTimeRange(600, 675, true), { start: 600, end: 675 });
  assert.deepEqual(selectedTimeRange(675, 600, true), { start: 600, end: 675 });
  assert.deepEqual(selectedTimeRange(600, 605, true), { start: 600, end: 615 });
});
test('selections respect day boundaries and the supported eight-hour duration', () => {
  assert.deepEqual(selectedTimeRange(0, 1000, true), { start: 0, end: 480 });
  assert.deepEqual(selectedTimeRange(1005, 0, true), { start: 525, end: 1005 });
  assert.deepEqual(selectedTimeRange(1425, 1450, true), { start: 1425, end: 1440 });
  assert.deepEqual(slotFromRange('2026-12-31', { start: 1425, end: 1485 }, 'UTC'), {
    datetime: '2026-12-31T23:45',
    durationMinutes: 60,
  });
});
test('the form receives local calendar time and real elapsed duration through DST changes', () => {
  assert.deepEqual(slotFromRange('2026-11-12', { start: 600, end: 675 }, 'Asia/Kathmandu'), {
    datetime: '2026-11-12T10:00',
    durationMinutes: 75,
  });
  assert.equal(
    slotFromRange('2026-11-01', { start: 60, end: 120 }, 'America/New_York').durationMinutes,
    120,
  );
  assert.equal(
    slotFromRange('2026-03-08', { start: 90, end: 210 }, 'America/New_York').durationMinutes,
    60,
  );
  assert.deepEqual(slotFromRange('2026-03-08', { start: 120, end: 180 }, 'America/New_York'), {
    datetime: '2026-03-08T02:00',
    durationMinutes: 60,
  });
});
