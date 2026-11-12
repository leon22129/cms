import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Globe2, Plus } from 'lucide-react';
import type { Interview, Options } from '../../shared/types';
import { queryString } from '../api';
import { useData } from '../hooks';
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

function eventClass(interview: Interview) {
  return interview.status === 'CANCELLED'
    ? 'event-cancelled'
    : /technical/i.test(interview.step)
      ? 'event-purple'
      : /client|final|offer/i.test(interview.step)
        ? 'event-orange'
        : 'event-green';
}
export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const dateParam = params.get('date');
  const parsed =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
      ? new Date(`${dateParam}T12:00:00`)
      : new Date();
  const current = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  const [selected, setSelected] = useState(current);
  const [mode, setMode] = useState<'month' | 'agenda'>(() =>
    window.matchMedia('(max-width: 760px)').matches ? 'agenda' : 'month',
  );
  const [editor, setEditor] = useState<Interview | 'new' | null>(null);
  const start = startOfWeek(startOfMonth(current), { weekStartsOn: 1 });
  const end = endOfWeek(endOfMonth(current), { weekStartsOn: 1 });
  const filters = queryString({
    adminId: params.get('adminId') || undefined,
    ownerId: params.get('ownerId') || undefined,
    from: start.toISOString(),
    to: addDays(startOfDay(end), 1).toISOString(),
  });
  const { data, loading, error, retry } = useData<Interview[]>(`/interviews${filters}`);
  const { data: options } = useData<Options>('/options');
  const days = eachDayOfInterval({ start, end });
  const dayInterviews = (data || []).filter((i) => isSameDay(new Date(i.startsAt), selected));
  const monthly = (data || []).filter((i) => isSameMonth(new Date(i.startsAt), current));
  const targetUser = options?.users.find((u) => u.id === params.get('ownerId'));
  const targetAdmin = options?.admins.find((u) => u.id === params.get('adminId'));
  const move = (date: Date) => {
    const next = new URLSearchParams(params);
    next.set('date', format(date, 'yyyy-MM-dd'));
    setParams(next);
    setSelected(date);
  };
  return (
    <>
      <PageHeader
        eyebrow="CONVERSATIONS THAT COUNT"
        title="Make time for possibility."
        description="Thoughtfully planned interviews. Meaningful next steps."
        actions={
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} />
            Schedule interview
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
          <span className="count-bubble">{monthly.length}</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      {(targetUser || targetAdmin) && (
        <div className="scope-note">
          Showing interviews{' '}
          {targetUser
            ? `owned by ${targetUser.name}`
            : `across every user in ${targetAdmin!.name}’s team`}
          .{' '}
          <Link to={`/calendar?date=${format(current, 'yyyy-MM-dd')}`}>Clear calendar filter</Link>
        </div>
      )}
      <div className="calendar-layout">
        <section className="panel calendar-panel">
          <div className="calendar-toolbar">
            <div className="month-navigation">
              <h2>{format(current, 'MMMM yyyy')}</h2>
              <button
                className="icon-button"
                aria-label="Previous month"
                onClick={() => move(addMonths(current, -1))}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                className="icon-button"
                aria-label="Next month"
                onClick={() => move(addMonths(current, 1))}
              >
                <ChevronRight size={18} />
              </button>
              <button className="btn btn-secondary btn-small" onClick={() => move(new Date())}>
                Today
              </button>
            </div>
            <div className="segmented">
              <button className={mode === 'month' ? 'active' : ''} onClick={() => setMode('month')}>
                Month
              </button>
              <button
                className={mode === 'agenda' ? 'active' : ''}
                onClick={() => setMode('agenda')}
              >
                Agenda
              </button>
            </div>
          </div>
          {loading ? (
            <Loading />
          ) : error ? (
            <ErrorState message={error} retry={retry} />
          ) : mode === 'month' ? (
            <div className="calendar-scroll">
              <div className="month-grid">
                <div className="weekdays">
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((d) => (
                    <span key={d}>{d}</span>
                  ))}
                </div>
                <div className="calendar-days">
                  {days.map((day) => {
                    const events = (data || []).filter((i) => isSameDay(new Date(i.startsAt), day));
                    return (
                      <div
                        className={`calendar-day ${!isSameMonth(day, current) ? 'outside' : ''} ${isSameDay(day, selected) ? 'selected' : ''}`}
                        key={day.toISOString()}
                      >
                        <button
                          className={`day-number ${isSameDay(day, new Date()) ? 'today' : ''}`}
                          aria-label={`Select ${format(day, 'MMMM d, yyyy')}`}
                          aria-pressed={isSameDay(day, selected)}
                          onClick={() => setSelected(day)}
                        >
                          {format(day, 'd')}
                        </button>
                        <div className="day-events">
                          {events.slice(0, 3).map((i) => (
                            <button
                              className={`calendar-event ${eventClass(i)}`}
                              key={i.id}
                              onClick={() => setEditor(i)}
                              title={`${i.name} · ${i.candidateName}`}
                            >
                              <span>{format(new Date(i.startsAt), 'h:mm a')}</span>
                              <strong>{i.name}</strong>
                            </button>
                          ))}
                          {events.length > 3 && (
                            <button className="more-events" onClick={() => setSelected(day)}>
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
              {monthly.length ? (
                monthly.map((i) => (
                  <div className="agenda-row" key={i.id}>
                    <div className="date-block">
                      <span>{format(new Date(i.startsAt), 'EEE')}</span>
                      <strong>{format(new Date(i.startsAt), 'dd')}</strong>
                    </div>
                    <div className="agenda-time">
                      <strong>{format(new Date(i.startsAt), 'h:mm a')}</strong>
                      <small>{i.durationMinutes} min</small>
                    </div>
                    <button className="agenda-name" onClick={() => setEditor(i)}>
                      <strong>{i.name}</strong>
                      <span>
                        {i.candidateName} · {i.ownerName}
                      </span>
                    </button>
                    <Badge value={i.status} />
                    <MeetingLink url={i.meetingUrl} />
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
              {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </span>
          </div>
        </section>
        <aside className="panel daily-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">THE DAY AHEAD</span>
              <h2>{format(selected, 'EEEE, MMM d')}</h2>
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
              {dayInterviews.map((i) => (
                <div className="day-interview" key={i.id}>
                  <div className="day-time">
                    <Clock3 size={13} />
                    {format(new Date(i.startsAt), 'h:mm a')} –{' '}
                    {format(
                      new Date(new Date(i.startsAt).getTime() + i.durationMinutes * 60_000),
                      'h:mm a',
                    )}
                  </div>
                  <button className="day-interview-title" onClick={() => setEditor(i)}>
                    {i.name}
                  </button>
                  <div className="step-label">{i.step}</div>
                  <div className="person-cell">
                    <Avatar name={i.candidateName} size="small" />
                    <div>
                      <strong>{i.candidateName}</strong>
                      <small>Owner: {i.ownerName}</small>
                    </div>
                  </div>
                  {i.status !== 'SCHEDULED' && <Badge value={i.status} />}
                  <MeetingLink url={i.meetingUrl} />
                  {i.note && <p className="interview-note">{i.note}</p>}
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
      {editor && (
        <InterviewForm
          interview={editor === 'new' ? undefined : editor}
          date={selected}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
