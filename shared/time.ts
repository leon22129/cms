/** Calendar dates are civil dates, independent of the device's timezone. */
export function validDateKey(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, amount: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + amount);
  return result.toISOString().slice(0, 10);
}

export function addMonths(date: string, amount: number) {
  const result = new Date(`${date}T00:00:00Z`);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + amount + 1);
  result.setUTCDate(0);
  result.setUTCDate(Math.min(day, result.getUTCDate()));
  return result.toISOString().slice(0, 10);
}

export function weekStart(date: string) {
  return addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
}

function remember<T>(cache: Map<string, T>, key: string, limit: number, create: () => T): T {
  if (cache.has(key)) return cache.get(key)!;
  const value = create();
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

const validZones = new Map<string, boolean>();
export function isTimeZone(value: string) {
  // Accept named IANA zones (including UTC), not raw fixed-offset strings.
  if (!value || /^[+-]/.test(value)) return false;
  return remember(validZones, value, 128, () => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
}

export function resolveTimeZone(preferred?: string | null) {
  return preferred && isTimeZone(preferred)
    ? preferred
    : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

const formatters = new Map<string, Intl.DateTimeFormat>();
export function zonedInput(instant: string | number | Date, timeZone: string) {
  const formatter = remember(
    formatters,
    timeZone,
    128,
    () =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
  );
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export const dateInZone = (instant: string | number | Date, zone: string) =>
  zonedInput(instant, zone).slice(0, 10);
const displayFormatters = new Map<string, Intl.DateTimeFormat>();
export const formatInZone = (
  instant: string | number | Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
) => {
  const settings = { ...options, timeZone };
  const key = JSON.stringify(Object.entries(settings).sort(([a], [b]) => a.localeCompare(b)));
  return remember(
    displayFormatters,
    key,
    256,
    () => new Intl.DateTimeFormat('en-US', settings),
  ).format(new Date(instant));
};
export const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  formatInZone(`${date}T12:00:00Z`, 'UTC', options);
export const formatTime = (instant: string | number | Date, zone: string) =>
  formatInZone(instant, zone, { hour: 'numeric', minute: '2-digit' });

function wallTime(input: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input) || !validDateKey(input.slice(0, 10)))
    return NaN;
  const value = Date.parse(`${input}:00Z`);
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 16) === input
    ? value
    : NaN;
}

function offsetCandidates(input: string, timeZone: string) {
  const wall = wallTime(input);
  if (!Number.isFinite(wall)) return [];
  const offsets = new Set<number>();
  // Inspect both sides of timezone transitions, including date-line changes.
  for (let hours = -48; hours <= 48; hours += 12) {
    const sample = wall + hours * 3_600_000;
    offsets.add(Date.parse(`${zonedInput(sample, timeZone)}:00Z`) - sample);
  }
  return [...offsets].map((offset) => wall - offset).sort((a, b) => a - b);
}

/** Zero results = skipped DST time; two results = repeated DST time. */
export function possibleInstants(input: string, timeZone: string): string[] {
  return offsetCandidates(input, timeZone)
    .filter((instant) => zonedInput(instant, timeZone) === input)
    .map((instant) => new Date(instant).toISOString());
}

const dayBoundaries = new Map<string, string>();
export function dayBoundary(date: string, timeZone: string): string {
  return remember(dayBoundaries, `${timeZone}:${date}`, 2048, () =>
    calculateDayBoundary(date, timeZone),
  );
}

function calculateDayBoundary(date: string, timeZone: string): string {
  const input = `${date}T00:00`;
  const exact = possibleInstants(input, timeZone);
  if (exact.length) return exact[0];
  // Some zones advance their clocks at midnight. Use the first time after the gap.
  const after = offsetCandidates(input, timeZone)
    .filter((instant) => zonedInput(instant, timeZone) > input)
    .sort((a, b) => zonedInput(a, timeZone).localeCompare(zonedInput(b, timeZone)));
  if (!after.length) throw new Error('Invalid calendar date.');
  return new Date(after[0]).toISOString();
}
