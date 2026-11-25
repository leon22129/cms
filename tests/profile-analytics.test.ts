import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMemberAnalytics, buildProfileAnalytics, metrics } from '../shared/profile-analytics';
const emptySources = { ownBids: 0, bidderBids: 0, selfInterviews: 0, candidateInterviews: 0 };
const profiles = [
  {
    id: 'a',
    name: 'Same name',
    ownerId: 'owner-a',
    ownerName: 'One',
    adminId: 'team-a',
    adminName: 'Team',
    usesBidder: true,
  },
  {
    id: 'b',
    name: 'Same name',
    ownerId: 'owner-b',
    ownerName: 'Two',
    adminId: 'team-b',
    adminName: 'Team',
    usesBidder: false,
  },
  {
    id: 'empty',
    name: 'No activity',
    ownerId: 'owner-a',
    ownerName: 'One',
    adminId: 'team-a',
    adminName: 'Team',
    usesBidder: false,
  },
];
const facts = [
  { profileId: 'a', date: '2026-12-31', bids: 10, interviews: 0 },
  { profileId: 'a', date: '2027-01-01', bids: 0, interviews: 2 },
  { profileId: 'b', date: '2027-01-01', bids: 30, interviews: 1 },
  { profileId: 'a', date: '2027-01-04', bids: 0, interviews: 1 },
  { profileId: 'hidden', date: '2027-01-01', bids: 999, interviews: 999 },
];
test('profile analytics aggregate counts before calculating rates and preserve zero-activity profiles', () => {
  const result = buildProfileAnalytics(profiles, facts, '2026-12-31', '2027-01-04', 'day');
  assert.deepEqual(result.totals, metrics(40, 4));
  assert.equal(result.series.length, 5);
  assert.deepEqual(result.series[2], { period: '2027-01-02', ...metrics(0, 0), ...emptySources });
  assert.deepEqual(
    result.profiles.map((p) => [p.id, p.bids, p.interviews]),
    [
      ['a', 10, 3],
      ['b', 30, 1],
      ['empty', 0, 0],
    ],
  );
  assert.equal(result.totals.schedulingRate, 10);
  assert.deepEqual(
    result.profiles.map((profile) => profile.ownerId),
    ['owner-a', 'owner-b', 'owner-a'],
  );
  assert.equal(result.totals.bidsPerInterview, 10);
  assert.deepEqual(
    result.profiles.map((profile) => [profile.adminId, profile.adminName]),
    [
      ['team-a', 'Team'],
      ['team-b', 'Team'],
      ['team-a', 'Team'],
    ],
  );
  assert.equal(metrics(0, 2).schedulingRate, null);
  assert.equal(metrics(10, 0).bidsPerInterview, null);
  assert.equal(metrics(1, 2).schedulingRate, 200);
});
test('weekly and monthly buckets cross years, clip partial ranges, and preserve per-profile detail', () => {
  const weekly = buildProfileAnalytics(profiles, facts, '2026-12-31', '2027-01-04', 'week');
  assert.deepEqual(weekly.series, [
    {
      period: '2026-12-28',
      ...metrics(40, 3),
      ...emptySources,
      ownBids: 30,
      bidderBids: 10,
      candidateInterviews: 3,
    },
    { period: '2027-01-04', ...metrics(0, 1), ...emptySources, candidateInterviews: 1 },
  ]);
  assert.equal(weekly.breakdown.length, 3);
  const monthly = buildProfileAnalytics(profiles, facts, '2027-01-01', '2027-01-04', 'month');
  assert.deepEqual(monthly.series, [
    {
      period: '2027-01-01',
      ...metrics(30, 4),
      ...emptySources,
      ownBids: 30,
      candidateInterviews: 4,
    },
  ]);
  assert.equal(monthly.profiles[0].bids, 0);
});

test('profile analytics combine activity across bidder settings without changing rates or periods', () => {
  for (const period of ['day', 'week', 'month'] as const) {
    const result = buildProfileAnalytics(profiles, facts, '2026-12-31', '2027-01-04', period);
    const changed = buildProfileAnalytics(
      profiles.map((p) => ({ ...p, usesBidder: false })),
      facts,
      '2026-12-31',
      '2027-01-04',
      period,
    );
    assert.deepEqual(result.totals, metrics(40, 4));
    assert.deepEqual(changed.totals, result.totals);
    assert.deepEqual(
      changed.series,
      result.series.map((row) => ({ ...row, ownBids: row.bids, bidderBids: 0 })),
    );
    assert.deepEqual(changed.breakdown, result.breakdown);
    assert.equal(result.profiles[0].usesBidder, true);
    assert.equal(changed.profiles[0].usesBidder, false);
  }
});

test('daily sources use each date and scoped profiles, retaining mixed and zero-activity days', () => {
  const report = buildProfileAnalytics(
    profiles.filter((profile) => profile.ownerId === 'owner-a'),
    [
      { profileId: 'a', date: '2026-12-30', bids: 999, interviews: 999, handler: 'MEMBER' },
      { profileId: 'a', date: '2026-12-31', bids: 30, interviews: 1, handler: 'MEMBER' },
      { profileId: 'empty', date: '2026-12-31', bids: 10, interviews: 3, handler: 'CANDIDATE' },
      { profileId: 'a', date: '2027-01-01', bids: 5, interviews: 2, handler: 'MEMBER' },
      { profileId: 'b', date: '2027-01-01', bids: 999, interviews: 999, handler: 'CANDIDATE' },
      { profileId: 'a', date: '2027-01-03', bids: 999, interviews: 999, handler: 'CANDIDATE' },
    ],
    '2026-12-31',
    '2027-01-02',
    'day',
  );
  assert.deepEqual(report.series, [
    {
      period: '2026-12-31',
      ...metrics(40, 4),
      ownBids: 10,
      bidderBids: 30,
      selfInterviews: 1,
      candidateInterviews: 3,
    },
    {
      period: '2027-01-01',
      ...metrics(5, 2),
      ownBids: 0,
      bidderBids: 5,
      selfInterviews: 2,
      candidateInterviews: 0,
    },
    { period: '2027-01-02', ...metrics(0, 0), ...emptySources },
  ]);
  const member = buildMemberAnalytics(report.profiles)[0];
  for (const key of ['ownBids', 'bidderBids', 'selfInterviews', 'candidateInterviews'] as const)
    assert.equal(
      report.series.reduce((sum, day) => sum + day[key], 0),
      member[key],
    );
  for (const day of report.series) {
    assert.equal(day.ownBids + day.bidderBids, day.bids);
    assert.equal(day.selfInterviews + day.candidateInterviews, day.interviews);
  }
});

test('member chart combines profiles by owner ID and splits sources within inclusive dates', () => {
  const report = buildProfileAnalytics(
    profiles.map((profile) => ({ ...profile, ownerName: 'Same member name' })),
    [
      { profileId: 'a', date: '2026-12-30', bids: 999, interviews: 999, handler: 'MEMBER' },
      { profileId: 'a', date: '2026-12-31', bids: 30, interviews: 1, handler: 'MEMBER' },
      { profileId: 'empty', date: '2027-01-01', bids: 10, interviews: 3, handler: 'CANDIDATE' },
      { profileId: 'a', date: '2027-01-02', bids: 999, interviews: 999, handler: 'CANDIDATE' },
      { profileId: 'hidden', date: '2027-01-01', bids: 999, interviews: 999, handler: 'MEMBER' },
    ],
    '2026-12-31',
    '2027-01-01',
    'day',
  );
  const members = buildMemberAnalytics(report.profiles);
  assert.equal(members.length, 2);
  assert.deepEqual(members[0], {
    id: 'owner-a',
    name: 'Same member name',
    adminName: 'Team',
    bids: 40,
    ownBids: 10,
    bidderBids: 30,
    interviews: 4,
    selfInterviews: 1,
    candidateInterviews: 3,
  });
  assert.deepEqual(members[1], {
    id: 'owner-b',
    name: 'Same member name',
    adminName: 'Team',
    bids: 0,
    ownBids: 0,
    bidderBids: 0,
    interviews: 0,
    selfInterviews: 0,
    candidateInterviews: 0,
  });
  const reclassified = buildMemberAnalytics(
    report.profiles.map((profile) => ({ ...profile, usesBidder: false })),
  );
  assert.equal(reclassified[0].ownBids, 40);
  assert.equal(reclassified[0].bidderBids, 0);
  assert.equal(reclassified[0].selfInterviews, 1);
  assert.equal(reclassified[0].candidateInterviews, 3);
});
