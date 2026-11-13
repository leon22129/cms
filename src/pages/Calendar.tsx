import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Globe2, Plus } from 'lucide-react';
import type { Interview, Options } from '../../shared/types';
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
import { queryString } from '../api';
import { useCurrentTime, useData, useTimeZone } from '../hooks';
import {
  Avatar,
  Badge,
  Empty,
  ErrorState,
  Loading,
  MeetingLink,
  PageHeader,
  ScopeFilters,
} from '../components';
import { InterviewForm } from '../forms';
import { TimeZonePicker } from '../TimeZonePicker';
import { WeekCalendar, eventClass } from '../WeekCalendar';
import {
  InterviewEventPopover,
  type InterviewEventActions,
  type InterviewEventPanel,
} from '../InterviewEventPopover';

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const today = dateInZone(now, timeZone);
  const [focusNow, setFocusNow] = useState(0);
  const dateParam = params.get('date');
  const current = validDateKey(dateParam) ? dateParam : today;
  const viewParam = params.get('view');
  const mode = viewParam === 'month' || viewParam === 'agenda' ? viewParam : 'week';
  const [editor, setEditor] = useState<Interview | 'new' | null>(null);
  const [eventPanel, setEventPanel] = useState<InterviewEventPanel | null>(null);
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
    adminId: params.get('adminId') || undefined,
    ownerId: params.get('ownerId') || undefined,
    from: dayBoundary(start, timeZone),
    to: dayBoundary(end, timeZone),
  });
  const { data, loading, error, retry } = useData<Interview[]>(`/interviews${filters}`);
  const { data: options } = useData<Options>('/options');
  const days: string[] = [];
  for (let day = start; day < end; day = addDays(day, 1)) days.push(day);
  const dayInterviews = eventsOnDay(data || [], current, timeZone);
  const visibleFrom = dayBoundary(mode === 'week' ? start : monthStart, timeZone);
  const visibleTo = dayBoundary(mode === 'week' ? end : nextMonth, timeZone);
  const visible = (data || []).filter((interview) => overlaps(interview, visibleFrom, visibleTo));
  const targetUser = options?.users.find((user) => user.id === params.get('ownerId'));
  const targetAdmin = options?.admins.find((user) => user.id === params.get('adminId'));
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
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} /> Schedule interview
          </button>
        }
      />
      <div className="calendar-scope">
        <div>
          <CalendarDays size={18} />
          <strong>
            {targetUser
              ? `${targetUser.name}’s calendar`
              : targetAdmin
                ? `${targetAdmin.name}’s team calendar`
                : 'Interview calendar'}
          </strong>
          <span className="count-bubble">{visible.length}</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      {(targetUser || targetAdmin) && (
        <div className="scope-note">
          Showing interviews{' '}
          {targetUser
            ? `owned by ${targetUser.name}`
            : `across every user in ${targetAdmin!.name}’s team`}
          . <Link to={`/calendar?date=${current}&view=${mode}`}>Clear calendar filter</Link>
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
              interviews={data || []}
              timeZone={timeZone}
              onSelect={move}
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
                    const events = eventsOnDay(data || [], day, timeZone);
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
                              className={`calendar-event ${eventClass(interview)}`}
                              key={interview.id}
                              {...eventActions(interview)}
                              title={`${interview.name} · ${interview.candidateName}`}
                            >
                              <span>{time(interview.startsAt)}</span>
                              <strong>{interview.name}</strong>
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
                  <div className="agenda-row" key={interview.id}>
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
                        {interview.candidateName} · {interview.ownerName}
                      </span>
                    </button>
                    <Badge value={interview.status} />
                    <MeetingLink url={interview.meetingUrl} />
                  </div>
                ))
              ) : (
                <Empty
                  title="A clear calendar"
                  description="Choose a date and schedule your next conversation."
                  action={
                    <button className="btn btn-secondary" onClick={() => setEditor('new')}>
                      Schedule interview
                    </button>
                  }
                />
              )}
            </div>
          )}
          <div className="calendar-footer">
            <div className="calendar-legend">
              <span>
                <i className="event-green" />
                Screening
              </span>
              <span>
                <i className="event-purple" />
                Technical
              </span>
              <span>
                <i className="event-orange" />
                Client & final
              </span>
            </div>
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
              onClick={() => setEditor('new')}
            >
              <Plus size={20} />
            </button>
          </div>
          {dayInterviews.length ? (
            <div className="day-interview-list">
              {dayInterviews.map((interview) => (
                <div className="day-interview" key={interview.id}>
                  <div className="day-time">
                    <Clock3 size={13} />
                    {time(interview.startsAt)} – {time(interviewEnd(interview))}
                  </div>
                  <button className="day-interview-title" {...eventActions(interview)}>
                    {interview.name}
                  </button>
                  <div className="step-label">{interview.step}</div>
                  <div className="person-cell">
                    <Avatar name={interview.candidateName} size="small" />
                    <div>
                      <strong>{interview.candidateName}</strong>
                      <small>Owner: {interview.ownerName}</small>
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
      {eventPanel && (
        <InterviewEventPopover
          panel={eventPanel}
          timeZone={timeZone}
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
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
