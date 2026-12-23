const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Formats a Date using the browser's local timezone as YYYY-MM-DD. */
export function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

export function parseDateKey(key: string): DateParts | null {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Noon avoids DST transitions that can happen at midnight in some timezones.
  const candidate = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidDateKey(key: string): boolean {
  return parseDateKey(key) !== null;
}

/** Converts a local YYYY-MM-DD key to the Date at the given local wall-clock time. */
export function dateKeyToDate(key: string, hour = 0, minute = 0, second = 0, ms = 0): Date {
  const parts = parseDateKey(key);
  if (!parts) throw new Error(`Invalid date key: ${key}`);
  return new Date(parts.year, parts.month - 1, parts.day, hour, minute, second, ms);
}

/** Adds calendar days in local time (DST-safe). */
export function addDaysToKey(key: string, delta: number): string {
  const parts = parseDateKey(key);
  if (!parts) throw new Error(`Invalid date key: ${key}`);
  const noon = new Date(parts.year, parts.month - 1, parts.day + delta, 12, 0, 0, 0);
  return toLocalDateKey(noon);
}

export function startOfLocalDay(key: string): Date {
  return dateKeyToDate(key, 0, 0, 0, 0);
}

/** Exclusive end of the local calendar day. */
export function endOfLocalDay(key: string): Date {
  return startOfLocalDay(addDaysToKey(key, 1));
}

export function localWeekdayFromKey(key: string): number {
  const parts = parseDateKey(key);
  if (!parts) throw new Error(`Invalid date key: ${key}`);
  return new Date(parts.year, parts.month - 1, parts.day, 12, 0, 0, 0).getDay();
}

/** Monday-based week start for a local date key. */
export function getWeekStartKey(key: string): string {
  const weekday = localWeekdayFromKey(key);
  const daysSinceMonday = (weekday + 6) % 7;
  return addDaysToKey(key, -daysSinceMonday);
}

export function compareDateKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function daysBetweenInclusive(from: string, to: string): number {
  const a = dateKeyToDate(from, 12);
  const b = dateKeyToDate(to, 12);
  // Rounding absorbs the 23/25 hour days around DST transitions.
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

export function eachDateKeyInclusive(from: string, to: string): string[] {
  const keys: string[] = [];
  let current = from;
  let guard = 0;
  while (compareDateKeys(current, to) <= 0 && guard < 1000) {
    keys.push(current);
    current = addDaysToKey(current, 1);
    guard += 1;
  }
  return keys;
}

/** Returns minutes since local midnight, including fractional seconds. */
export function getMinutesOfDay(date: Date): number {
  return (
    date.getHours() * 60 +
    date.getMinutes() +
    date.getSeconds() / 60 +
    date.getMilliseconds() / 60_000
  );
}

/** Parses HH:mm into minutes since midnight, or null if invalid. */
export function parseTimeString(value: string): number | null {
  const match = TIME_PATTERN.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function formatMinutesAsTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

export function formatDateKeyShort(key: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(
    dateKeyToDate(key, 12),
  );
}

export function formatDateKeyLong(key: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dateKeyToDate(key, 12));
}

export function formatDateKeyFull(key: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(dateKeyToDate(key, 12));
}

export function formatTimeLocal(date: Date): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function formatDateTimeLocal(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatRelativeDay(value: string | number | Date, now: Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const key = toLocalDateKey(date);
  const today = toLocalDateKey(now);
  const time = formatTimeLocal(date);
  if (key === today) return `Today, ${time}`;
  if (key === addDaysToKey(today, 1)) return `Tomorrow, ${time}`;
  if (key === addDaysToKey(today, -1)) return `Yesterday, ${time}`;
  return formatDateTimeLocal(date);
}

/** Formats a Date for an <input type="datetime-local"> value in local time. */
export function toDateTimeLocalInputValue(value: Date): string {
  return `${toLocalDateKey(value)}T${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
}

/** Parses an <input type="datetime-local"> value in local time. */
export function fromDateTimeLocalInputValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

export function formatDurationMinutes(totalMinutes: number): string {
  const rounded = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

/** Formats a millisecond duration as mm:ss or h:mm:ss. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
