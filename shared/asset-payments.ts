import { addMonths, validDateKey } from './time';

/** Latest scheduled payment, or the setup date when the schedule has not started. */
export function latestLaptopPaymentDate(setupDate: string | null, today: string) {
  if (!validDateKey(setupDate) || !validDateKey(today)) return null;
  const [setupYear, setupMonth] = setupDate.split('-').map(Number);
  const [year, month] = today.split('-').map(Number);
  const months = Math.max(0, (year - setupYear) * 12 + month - setupMonth);
  const current = addMonths(setupDate, months);
  return current > today && months > 0 ? addMonths(setupDate, months - 1) : current;
}

/** The setup day stays the monthly anchor, including after shorter months. */
export function laptopPaymentReminder(
  setupDate: string | null,
  today: string,
  confirmedPayDates: readonly string[] = [],
) {
  if (!validDateKey(setupDate) || !validDateKey(today)) return null;

  const [setupYear, setupMonth] = setupDate.split('-').map(Number);
  const [year, month] = today.split('-').map(Number);
  const months = Math.max(0, (year - setupYear) * 12 + month - setupMonth);
  let payDate = addMonths(setupDate, months);
  if (payDate < today) payDate = addMonths(setupDate, months + 1);
  if (!validDateKey(payDate)) return null;

  // Compare calendar days so timezone and daylight-saving offsets cannot shift the window.
  const daysUntil =
    (Date.parse(`${payDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  if (
    daysUntil < 0 ||
    daysUntil > 2 ||
    confirmedPayDates.some((confirmed) => validDateKey(confirmed) && confirmed >= payDate)
  )
    return null;
  return {
    payDate,
    label: daysUntil === 0 ? 'Due today' : daysUntil === 1 ? 'Due tomorrow' : 'Due in 2 days',
    dueToday: daysUntil === 0,
  };
}
