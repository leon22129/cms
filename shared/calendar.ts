import type { Interview } from './types';
import { addDays, dayBoundary, zonedInput } from './time';

export const interviewEnd = (interview: Interview) =>
  Date.parse(interview.startsAt) + interview.durationMinutes * 60_000;
export const overlaps = (interview: Interview, from: string, to: string) =>
  Date.parse(interview.startsAt) < Date.parse(to) && interviewEnd(interview) > Date.parse(from);

export function eventsOnDay(interviews: Interview[], date: string, zone: string) {
  const from = dayBoundary(date, zone);
  const to = dayBoundary(addDays(date, 1), zone);
  return interviews.filter((interview) => overlaps(interview, from, to));
}

export function weekSegments(interviews: Interview[], date: string, zone: string) {
  const from = Date.parse(dayBoundary(date, zone));
  const to = Date.parse(dayBoundary(addDays(date, 1), zone));
  const minutes = (instant: number) => {
    const input = zonedInput(instant, zone);
    return Number(input.slice(11, 13)) * 60 + Number(input.slice(14, 16));
  };
  const segments = interviews
    .filter((interview) => Date.parse(interview.startsAt) < to && interviewEnd(interview) > from)
    .map((interview) => {
      const start = Math.max(from, Date.parse(interview.startsAt));
      const finish = Math.min(to, interviewEnd(interview));
      const top = start === from ? 0 : minutes(start);
      const bottom = finish === to ? 1440 : minutes(finish);
      // Repeated clock hours still need a visible, selectable event.
      const end = Math.min(
        1440,
        Math.max(top + 24, bottom > top ? bottom : top + (finish - start) / 60_000),
      );
      return { interview, top, end, column: 0, columns: 1 };
    })
    .sort((a, b) => a.top - b.top || b.end - a.end);
  let group: typeof segments = [];
  let ends: number[] = [];
  const finishGroup = () => {
    for (const segment of group) segment.columns = ends.length;
    group = [];
    ends = [];
  };
  for (const segment of segments) {
    if (group.length && ends.every((end) => end <= segment.top)) finishGroup();
    let column = ends.findIndex((end) => end <= segment.top);
    if (column < 0) column = ends.length;
    ends[column] = segment.end;
    segment.column = column;
    group.push(segment);
  }
  finishGroup();
  return segments;
}
