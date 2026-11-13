import type { CSSProperties } from 'react';
import type { Interview, Role } from '../shared/types';
import {
  interviewColorGroup,
  interviewStepClass,
  failedInterviewColor,
  type CalendarColor,
} from '../shared/calendar-colors';

export function calendarColorStyle(color: CalendarColor) {
  return {
    '--event-background': color.background,
    '--event-text': color.text,
    '--event-accent': color.accent,
  } as CSSProperties;
}

export function interviewAppearance(interview: Interview, role: Role) {
  if (interview.status === 'FAILED')
    return {
      className: 'calendar-owned-event event-failed',
      style: calendarColorStyle(failedInterviewColor),
    };
  const group = interviewColorGroup(interview, role);
  return {
    className: group
      ? `calendar-owned-event${interview.status === 'CANCELLED' ? ' event-cancelled' : ''}`
      : interviewStepClass(interview),
    style: group ? calendarColorStyle(group.color) : undefined,
  };
}
