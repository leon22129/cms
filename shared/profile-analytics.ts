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
  ownerName: string;
  usesBidder: boolean;
}
export interface AnalyticsFact {
  profileId: string;
  date: string;
  bids: number;
  interviews: number;
}
export interface ProfileAnalytics {
  totals: ProfileMetrics;
  profiles: (AnalyticsProfile & ProfileMetrics)[];
  series: (ProfileMetrics & { period: string })[];
  breakdown: (ProfileMetrics & { period: string; profileId: string })[];
  unlinkedInterviews: number;
  bidderGroups: (ProfileMetrics & {
    usesBidder: boolean;
    profileCount: number;
    series: (ProfileMetrics & { period: string })[];
  })[];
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
/** Facts use civil bid dates and timezone-adjusted interview start dates. */
export function buildProfileAnalytics(
  profiles: AnalyticsProfile[],
  facts: AnalyticsFact[],
  from: string,
  to: string,
  period: AnalyticsPeriod,
): ProfileAnalytics {
  const byProfile = new Map(
    profiles.map(({ id, name, ownerName, usesBidder }) => [
      id,
      { id, name, ownerName, usesBidder, bids: 0, interviews: 0 },
    ]),
  );
  const byPeriod = new Map<string, { bids: number; interviews: number }>();
  const groupPeriods = new Map(
    [true, false].map((usesBidder) => [
      usesBidder,
      new Map<string, { bids: number; interviews: number }>(),
    ]),
  );
  const breakdown = new Map<
    string,
    { period: string; profileId: string; bids: number; interviews: number }
  >();
  for (
    let date = periodStart(from, period);
    date <= to;
    date = period === 'month' ? addMonths(date, 1) : addDays(date, period === 'week' ? 7 : 1)
  ) {
    byPeriod.set(date, { bids: 0, interviews: 0 });
    for (const periods of groupPeriods.values()) periods.set(date, { bids: 0, interviews: 0 });
  }
  for (const fact of facts) {
    const profile = byProfile.get(fact.profileId);
    if (!profile || fact.date < from || fact.date > to) continue;
    const start = periodStart(fact.date, period);
    const bucket = byPeriod.get(start)!;
    const key = `${start}:${fact.profileId}`;
    const detail = breakdown.get(key) || {
      period: start,
      profileId: fact.profileId,
      bids: 0,
      interviews: 0,
    };
    for (const row of [
      profile,
      bucket,
      detail,
      groupPeriods.get(profile.usesBidder)!.get(start)!,
    ]) {
      row.bids += Number(fact.bids);
      row.interviews += Number(fact.interviews);
    }
    breakdown.set(key, detail);
  }
  const summary = [...byProfile.values()].map((p) => ({ ...p, ...metrics(p.bids, p.interviews) }));
  return {
    totals: metrics(
      summary.reduce((n, p) => n + p.bids, 0),
      summary.reduce((n, p) => n + p.interviews, 0),
    ),
    profiles: summary,
    series: [...byPeriod].map(([period, p]) => ({ period, ...metrics(p.bids, p.interviews) })),
    breakdown: [...breakdown.values()]
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((p) => ({ ...p, ...metrics(p.bids, p.interviews) })),
    unlinkedInterviews: 0,
    bidderGroups: [true, false].map((usesBidder) => {
      const members = summary.filter((p) => p.usesBidder === usesBidder);
      return {
        usesBidder,
        profileCount: members.length,
        ...metrics(
          members.reduce((n, p) => n + p.bids, 0),
          members.reduce((n, p) => n + p.interviews, 0),
        ),
        series: [...groupPeriods.get(usesBidder)!].map(([period, p]) => ({
          period,
          ...metrics(p.bids, p.interviews),
        })),
      };
    }),
  };
}
