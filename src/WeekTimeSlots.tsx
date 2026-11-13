import { useEffect, useRef, useState } from 'react';
import { formatDate } from '../shared/time';
import {
  selectedTimeRange,
  slotFromRange,
  snapMinute,
  type CalendarSlot,
} from '../shared/calendar-selection';
import './week-time-slots.css';

const clock = (minute: number) =>
  `${Math.floor((minute % 1440) / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute % 1440 < 720 ? 'AM' : 'PM'}`;
type Drag = { pointerId: number; anchor: number; current: number; y: number; moved: boolean };

export function WeekTimeSlots({
  date,
  timeZone,
  onSelect,
}: {
  date: string;
  timeZone: string;
  onSelect: (slot: CalendarSlot) => void;
}) {
  const [cursor, setCursor] = useState(600);
  const [focused, setFocused] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const active = useRef<Drag | null>(null);
  const touchMinute = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const preview = useRef<HTMLSpanElement>(null);
  const range = drag
    ? selectedTimeRange(drag.anchor, drag.current, drag.moved)
    : selectedTimeRange(cursor, cursor, false);
  const description = `${clock(range.start)} – ${clock(range.end)}`;
  useEffect(() => {
    if (focused && !drag) preview.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cursor, focused]);
  const clear = () => {
    active.current = null;
    setDrag(null);
  };
  const minuteAt = (element: HTMLElement, y: number) =>
    Math.max(0, Math.min(1440, y - element.getBoundingClientRect().top));
  return (
    <button
      type="button"
      className="week-time-slots"
      aria-label={`Schedule interview on ${formatDate(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}. ${description}. Use Up and Down to choose a time, then Enter.`}
      onFocus={() => {
        if (touchMinute.current === null) setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        clear();
      }}
      onPointerDown={(event) => {
        suppressClick.current = false;
        touchMinute.current = null;
        if (event.button !== 0 || !event.isPrimary) return;
        const minute = minuteAt(event.currentTarget, event.clientY);
        if (event.pointerType === 'touch') {
          // Remember the tapped time before native focus can scroll the large grid button.
          // Do not capture/prevent the gesture: touch scrolling must remain available.
          touchMinute.current = minute;
          setCursor(snapMinute(minute));
          setFocused(false);
          return;
        }
        event.preventDefault();
        const next = {
          pointerId: event.pointerId,
          anchor: minute,
          current: minute,
          y: event.clientY,
          moved: false,
        };
        active.current = next;
        setDrag(next);
        setCursor(snapMinute(minute));
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const previous = active.current;
        if (!previous || previous.pointerId !== event.pointerId) return;
        const next = {
          ...previous,
          current: minuteAt(event.currentTarget, event.clientY),
          moved: previous.moved || Math.abs(event.clientY - previous.y) >= 5,
        };
        active.current = next;
        setDrag(next);
      }}
      onPointerUp={(event) => {
        const selection = active.current;
        if (!selection || selection.pointerId !== event.pointerId) return;
        suppressClick.current = true;
        clear();
        event.currentTarget.releasePointerCapture(event.pointerId);
        onSelect(
          slotFromRange(
            date,
            selectedTimeRange(selection.anchor, selection.current, selection.moved),
            timeZone,
          ),
        );
      }}
      onPointerCancel={() => {
        suppressClick.current = false;
        touchMinute.current = null;
        setFocused(false);
        clear();
      }}
      onLostPointerCapture={clear}
      onClick={(event) => {
        if (suppressClick.current && event.detail !== 0) {
          suppressClick.current = false;
          return;
        }
        suppressClick.current = false;
        const minute =
          event.detail === 0
            ? cursor
            : (touchMinute.current ?? minuteAt(event.currentTarget, event.clientY));
        touchMinute.current = null;
        onSelect(slotFromRange(date, selectedTimeRange(minute, minute, false), timeZone));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && active.current) {
          event.preventDefault();
          suppressClick.current = true;
          setFocused(false);
          clear();
        } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          setFocused(true);
          setCursor((value) =>
            snapMinute(
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? 1425
                  : value + (event.key === 'ArrowUp' ? -15 : 15),
            ),
          );
        }
      }}
    >
      {(focused || drag) && (
        <span
          ref={preview}
          className="week-time-selection"
          style={{ top: range.start, height: Math.min(1440, range.end) - range.start }}
        >
          <strong>New interview</strong>
          <span>{description}</span>
        </span>
      )}
    </button>
  );
}
