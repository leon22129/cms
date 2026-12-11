import { addDays, addMonths, weekStart } from './time';

export type AnalyticsPeriod = 'day' | 'week' | 'month';
export interface ProfileMetrics {
  bids: number;
  interviews: number;
  schedulingRate: number | null;
  bidsPerInterview: number | null;
}
export interface AnalyticsProfile {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  adminId: string;
  adminName: string;
  usesBidder: boolean;
  status?: string;
  unlinked?: boolean;
}
export interface AnalyticsFact {
  profileId: string;
  date: string;
  bids: number;
  interviews: number;
  handler?: 'CANDIDATE' | 'MEMBER' | null;
}
export interface InterviewBreakdown {
  selfInterviews: number;
  candidateInterviews: number;
}
export interface ActivitySources extends InterviewBreakdown {
  ownBids: number;
  bidderBids: number;
}
export interface MemberAnalytics extends ActivitySources {
  id: string;
  name: string;
  adminName: string;
  bids: number;
  interviews: number;
}
export interface ProfileAnalytics {
  totals: ProfileMetrics;
  ownerAvatars: Record<string, string>;
  profiles: (AnalyticsProfile & ProfileMetrics & InterviewBreakdown)[];
  series: (ProfileMetrics & ActivitySources & { period: string })[];
  breakdown: (ProfileMetrics & { period: string; profileId: string })[];
  unlinkedInterviews: number;
}
export function metrics(bids: number, interviews: number): ProfileMetrics {
  return {
    bids,
    interviews,
    schedulingRate: bids ? (interviews / bids) * 100 : null,
    bidsPerInterview: interviews ? bids / interviews : null,
  };
}
export function periodStart(date: string, period: AnalyticsPeriod) {
  return period === 'month' ? `${date.slice(0, 7)}-01` : period === 'week' ? weekStart(date) : date;
}
/** Facts use civil bid dates and interview scheduled dates. */
export function buildProfileAnalytics(
  profiles: AnalyticsProfile[],
  facts: AnalyticsFact[],
  from: string,
  to: string,
  period: AnalyticsPeriod,
): ProfileAnalytics {
  const byProfile = new Map(
    profiles.map(
      ({ id, name, ownerId, ownerName, adminId, adminName, usesBidder, status, unlinked }) => [
        id,
        {
          id,
          name,
          ownerId,
          ownerName,
          adminId,
          adminName,
          usesBidder,
          status,
          unlinked,
          bids: 0,
          interviews: 0,
          selfInterviews: 0,
          candidateInterviews: 0,
        },
      ],
    ),
  );
  const byPeriod = new Map<string, { bids: number; interviews: number } & ActivitySources>();
  const breakdown = new Map<
    string,
    { period: string; profileId: string; bids: number; interviews: number }
  >();
  for (
    let date = periodStart(from, period);
    date <= to;
    date = period === 'month' ? addMonths(date, 1) : addDays(date, period === 'week' ? 7 : 1)
  ) {
    byPeriod.set(date, {
      bids: 0,
      interviews: 0,
      ownBids: 0,
      bidderBids: 0,
      selfInterviews: 0,
      candidateInterviews: 0,
    });
  }
  for (const fact of facts) {
    const profile = byProfile.get(fact.profileId);
    if (!profile || fact.date < from || fact.date > to) continue;
    const interviewSource = fact.handler === 'MEMBER' ? 'selfInterviews' : 'candidateInterviews';
    profile[interviewSource] += Number(fact.interviews);
    const start = periodStart(fact.date, period);
    const bucket = byPeriod.get(start)!;
    bucket[interviewSource] += Number(fact.interviews);
    bucket[profile.usesBidder ? 'bidderBids' : 'ownBids'] += Number(fact.bids);
    const key = `${start}:${fact.profileId}`;
    const detail = breakdown.get(key) || {
      period: start,
      profileId: fact.profileId,
      bids: 0,
      interviews: 0,
    };
    for (const row of [profile, bucket, detail]) {
      row.bids += Number(fact.bids);
      row.interviews += Number(fact.interviews);
    }
    breakdown.set(key, detail);
  }
  const summary = [...byProfile.values()].map((p) => ({ ...p, ...metrics(p.bids, p.interviews) }));
  return {
    ownerAvatars: {},
    totals: metrics(
      summary.reduce((n, p) => n + p.bids, 0),
      summary.reduce((n, p) => n + p.interviews, 0),
    ),
    profiles: summary,
    series: [...byPeriod].map(([period, p]) => ({
      period,
      ...p,
      ...metrics(p.bids, p.interviews),
    })),
    breakdown: [...breakdown.values()]
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((p) => ({ ...p, ...metrics(p.bids, p.interviews) })),
    unlinkedInterviews: 0,
  };
}

export function buildMemberAnalytics(profiles: ProfileAnalytics['profiles']): MemberAnalytics[] {
  const members = new Map<string, MemberAnalytics>();
  for (const profile of profiles) {
    const member = members.get(profile.ownerId) ?? {
      id: profile.ownerId,
      name: profile.ownerName,
      adminName: profile.adminName,
      bids: 0,
      interviews: 0,
      ownBids: 0,
      bidderBids: 0,
      selfInterviews: 0,
      candidateInterviews: 0,
    };
    member.bids += profile.bids;
    member.interviews += profile.interviews;
    member[profile.usesBidder ? 'bidderBids' : 'ownBids'] += profile.bids;
    member.selfInterviews += profile.selfInterviews;
    member.candidateInterviews += profile.candidateInterviews;
    members.set(member.id, member);
  }
  return [...members.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}
