import { Link } from 'react-router-dom';
import { ContactRound } from 'lucide-react';
import { interviewProgressLabels, type InterviewProgress } from '../shared/interview-progress';
import { interviewHandlerName } from '../shared/interviews';
import type { Interview } from '../shared/types';
import { Badge, MeetingLink } from './components';
import { ProfileOwnerTree } from './ProfileOwnerTree';
import { ProfileValueBadge } from './ProfileValueBadge';

export function ProgressBadge({ row }: { row: InterviewProgress }) {
  return (
    <span className={`interview-progress-status progress-${row.status.toLowerCase()}`}>
      {interviewProgressLabels[row.status]}
    </span>
  );
}

interface InterviewProfile {
  id: string;
  profileId: string | null;
  name: string;
  ownerId: string;
  ownerName: string;
  adminName: string;
  opportunities: InterviewProgress[];
}

export function InterviewTree({
  rows,
  paginated,
  meetingDate,
  openHistory,
}: {
  rows: InterviewProgress[];
  paginated: boolean;
  meetingDate: (meeting: Interview) => string;
  openHistory: (row: InterviewProgress) => void;
}) {
  const profiles = new Map<string, InterviewProfile>();
  for (const row of rows) {
    const profileId = row.latestMeeting.profileId || null;
    const id = JSON.stringify([row.ownerId, profileId]);
    const existing = profiles.get(id);
    if (existing) existing.opportunities.push(row);
    else
      profiles.set(id, {
        id,
        profileId,
        name: row.latestMeeting.profileName || 'No profile linked',
        ownerId: row.ownerId,
        ownerName: row.ownerName,
        adminName: row.adminName,
        opportunities: [row],
      });
  }
  const userCount = new Set(rows.map((row) => row.ownerId)).size;
  return (
    <div className="interview-tree">
      <ProfileOwnerTree
        profiles={[...profiles.values()]}
        label="Interviews by user"
        summary={
          <>
            {rows.length} opportunit{rows.length === 1 ? 'y' : 'ies'}
            {paginated ? ' on this page' : ''} across {userCount}{' '}
            {userCount === 1 ? 'user' : 'users'}
          </>
        }
        ownerDetail={(owned) => `Admin: ${owned[0].adminName}`}
        ownerCount={(owned) => {
          const count = owned.reduce((total, profile) => total + profile.opportunities.length, 0);
          return (
            <>
              {count} opportunit{count === 1 ? 'y' : 'ies'}
            </>
          );
        }}
        renderProfile={(profile) => (
          <section className="interview-profile-group" aria-label={profile.name}>
            <div className="interview-profile-heading">
              <ContactRound size={18} aria-hidden="true" />
              <h4>
                {profile.profileId ? (
                  <Link className="text-link" to={`/profiles/${profile.profileId}`}>
                    {profile.name}
                  </Link>
                ) : (
                  profile.name
                )}
              </h4>
              <span className="interview-profile-count">
                Meetings{' '}
                <ProfileValueBadge
                  value={profile.opportunities.reduce(
                    (total, row) => total + row.meetings.length,
                    0,
                  )}
                />
              </span>
            </div>
            <ul className="interview-opportunities" aria-label={`${profile.name} opportunities`}>
              {profile.opportunities.map((row) => (
                <li className="interview-opportunity" key={row.id}>
                  <div className="interview-opportunity-overview">
                    <button
                      className="interview-opportunity-name"
                      aria-haspopup="dialog"
                      aria-label={`View interviews for ${row.company || 'Company not added'}, ${row.role || 'Role not added'}, ${row.ownerName}`}
                      onClick={() => openHistory(row)}
                    >
                      <strong>{row.company || 'Company not added'}</strong>
                      <span>{row.role || 'Role not added'}</span>
                    </button>
                    <ProgressBadge row={row} />
                    <p className="interview-progress-step">
                      {(row.nextMeeting || row.latestMeeting).step}
                    </p>
                    <button
                      className="text-button interview-history-link"
                      onClick={() => openHistory(row)}
                      aria-haspopup="dialog"
                    >
                      {row.meetings.length} meeting{row.meetings.length === 1 ? '' : 's'} · View
                      history
                    </button>
                  </div>
                  <div className="interview-meeting-column">
                    <h5>Last meeting</h5>
                    {row.lastMeeting ? (
                      <div className="interview-meeting-summary">
                        <button onClick={() => openHistory(row)} aria-haspopup="dialog">
                          {row.lastMeeting.name}
                        </button>
                        <time dateTime={row.lastMeeting.startsAt}>
                          {meetingDate(row.lastMeeting)}
                        </time>
                        <div className="interview-meeting-status">
                          <span>{row.lastMeeting.step}</span>
                          <Badge value={row.lastMeeting.status} />
                        </div>
                        <span>
                          {interviewHandlerName(row.lastMeeting)} ·{' '}
                          {row.lastMeeting.durationMinutes} min
                        </span>
                        {row.lastMeeting.note && (
                          <p className="interview-last-note" title={row.lastMeeting.note}>
                            {row.lastMeeting.note}
                          </p>
                        )}
                      </div>
                    ) : (
                      <span className="muted">No previous meeting</span>
                    )}
                  </div>
                  <div className="interview-meeting-column">
                    <h5>Next / current meeting</h5>
                    {row.nextMeeting ? (
                      <div className="interview-meeting-summary">
                        <button onClick={() => openHistory(row)} aria-haspopup="dialog">
                          {row.nextMeeting.name}
                        </button>
                        <time dateTime={row.nextMeeting.startsAt}>
                          {meetingDate(row.nextMeeting)}
                        </time>
                        <span>
                          {row.nextMeeting.step} · {interviewHandlerName(row.nextMeeting)}
                        </span>
                        <MeetingLink url={row.nextMeeting.meetingUrl} />
                      </div>
                    ) : (
                      <span className="muted">No next meeting scheduled</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      />
    </div>
  );
}
