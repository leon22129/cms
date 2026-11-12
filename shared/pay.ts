import type { PayFrequency } from './types';

type Schedule = {
  payFrequency: PayFrequency;
  payDay1: number | null;
  payDay2: number | null;
  payAnchor: string | null;
  startDate?: string;
};
const dayMs = 86_400_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const atDay = (year: number, month: number, day: number) =>
  new Date(
    Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())),
  );

/** Dates are calendar dates; no timezone or daylight-saving arithmetic. Day 31 means month end in shorter months. */
export function nextPayDate(schedule: Schedule, from = iso(new Date())): string | null {
  const effective = schedule.startDate && schedule.startDate > from ? schedule.startDate : from;
  const today = new Date(`${effective}T00:00:00.000Z`);
  if (!Number.isFinite(today.getTime())) return null;
  if (schedule.payFrequency === 'BI_WEEKLY') {
    if (!schedule.payAnchor) return null;
    const anchor = new Date(`${schedule.payAnchor}T00:00:00.000Z`);
    if (!Number.isFinite(anchor.getTime())) return null;
    const periods = Math.max(0, Math.ceil((today.getTime() - anchor.getTime()) / (14 * dayMs)));
    return iso(new Date(anchor.getTime() + periods * 14 * dayMs));
  }
  const days =
    schedule.payFrequency === 'SEMI_MONTHLY'
      ? [schedule.payDay1, schedule.payDay2]
      : [schedule.payDay1];
  for (let offset = 0; offset < 3; offset++) {
    for (const day of days.filter((day): day is number => day !== null).sort((a, b) => a - b)) {
      const candidate = atDay(today.getUTCFullYear(), today.getUTCMonth() + offset, day);
      if (candidate >= today) return iso(candidate);
    }
  }
  return null;
}
