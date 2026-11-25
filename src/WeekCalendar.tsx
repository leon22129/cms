import { useEffect, useMemo, useRef } from 'react';
import type { Interview, Role } from '../shared/types';
import { labels } from '../shared/types';
import { interviewHandlerName } from '../shared/interviews';
import {
  addDays,
  dayBoundary,
  formatDate,
  formatInZone,
  formatTime,
  zonedInput,
} from '../shared/time';
import { interviewEnd, weekSegments } from '../shared/calendar';
import type { InterviewEventActions } from './InterviewEventPopover';
import { interviewAppearance } from './calendar-colors';
import type { CalendarSlot } from '../shared/calendar-selection';
import { WeekTimeSlots } from './WeekTimeSlots';

export function WeekCalendar({
  start,
  selected,
  today,
  now,
  focusNow,
  interviews,
  timeZone,
  role,
  onSelect,
  onCreate,
  eventActions,
}: {
  start: string;
  selected: string;
  today: string;
  now: number;
  focusNow: number;
  interviews: Interview[];
  timeZone: string;
  role: Role;
  onSelect: (date: string) => void;
  onCreate: (slot: CalendarSlot) => void;
  eventActions: InterviewEventActions;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addDays(start, index)),
    [start],
  );
  const currentTime = zonedInput(now, timeZone);
  const currentMinute = Number(currentTime.slice(11, 13)) * 60 + Number(currentTime.slice(14, 16));
  const includesToday = days.includes(today);
  const columns = useMemo(
    () => days.map((day) => weekSegments(interviews, day, timeZone)),
    [days, interviews, timeZone],
  );
  const selectedColumn = columns[days.indexOf(selected)];
  const focusEvents = selectedColumn?.length ? selectedColumn : columns.flat();
  const earliest = focusEvents.length
    ? Math.min(...focusEvents.map((segment) => segment.top))
    : 8 * 60;
  const scrollTime = useRef(earliest);
  scrollTime.current = selected === today ? currentMinute : earliest;
  useEffect(() => {
    // Recenter on navigation or Today. Updated meeting times should preserve the scroll position.
    if (scroll.current) scroll.current.scrollTop = Math.max(0, scrollTime.current - 90);
  }, [start, timeZone, selected, today, focusNow]);
  useEffect(() => {
    const element = scroll.current;
    if (element && element.scrollWidth > element.clientWidth) {
      const index = Math.max(0, days.indexOf(selected));
      element.scrollLeft = (index * (element.scrollWidth - 56)) / 7;
    }
  }, [start, selected, focusNow]);
  const time = (instant: string | number) =>
    formatInZone(instant, timeZone, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return (
    <div className="week-scroll" ref={scroll} role="region" aria-label="Week calendar" tabIndex={0}>
      <div className="week-grid">
        <div className="week-header">
          <div className="week-corner">TIME</div>
          {days.map((day) => {
            const hours =
              (Date.parse(dayBoundary(addDays(day, 1), timeZone)) -
                Date.parse(dayBoundary(day, timeZone))) /
              3_600_000;
            return (
              <button
                key={day}
                className={`week-day-heading ${day === selected ? 'selected' : ''} ${day === today ? 'today' : ''}`}
                aria-label={`Select ${formatDate(day, { month: 'long', day: 'numeric', year: 'numeric' })}`}
                aria-pressed={day === selected}
                onClick={() => onSelect(day)}
              >
                <span>{formatDate(day, { weekday: 'short' })}</span>
                <strong>{formatDate(day, { day: 'numeric' })}</strong>
                {hours !== 24 && <small title="Clocks change on this day">{hours}-hour day</small>}
              </button>
            );
          })}
        </div>
        <div className="week-body">
          <div className="week-hours" aria-hidden="true">
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={hour} style={{ top: hour * 60 }}>
                {hour % 12 || 12} {hour < 12 ? 'AM' : 'PM'}
              </span>
            ))}
            {includesToday && (
              <span
                className="week-current-time-label"
                style={{ top: Math.max(10, Math.min(1430, currentMinute)) }}
              >
                {formatTime(now, timeZone)}
              </span>
            )}
          </div>
          {days.map((day, index) => (
            <div
              className={`week-day-column ${day === today ? 'today' : ''}`}
              data-date={day}
              key={day}
            >
              <WeekTimeSlots date={day} timeZone={timeZone} onSelect={onCreate} />
              <div className="week-events">
                {columns[index].map(({ interview, top, end, column, columns: count }) => {
                  const description = `${interview.name}, profile: ${interview.profileName || 'Not selected'}, ${interviewHandlerName(interview)}, ${interview.company}, ${interview.role}, ${time(interview.startsAt)} – ${time(interviewEnd(interview))}, ${interview.durationMinutes} min, scheduler: ${interview.ownerName}, admin: ${interview.adminName}, ${labels[interview.status]}`;
                  const appearance = interviewAppearance(interview, role);
                  return (
                    <button
                      key={interview.id}
                      className={`week-event ${appearance.className}`}
                      style={{
                        ...appearance.style,
                        top,
                        height: end - top,
                        left: `calc(${(column * 100) / count}% + 2px)`,
                        width: `calc(${100 / count}% - 4px)`,
                      }}
                      title={description}
                      aria-label={description}
                      {...eventActions(interview)}
                    >
                      <strong>{interview.name}</strong>
                      <span className="calendar-event-time">
                        {time(interview.startsAt)}
                        {interview.status === 'FAILED' && (
                          <span className="calendar-failed-badge">Failed</span>
                        )}
                      </span>
                      {interview.profileId && (
                        <span className="calendar-profile-name">
                          Profile: {interview.profileName}
                        </span>
                      )}
                      {end - top >= (interview.profileId ? 75 : 55) && (
                        <span>{interviewHandlerName(interview)}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {day === today && (
                <div
                  className="week-current-time"
                  style={{ top: currentMinute }}
                  role="img"
                  aria-label={`Current time: ${time(now)}, ${timeZone}`}
                >
                  <span className="week-current-time-dot" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
