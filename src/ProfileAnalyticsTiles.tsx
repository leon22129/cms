import { useId } from 'react';
import { Link } from 'react-router-dom';
import { ChartNoAxesCombined } from 'lucide-react';
import type { ProfileAnalytics } from '../shared/profile-analytics';
import { Avatar } from './components';
import { BidInterviewRate } from './BidInterviewRate';
import { ProfileValueBadge } from './ProfileValueBadge';
import { useAuth } from './hooks';
import './analytics-tiles.css';

interface AnalyticsOwner {
  id: string;
  name: string;
  profiles: ProfileAnalytics['profiles'];
  profileCount: number;
  bids: number;
  interviews: number;
}

function CountAndRate({ bids, interviews }: { bids: number; interviews: number }) {
  return (
    <>
      <div>
        <dt>Bids</dt>
        <dd>
          <ProfileValueBadge value={bids} />
        </dd>
      </div>
      <div>
        <dt>Interviews</dt>
        <dd>
          <ProfileValueBadge value={interviews} />
        </dd>
      </div>
      <div>
        <dt title="Bids per interview">Rate</dt>
        <dd>
          <BidInterviewRate bids={bids} interviews={interviews} />
        </dd>
      </div>
    </>
  );
}

export function ProfileAnalyticsTiles({
  data,
  detailSearch,
}: {
  data: ProfileAnalytics;
  detailSearch: string;
}) {
  const id = useId();
  const { user } = useAuth();
  const teamsById = new Map<
    string,
    {
      id: string;
      name: string;
      owners: Map<string, AnalyticsOwner>;
      bids: number;
      interviews: number;
    }
  >();
  for (const profile of data.profiles) {
    const team = teamsById.get(profile.adminId) ?? {
      id: profile.adminId,
      name: profile.adminName,
      owners: new Map<string, AnalyticsOwner>(),
      bids: 0,
      interviews: 0,
    };
    const owner = team.owners.get(profile.ownerId) ?? {
      id: profile.ownerId,
      name: profile.ownerName,
      profiles: [],
      profileCount: 0,
      bids: 0,
      interviews: 0,
    };
    if (profile.status?.toLowerCase().trim() !== 'deprecated') owner.profiles.push(profile);
    if (!profile.unlinked && profile.status?.toLowerCase().trim() !== 'deprecated') {
      owner.profileCount++;
    }
    owner.bids += profile.bids;
    owner.interviews += profile.interviews;
    team.owners.set(owner.id, owner);
    team.bids += profile.bids;
    team.interviews += profile.interviews;
    teamsById.set(team.id, team);
  }
  const byInterviews = (
    a: { id: string; name: string; interviews: number },
    b: { id: string; name: string; interviews: number },
  ) => b.interviews - a.interviews || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const byRate = (
    a: ProfileAnalytics['profiles'][number],
    b: ProfileAnalytics['profiles'][number],
  ) =>
    (a.bidsPerInterview ?? Infinity) - (b.bidsPerInterview ?? Infinity) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id);
  const teams = [...teamsById.values()].sort(byInterviews);
  return (
    <div className="analytics-tiles">
      <p className="analytics-tiles-note">
        Rate = bids per interview, sorted lowest first. Totals include activity from deprecated
        profiles.
      </p>
      {teams.map((team) => (
        <section
          className="analytics-team"
          key={team.id}
          data-team-id={team.id}
          aria-labelledby={`${id}-team-${team.id}`}
        >
          <div className="analytics-team-heading">
            <div className="analytics-team-title">
              <h3 id={`${id}-team-${team.id}`}>{team.name}</h3>
              <span>
                {team.owners.size} {team.owners.size === 1 ? 'user' : 'users'}
              </span>
            </div>
            <dl className="analytics-team-totals" aria-label={`${team.name} totals`}>
              <CountAndRate bids={team.bids} interviews={team.interviews} />
            </dl>
          </div>
          <ul className="analytics-user-grid" role="list" aria-label={`${team.name} users`}>
            {[...team.owners.values()].sort(byInterviews).map((owner) => (
              <li className="stat-card analytics-user-tile" key={owner.id} data-owner-id={owner.id}>
                <div className="analytics-user-heading">
                  <div>
                    <h4>{owner.name}</h4>
                    <span>
                      {owner.profileCount} {owner.profileCount === 1 ? 'profile' : 'profiles'}
                    </span>
                  </div>
                  <div className="analytics-user-actions">
                    {user?.role === 'SUPER_ADMIN' && (
                      <Link
                        className="icon-button"
                        to={`/analytics/${encodeURIComponent(owner.id)}${detailSearch}`}
                        aria-label={`View details for ${owner.name}`}
                        title={`View details for ${owner.name}`}
                      >
                        <ChartNoAxesCombined size={18} aria-hidden="true" />
                      </Link>
                    )}
                    <Avatar name={owner.name} photo={data.ownerAvatars?.[owner.id]} size="small" />
                  </div>
                </div>
                <div
                  className="analytics-profile-list"
                  role="region"
                  aria-label={`${owner.name}'s profile counts`}
                  tabIndex={0}
                >
                  <table className="analytics-profile-table">
                    <caption className="visually-hidden">{owner.name}'s profiles</caption>
                    <thead>
                      <tr>
                        <th scope="col">Profile</th>
                        <th scope="col">Bids</th>
                        <th scope="col">Interviews</th>
                        <th
                          scope="col"
                          title="Bids per interview, lowest first"
                          aria-sort="ascending"
                        >
                          Rate <span aria-hidden="true">↑</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {owner.profiles.sort(byRate).map((profile) => (
                        <tr
                          key={profile.id}
                          data-profile-id={profile.id}
                          aria-label={`${profile.name} counts and rate`}
                        >
                          <th scope="row">
                            {profile.unlinked ? (
                              profile.name
                            ) : (
                              <Link className="text-link" to={`/profiles/${profile.id}`}>
                                {profile.name}
                              </Link>
                            )}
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
                    <tfoot className="analytics-user-total">
                      <tr aria-label={`${owner.name} totals`}>
                        <th scope="row">Total</th>
                        <td>
                          <ProfileValueBadge value={owner.bids} />
                        </td>
                        <td>
                          <ProfileValueBadge value={owner.interviews} />
                        </td>
                        <td>
                          <BidInterviewRate bids={owner.bids} interviews={owner.interviews} />
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="analytics-overall-totals">
        <strong>Total</strong>
        <dl className="analytics-team-totals" aria-label="Bid and interview totals">
          <CountAndRate bids={data.totals.bids} interviews={data.totals.interviews} />
        </dl>
      </div>
    </div>
  );
}
