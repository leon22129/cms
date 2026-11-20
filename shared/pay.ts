import type { Job, JobPayment, PayFrequency } from './types';
import { addDays, dateInZone, validDateKey } from './time';

export const PAYDAY_ALERT_DAYS = 7;
export type PaydayAlert = {
  daysUntil: number;
  label: string;
  tone: 'overdue' | 'today' | 'tomorrow' | 'soon';
};

/** Compare civil dates so daylight-saving changes never shorten the alert window. */
export function paydayAlert(
  job: Pick<Job, 'status' | 'nextPayDate'>,
  today: string,
): PaydayAlert | null {
  if (job.status !== 'ACTIVE' || !validDateKey(job.nextPayDate) || !validDateKey(today))
    return null;
  const daysUntil =
    (Date.parse(`${job.nextPayDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs;
  if (daysUntil > PAYDAY_ALERT_DAYS) return null;
  return {
    daysUntil,
    label:
      daysUntil < 0
        ? `Payment overdue by ${-daysUntil} ${daysUntil === -1 ? 'day' : 'days'}`
        : daysUntil === 0
          ? 'Payment today'
          : daysUntil === 1
            ? 'Payment tomorrow'
            : `Payment in ${daysUntil} days`,
    tone:
      daysUntil < 0 ? 'overdue' : daysUntil === 0 ? 'today' : daysUntil === 1 ? 'tomorrow' : 'soon',
  };
}

type Schedule = {
  payFrequency: PayFrequency;
  payDay1: number | null;
  payDay2: number | null;
  payAnchor: string | null;
  startDate?: string;
  paymentTrackingStartDate?: string;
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

/** A decision belongs to one calendar payday, never to the entire recurring schedule. */
export function nextUnconfirmedPayDate(
  job: Schedule & { payments: JobPayment[] },
  from = iso(new Date()),
): string | null {
  const confirmed = new Set(
    job.payments.filter((p) => p.status === 'CONFIRMED').map((p) => p.payDate),
  );
  const trackingFrom = job.paymentTrackingStartDate;
  let next = nextPayDate(job, trackingFrom && trackingFrom > from ? trackingFrom : from);
  while (next && confirmed.has(next)) {
    next = nextPayDate(job, iso(new Date(Date.parse(`${next}T00:00:00Z`) + dayMs)));
  }
  return next;
}

export type PaymentReminder = {
  payDate: string;
  status: 'PENDING' | 'REJECTED';
  label: string;
  tone: PaydayAlert['tone'] | 'rejected';
};

/** Keep failures first, then surface dates closest to today ahead of old backlogs. */
export function comparePaymentReminders(a: PaymentReminder, b: PaymentReminder, today: string) {
  const rejected = Number(b.status === 'REJECTED') - Number(a.status === 'REJECTED');
  if (rejected) return rejected;
  if (a.status === 'REJECTED') return a.payDate.localeCompare(b.payDate);
  const current = Date.parse(`${today}T00:00:00Z`);
  const distance = (date: string) => Math.abs(Date.parse(`${date}T00:00:00Z`) - current);
  return distance(a.payDate) - distance(b.payDate) || a.payDate.localeCompare(b.payDate);
}

/** Summarize an unresolved due payment before the job's upcoming payment. */
export function primaryPaymentReminder(
  reminders: PaymentReminder[],
  today: string,
): PaymentReminder | undefined {
  const ordered = [...reminders].sort((a, b) => comparePaymentReminders(a, b, today));
  return (
    ordered.find((payment) => payment.status === 'REJECTED' || payment.payDate <= today) ||
    ordered[0]
  );
}

/** Confirmations are visible for their review day; the saved decision still applies afterward. */
export function confirmedPaymentsForDay(
  payments: JobPayment[],
  today: string,
  timeZone: string,
  trackingFrom?: string,
) {
  return payments.filter(
    (payment) =>
      payment.status === 'CONFIRMED' &&
      (!trackingFrom || payment.payDate >= trackingFrom) &&
      dateInZone(payment.updatedAt, timeZone) === today,
  );
}

export function paymentReminders(
  job: Schedule & Pick<Job, 'payments' | 'status' | 'startDate'>,
  today: string,
): PaymentReminder[] {
  const trackingFrom = job.paymentTrackingStartDate;
  // Rejected payments remain actionable even after their due date or a schedule/status edit.
  const reminders: PaymentReminder[] = job.payments
    .filter(
      (payment) =>
        payment.status === 'REJECTED' && (!trackingFrom || payment.payDate >= trackingFrom),
    )
    .map((payment) => ({
      payDate: payment.payDate,
      status: 'REJECTED',
      label: 'Payment rejected',
      tone: 'rejected',
    }));
  // Pending payments have no saved decision. Recover every missed payday from the
  // schedule starting at the saved tracking baseline. The baseline never moves
  // with the current week, so an unpaid date stays due until confirmed.
  if (job.status === 'ACTIVE' && validDateKey(today) && validDateKey(job.startDate)) {
    const decided = new Set(job.payments.map((payment) => payment.payDate));
    let due = nextPayDate(job, trackingFrom || job.startDate);
    while (due && due < today) {
      const alert = paydayAlert({ status: job.status, nextPayDate: due }, today);
      if (alert && !decided.has(due))
        reminders.push({ payDate: due, status: 'PENDING', label: alert.label, tone: alert.tone });
      due = nextPayDate(job, addDays(due, 1));
    }
  }
  const next = nextUnconfirmedPayDate(job, today);
  const alert = paydayAlert({ status: job.status, nextPayDate: next }, today);
  if (next && alert && !reminders.some((payment) => payment.payDate === next)) {
    reminders.push({ payDate: next, status: 'PENDING', label: alert.label, tone: alert.tone });
  }
  return reminders.sort(
    (a, b) =>
      Number(b.status === 'REJECTED') - Number(a.status === 'REJECTED') ||
      a.payDate.localeCompare(b.payDate),
  );
}
