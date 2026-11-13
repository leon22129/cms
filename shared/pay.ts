import type { Job, PayFrequency } from './types';
import { validDateKey } from './time';

export const PAYDAY_ALERT_DAYS = 7;
export type PaydayAlert = { daysUntil: number; label: string; tone: 'today' | 'tomorrow' | 'soon' };

/** Compare civil dates so daylight-saving changes never shorten the alert window. */
export function paydayAlert(
  job: Pick<Job, 'status' | 'nextPayDate'>,
  today: string,
): PaydayAlert | null {
  if (job.status !== 'ACTIVE' || !validDateKey(job.nextPayDate) || !validDateKey(today))
    return null;
  const daysUntil =
    (Date.parse(`${job.nextPayDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs;
  if (daysUntil < 0 || daysUntil > PAYDAY_ALERT_DAYS) return null;
  return {
    daysUntil,
    label:
      daysUntil === 0
        ? 'Payment today'
        : daysUntil === 1
          ? 'Payment tomorrow'
          : `Payment in ${daysUntil} days`,
    tone: daysUntil === 0 ? 'today' : daysUntil === 1 ? 'tomorrow' : 'soon',
  };
}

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
  if (schedule.payFrequency === 'WEEKLY' || schedule.payFrequency === 'BI_WEEKLY') {
    if (!validDateKey(schedule.payAnchor)) return null;
    const anchor = new Date(`${schedule.payAnchor}T00:00:00.000Z`);
    const periodMs = (schedule.payFrequency === 'WEEKLY' ? 7 : 14) * dayMs;
    const periods = Math.max(0, Math.ceil((today.getTime() - anchor.getTime()) / periodMs));
    return iso(new Date(anchor.getTime() + periods * periodMs));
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
