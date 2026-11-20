import type { DashboardActivity as Activity } from '../shared/types';
import { labels } from '../shared/types';
import { formatDate } from '../shared/time';
import { Avatar, Empty } from './components';
import { ProfileValueBadge } from './ProfileValueBadge';
import './dashboard.css';

export const interviewPeriods = {
  day: {
    button: 'Today',
    label: "Today's interviews",
    key: 'interviewsToday',
    note: 'Interview rounds scheduled today',
  },
  week: {
    button: 'This week',
    label: "This week's interviews",
    key: 'interviewsWeek',
    note: 'Interview rounds scheduled Monday–Sunday',
  },
  month: {
    button: 'This month',
    label: "This month's interviews",
    key: 'interviewsMonth',
    note: 'Interview rounds scheduled this calendar month',
  },
} as const;

export function DashboardActivity({
  activity,
  showBids,
  period,
  onPeriodChange,
}: {
  activity: Activity;
  showBids: boolean;
  period: keyof typeof interviewPeriods;
  onPeriodChange: (period: keyof typeof interviewPeriods) => void;
}) {
  const dateLabel = (date: string) => formatDate(date, { month: 'short', day: 'numeric' });
  const { label: interviewLabel, key: interviewKey } = interviewPeriods[period];
  return (
    <section className="panel dashboard-activity" aria-labelledby="dashboard-activity-title">
      <div className="panel-heading">
        <div>
          <h2 id="dashboard-activity-title">
            {showBids ? 'Bids & interviews by user' : 'Interviews by user'}
          </h2>
          <p>
            {showBids && <>Bids: {dateLabel(activity.date)}. </>}
            Interviews:{' '}
            {period === 'day'
              ? dateLabel(activity.date)
              : period === 'week'
                ? `${dateLabel(activity.weekFrom)}–${dateLabel(activity.weekTo)}`
                : `${dateLabel(activity.monthFrom)}–${dateLabel(activity.monthTo)}`}
            {' · '}
            {activity.timeZone}
          </p>
        </div>
        <div className="dashboard-period" role="group" aria-label="Interview count period">
          <span>Interviews</span>
          {(['day', 'week', 'month'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`btn btn-small ${period === value ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={period === value}
              onClick={() => onPeriodChange(value)}
            >
              {interviewPeriods[value].button}
            </button>
          ))}
        </div>
      </div>
      {activity.users.length ? (
        <div className="table-scroll">
          <table
            className="data-table dashboard-activity-table"
            aria-label={showBids ? 'Bid and interview counts by user' : 'Interview counts by user'}
          >
            <thead>
              <tr>
                <th scope="col">User</th>
                {showBids && <th scope="col">Today's bids</th>}
                <th scope="col">{interviewLabel}</th>
              </tr>
            </thead>
            <tbody>
              {activity.users.map((row) => (
                <tr key={row.ownerId} data-owner-id={row.ownerId}>
                  <th scope="row">
                    <div className="person-cell">
                      <Avatar name={row.ownerName} size="small" />
                      <div>
                        <strong>{row.ownerName}</strong>
                        <small>
                          {labels[row.role]} · {row.adminName}
                        </small>
                      </div>
                    </div>
                  </th>
                  {showBids && (
                    <td data-label="Today's bids">
                      <ProfileValueBadge value={row.bidsToday} />
                    </td>
                  )}
                  <td data-label={interviewLabel}>
                    <ProfileValueBadge value={row[interviewKey]} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {showBids && (
                  <td data-label="Today's bids">
                    <ProfileValueBadge
                      value={activity.users.reduce((sum, row) => sum + row.bidsToday, 0)}
                    />
                  </td>
                )}
                <td data-label={interviewLabel}>
                  <ProfileValueBadge
                    value={activity.users.reduce((sum, row) => sum + row[interviewKey], 0)}
                  />
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <Empty
          title="No users in this view"
          description="Choose another user or admin filter to see their activity."
        />
      )}
      <p className="dashboard-activity-note">
        Each interview round counts by its scheduled date, including interviews without a profile.
        Cancelled interviews are excluded.
      </p>
    </section>
  );
}
