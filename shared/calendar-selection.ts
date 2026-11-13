import { addDays, possibleInstants } from './time';

export type CalendarSlot = { datetime: string; durationMinutes: number };
export type TimeRange = { start: number; end: number };
export const snapMinute = (minute: number) =>
  Math.max(0, Math.min(1425, Math.floor(minute / 15) * 15));

export function selectedTimeRange(anchor: number, current: number, dragged: boolean): TimeRange {
  const first = snapMinute(anchor);
  const last = Math.max(0, Math.min(1440, Math.round(current / 15) * 15));
  if (!dragged) return { start: first, end: first + 60 };
  return last < first
    ? { start: Math.max(last, first - 480), end: first }
    : { start: first, end: Math.max(first + 15, Math.min(last, first + 480)) };
}

export function slotFromRange(date: string, range: TimeRange, zone: string): CalendarSlot {
  const local = (minute: number) =>
    `${addDays(date, Math.floor(minute / 1440))}T${String(Math.floor((minute % 1440) / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const datetime = local(range.start);
  const from = possibleInstants(datetime, zone)[0];
  const to = possibleInstants(local(range.end), zone).find((value) => value > from);
  const elapsed =
    from && to ? (Date.parse(to) - Date.parse(from)) / 60_000 : range.end - range.start;
  // The form handles nonexistent/repeated local times and allows adjusting the selection.
  return { datetime, durationMinutes: Math.max(15, Math.min(480, elapsed)) };
}
