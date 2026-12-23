import type { NextWindow, Schedule, ScheduleInput, ScheduleType } from '../types';
import {
  addDaysToKey,
  dateKeyToDate,
  getMinutesOfDay,
  localWeekdayFromKey,
  parseTimeString,
  startOfLocalDay,
  toLocalDateKey,
  WEEKDAY_SHORT,
} from '../utils/date';
import { FocusGuardError } from '../utils/id';

export const SCHEDULE_TYPES: readonly ScheduleType[] = ['focus', 'learning', 'job-search'];
export const SCHEDULE_TYPE_LABELS: Partial<Record<ScheduleType, string>> = {
  focus: 'Focus Mode',
  learning: 'Learning',
  'job-search': 'Job Search',
};

export interface WeeklyInterval {
  start: number;
  end: number;
}

export interface ScheduleOccurrence {
  schedule: Schedule;
  start: Date;
  end: Date;
  startDateKey: string;
  endDateKey: string;
}

export function isOvernightSchedule(schedule: Pick<Schedule, 'startTime' | 'endTime'>): boolean {
  const start = parseTimeString(schedule.startTime);
  const end = parseTimeString(schedule.endTime);
  if (start === null || end === null) return false;
  return end <= start;
}

function minutesOf(time: string): number {
  const value = parseTimeString(time);
  if (value === null) throw new Error(`Invalid time: ${time}`);
  return value;
}

/** Expands a schedule into non-wrapping [start, end) intervals over a 7-day week in minutes. */
export function scheduleWeeklyIntervals(schedule: Schedule): WeeklyInterval[] {
  const start = minutesOf(schedule.startTime);
  const end = minutesOf(schedule.endTime);
  if (start === end) return [];
  const duration = end > start ? end - start : 1440 - start + end;
  const intervals: WeeklyInterval[] = [];
  for (const day of schedule.daysOfWeek) {
    const intervalStart = day * 1440 + start;
    const intervalEnd = intervalStart + duration;
    if (intervalEnd <= 10_080) {
      intervals.push({ start: intervalStart, end: intervalEnd });
    } else {
      intervals.push({ start: intervalStart, end: 10_080 });
      intervals.push({ start: 0, end: intervalEnd - 10_080 });
    }
  }
  return intervals.sort((a, b) => a.start - b.start);
}

function intervalsIntersect(a: WeeklyInterval[], b: WeeklyInterval[]): boolean {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i];
    const right = b[j];
    if (!left || !right) break;
    if (left.start < right.end && right.start < left.end) return true;
    if (left.end <= right.end) i += 1;
    else j += 1;
  }
  return false;
}

export function schedulesOverlap(a: Schedule, b: Schedule): boolean {
  if (!a.enabled || !b.enabled) return false;
  return intervalsIntersect(scheduleWeeklyIntervals(a), scheduleWeeklyIntervals(b));
}

export function validateScheduleInput(
  input: ScheduleInput,
  existingSchedules: readonly Schedule[],
  excludeId?: string,
  validTypes: readonly ScheduleType[] = SCHEDULE_TYPES,
): ScheduleInput {
  const name = input.name.trim();
  if (!name) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Give this session a name.', 'name');
  }
  if (name.length > 60) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Session names can be at most 60 characters.', 'name');
  }
  if (!validTypes.includes(input.type)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid session type.', 'type');
  }
  if (!Array.isArray(input.daysOfWeek) || input.daysOfWeek.length === 0) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose at least one day of the week.', 'daysOfWeek');
  }
  const uniqueDays = [...new Set(input.daysOfWeek)];
  if (uniqueDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose valid days of the week.', 'daysOfWeek');
  }
  const start = parseTimeString(input.startTime);
  const end = parseTimeString(input.endTime);
  if (start === null) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid start time (HH:mm).', 'startTime');
  }
  if (end === null) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid end time (HH:mm).', 'endTime');
  }
  if (start === end) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      'Start and end times cannot be equal. For a session ending at midnight, use 00:00 as the end time.',
      'endTime',
    );
  }

  const normalized: ScheduleInput = {
    name,
    type: input.type,
    daysOfWeek: uniqueDays.sort((a, b) => a - b),
    startTime: input.startTime,
    endTime: input.endTime,
    enabled: input.enabled,
    allowedCategories: [],
    allowedWebsiteIds: [],
  };

  if (normalized.enabled) {
    const candidate: Schedule = {
      ...normalized,
      id: excludeId ?? '__candidate__',
      createdAt: '',
    };
    const conflict = existingSchedules.find(
      (existing) => existing.id !== excludeId && existing.enabled && schedulesOverlap(candidate, existing),
    );
    if (conflict) {
      throw new FocusGuardError(
        'CONFLICT',
        `This session overlaps with “${conflict.name}”. Adjust the days or times so sessions do not overlap.`,
        'time',
      );
    }
  }

  return normalized;
}

/** True at an instant if the schedule is enabled and active in local wall-clock time. */
export function isScheduleActiveAt(schedule: Schedule, now: Date): boolean {
  if (!schedule.enabled) return false;
  const start = parseTimeString(schedule.startTime);
  const end = parseTimeString(schedule.endTime);
  if (start === null || end === null || start === end) return false;

  const weekday = now.getDay();
  const minutes = getMinutesOfDay(now);
  const overnight = end <= start;

  if (!overnight) {
    return schedule.daysOfWeek.includes(weekday) && minutes >= start && minutes < end;
  }
  const fromToday = schedule.daysOfWeek.includes(weekday) && minutes >= start;
  const fromYesterday = schedule.daysOfWeek.includes((weekday + 6) % 7) && minutes < end;
  return fromToday || fromYesterday;
}

export function getActiveSchedules(schedules: readonly Schedule[], now: Date): Schedule[] {
  return schedules.filter((schedule) => isScheduleActiveAt(schedule, now));
}

/**
 * Picks the primary active schedule. Overlap validation prevents conflicting
 * schedules; if legacy data does contain an overlap, learning wins.
 */
export function selectPrimarySchedule(activeSchedules: readonly Schedule[]): Schedule | null {
  return (
    activeSchedules.find((schedule) => schedule.type === 'focus') ??
    activeSchedules.find((schedule) => schedule.type === 'learning') ??
    activeSchedules.find((schedule) => schedule.type === 'job-search') ??
    activeSchedules[0] ?? null
  );
}

export function buildOccurrence(
  schedule: Schedule,
  startDateKey: string,
  endDateKey: string,
): ScheduleOccurrence {
  const start = dateKeyToDate(startDateKey, ...timeParts(schedule.startTime));
  const end = dateKeyToDate(endDateKey, ...timeParts(schedule.endTime));
  return { schedule, start, end, startDateKey, endDateKey };
}

function timeParts(time: string): [number, number, number, number] {
  const minutes = minutesOf(time);
  return [Math.floor(minutes / 60), minutes % 60, 0, 0];
}

/** Returns the occurrence active at `now`, or null. */
export function getActiveOccurrence(schedule: Schedule, now: Date): ScheduleOccurrence | null {
  if (!isScheduleActiveAt(schedule, now)) return null;
  const start = minutesOf(schedule.startTime);
  const end = minutesOf(schedule.endTime);
  const overnight = end <= start;
  const todayKey = toLocalDateKey(now);
  const minutes = getMinutesOfDay(now);

  if (overnight && minutes < end) {
    const startKey = addDaysToKey(todayKey, -1);
    return buildOccurrence(schedule, startKey, todayKey);
  }
  const endKey = overnight ? addDaysToKey(todayKey, 1) : todayKey;
  return buildOccurrence(schedule, todayKey, endKey);
}

/** Occurrence that starts on the provided local date, if the weekday matches. */
export function getOccurrenceStartingOn(schedule: Schedule, startDateKey: string): ScheduleOccurrence | null {
  if (!schedule.enabled) return null;
  if (!schedule.daysOfWeek.includes(localWeekdayFromKey(startDateKey))) return null;
  const overnight = isOvernightSchedule(schedule);
  const endDateKey = overnight ? addDaysToKey(startDateKey, 1) : startDateKey;
  return buildOccurrence(schedule, startDateKey, endDateKey);
}

/** Returns the next future start of an enabled schedule of the given type. */
export function getNextWindowStart(
  schedules: readonly Schedule[],
  type: ScheduleType,
  now: Date,
): NextWindow | null {
  const todayKey = toLocalDateKey(now);
  let best: NextWindow | null = null;
  for (let offset = 0; offset <= 8; offset += 1) {
    const key = addDaysToKey(todayKey, offset);
    for (const schedule of schedules) {
      const typeMatches = schedule.type === type || (type === 'focus' && schedule.type === 'learning');
      if (!schedule.enabled || !typeMatches) continue;
      const occurrence = getOccurrenceStartingOn(schedule, key);
      if (!occurrence || occurrence.start.getTime() <= now.getTime()) continue;
      if (!best || occurrence.start.getTime() < best.start.getTime()) {
        best = {
          schedule,
          start: occurrence.start,
          end: occurrence.end,
        };
      }
    }
  }
  return best;
}

/**
 * Earliest instant after `now` at which the effective policy could change
 * because of a schedule boundary, break expiry, or local midnight (holiday rollover).
 */
export function getNextTransitionAt(
  schedules: readonly Schedule[],
  now: Date,
  breakExpiry?: Date | null,
  pomodoroExpiry?: Date | null,
): Date {
  const nowMs = now.getTime();
  const todayKey = toLocalDateKey(now);
  const candidates: number[] = [];

  if (breakExpiry && breakExpiry.getTime() > nowMs) candidates.push(breakExpiry.getTime());
  if (pomodoroExpiry && pomodoroExpiry.getTime() > nowMs) candidates.push(pomodoroExpiry.getTime());

  // The next two local midnights cover holiday boundaries and date rollovers.
  for (let offset = 1; offset <= 2; offset += 1) {
    const midnight = startOfLocalDay(addDaysToKey(todayKey, offset));
    if (midnight.getTime() > nowMs) candidates.push(midnight.getTime());
  }

  for (let offset = -1; offset <= 8; offset += 1) {
    const key = addDaysToKey(todayKey, offset);
    for (const schedule of schedules) {
      if (!schedule.enabled) continue;
      const occurrence = getOccurrenceStartingOn(schedule, key);
      if (!occurrence) continue;
      if (occurrence.start.getTime() > nowMs) candidates.push(occurrence.start.getTime());
      if (occurrence.end.getTime() > nowMs) candidates.push(occurrence.end.getTime());
    }
  }

  const next = candidates.length > 0 ? Math.min(...candidates) : nowMs + 60_000;
  return new Date(next);
}

export function formatScheduleDays(days: readonly number[]): string {
  const unique = [...new Set(days)].sort((a, b) => a - b);
  if (unique.length === 7) return 'Every day';
  if (unique.length === 5 && [1, 2, 3, 4, 5].every((day) => unique.includes(day))) return 'Weekdays';
  if (unique.length === 2 && unique.includes(0) && unique.includes(6)) return 'Weekends';
  // Display in Monday-first order for readability.
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .filter((day) => unique.includes(day))
    .map((day) => WEEKDAY_SHORT[day])
    .join(', ');
}
