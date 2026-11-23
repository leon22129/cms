import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProfileAnalytics, metrics } from '../shared/profile-analytics';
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
  assert.deepEqual(result.series[2], { period: '2027-01-02', ...metrics(0, 0) });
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
    { period: '2026-12-28', ...metrics(40, 3) },
    { period: '2027-01-04', ...metrics(0, 1) },
  ]);
  assert.equal(weekly.breakdown.length, 3);
  const monthly = buildProfileAnalytics(profiles, facts, '2027-01-01', '2027-01-04', 'month');
  assert.deepEqual(monthly.series, [{ period: '2027-01-01', ...metrics(30, 4) }]);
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
    assert.deepEqual(changed.series, result.series);
    assert.deepEqual(changed.breakdown, result.breakdown);
    assert.equal(result.profiles[0].usesBidder, true);
    assert.equal(changed.profiles[0].usesBidder, false);
  }
});
