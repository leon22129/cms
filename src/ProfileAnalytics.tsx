import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Options } from '../shared/types';
import type {
  AnalyticsPeriod,
  ProfileAnalytics,
  ProfileMetrics,
} from '../shared/profile-analytics';
import { addDays, dateInZone, weekStart } from '../shared/time';
import { queryString } from './api';
import { useCurrentTime, useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Field, Loading, ScopeFilters, exportCsv } from './components';
import './profiles.css';
import { BidderBadge, BidderFilter, bidderLabel, bidderClass } from './BidderStatus';

const number = (value: number | null, percent = false) =>
  value === null
    ? '—'
    : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${percent ? '%' : ''}`;
const columns = (
  <>
    <th>Bids</th>
    <th>Interviews</th>
    <th>Scheduling rate</th>
    <th>Bids / interview</th>
  </>
);
function Cells({ row }: { row: ProfileMetrics }) {
  return (
    <>
      <td>{number(row.bids)}</td>
      <td>{number(row.interviews)}</td>
      <td>{number(row.schedulingRate, true)}</td>
      <td>{number(row.bidsPerInterview)}</td>
    </>
  );
}
const chartMetrics = {
  bids: 'Bid count',
  interviews: 'Interview count',
  schedulingRate: 'Scheduling rate (%)',
  bidsPerInterview: 'Bids per interview',
};

export function ProfileAnalyticsPanel({
  profileId,
  dashboard = false,
  showScope = true,
}: {
  profileId?: string;
  dashboard?: boolean;
  showScope?: boolean;
}) {
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [params] = useSearchParams();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [period, setPeriod] = useState<AnalyticsPeriod>('day');
  const [selected, setSelected] = useState('');
  const [metric, setMetric] = useState<keyof typeof chartMetrics>('bids');
  const { data: options } = useData<Options>('/options');
  const adminId = profileId ? undefined : params.get('adminId') || undefined;
  const ownerId = profileId ? undefined : params.get('ownerId') || undefined;
  const usesBidder = profileId ? undefined : params.get('usesBidder') || undefined;
  const visibleOptions = (options?.profiles || []).filter((p) => {
    const owner = [...(options?.users || []), ...(options?.admins || [])].find(
      (u) => u.id === p.ownerId,
    );
    return (
      (!ownerId || p.ownerId === ownerId) &&
      (usesBidder === undefined || String(p.usesBidder) === usesBidder) &&
      (!adminId || owner?.adminId === adminId || owner?.id === adminId)
    );
  });
  const filterProfile =
    profileId || (visibleOptions.some((p) => p.id === selected) ? selected : undefined);
  const { data, loading, error, retry } = useData<ProfileAnalytics>(
    `/profile-analytics${queryString({ from, to, period, timeZone, profileId: filterProfile, adminId, ownerId, usesBidder })}`,
  );
  const preset = (value: AnalyticsPeriod) => {
    setFrom(
      value === 'day' ? today : value === 'week' ? weekStart(today) : `${today.slice(0, 7)}-01`,
    );
    setTo(value === 'week' ? addDays(weekStart(today), 6) : today);
    setPeriod(value);
  };
  const profileById = new Map(data?.profiles.map((p) => [p.id, p]));
  const bidderGroups = (data?.bidderGroups || []).filter(
    (group) => usesBidder === undefined || String(group.usesBidder) === usesBidder,
  );
  const chartMaximum = Math.max(
    1,
    ...bidderGroups.flatMap((group) => group.series.map((row) => row[metric] || 0)),
  );
  return (
    <section className="panel profile-analytics">
      <div className="panel-heading">
        <div>
          <h2>{dashboard ? 'Interviews & bids by profile' : 'Profile analytics'}</h2>
          <p>Compare activity across the selected dates.</p>
        </div>
      </div>
      <div className="analytics-controls">
        <Field label="Start date">
          <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="End date">
          <input
            type="date"
            required
            min={from}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <Field label="Group by">
          <select
            aria-label="Group by"
            value={period}
            onChange={(e) => setPeriod(e.target.value as AnalyticsPeriod)}
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </select>
        </Field>
        {!profileId && (
          <Field label="Profile">
            <select
              aria-label="Profile"
              value={filterProfile || ''}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">All profiles</option>
              {visibleOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ·{' '}
                  {
                    [...(options?.users || []), ...(options?.admins || [])].find(
                      (u) => u.id === p.ownerId,
                    )?.name
                  }
                </option>
              ))}
            </select>
          </Field>
        )}
        {!profileId && !dashboard && showScope && <ScopeFilters options={options} />}
        {!profileId && showScope && <BidderFilter />}
      </div>
      <div className="analytics-presets" role="group" aria-label="Date range shortcuts">
        {(['day', 'week', 'month'] as const).map((p) => (
          <button key={p} type="button" className="date-shortcut" onClick={() => preset(p)}>
            {p === 'day' ? 'Today' : p === 'week' ? 'This week' : 'This month'}
          </button>
        ))}
      </div>
      <p className="analytics-explanation">
        Interviews use their scheduled date in {timeZone}; cancelled interviews are excluded.
        Scheduling rate = interviews ÷ bids × 100. Bids / interview = bids ÷ interviews. Weeks start
        Monday. Rates compare activity in this period, including repeat interview rounds; they can
        exceed 100%. A dash means the denominator is zero. Bidder groups use each profile’s current
        Uses bidder setting.
      </p>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        data && (
          <>
            <div className="analytics-totals">
              {[
                ['Bids', number(data.totals.bids)],
                ['Interviews', number(data.totals.interviews)],
                ['Scheduling rate', number(data.totals.schedulingRate, true)],
                ['Bids / interview', number(data.totals.bidsPerInterview)],
              ].map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="table-scroll">
              <table className="data-table bidder-comparison">
                <caption>Bidder comparison</caption>
                <thead>
                  <tr>
                    <th>Profile group</th>
                    <th>Profiles</th>
                    {columns}
                  </tr>
                </thead>
                <tbody>
                  {bidderGroups.map((group) => (
                    <tr key={String(group.usesBidder)} data-bidder-use={String(group.usesBidder)}>
                      <td>
                        <BidderBadge usesBidder={group.usesBidder} />
                      </td>
                      <td>{group.profileCount}</td>
                      <Cells row={group} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.unlinkedInterviews > 0 && (
              <p className="analytics-explanation">
                {data.unlinkedInterviews} interviews in this period have no profile and are excluded
                from these totals.{' '}
                <Link to="/interviews?status=all" className="text-link">
                  Edit interviews to assign profiles.
                </Link>
              </p>
            )}
            {!data.profiles.length ? (
              <Empty
                title="No profiles in this selection"
                description="Add a profile or adjust the filters to see its activity."
              />
            ) : (
              <>
                {!dashboard && (
                  <>
                    <div className="analytics-chart-heading">
                      <h3>Activity by {period}</h3>
                      <Field label="Chart metric">
                        <select
                          aria-label="Chart metric"
                          value={metric}
                          onChange={(e) => setMetric(e.target.value as keyof typeof chartMetrics)}
                        >
                          {Object.entries(chartMetrics).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                    <div className="bidder-chart-legend">
                      {bidderGroups.map((group) => (
                        <BidderBadge key={String(group.usesBidder)} usesBidder={group.usesBidder} />
                      ))}
                    </div>
                    <div
                      className="analytics-chart"
                      role="img"
                      aria-label={`${chartMetrics[metric]} by ${period}, comparing profiles using a bidder with profiles not using a bidder. Exact values are in the period totals table below.`}
                    >
                      {data.series.map((row, index) => (
                        <div
                          className="analytics-column"
                          key={row.period}
                          title={`${row.period}: ${number(row[metric], metric === 'schedulingRate')}`}
                        >
                          <div className="bidder-chart-bars">
                            {bidderGroups.map((group) => (
                              <div
                                className={bidderClass(group.usesBidder)}
                                key={String(group.usesBidder)}
                                title={`${row.period} · ${bidderLabel(group.usesBidder)}: ${number(group.series[index][metric], metric === 'schedulingRate')}`}
                              >
                                <span className="analytics-bar-value">
                                  {number(group.series[index][metric], metric === 'schedulingRate')}
                                </span>
                                <div className="analytics-bar-track">
                                  <span
                                    style={{
                                      height: `${((group.series[index][metric] || 0) / chartMaximum) * 100}%`,
                                    }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                          <small>{row.period.slice(5)}</small>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <div className="table-scroll">
                  <table className="data-table profile-metrics">
                    <caption>
                      Totals per profile · {from} to {to}
                    </caption>
                    <thead>
                      <tr>
                        <th>Profile</th>
                        <th>Owner</th>
                        <th>Bidder use</th>
                        {columns}
                      </tr>
                    </thead>
                    <tbody>
                      {data.profiles.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <Link className="text-link" to={`/profiles/${p.id}`}>
                              {p.name}
                            </Link>
                          </td>
                          <td>{p.ownerName}</td>
                          <td>
                            <BidderBadge usesBidder={p.usesBidder} />
                          </td>
                          <Cells row={p} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!dashboard && (
                  <>
                    <details className="analytics-details">
                      <summary>Period totals</summary>
                      <div className="table-scroll">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>
                                {period === 'day'
                                  ? 'Date'
                                  : `${period === 'week' ? 'Week' : 'Month'} starting`}
                              </th>
                              <th>Profile group</th>
                              {columns}
                            </tr>
                          </thead>
                          <tbody>
                            {data.series.map((row, index) => (
                              <Fragment key={row.period}>
                                <tr>
                                  <td>{row.period}</td>
                                  <td>All selected profiles</td>
                                  <Cells row={row} />
                                </tr>
                                {bidderGroups.map((group) => (
                                  <tr key={String(group.usesBidder)}>
                                    <td>{row.period}</td>
                                    <td>
                                      <BidderBadge usesBidder={group.usesBidder} />
                                    </td>
                                    <Cells row={group.series[index]} />
                                  </tr>
                                ))}
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                    <details className="analytics-details">
                      <summary>Activity per profile and {period}</summary>
                      <button
                        className="btn btn-secondary btn-small"
                        onClick={() =>
                          exportCsv(
                            'profile-analytics.csv',
                            [
                              'Period starting',
                              'Profile',
                              'Owner',
                              'Bidder use',
                              'Bids',
                              'Interviews',
                              'Scheduling rate (%)',
                              'Bids per interview',
                            ],
                            data.breakdown.map((row) => [
                              row.period,
                              profileById.get(row.profileId)?.name,
                              profileById.get(row.profileId)?.ownerName,
                              bidderLabel(profileById.get(row.profileId)!.usesBidder),
                              row.bids,
                              row.interviews,
                              row.schedulingRate,
                              row.bidsPerInterview,
                            ]),
                          )
                        }
                      >
                        Export CSV
                      </button>
                      <div className="table-scroll">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Period starting</th>
                              <th>Profile</th>
                              <th>Bidder use</th>
                              {columns}
                            </tr>
                          </thead>
                          <tbody>
                            {data.breakdown.map((row) => (
                              <tr key={`${row.period}:${row.profileId}`}>
                                <td>{row.period}</td>
                                <td>
                                  <Link className="text-link" to={`/profiles/${row.profileId}`}>
                                    {profileById.get(row.profileId)?.name}
                                  </Link>
                                </td>
                                <td>
                                  <BidderBadge
                                    usesBidder={profileById.get(row.profileId)!.usesBidder}
                                  />
                                </td>
                                <Cells row={row} />
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {!data.breakdown.length && (
                        <p className="analytics-explanation">
                          No bids or interviews in this period.
                        </p>
                      )}
                    </details>
                  </>
                )}
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
