import type { Interview } from './types';
import { interviewEnd } from './calendar';

export const interviewProgressLabels = {
  UPCOMING: 'Next meeting scheduled',
  IN_MEETING: 'Meeting in progress',
  AWAITING_UPDATE: 'Awaiting meeting update',
  AWAITING_NEXT_STEP: 'Awaiting next step',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
} as const;

export type InterviewProgress = {
  id: string;
  company: string;
  companyKey: string;
  role: string;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string;
  adminName: string;
  status: keyof typeof interviewProgressLabels;
  inProgress: boolean;
  latestMeeting: Interview;
  lastMeeting: Interview | null;
  nextMeeting: Interview | null;
  meetings: Interview[];
};

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

/** A user's company/role stays together when the attendee changes between interview rounds. */
export function interviewProgress(interviews: Interview[], now: number): InterviewProgress[] {
  const groups = new Map<string, Interview[]>();
  for (const interview of interviews) {
    const company = normalize(interview.company);
    const role = normalize(interview.role);
    // Legacy records without company/role details cannot reliably be matched to an opportunity.
    const id = JSON.stringify(
      company && role
        ? [interview.ownerId, interview.profileId || null, company, role]
        : [interview.ownerId, interview.id],
    );
    const group = groups.get(id);
    if (group) group.push(interview);
    else groups.set(id, [interview]);
  }
  const rows = [...groups].map(([id, events]): InterviewProgress => {
    const ordered = [...events].sort(
      (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id),
    );
    const active = ordered.filter((event) => event.status !== 'CANCELLED');
    const latestMeeting = active.at(-1) || ordered.at(-1)!;
    const lastMeeting = active.filter((event) => interviewEnd(event) <= now).at(-1) || null;
    const nextMeeting =
      active.find((event) => event.status === 'SCHEDULED' && interviewEnd(event) > now) || null;
    const status: InterviewProgress['status'] = nextMeeting
      ? Date.parse(nextMeeting.startsAt) <= now
        ? 'IN_MEETING'
        : 'UPCOMING'
      : latestMeeting.status === 'FAILED'
        ? 'FAILED'
        : latestMeeting.status === 'CANCELLED'
          ? 'CANCELLED'
          : latestMeeting.status === 'COMPLETED'
            ? 'AWAITING_NEXT_STEP'
            : 'AWAITING_UPDATE';
    return {
      id,
      company: latestMeeting.company.trim().replace(/\s+/g, ' '),
      companyKey: normalize(latestMeeting.company),
      role: latestMeeting.role.trim().replace(/\s+/g, ' '),
      ownerId: latestMeeting.ownerId,
      ownerName: latestMeeting.ownerName,
      ownerAvatar: latestMeeting.ownerAvatar,
      adminName: latestMeeting.adminName,
      status,
      inProgress: status !== 'FAILED' && status !== 'CANCELLED',
      latestMeeting,
      lastMeeting,
      nextMeeting,
      meetings: ordered.reverse(),
    };
  });
  return rows.sort((a, b) => {
    if (a.nextMeeting && b.nextMeeting) {
      const order = Date.parse(a.nextMeeting.startsAt) - Date.parse(b.nextMeeting.startsAt);
      if (order) return order;
    } else if (!!a.nextMeeting !== !!b.nextMeeting) {
      return a.nextMeeting ? -1 : 1;
    }
    return (
      Date.parse(b.latestMeeting.startsAt) - Date.parse(a.latestMeeting.startsAt) ||
      a.company.localeCompare(b.company) ||
      a.id.localeCompare(b.id)
    );
  });
}
