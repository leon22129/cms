import { isTimeZone, zonedInput } from './time';

type Window = { days: number[]; from: number; to: number };
export type AvailabilityCheck = {
  status: 'available' | 'outside' | 'unknown';
  timeZone: string | null;
  reason: string;
};
export type AvailabilityWarning = AvailabilityCheck & {
  candidateId: string;
  candidateName: string;
  workingHours: string;
  startsAt: string;
  durationMinutes: number;
};

const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function dayNumber(value: string) {
  if (
    !/^(sun(day)?|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(rs(day)?)?|fri(day)?|sat(urday)?)$/i.test(
      value,
    )
  )
    return -1;
  return dayNames.indexOf(value.slice(0, 3).toLowerCase());
}
function parseDays(value: string): number[] | null {
  const days = value.trim().replace(/[:,]$/, '').toLowerCase();
  if (!days || /^(daily|every ?day|all days)$/.test(days)) return [0, 1, 2, 3, 4, 5, 6];
  if (days === 'weekdays') return [1, 2, 3, 4, 5];
  if (days === 'weekends') return [0, 6];
  const result = new Set<number>();
  for (const part of days.replace(/\s*-\s*/g, '-').split(/\s*,\s*|\s+and\s+|\s+/)) {
    const endpoints = part.split('-');
    if (endpoints.length > 2) return null;
    const from = dayNumber(endpoints[0]);
    const to = dayNumber(endpoints[1] || endpoints[0]);
    if (from < 0 || to < 0) return null;
    for (let day = from; ; day = (day + 1) % 7) {
      result.add(day);
      if (day === to) break;
    }
  }
  return result.size ? [...result] : null;
}
function parseClock(value: string, end: boolean) {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (minute > 59) return null;
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  } else if (hour > 23 && !(end && hour === 24 && minute === 0)) return null;
  return hour * 60 + minute;
}

/** Read explicit working hours without guessing missing timezones or ambiguous AM/PM. */
export function parseAvailability(
  workingHours: string,
): { timeZone: string; windows: Window[] } | null {
  const text = workingHours.trim().replace(/[\u2010-\u2015\u2212]/g, '-');
  const zone = /([A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+|UTC|GMT)$/i.exec(text);
  if (!zone || !isTimeZone(zone[1])) return null;
  const schedule = text.slice(0, zone.index).replace(/[\s,;]+$/, '');
  if (!schedule) return null;
  const windows: Window[] = [];
  for (const part of schedule.split(';')) {
    const firstTime = part.search(/\d/);
    if (firstTime < 0) return null;
    const days = parseDays(part.slice(0, firstTime));
    if (!days) return null;
    const times = part.slice(firstTime);
    const range =
      /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/gi;
    const matches = [...times.matchAll(range)];
    if (!matches.length || times.replace(range, '').replace(/\band\b|[,\s]/gi, '')) return null;
    for (const match of matches) {
      const from = parseClock(match[1], false);
      const to = parseClock(match[2], true);
      const firstHasPeriod = /[ap]m/i.test(match[1]);
      const lastHasPeriod = /[ap]m/i.test(match[2]);
      if (from === null || to === null || from === to || firstHasPeriod !== lastHasPeriod)
        return null;
      // "9-5" is ambiguous; "09:00-05:00" explicitly denotes an overnight window.
      if (
        !firstHasPeriod &&
        !(match[1] + match[2]).includes(':') &&
        from <= 12 * 60 &&
        to <= 12 * 60 &&
        to < from
      )
        return null;
      windows.push({ days, from, to });
    }
  }
  return windows.length ? { timeZone: zone[1], windows } : null;
}

export function checkAvailability(
  workingHours: string,
  startsAt: string,
  durationMinutes: number,
): AvailabilityCheck {
  if (!workingHours.trim())
    return {
      status: 'unknown',
      timeZone: null,
      reason: 'This candidate has no availability recorded.',
    };
  const availability = parseAvailability(workingHours);
  if (!availability)
    return {
      status: 'unknown',
      timeZone: null,
      reason:
        'The recorded working hours do not include a clear time range and timezone, so availability could not be verified.',
    };
  const start = Date.parse(startsAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > 480
  ) {
    return {
      status: 'unknown',
      timeZone: availability.timeZone,
      reason: 'Choose a valid interview time and duration.',
    };
  }
  const end = start + durationMinutes * 60_000;
  // Check the complete real-time interval, including midnight, breaks and DST changes.
  // Working-hour boundaries have minute precision; the interview end is exclusive.
  for (
    let instant = start;
    instant < end;
    instant = Math.floor(instant / 60_000) * 60_000 + 60_000
  ) {
    const local = zonedInput(instant, availability.timeZone);
    const day = new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay();
    const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
    const allowed = availability.windows.some((window) =>
      window.from < window.to
        ? window.days.includes(day) && minute >= window.from && minute < window.to
        : (window.days.includes(day) && minute >= window.from) ||
          (window.days.includes((day + 6) % 7) && minute < window.to),
    );
    if (!allowed)
      return {
        status: 'outside',
        timeZone: availability.timeZone,
        reason:
          'The interview time is outside the candidate’s availability. The entire interview must fit within their available hours.',
      };
  }
  return { status: 'available', timeZone: availability.timeZone, reason: '' };
}
