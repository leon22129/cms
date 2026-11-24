import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Globe2,
  Plus,
} from 'lucide-react';
import type { Interview, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { interviewHandlerName } from '../../shared/interviews';
import type { CalendarSlot } from '../../shared/calendar-selection';
import {
  addDays,
  addMonths,
  dateInZone,
  dayBoundary,
  formatDate,
  formatInZone,
  formatTime,
  validDateKey,
  weekStart,
} from '../../shared/time';
import { eventsOnDay, interviewEnd, overlaps } from '../../shared/calendar';
import {
  calendarColorLegend,
  failedInterviewColor,
  interviewColorGroup,
} from '../../shared/calendar-colors';
import { queryString } from '../api';
import { useAuth, useCurrentTime, useData, useTimeZone } from '../hooks';
import { Avatar, Badge, Empty, ErrorState, Loading, MeetingLink, PageHeader } from '../components';
import { CalendarFilters } from '../CalendarFilters';
import { CalendarReport } from '../CalendarReport';
import { InterviewForm } from '../forms';
import { TimeZonePicker } from '../TimeZonePicker';
import { WeekCalendar } from '../WeekCalendar';
import { calendarColorStyle, interviewAppearance } from '../calendar-colors';
import '../calendar-colors.css';
import {
  InterviewEventPopover,
  type InterviewEventActions,
  type InterviewEventPanel,
} from '../InterviewEventPopover';

export function CalendarPage() {
  const { user } = useAuth();
  const role = user!.role;
  const groupLabel = role === 'SUPER_ADMIN' ? 'admin' : 'member';
  const groupColors = role !== 'USER';
  const appearance = (interview: Interview) => interviewAppearance(interview, role);
  const [params, setParams] = useSearchParams();
  const candidateId = params.get('candidateId') || undefined;
  const profileId = params.get('profileId') || undefined;
  const handler = params.get('handler') || undefined;
  const adminId = params.get('adminId') || undefined;
  const ownerId = params.get('ownerId') || undefined;
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const today = dateInZone(now, timeZone);
  const [focusNow, setFocusNow] = useState(0);
  const dateParam = params.get('date');
  const current = validDateKey(dateParam) ? dateParam : today;
  const viewParam = params.get('view');
  const mode = viewParam === 'month' || viewParam === 'agenda' ? viewParam : 'week';
  const [editor, setEditor] = useState<Interview | 'new' | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<CalendarSlot | undefined>();
  const newInterview = (slot?: CalendarSlot) => {
    setSelectedSlot(slot);
    setEventPanel(null);
    setEditor('new');
  };
  const [eventPanel, setEventPanel] = useState<InterviewEventPanel | null>(null);
  useEffect(() => {
    if (params.get('new') !== 'interview') return;
    setSelectedSlot(undefined);
    setEventPanel(null);
    setEditor('new');
    const next = new URLSearchParams(params);
    next.delete('new');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const closeEvent = useCallback(() => setEventPanel(null), []);
  const calendarQuery = params.toString();
  useEffect(closeEvent, [calendarQuery, timeZone, closeEvent]);
  const eventActions: InterviewEventActions = (interview) => ({
    'aria-haspopup': 'dialog',
    'aria-expanded': eventPanel?.kind === 'details' && eventPanel.interview.id === interview.id,
    onClick: (event) => setEventPanel({ kind: 'details', interview, anchor: event.currentTarget }),
    onContextMenu: (event) => {
      event.preventDefault();
      setEventPanel({
        kind: 'menu',
        interview,
        anchor: event.currentTarget,
        point: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined,
      });
    },
    onKeyDown: (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        setEventPanel({ kind: 'menu', interview, anchor: event.currentTarget });
      }
    },
  });
  const monthStart = `${current.slice(0, 7)}-01`;
  const nextMonth = addMonths(monthStart, 1);
  const start = weekStart(mode === 'week' ? current : monthStart);
  const end = mode === 'week' ? addDays(start, 7) : addDays(weekStart(addDays(nextMonth, -1)), 7);
  const filters = queryString({
    profileId,
    candidateId,
    handler,
    adminId,
    ownerId,
    from: dayBoundary(start, timeZone),
    to: dayBoundary(end, timeZone),
  });
  const { data, loading, error, retry } = useData<Interview[]>(`/interviews${filters}`);
  const { data: options } = useData<Options>('/options');
  // Do not show stale records from the previous filter while the next request loads.
  const calendarInterviews = useMemo(
    () =>
      (data || []).filter(
        (interview) =>
          (!candidateId || interview.candidateId === candidateId) &&
          (!profileId || interview.profileId === profileId) &&
          (!handler || interview.handler === handler) &&
          (!adminId || interview.adminId === adminId) &&
          (!ownerId || interview.ownerId === ownerId),
      ),
    [data, candidateId, handler, adminId, ownerId, profileId],
  );
  const days = useMemo(() => {
    const result: string[] = [];
    for (let day = start; day < end; day = addDays(day, 1)) result.push(day);
    return result;
  }, [start, end]);
  const eventsByDay = useMemo(
    () => new Map(days.map((day) => [day, eventsOnDay(calendarInterviews, day, timeZone)])),
    [calendarInterviews, days, timeZone],
  );
  const dayInterviews = eventsByDay.get(current) || [];
  const visibleFrom = dayBoundary(mode === 'week' ? start : monthStart, timeZone);
  const visibleTo = dayBoundary(mode === 'week' ? end : nextMonth, timeZone);
  const visible = calendarInterviews.filter((interview) =>
    overlaps(interview, visibleFrom, visibleTo),
  );
  const colorLegend = calendarColorLegend(visible, role);
  const countPeriod = mode === 'week' ? 'Selected week' : 'Selected month';
  const interviewCountLabel = `${visible.length} interview${visible.length === 1 ? '' : 's'}`;
  const targetUser = [...(options?.admins || []), ...(options?.users || [])].find(
    (member) => member.id === ownerId,
  );
  const targetAdmin = options?.admins.find((user) => user.id === params.get('adminId'));
  const targetCandidate = options?.candidates.find((candidate) => candidate.id === candidateId);
  const targetProfile = options?.profiles.find((p) => p.id === profileId);
  const allCandidateSchedulers = !!candidateId && role !== 'USER' && !ownerId && !profileId;
  const scopeDescription = [
    profileId ? `for profile ${targetProfile?.name || 'selected'}` : '',
    candidateId ? `assigned to ${targetCandidate?.name || 'the selected candidate'}` : '',
    handler === 'MEMBER'
      ? 'attended by members themselves'
      : handler === 'CANDIDATE' && !candidateId
        ? 'attended by candidates'
        : '',
    ownerId
      ? `scheduled by ${targetUser?.name || 'the selected member'}`
      : allCandidateSchedulers
        ? 'across all schedulers'
        : adminId
          ? `across every member in ${targetAdmin?.name || 'the selected admin'}’s team`
          : '',
  ]
    .filter(Boolean)
    .join(', ');
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
  };
  const move = (date: string) => change('date', date);
  const time = (instant: string | number) => formatTime(instant, timeZone);
  const title =
    mode === 'week'
      ? `${formatDate(start, { month: 'short', day: 'numeric', ...(start.slice(0, 4) !== addDays(end, -1).slice(0, 4) ? { year: 'numeric' as const } : {}) })} – ${formatDate(addDays(end, -1), { month: 'short', day: 'numeric', year: 'numeric' })}`
      : formatDate(current, { month: 'long', year: 'numeric' });
  return (
    <>
      <PageHeader
        eyebrow="CONVERSATIONS THAT COUNT"
        title="Make time for possibility."
        description="Thoughtfully planned interviews. Meaningful next steps."
        actions={
          <>
            <button
              className="btn btn-secondary"
              aria-haspopup="dialog"
              aria-expanded={reportOpen}
              onClick={() => {
                closeEvent();
                setReportOpen(true);
              }}
            >
              <BarChart3 size={17} /> Detail report
            </button>
            <button className="btn btn-primary" onClick={() => newInterview()}>
              <Plus size={17} /> Schedule interview
            </button>
          </>
        }
      />
      <div className="calendar-scope">
        <div>
          <CalendarDays size={18} />
          <strong>
            {profileId
              ? `${targetProfile?.name || 'Profile'}’s calendar`
              : candidateId
                ? targetCandidate
                  ? `${targetCandidate.name}’s calendar`
                  : 'Candidate calendar'
                : targetUser
                  ? `${targetUser.name}’s calendar`
                  : targetAdmin
                    ? `${targetAdmin.name}’s team calendar`
                    : 'Interview calendar'}
          </strong>
          <span
            className="count-bubble"
            aria-label={
              loading
                ? 'Updating interview count'
                : error
                  ? 'Interview count unavailable'
                  : `${interviewCountLabel} in the ${countPeriod.toLowerCase()}`
            }
          >
            {loading ? '…' : error ? '—' : visible.length}
          </span>
        </div>
      </div>
      <CalendarFilters options={options} />
      {scopeDescription && (
        <div className="scope-note">
          Showing {allCandidateSchedulers ? 'all ' : ''}interviews {scopeDescription}.{' '}
          <Link to={`/calendar?date=${current}&view=${mode}`}>Clear calendar filter</Link>
        </div>
      )}
      <div className="calendar-layout">
        <section className="panel calendar-panel">
          <div className="calendar-toolbar">
            <div className="month-navigation">
              <h2>{title}</h2>
              <button
                className="icon-button"
                aria-label={`Previous ${mode === 'week' ? 'week' : 'month'}`}
                onClick={() =>
                  move(mode === 'week' ? addDays(current, -7) : addMonths(current, -1))
                }
              >
                <ChevronLeft size={18} />
              </button>
              <button
                className="icon-button"
                aria-label={`Next ${mode === 'week' ? 'week' : 'month'}`}
                onClick={() => move(mode === 'week' ? addDays(current, 7) : addMonths(current, 1))}
              >
                <ChevronRight size={18} />
              </button>
              <button
                className="btn btn-secondary btn-small"
                onClick={() => {
                  move(today);
                  setFocusNow((value) => value + 1);
                }}
              >
                Today
              </button>
            </div>
            <div className="segmented calendar-view-switch" role="group" aria-label="Calendar view">
              {(['week', 'month', 'agenda'] as const).map((view) => (
                <button
                  key={view}
                  className={mode === view ? 'active' : ''}
                  aria-pressed={mode === view}
                  onClick={() => change('view', view)}
                >
                  {view[0].toUpperCase() + view.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="calendar-preferences">
            <TimeZonePicker />
            <div className="calendar-current-time">
              <Clock3 size={15} aria-hidden="true" />
              <span>Now</span>
              <time dateTime={new Date(now).toISOString()} title={timeZone}>
                {formatInZone(now, timeZone, {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZoneName: 'short',
                })}
              </time>
            </div>
            {mode === 'week' && (
              <p className="week-scroll-hint">Scroll the calendar to see more days and hours.</p>
            )}
          </div>
          {mode === 'week' && (
            <p className="week-selection-hint">
              Drag across an empty time range to schedule an interview, including the space beside
              an existing meeting. On touchscreens, use the Schedule interview button.
            </p>
          )}
          {loading ? (
            <Loading />
          ) : error ? (
            <ErrorState message={error} retry={retry} />
          ) : mode === 'week' ? (
            <WeekCalendar
              start={start}
              selected={current}
              today={today}
              now={now}
              focusNow={focusNow}
              interviews={calendarInterviews}
              timeZone={timeZone}
              role={role}
              onSelect={move}
              onCreate={(slot) => {
                move(slot.datetime.slice(0, 10));
                newInterview(slot);
              }}
              eventActions={eventActions}
            />
          ) : mode === 'month' ? (
            <div className="calendar-scroll">
              <div className="month-grid">
                <div className="weekdays">
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
                <div className="calendar-days">
                  {days.map((day) => {
                    const events = eventsByDay.get(day) || [];
                    return (
                      <div
                        className={`calendar-day ${day.slice(0, 7) !== current.slice(0, 7) ? 'outside' : ''} ${day === current ? 'selected' : ''}`}
                        key={day}
                      >
                        <button
                          className={`day-number ${day === today ? 'today' : ''}`}
                          aria-label={`Select ${formatDate(day, { month: 'long', day: 'numeric', year: 'numeric' })}`}
                          aria-pressed={day === current}
                          onClick={() => move(day)}
                        >
                          {Number(day.slice(-2))}
                        </button>
                        <div className="day-events">
                          {events.slice(0, 3).map((interview) => (
                            <button
                              className={`calendar-event ${appearance(interview).className}`}
                              style={appearance(interview).style}
                              key={interview.id}
                              {...eventActions(interview)}
                              title={`${interview.name} · Profile: ${interview.profileName || 'Not selected'} · ${interviewHandlerName(interview)} · ${interview.company} · ${interview.role} · Scheduler: ${interview.ownerName} · Admin: ${interview.adminName} · ${labels[interview.status]}`}
                            >
                              <span>{time(interview.startsAt)}</span>
                              <strong>{interview.name}</strong>
                              {interview.profileId && (
                                <small className="calendar-profile-name">
                                  Profile: {interview.profileName}
                                </small>
                              )}
                              {interview.status === 'FAILED' && (
                                <span className="calendar-failed-badge">Failed</span>
                              )}
                            </button>
                          ))}
                          {events.length > 3 && (
                            <button className="more-events" onClick={() => move(day)}>
                              +{events.length - 3} more
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="agenda-view">
              {visible.length ? (
                visible.map((interview) => (
                  <div
                    className={`agenda-row ${groupColors || interview.status === 'FAILED' ? appearance(interview).className : ''}`}
                    style={appearance(interview).style}
                    key={interview.id}
                  >
                    <div className="date-block">
                      <span>
                        {formatInZone(interview.startsAt, timeZone, { weekday: 'short' })}
                      </span>
                      <strong>
                        {formatInZone(interview.startsAt, timeZone, { day: '2-digit' })}
                      </strong>
                    </div>
                    <div className="agenda-time">
                      <strong>{time(interview.startsAt)}</strong>
                      <small>{interview.durationMinutes} min</small>
                    </div>
                    <button className="agenda-name" {...eventActions(interview)}>
                      <strong>{interview.name}</strong>
                      <span>
                        {interviewHandlerName(interview)} · Scheduler: {interview.ownerName}
                      </span>
                    </button>
                    {interview.profileId && (
                      <Link
                        className="text-link calendar-profile-link"
                        to={`/profiles/${interview.profileId}`}
                      >
                        Profile: {interview.profileName}
                      </Link>
                    )}
                    <Badge value={interview.status} />
                    <MeetingLink url={interview.meetingUrl} />
                  </div>
                ))
              ) : (
                <Empty
                  title="A clear calendar"
                  description="Choose a date and schedule your next conversation."
                  action={
                    <button className="btn btn-secondary" onClick={() => newInterview()}>
                      Schedule interview
                    </button>
                  }
                />
              )}
            </div>
          )}
          <div className="calendar-footer">
            {groupColors ? (
              <div
                className="calendar-color-key"
                aria-label={`Meeting colors by ${groupLabel}`}
                aria-busy={loading}
              >
                <strong>Interviews by {groupLabel}</strong>
                {loading ? (
                  <span role="status">Updating counts…</span>
                ) : error ? (
                  <span>Interview counts unavailable.</span>
                ) : (
                  <>
                    <span className="calendar-count-period">
                      {countPeriod} · {interviewCountLabel}
                    </span>
                    {colorLegend.length ? (
                      <ul className="calendar-color-legend">
                        {colorLegend.map((group) => (
                          <li key={group.id} style={calendarColorStyle(group.color)}>
                            <i aria-hidden="true" />
                            <span>{group.name}</span>
                            <span
                              className="calendar-interview-count"
                              aria-label={`${group.count} interview${group.count === 1 ? '' : 's'}`}
                            >
                              {group.count}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span>No meetings in this range.</span>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="calendar-legend">
                <span>
                  <i className="event-green" />
                  Phone call & intro
                </span>
                <span>
                  <i className="event-purple" />
                  Tech
                </span>
                <span>
                  <i className="event-orange" />
                  Client & final
                </span>
              </div>
            )}
            {visible.some((interview) => interview.status === 'FAILED') && (
              <span className="failed-calendar-key">
                <i /> Failed interview
              </span>
            )}
            <span>
              <Globe2 size={13} />
              {timeZone}
            </span>
          </div>
        </section>
        <aside className="panel daily-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">THE DAY AHEAD</span>
              <h2>{formatDate(current, { weekday: 'long', month: 'short', day: 'numeric' })}</h2>
              <p>
                {dayInterviews.length} interview{dayInterviews.length === 1 ? '' : 's'} planned
              </p>
            </div>
            <button
              className="icon-button"
              aria-label="Add interview on selected date"
              onClick={() => newInterview()}
            >
              <Plus size={20} />
            </button>
          </div>
          {dayInterviews.length ? (
            <div className="day-interview-list">
              {dayInterviews.map((interview) => (
                <div
                  className={`day-interview ${groupColors || interview.status === 'FAILED' ? appearance(interview).className : ''}`}
                  style={appearance(interview).style}
                  key={interview.id}
                >
                  <div className="day-time">
                    <Clock3 size={13} />
                    {time(interview.startsAt)} – {time(interviewEnd(interview))}
                  </div>
                  <button className="day-interview-title" {...eventActions(interview)}>
                    {interview.name}
                  </button>
                  <div className="step-label">{interview.step}</div>
                  {interview.profileId && (
                    <Link
                      className="text-link calendar-profile-link"
                      to={`/profiles/${interview.profileId}`}
                    >
                      Profile: {interview.profileName}
                    </Link>
                  )}
                  <div className="person-cell">
                    <Avatar
                      name={interviewHandlerName(interview)}
                      photo={interview.handler === 'MEMBER' ? interview.ownerAvatar : undefined}
                      size="small"
                    />
                    <div>
                      <strong>{interviewHandlerName(interview)}</strong>
                      <small>Scheduler: {interview.ownerName}</small>
                    </div>
                  </div>
                  {interview.status !== 'SCHEDULED' && <Badge value={interview.status} />}
                  <MeetingLink url={interview.meetingUrl} />
                  {interview.note && <p className="interview-note">{interview.note}</p>}
                </div>
              ))}
            </div>
          ) : (
            <div className="day-empty">
              <span>
                <CalendarDays size={27} />
              </span>
              <h3>Space for a conversation.</h3>
              <p>
                No interviews on this day.
                <br />A new connection could change that.
              </p>
              <button className="text-button" onClick={() => setEditor('new')}>
                <Plus size={14} />
                Schedule interview
              </button>
            </div>
          )}
          <div className="daily-tip">
            <span>✦</span>
            <p>
              A thoughtful conversation
              <br />
              can open a new door.
            </p>
          </div>
        </aside>
      </div>
      {reportOpen && (
        <CalendarReport
          today={today}
          filters={{ adminId, ownerId, candidateId, handler, profileId }}
          timeZone={timeZone}
          scopeDescription={scopeDescription}
          onClose={() => setReportOpen(false)}
        />
      )}
      {eventPanel && (
        <InterviewEventPopover
          panel={eventPanel}
          timeZone={timeZone}
          color={
            eventPanel.interview.status === 'FAILED'
              ? failedInterviewColor
              : interviewColorGroup(eventPanel.interview, role)?.color
          }
          onClose={closeEvent}
          onEdit={() => {
            setEditor(eventPanel.interview);
            closeEvent();
          }}
        />
      )}
      {editor && (
        <InterviewForm
          interview={editor === 'new' ? undefined : editor}
          date={current}
          slot={editor === 'new' ? selectedSlot : undefined}
          defaultOwnerId={targetProfile?.ownerId || params.get('ownerId') || undefined}
          defaultProfileId={profileId}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
