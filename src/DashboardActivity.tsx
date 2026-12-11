import type { DashboardActivity as Activity } from '../shared/types';
import { labels } from '../shared/types';
import { formatDate } from '../shared/time';
import { Avatar, Empty } from './components';
import { ProfileValueBadge } from './ProfileValueBadge';
import './dashboard.css';

export const interviewPeriods = {
  day: {
    button: 'Last work day',
    label: 'Last work day interviews',
    key: 'interviewsLastWorkDay',
    note: 'Interview rounds scheduled on the last day with work',
  },
  week: {
    button: 'This week',
    label: "This week's interviews",
    key: 'interviewsWeek',
    note: 'Interview rounds scheduled Monday–Sunday',
  },
  lastWeek: {
    button: 'Last week',
    label: "Last week's interviews",
    key: 'interviewsLastWeek',
    note: 'Interview rounds scheduled last Monday–Sunday',
  },
  month: {
    button: 'This month',
    label: "This month's interviews",
    key: 'interviewsMonth',
    note: 'Interview rounds scheduled this calendar month',
  },
} as const;

export const bidPeriods = {
  day: {
    label: 'Last work day bids',
    key: 'bidsLastWorkDay',
    note: 'Total bids entered for the last day with work',
  },
  week: {
    label: "This week's bids",
    key: 'bidsWeek',
    note: 'Total bids entered for Monday–Sunday',
  },
  lastWeek: {
    label: "Last week's bids",
    key: 'bidsLastWeek',
    note: 'Total bids entered for last Monday–Sunday',
  },
  month: {
    label: "This month's bids",
    key: 'bidsMonth',
    note: 'Total bids entered for this calendar month',
  },
} as const;

export function DashboardActivity({
  activity,
  period,
  onPeriodChange,
}: {
  activity: Activity;
  period: keyof typeof interviewPeriods;
  onPeriodChange: (period: keyof typeof interviewPeriods) => void;
}) {
  const dateLabel = (date: string) => formatDate(date, { month: 'short', day: 'numeric' });
  const { label: interviewLabel, key: interviewKey } = interviewPeriods[period];
  const { label: bidLabel, key: bidKey } = bidPeriods[period];
  const users = [...activity.users].sort(
    (a, b) =>
      b[interviewKey] - a[interviewKey] ||
      a.ownerName.localeCompare(b.ownerName) ||
      a.ownerId.localeCompare(b.ownerId),
  );
  const teamsById = new Map<
    string,
    { id: string; name: string; users: Activity['users']; interviews: number; bids: number }
  >();
  for (const row of users) {
    const team = teamsById.get(row.adminId) ?? {
      id: row.adminId,
      name: row.adminName,
      users: [],
      interviews: 0,
      bids: 0,
    };
    team.users.push(row);
    team.interviews += row[interviewKey];
    team.bids += row[bidKey];
    teamsById.set(team.id, team);
  }
  const teams = [...teamsById.values()].sort(
    (a, b) =>
      b.interviews - a.interviews || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  return (
    <section className="panel dashboard-activity" aria-labelledby="dashboard-activity-title">
      <div className="panel-heading">
        <div>
          <h2 id="dashboard-activity-title">Bids & interviews by user</h2>
          <p>
            {period === 'day' ? (
              activity.lastWorkDay ? (
                <time dateTime={activity.lastWorkDay}>
                  {formatDate(activity.lastWorkDay, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </time>
              ) : (
                'No previous work recorded'
              )
            ) : period === 'week' ? (
              `${dateLabel(activity.weekFrom)}–${dateLabel(activity.weekTo)}`
            ) : period === 'lastWeek' ? (
              `${dateLabel(activity.lastWeekFrom)}–${dateLabel(activity.lastWeekTo)}`
            ) : (
              `${dateLabel(activity.monthFrom)}–${dateLabel(activity.monthTo)}`
            )}
            {' · '}
            {activity.timeZone}
          </p>
        </div>
        <div className="dashboard-activity-controls">
          <div
            className="dashboard-segmented dashboard-period"
            role="group"
            aria-label="Activity period"
          >
            {(['day', 'week', 'lastWeek', 'month'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="dashboard-period-button"
                aria-pressed={period === value}
                onClick={() => onPeriodChange(value)}
              >
                {interviewPeriods[value].button}
              </button>
            ))}
          </div>
        </div>
      </div>
      {activity.users.length ? (
        <>
          {teams.map((team) => (
            <section
              className="dashboard-team"
              key={team.id}
              data-team-id={team.id}
              aria-labelledby={`dashboard-team-${team.id}`}
            >
              <div className="dashboard-team-heading">
                <div className="dashboard-team-title">
                  <h3 id={`dashboard-team-${team.id}`}>{team.name}</h3>
                  <span>
                    {team.users.length} {team.users.length === 1 ? 'user' : 'users'}
                  </span>
                </div>
                <dl className="dashboard-team-totals" aria-label={`${team.name} activity totals`}>
                  <div>
                    <dt aria-label={interviewLabel}>Interviews</dt>
                    <dd>
                      <ProfileValueBadge value={team.interviews} />
                    </dd>
                  </div>
                  <div>
                    <dt aria-label={bidLabel}>Bids</dt>
                    <dd>
                      <ProfileValueBadge value={team.bids} />
                    </dd>
                  </div>
                </dl>
              </div>
              <ul className="dashboard-user-grid" role="list" aria-label={`${team.name} users`}>
                {team.users.map((row) => (
                  <li
                    className="stat-card dashboard-user-tile"
                    key={row.ownerId}
                    data-owner-id={row.ownerId}
                  >
                    <div className="dashboard-user-heading">
                      <div>
                        <strong>{row.ownerName}</strong>
                        <small>{labels[row.role]}</small>
                      </div>
                      <Avatar name={row.ownerName} photo={row.ownerAvatar} size="small" />
                    </div>
                    <dl className="dashboard-user-metrics">
                      <div className="dashboard-user-interviews">
                        <dt aria-label={interviewLabel}>Interviews</dt>
                        <dd>
                          <ProfileValueBadge value={row[interviewKey]} />
                        </dd>
                      </div>
                      <div className="dashboard-user-bids">
                        <dt aria-label={bidLabel}>Bids</dt>
                        <dd>
                          <ProfileValueBadge value={row[bidKey]} />
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="dashboard-activity-totals">
            <strong>Total</strong>
            <dl aria-label="User activity totals">
              <div>
                <dt aria-label={interviewLabel}>Interviews</dt>
                <dd>
                  <ProfileValueBadge
                    value={activity.users.reduce((sum, row) => sum + row[interviewKey], 0)}
                  />
                </dd>
              </div>
              <div>
                <dt aria-label={bidLabel}>Bids</dt>
                <dd>
                  <ProfileValueBadge
                    value={activity.users.reduce((sum, row) => sum + row[bidKey], 0)}
                  />
                </dd>
              </div>
            </dl>
          </div>
        </>
      ) : (
        <Empty
          title="No users in this view"
          description="Choose another user or admin filter to see their activity."
        />
      )}
      <p className="dashboard-activity-note">
        Bids use their entered dates across all profiles. Interviews use scheduled dates, including
        those without a profile. Cancelled interviews are excluded.
        {period === 'day' &&
          ' Last work day is the latest date before today with bids or interviews in this view.'}
      </p>
    </section>
  );
}
