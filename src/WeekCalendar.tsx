import { useEffect, useRef } from 'react';
import type { Interview } from '../shared/types';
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

export function eventClass(interview: Interview) {
  return interview.status === 'CANCELLED'
    ? 'event-cancelled'
    : /technical/i.test(interview.step)
      ? 'event-purple'
      : /client|final|offer/i.test(interview.step)
        ? 'event-orange'
        : 'event-green';
}

export function WeekCalendar({
  start,
  selected,
  today,
  now,
  focusNow,
  interviews,
  timeZone,
  onSelect,
  eventActions,
}: {
  start: string;
  selected: string;
  today: string;
  now: number;
  focusNow: number;
  interviews: Interview[];
  timeZone: string;
  onSelect: (date: string) => void;
  eventActions: InterviewEventActions;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const currentTime = zonedInput(now, timeZone);
  const currentMinute = Number(currentTime.slice(11, 13)) * 60 + Number(currentTime.slice(14, 16));
  const includesToday = days.includes(today);
  const columns = days.map((day) => weekSegments(interviews, day, timeZone));
  const selectedColumn = columns[days.indexOf(selected)];
  const focusEvents = selectedColumn?.length ? selectedColumn : columns.flat();
  const earliest = focusEvents.length
    ? Math.min(...focusEvents.map((segment) => segment.top))
    : 8 * 60;
  const scrollTime = useRef(earliest);
  scrollTime.current = selected === today ? currentMinute : earliest;
  useEffect(() => {
    // Only recenter on navigation or Today, never on a clock tick.
    if (scroll.current) scroll.current.scrollTop = Math.max(0, scrollTime.current - 90);
  }, [start, timeZone, earliest, selected, today, focusNow]);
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
              {columns[index].map(({ interview, top, end, column, columns: count }) => {
                const description = `${interview.name}, ${interview.candidateName}, ${time(interview.startsAt)} – ${time(interviewEnd(interview))}, ${interview.durationMinutes} min, owner: ${interview.ownerName}`;
                return (
                  <button
                    key={interview.id}
                    className={`week-event ${eventClass(interview)}`}
                    style={{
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
                    <span>{time(interview.startsAt)}</span>
                    {end - top >= 55 && <span>{interview.candidateName}</span>}
                  </button>
                );
              })}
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
