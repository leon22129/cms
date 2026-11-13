import type { Interview, Role } from './types';

export type CalendarColor = { background: string; text: string; accent: string };
export const failedInterviewColor: CalendarColor = {
  background: '#fbe9e7',
  text: '#813b37',
  accent: '#bb5a53',
};
export type CalendarColorGroup = { id: string; name: string; color: CalendarColor };

/** The database assigns each account a permanent index. Never derive colors from list order. */
export function accountCalendarColor(index: number): CalendarColor {
  // Golden-angle spacing separates consecutive accounts without recycling a short palette.
  const hue = ((210 + (index - 1) * 137.507764) % 360).toFixed(3);
  return {
    background: `hsl(${hue}, 65%, 94%)`,
    text: `hsl(${hue}, 55%, 26%)`,
    accent: `hsl(${hue}, 60%, 38%)`,
  };
}

export function interviewColorGroup(interview: Interview, role: Role): CalendarColorGroup | null {
  if (role === 'SUPER_ADMIN')
    return {
      id: interview.adminId,
      name: interview.adminName,
      color: accountCalendarColor(interview.adminCalendarColor),
    };
  if (role === 'ADMIN')
    return {
      id: interview.ownerId,
      name: interview.ownerName,
      color: accountCalendarColor(interview.ownerCalendarColor),
    };
  return null;
}

export function interviewStepClass(interview: Pick<Interview, 'status' | 'step'>) {
  return interview.status === 'CANCELLED'
    ? 'event-cancelled'
    : /tech/i.test(interview.step)
      ? 'event-purple'
      : /client|final|offer/i.test(interview.step)
        ? 'event-orange'
        : 'event-green';
}

export function calendarColorLegend(interviews: Interview[], role: Role) {
  const groups = new Map<string, CalendarColorGroup & { count: number }>();
  for (const interview of interviews) {
    const group = interviewColorGroup(interview, role);
    if (group) {
      const existing = groups.get(group.id);
      if (existing) existing.count += 1;
      else groups.set(group.id, { ...group, count: 1 });
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}
