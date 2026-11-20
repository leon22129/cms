import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ContactRound } from 'lucide-react';
import type { Options } from '../shared/types';
import type { AnalyticsPeriod, ProfileAnalytics } from '../shared/profile-analytics';
import { addDays, dateInZone, weekStart } from '../shared/time';
import { queryString } from './api';
import { useCurrentTime, useData, useTimeZone } from './hooks';
import { Empty, ErrorState, Field, Loading, ScopeFilters } from './components';
import { ProfileValueBadge } from './ProfileValueBadge';
import { ProfileOwnerTree } from './ProfileOwnerTree';
import { BidderBadge, BidderFilter } from './BidderStatus';
import './profiles.css';

export function ProfileAnalyticsPanel({
  profileId,
  showScope = true,
  title,
  layout = 'table',
  initialPeriod = 'month',
  showBidderFilter = false,
  adminOwnedOnly = false,
}: {
  profileId?: string;
  showScope?: boolean;
  title?: string;
  layout?: 'table' | 'tree';
  initialPeriod?: AnalyticsPeriod;
  showBidderFilter?: boolean;
  adminOwnedOnly?: boolean;
}) {
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [params] = useSearchParams();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const from =
    range?.from ??
    (initialPeriod === 'day'
      ? today
      : initialPeriod === 'week'
        ? weekStart(today)
        : `${today.slice(0, 7)}-01`);
  const to = range?.to ?? (initialPeriod === 'week' ? addDays(weekStart(today), 6) : today);
  const { data: options } = useData<Options>('/options');
  const adminId = profileId ? undefined : params.get('adminId') || undefined;
  const ownerId = profileId || adminOwnedOnly ? undefined : params.get('ownerId') || undefined;
  const ownerRole = adminOwnedOnly ? 'ADMIN' : undefined;
  const usesBidder = profileId ? undefined : params.get('usesBidder') || undefined;
  const { data, loading, error, retry } = useData<ProfileAnalytics>(
    `/profile-analytics${queryString({ from, to, timeZone, profileId, adminId, ownerId, ownerRole, usesBidder })}`,
  );
  const preset = (value: AnalyticsPeriod) => {
    setRange(
      value === initialPeriod
        ? null
        : {
            from:
              value === 'day'
                ? today
                : value === 'week'
                  ? weekStart(today)
                  : `${today.slice(0, 7)}-01`,
            to: value === 'week' ? addDays(weekStart(today), 6) : today,
          },
    );
  };
  return (
    <section className="panel profile-analytics">
      <div className="panel-heading">
        <div>
          <h2>{title || 'Profile analytics'}</h2>
          <p>
            {from === today && to === today
              ? "Today's bid and interview counts."
              : `Bid and interview counts from ${from} to ${to}, including both dates.`}
          </p>
          <p>
            Interviews use their scheduled date in {timeZone}; cancelled interviews are excluded.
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
        {!profileId && showScope && (
          <ScopeFilters options={options} showOwner={!adminOwnedOnly} />
        )}
        {showBidderFilter && <BidderFilter />}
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
      ) : layout === 'tree' ? (
        <div className="profile-analytics-tree">
          <ProfileOwnerTree
            key={JSON.stringify([from, to, profileId, adminId, ownerId, ownerRole, usesBidder])}
            profiles={data.profiles}
            label="Bid and interview counts by owner"
            ownerDetail={(owned) => (
              <>
                <span>
                  Bids{' '}
                  <ProfileValueBadge
                    value={owned.reduce((total, profile) => total + profile.bids, 0)}
                  />
                </span>
                <span>
                  Interviews{' '}
                  <ProfileValueBadge
                    value={owned.reduce((total, profile) => total + profile.interviews, 0)}
                  />
                </span>
              </>
            )}
            renderProfile={(profile) => (
              <div className="profile-tree-row analytics-tree-row">
                <div className="profile-tree-name">
                  <ContactRound size={18} aria-hidden="true" />
                  <div>
                    <Link className="text-link" to={`/profiles/${profile.id}`}>
                      {profile.name}
                    </Link>
                    <BidderBadge usesBidder={profile.usesBidder} />
                  </div>
                </div>
                <dl className="profile-tree-facts bid-tree-facts">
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
                  <td>
                    <ProfileValueBadge value={profile.bids} />
                  </td>
                  <td>
                    <ProfileValueBadge value={profile.interviews} />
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
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
