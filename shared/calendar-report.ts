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

export type CalendarReportStageCounts = {
  total: number;
  phoneCall: number;
  intro: number;
  tech: number;
  final: number;
  other: number;
};

export type CalendarReportCounts = {
  total: number;
  byCaller: CalendarReportStageCounts;
  byUser: CalendarReportStageCounts;
};

export type CalendarReportGroup = {
  id: string;
  name: string;
  counts: CalendarReportCounts;
};

export type CalendarReportCandidate = {
  id: string;
  name: string;
  position: string | null;
  counts: CalendarReportStageCounts;
};

const emptyStageCounts = (): CalendarReportStageCounts => ({
  total: 0,
  phoneCall: 0,
  intro: 0,
  tech: 0,
  final: 0,
  other: 0,
});

const emptyCounts = (): CalendarReportCounts => ({
  total: 0,
  byCaller: emptyStageCounts(),
  byUser: emptyStageCounts(),
});

function countInterview(counts: CalendarReportCounts, interview: Interview) {
  counts.total += 1;
  countStage(counts[interview.handler === 'CANDIDATE' ? 'byCaller' : 'byUser'], interview.step);
}

function countStage(counts: CalendarReportStageCounts, step: string) {
  counts.total += 1;
  // Steps can be renamed or added. Keep custom steps separate instead of guessing their stage.
  switch (step.trim().toLowerCase().replace(/\s+/g, ' ')) {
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
  const admins = new Map<
    string,
    CalendarReportGroup & { users: Map<string, CalendarReportGroup> }
  >();
  const candidates = new Map<string, CalendarReportCandidate>();
  for (const interview of interviews) {
    countInterview(totals, interview);
    let admin = admins.get(interview.adminId);
    if (!admin) {
      admin = {
        id: interview.adminId,
        name: interview.adminName,
        counts: emptyCounts(),
        users: new Map(),
      };
      admins.set(admin.id, admin);
    }
    countInterview(admin.counts, interview);
    let user = admin.users.get(interview.ownerId);
    if (!user) {
      user = {
        id: interview.ownerId,
        name: interview.ownerName,
        counts: emptyCounts(),
      };
      admin.users.set(user.id, user);
    }
    countInterview(user.counts, interview);
    if (interview.handler === 'CANDIDATE' && interview.candidateId) {
      let candidate = candidates.get(interview.candidateId);
      if (!candidate) {
        candidate = {
          id: interview.candidateId,
          name: interview.candidateName || 'Unnamed candidate',
          position: interview.candidatePosition,
          counts: emptyStageCounts(),
        };
        candidates.set(candidate.id, candidate);
      }
      countStage(candidate.counts, interview.step);
    }
  }
  const sorted = <T extends { id: string; name: string }>(groups: Map<string, T>) =>
    [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    totals,
    byAdmin: sorted(admins).map(({ users, ...admin }) => ({ ...admin, users: sorted(users) })),
    byCandidate: sorted(candidates),
  };
}
