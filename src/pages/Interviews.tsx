import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, CalendarDays, MessagesSquare, Pencil, Plus } from 'lucide-react';
import type { Interview, Options } from '../../shared/types';
import { interviewHandlerName } from '../../shared/interviews';
import {
  interviewProgress,
  interviewProgressLabels,
  type InterviewProgress,
} from '../../shared/interview-progress';
import { dateInZone, formatInZone } from '../../shared/time';
import { queryString } from '../api';
import { useCurrentTime, useData, useTimeZone } from '../hooks';
import {
  Avatar,
  Badge,
  Empty,
  ErrorState,
  Loading,
  MeetingLink,
  Modal,
  PageHeader,
  ScopeFilters,
  SearchBox,
} from '../components';
import { InterviewForm } from '../forms';
import { ProfileScope } from '../ProfilePicker';
import '../interview-progress.css';

const views = [
  { value: 'active', label: 'In progress' },
  { value: 'all', label: 'All' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;
const pageSize = 50;
const matchesView = (row: InterviewProgress, view: string) =>
  view === 'all' || (view === 'active' ? row.inProgress : row.status.toLowerCase() === view);
const meetingDate = (interview: Interview, timeZone: string) =>
  formatInZone(interview.startsAt, timeZone, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function ProgressBadge({ row }: { row: InterviewProgress }) {
  return (
    <span className={`interview-progress-status progress-${row.status.toLowerCase()}`}>
      {interviewProgressLabels[row.status]}
    </span>
  );
}

export function InterviewsPage() {
  const [params, setParams] = useSearchParams();
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const adminId = params.get('adminId') || undefined;
  const ownerId = params.get('ownerId') || undefined;
  const search = params.get('q') || '';
  const view = views.some(({ value }) => value === params.get('status'))
    ? params.get('status')!
    : 'active';
  const filters = queryString({
    adminId,
    ownerId,
    profileId: params.get('profileId') || undefined,
  });
  const { data, loading, error, retry } = useData<Interview[]>(`/interviews${filters}`);
  const { data: options } = useData<Options>('/options');
  const [editor, setEditor] = useState<Interview | 'new' | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  useEffect(() => setHistoryId(null), [filters]);
  const opportunities = useMemo(
    () =>
      interviewProgress(
        (data || []).filter(
          (meeting) =>
            (!adminId || meeting.adminId === adminId) && (!ownerId || meeting.ownerId === ownerId),
        ),
        now,
      ),
    [data, adminId, ownerId, now],
  );
  const active = opportunities.filter((row) => row.inProgress);
  const companies = new Set(active.map((row) => row.companyKey).filter(Boolean)).size;
  const rows = opportunities.filter(
    (row) =>
      matchesView(row, view) &&
      `${row.company} ${row.role} ${row.ownerName} ${row.adminName} ${row.latestMeeting.profileName || ''} ${row.meetings.map(interviewHandlerName).join(' ')}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const history = opportunities.find((row) => row.id === historyId);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.max(1, Math.min(pageCount, Math.floor(Number(params.get('page')) || 1)));
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (key !== 'page') next.delete('page');
    value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace: true });
  };
  const ready = !loading && !error;
  const openHistory = (row: InterviewProgress) => setHistoryId(row.id);
  return (
    <>
      <PageHeader
        eyebrow="COMPANIES, ROLES & CONVERSATIONS"
        title="Interviews in progress."
        description="See where each opportunity stands, with the last meeting and the next conversation."
        actions={
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} /> Schedule interview
          </button>
        }
      />
      <div className="page-summary">
        <div>
          <MessagesSquare size={19} />
          <strong>{ready ? active.length : '—'}</strong>
          <span>opportunities in progress</span>
        </div>
        <div>
          <Building2 size={18} />
          <strong>{ready ? companies : '—'}</strong>
          <span>companies</span>
        </div>
        <ScopeFilters options={options} />
        <ProfileScope options={options} />
      </div>
      <section className="panel interview-progress-panel">
        <div className="tabs-row">
          <div className="tabs" role="group" aria-label="Interview progress filter">
            {views.map(({ value, label }) => (
              <button
                key={value}
                className={view === value ? 'active' : ''}
                aria-pressed={view === value}
                onClick={() => change('status', value)}
              >
                {label}
                <span>
                  {ready ? opportunities.filter((row) => matchesView(row, value)).length : '—'}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="table-toolbar">
          <SearchBox
            value={search}
            onChange={(value) => change('q', value)}
            placeholder="Search companies, roles, or people…"
          />
          <span className="toolbar-note">
            One opportunity per profile, user, company, and role · {timeZone}
          </span>
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={opportunities.length ? 'No matching interviews' : 'No interviews yet'}
            description={
              opportunities.length
                ? 'Try another progress filter or search.'
                : 'Schedule an interview to start tracking a company and role.'
            }
            action={
              !opportunities.length ? (
                <button className="btn btn-primary" onClick={() => setEditor('new')}>
                  <Plus size={16} />
                  Schedule interview
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="table-scroll">
              <table
                className="data-table interview-progress-table"
                aria-label="Interview opportunities"
              >
                <thead>
                  <tr>
                    <th scope="col">Company & role</th>
                    <th scope="col">User</th>
                    <th scope="col">Progress</th>
                    <th scope="col">Last meeting</th>
                    <th scope="col">Next / current meeting</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <button
                          className="interview-opportunity-name"
                          aria-haspopup="dialog"
                          aria-label={`View interviews for ${row.company || 'Company not added'}, ${row.role || 'Role not added'}, ${row.ownerName}`}
                          onClick={() => openHistory(row)}
                        >
                          <strong>{row.company || 'Company not added'}</strong>
                          <span>{row.role || 'Role not added'}</span>
                        </button>
                        {row.latestMeeting.profileId && (
                          <Link
                            className="text-link"
                            to={`/profiles/${row.latestMeeting.profileId}`}
                          >
                            {row.latestMeeting.profileName}
                          </Link>
                        )}
                        <button
                          className="text-button interview-history-link"
                          onClick={() => openHistory(row)}
                          aria-haspopup="dialog"
                        >
                          {row.meetings.length} meeting{row.meetings.length === 1 ? '' : 's'} · View
                          history
                        </button>
                      </td>
                      <td data-label="User">
                        <div className="person-cell">
                          <Avatar name={row.ownerName} photo={row.ownerAvatar} size="small" />
                          <div>
                            <strong>{row.ownerName}</strong>
                            <small>Admin: {row.adminName}</small>
                          </div>
                        </div>
                      </td>
                      <td data-label="Progress">
                        <ProgressBadge row={row} />
                        <p className="interview-progress-step">
                          {(row.nextMeeting || row.latestMeeting).step}
                        </p>
                      </td>
                      <td data-label="Last meeting">
                        {row.lastMeeting ? (
                          <div className="interview-meeting-summary">
                            <button onClick={() => openHistory(row)} aria-haspopup="dialog">
                              {row.lastMeeting.name}
                            </button>
                            <time dateTime={row.lastMeeting.startsAt}>
                              {meetingDate(row.lastMeeting, timeZone)}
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
                      </td>
                      <td data-label="Next / current meeting">
                        {row.nextMeeting ? (
                          <div className="interview-meeting-summary">
                            <button onClick={() => openHistory(row)} aria-haspopup="dialog">
                              {row.nextMeeting.name}
                            </button>
                            <time dateTime={row.nextMeeting.startsAt}>
                              {meetingDate(row.nextMeeting, timeZone)}
                            </time>
                            <span>
                              {row.nextMeeting.step} · {interviewHandlerName(row.nextMeeting)}
                            </span>
                            <MeetingLink url={row.nextMeeting.meetingUrl} />
                          </div>
                        ) : (
                          <span className="muted">No next meeting scheduled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>
                {rows.length} opportunit{rows.length === 1 ? 'y' : 'ies'}
              </span>
              {pageCount > 1 ? (
                <nav className="interview-pagination" aria-label="Interview pages">
                  <button
                    className="btn btn-secondary btn-small"
                    disabled={page === 1}
                    onClick={() => change('page', String(page - 1))}
                  >
                    Previous
                  </button>
                  <span aria-live="polite">
                    Page {page} of {pageCount}
                  </span>
                  <button
                    className="btn btn-secondary btn-small"
                    disabled={page === pageCount}
                    onClick={() => change('page', String(page + 1))}
                  >
                    Next
                  </button>
                </nav>
              ) : (
                <span>Next meetings first, then recent activity</span>
              )}
            </div>
          </>
        )}
      </section>
      <p className="interview-progress-note">
        Completed meetings remain in progress while awaiting the next step. Cancelled meetings stay
        in history.
      </p>
      {history && ready && (
        <Modal
          title={`${history.company || 'Company not added'} · ${history.role || 'Role not added'}`}
          subtitle={`${history.ownerName} · Admin: ${history.adminName} · ${timeZone}`}
          wide
          onClose={() => setHistoryId(null)}
        >
          <div className="modal-body">
            <div className="interview-history-heading">
              <ProgressBadge row={history} />
              <span>{history.meetings.length} meetings · Most recent first</span>
            </div>
            <ol className="interview-meeting-history">
              {history.meetings.map((meeting) => (
                <li key={meeting.id}>
                  <div className="interview-history-title">
                    <h3>{meeting.name}</h3>
                    <Badge value={meeting.status} />
                  </div>
                  <time dateTime={meeting.startsAt}>
                    {meetingDate(meeting, timeZone)} · {meeting.durationMinutes} min
                  </time>
                  <p>
                    {meeting.step} · {interviewHandlerName(meeting)} (
                    {meeting.handler === 'MEMBER' ? 'user' : 'caller'})
                  </p>
                  <p className="interview-history-note">{meeting.note || 'No notes added.'}</p>
                  <MeetingLink url={meeting.meetingUrl} />
                  <div className="interview-history-actions">
                    <Link
                      className="text-button"
                      to={`/calendar${queryString({ ownerId: meeting.ownerId, date: dateInZone(meeting.startsAt, timeZone) })}`}
                    >
                      <CalendarDays size={15} />
                      View calendar
                    </Link>
                    <button
                      className="btn btn-secondary btn-small"
                      onClick={() => {
                        setHistoryId(null);
                        setEditor(meeting);
                      }}
                    >
                      <Pencil size={14} />
                      Edit interview
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="form-footer">
            <div className="footer-spacer" />
            <button className="btn btn-secondary" onClick={() => setHistoryId(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
      {editor && (
        <InterviewForm
          interview={editor === 'new' ? undefined : editor}
          defaultOwnerId={ownerId}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
