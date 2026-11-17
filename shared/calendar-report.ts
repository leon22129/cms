import type { Interview } from './types';
import { addDays, dayBoundary, validDateKey } from './time';

export function calendarReportRange(startDate: string, endDate: string, timeZone: string) {
  if (!validDateKey(startDate) || !validDateKey(endDate)) {
    return { error: 'Choose a valid start and end date.' };
  }
  if (startDate > endDate) {
    return { error: 'End date must be on or after start date.' };
  }
  const nextDay = addDays(endDate, 1);
  if (!validDateKey(nextDay)) return { error: 'Choose an earlier end date.' };
  return {
    from: dayBoundary(startDate, timeZone),
    to: dayBoundary(nextDay, timeZone),
  };
}

export type CalendarReportCounts = {
  total: number;
  byCaller: number;
  byUser: number;
  phoneCall: number;
  intro: number;
  tech: number;
  final: number;
  other: number;
};

export type CalendarReportGroup = {
  id: string;
  name: string;
  adminName?: string;
  counts: CalendarReportCounts;
};

const emptyCounts = (): CalendarReportCounts => ({
  total: 0,
  byCaller: 0,
  byUser: 0,
  phoneCall: 0,
  intro: 0,
  tech: 0,
  final: 0,
  other: 0,
});

function countInterview(counts: CalendarReportCounts, interview: Interview) {
  counts.total += 1;
  counts[interview.handler === 'CANDIDATE' ? 'byCaller' : 'byUser'] += 1;
  // Steps can be renamed or added. Keep custom steps separate instead of guessing their stage.
  switch (interview.step.trim().toLowerCase().replace(/\s+/g, ' ')) {
    case 'phone call':
      counts.phoneCall += 1;
      break;
    case 'intro':
      counts.intro += 1;
      break;
    case 'tech':
      counts.tech += 1;
      break;
    case 'final':
      counts.final += 1;
      break;
    default:
      counts.other += 1;
  }
}

/** Aggregate the permission-scoped interviews returned for the selected reporting period. */
export function calendarReport(interviews: Interview[]) {
  const totals = emptyCounts();
  const admins = new Map<string, CalendarReportGroup>();
  const users = new Map<string, CalendarReportGroup>();
  for (const interview of interviews) {
    countInterview(totals, interview);
    let admin = admins.get(interview.adminId);
    if (!admin) {
      admin = { id: interview.adminId, name: interview.adminName, counts: emptyCounts() };
      admins.set(admin.id, admin);
    }
    countInterview(admin.counts, interview);
    let user = users.get(interview.ownerId);
    if (!user) {
      user = {
        id: interview.ownerId,
        name: interview.ownerName,
        adminName: interview.adminName,
        counts: emptyCounts(),
      };
      users.set(user.id, user);
    }
    countInterview(user.counts, interview);
  }
  const sorted = (groups: Map<string, CalendarReportGroup>) =>
    [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { totals, byAdmin: sorted(admins), byUser: sorted(users) };
}
