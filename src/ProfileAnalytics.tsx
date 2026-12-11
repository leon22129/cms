import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ContactRound } from 'lucide-react';
import type { Options } from '../shared/types';
import type { AnalyticsPeriod, ProfileAnalytics } from '../shared/profile-analytics';
import { addDays, dateInZone, validDateKey, weekStart } from '../shared/time';
import { queryString } from './api';
import { useAuth, useCurrentTime, useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Field, Loading, ScopeFilters } from './components';
import { ProfileValueBadge } from './ProfileValueBadge';
import { ProfileOwnerTree } from './ProfileOwnerTree';
import { BidderBadge, BidderFilter } from './BidderStatus';
import { BidInterviewRate } from './BidInterviewRate';
import { ProfileAnalyticsTiles } from './ProfileAnalyticsTiles';
import { BidInterviewChart } from './BidInterviewChart';
import { DailyBidInterviewChart } from './DailyBidInterviewChart';
import './profiles.css';

export function ProfileAnalyticsPanel({
  profileId,
  memberId,
  showScope = true,
  title,
  layout = 'table',
  initialPeriod = 'month',
  showBidderFilter = false,
  showChartAdminFilter = false,
}: {
  profileId?: string;
  memberId?: string;
  showScope?: boolean;
  title?: string;
  layout?: 'table' | 'tree' | 'tiles' | 'chart' | 'daily-chart';
  initialPeriod?: AnalyticsPeriod;
  showBidderFilter?: boolean;
  showChartAdminFilter?: boolean;
}) {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const yesterday = addDays(today, -1);
  const thisWeekFrom = weekStart(today);
  const presets = {
    day: { label: 'Yesterday', from: yesterday, to: yesterday },
    week: { label: 'This week', from: thisWeekFrom, to: addDays(thisWeekFrom, 6) },
    lastWeek: {
      label: 'Last week',
      from: addDays(thisWeekFrom, -7),
      to: addDays(thisWeekFrom, -1),
    },
    month: { label: 'This month', from: `${today.slice(0, 7)}-01`, to: today },
  };
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState<keyof typeof presets>(initialPeriod);
  const [interviewScale, setInterviewScale] = useState(20);
  const [groupChartByAdmin, setGroupChartByAdmin] = useState(false);
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const keepDatesInUrl = layout === 'tiles' || layout === 'daily-chart';
  const urlFrom = params.get('from');
  const urlTo = params.get('to');
  const range = keepDatesInUrl
    ? validDateKey(urlFrom) && validDateKey(urlTo)
      ? { from: urlFrom, to: urlTo }
      : null
    : customRange;
  const { from, to } = range ?? presets[period];
  const setRange = (next: { from: string; to: string } | null) => {
    if (!keepDatesInUrl) return setCustomRange(next);
    const search = new URLSearchParams(params);
    if (next) {
      search.set('from', next.from);
      search.set('to', next.to);
    } else {
      search.delete('from');
      search.delete('to');
    }
    setParams(search, { replace: true });
  };
  const detailParams = new URLSearchParams(params);
  detailParams.set('from', from);
  detailParams.set('to', to);
  const { data: options } = useData<Options>('/options');
  const adminId = profileId || memberId ? undefined : params.get('adminId') || undefined;
  const ownerId = memberId || (profileId ? undefined : params.get('ownerId') || undefined);
  const usesBidder = profileId ? undefined : params.get('usesBidder') || undefined;
  const { data, loading, error, retry } = useData<ProfileAnalytics>(
    `/profile-analytics${queryString({ from, to, timeZone, profileId, adminId, ownerId, usesBidder })}`,
  );
  return (
    <section className="panel profile-analytics">
      <div className="panel-heading">
        <div>
          <h2>
            {title ||
              (memberId && data?.profiles[0]
                ? `${data.profiles[0].ownerName}'s bid & interview counts`
                : 'Profile analytics')}
          </h2>
          <p>
            {from === yesterday && to === yesterday
              ? "Yesterday's bid and interview counts."
              : `Bid and interview counts from ${from} to ${to}, including both dates.`}
          </p>
          <p>
            Interviews use their scheduled date; cancelled interviews are excluded.
          </p>
        </div>
      </div>
      <div className="analytics-controls">
        <Field label="Start date">
          <input
            type="date"
            required
            max={to}
            value={from}
            onChange={(e) => setRange({ from: e.target.value, to })}
          />
        </Field>
        <Field label="End date">
          <input
            type="date"
            required
            min={from}
            value={to}
            onChange={(e) => setRange({ from, to: e.target.value })}
          />
        </Field>
        {!profileId && !memberId && showScope && <ScopeFilters options={options} />}
        {showBidderFilter && <BidderFilter />}
      </div>
      <div className="analytics-presets" role="group" aria-label="Date range shortcuts">
        {(['day', 'week', 'lastWeek', 'month'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className="date-shortcut"
            aria-pressed={
              keepDatesInUrl
                ? from === presets[p].from && to === presets[p].to
                : !range && period === p
            }
            onClick={() => {
              setPeriod(p);
              setRange(keepDatesInUrl ? presets[p] : null);
            }}
          >
            {presets[p].label}
          </button>
        ))}
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : !data?.profiles.length ? (
        <Empty title="No profiles to show" description="No profiles match the current selection." />
      ) : layout === 'daily-chart' ? (
        <DailyBidInterviewChart
          key={memberId}
          data={data}
          interviewScale={interviewScale}
          onInterviewScaleChange={setInterviewScale}
        />
      ) : layout === 'chart' ? (
        <BidInterviewChart
          data={data}
          admins={
            user?.role === 'SUPER_ADMIN'
              ? (options?.admins || []).filter(
                  (admin) =>
                    (!adminId || admin.id === adminId) && (!ownerId || admin.id === ownerId),
                )
              : []
          }
          showAdminFilter={showChartAdminFilter}
          groupByAdmin={groupChartByAdmin}
          onGroupByAdminChange={setGroupChartByAdmin}
          interviewScale={interviewScale}
          onInterviewScaleChange={setInterviewScale}
        />
      ) : layout === 'tiles' ? (
        <ProfileAnalyticsTiles data={data} detailSearch={`?${detailParams}`} />
      ) : layout === 'tree' ? (
        <div className="profile-analytics-tree">
          <ProfileOwnerTree
            key={JSON.stringify([from, to, profileId, adminId, ownerId, usesBidder])}
            profiles={data.profiles}
            label="Bid and interview counts by owner"
            ownerDetail={(owned) => {
              const bids = owned.reduce((total, profile) => total + profile.bids, 0);
              const interviews = owned.reduce((total, profile) => total + profile.interviews, 0);
              return (
                <>
                  <span>
                    Bids <ProfileValueBadge value={bids} />
                  </span>
                  <span>
                    Interviews <ProfileValueBadge value={interviews} />
                  </span>
                  <span>
                    Rate <BidInterviewRate bids={bids} interviews={interviews} />
                  </span>
                </>
              );
            }}
            renderProfile={(profile) => (
              <div className="profile-tree-row analytics-tree-row">
                <div className="profile-tree-name">
                  <ContactRound size={18} aria-hidden="true" />
                  <div>
                    {profile.unlinked ? (
                      profile.name
                    ) : (
                      <Link className="text-link" to={`/profiles/${profile.id}`}>
                        {profile.name}
                      </Link>
                    )}
                    <BidderBadge usesBidder={profile.usesBidder} />
                  </div>
                </div>
                <dl className="profile-tree-facts analytics-tree-facts">
                  <div>
                    <dt>Bid count</dt>
                    <dd>
                      <ProfileValueBadge value={profile.bids} />
                    </dd>
                  </div>
                  <div>
                    <dt>Interview count</dt>
                    <dd>
                      <ProfileValueBadge value={profile.interviews} />
                    </dd>
                  </div>
                  <div>
                    <dt title="Bids per interview">Rate</dt>
                    <dd>
                      <BidInterviewRate bids={profile.bids} interviews={profile.interviews} />
                    </dd>
                  </div>
                </dl>
              </div>
            )}
            footer={
              <dl className="profile-tree-totals" aria-label="Bid and interview totals">
                <div>
                  <dt>Total bids</dt>
                  <dd>
                    <ProfileValueBadge value={data.totals.bids} />
                  </dd>
                </div>
                <div>
                  <dt>Total interviews</dt>
                  <dd>
                    <ProfileValueBadge value={data.totals.interviews} />
                  </dd>
                </div>
                <div>
                  <dt title="Bids per interview">Rate</dt>
                  <dd>
                    <BidInterviewRate bids={data.totals.bids} interviews={data.totals.interviews} />
                  </dd>
                </div>
              </dl>
            }
          />
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table profile-metrics">
            <caption>
              {from} to {to}
            </caption>
            <thead>
              <tr>
                <th scope="col">Profile</th>
                <th scope="col">Bid count</th>
                <th
                  scope="col"
                  title="By scheduled date; cancelled interviews are excluded."
                >
                  Interview count
                </th>
                <th scope="col" title="Bids per interview">
                  Rate
                </th>
              </tr>
            </thead>
            <tbody>
              {data.profiles.map((profile) => (
                <tr key={profile.id}>
                  <th scope="row">
                    {profile.unlinked ? (
                      profile.name
                    ) : (
                      <Link className="text-link" to={`/profiles/${profile.id}`}>
                        {profile.name}
                      </Link>
                    )}
                    <small className="profile-subtext">{profile.ownerName}</small>
                  </th>
                  <td>
                    <ProfileValueBadge value={profile.bids} />
                  </td>
                  <td>
                    <ProfileValueBadge value={profile.interviews} />
                  </td>
                  <td>
                    <BidInterviewRate bids={profile.bids} interviews={profile.interviews} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td>
                  <ProfileValueBadge value={data.totals.bids} />
                </td>
                <td>
                  <ProfileValueBadge value={data.totals.interviews} />
                </td>
                <td>
                  <BidInterviewRate bids={data.totals.bids} interviews={data.totals.interviews} />
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
