import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Options } from '../shared/types';
import type { AnalyticsPeriod, ProfileAnalytics } from '../shared/profile-analytics';
import { addDays, dateInZone, weekStart } from '../shared/time';
import { queryString } from './api';
import { useCurrentTime, useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Field, Loading, ScopeFilters } from './components';
import './profiles.css';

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
  const { data: options } = useData<Options>('/options');
  const adminId = profileId ? undefined : params.get('adminId') || undefined;
  const ownerId = profileId ? undefined : params.get('ownerId') || undefined;
  const usesBidder = profileId ? undefined : params.get('usesBidder') || undefined;
  const { data, loading, error, retry } = useData<ProfileAnalytics>(
    `/profile-analytics${queryString({ from, to, timeZone, profileId, adminId, ownerId, usesBidder })}`,
  );
  const preset = (value: AnalyticsPeriod) => {
    setFrom(
      value === 'day' ? today : value === 'week' ? weekStart(today) : `${today.slice(0, 7)}-01`,
    );
    setTo(value === 'week' ? addDays(weekStart(today), 6) : today);
  };
  return (
    <section className="panel profile-analytics">
      <div className="panel-heading">
        <div>
          <h2>{dashboard ? 'Bids & interviews by profile' : 'Profile analytics'}</h2>
          <p>Bid and interview counts for the selected dates, including both dates.</p>
        </div>
      </div>
      <div className="analytics-controls">
        <Field label="Start date">
          <input
            type="date"
            required
            max={to}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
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
        {!profileId && !dashboard && showScope && <ScopeFilters options={options} />}
      </div>
      <div className="analytics-presets" role="group" aria-label="Date range shortcuts">
        {(['day', 'week', 'month'] as const).map((p) => (
          <button key={p} type="button" className="date-shortcut" onClick={() => preset(p)}>
            {p === 'day' ? 'Today' : p === 'week' ? 'This week' : 'This month'}
          </button>
        ))}
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : !data?.profiles.length ? (
        <Empty title="No profiles to show" description="No profiles match the current selection." />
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
                  title={`By scheduled date in ${timeZone}; cancelled interviews are excluded.`}
                >
                  Interview count
                </th>
              </tr>
            </thead>
            <tbody>
              {data.profiles.map((profile) => (
                <tr key={profile.id}>
                  <th scope="row">
                    <Link className="text-link" to={`/profiles/${profile.id}`}>
                      {profile.name}
                    </Link>
                    <small className="profile-subtext">{profile.ownerName}</small>
                  </th>
                  <td>{profile.bids.toLocaleString()}</td>
                  <td>{profile.interviews.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td>{data.totals.bids.toLocaleString()}</td>
                <td>{data.totals.interviews.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
