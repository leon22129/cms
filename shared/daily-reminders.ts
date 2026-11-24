import { possibleInstants, zonedInput } from './time';

export type ReminderPeriod = 'MORNING' | 'EVENING';

/** Deliver today's elapsed reminders, without creating a backlog for missed days. */
export function dailyReminders(now: string | number | Date, timeZone: string) {
  const local = zonedInput(now, timeZone);
  const date = local.slice(0, 10);
  return (
    [
      ['MORNING', '09:00'],
      ['EVENING', '18:00'],
    ] as const
  ).flatMap(([period, time]) => {
    if (local.slice(11) < time) return [];
    const scheduledAt = possibleInstants(`${date}T${time}`, timeZone)[0];
    return scheduledAt ? [{ date, period, scheduledAt }] : [];
  });
}
export const reminderBidLink = (date: string) => `/bids?entry=all&date=${date}`;
export const reminderCalendarLink = (date: string) => `/calendar?new=interview&date=${date}`;
