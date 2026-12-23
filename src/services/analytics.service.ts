import type {
  AnalyticsRange,
  AnalyticsReport,
  BlockedAttempt,
  BreakSession,
  CategoryAnalyticsRow,
  DailyAnalyticsPoint,
  DistractionTask,
  Holiday,
  Schedule,
  WebsiteAnalyticsRow,
  WebsiteCategory,
  WeeklyAttemptsPoint,
  WeeklyProductivityPoint,
} from '../types';
import {
  addDaysToKey,
  compareDateKeys,
  daysBetweenInclusive,
  eachDateKeyInclusive,
  endOfLocalDay,
  formatDateKeyShort,
  getWeekStartKey,
  isValidDateKey,
  startOfLocalDay,
  toLocalDateKey,
} from '../utils/date';
import { FocusGuardError } from '../utils/id';
import { WEBSITE_CATEGORIES, WEBSITE_CATEGORY_LABELS, siteLabelForDomain } from './domain.service';
import { getOccurrenceStartingOn } from './schedule.service';
import { getBreakEffectiveEnd } from './break.service';

export const MAX_ANALYTICS_DAYS = 366;
export const WEEKLY_ATTEMPTS_WEEKS = 8;
export const WEEKLY_PRODUCTIVITY_WEEKS = 6;

export interface AnalyticsInput {
  range: AnalyticsRange;
  now: Date;
  attempts: readonly BlockedAttempt[];
  breaks: readonly BreakSession[];
  tasks: readonly DistractionTask[];
  holidays: readonly Holiday[];
  schedules: readonly Schedule[];
}

interface MergedInterval {
  start: number;
  end: number;
}

function mergeIntervals(intervals: MergedInterval[]): MergedInterval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: MergedInterval[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function totalIntervalMs(intervals: MergedInterval[]): number {
  return intervals.reduce((sum, interval) => sum + Math.max(0, interval.end - interval.start), 0);
}

export function normalizeAnalyticsRange(range: AnalyticsRange, now: Date): AnalyticsRange {
  if (!range || !isValidDateKey(range.from) || !isValidDateKey(range.to)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid report date range.', 'range');
  }
  if (compareDateKeys(range.from, range.to) > 0) {
    throw new FocusGuardError('VALIDATION_ERROR', 'The report start date must be before the end date.', 'range');
  }
  const todayKey = toLocalDateKey(now);
  if (compareDateKeys(range.from, todayKey) > 0) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Reports cannot start in the future.', 'range');
  }
  const effectiveTo = compareDateKeys(range.to, todayKey) > 0 ? todayKey : range.to;
  if (daysBetweenInclusive(range.from, effectiveTo) > MAX_ANALYTICS_DAYS) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Choose a range of ${MAX_ANALYTICS_DAYS} days or fewer.`,
      'range',
    );
  }
  return { from: range.from, to: effectiveTo };
}

interface LearningDayResult {
  ms: number;
  sessions: number;
}

/**
 * Computes scheduled learning time overlapping a local calendar day, limited
 * to the part of that day that has already elapsed. Holidays suspend the day's
 * schedules entirely. This is protected/scheduled time, not a claim about
 * learning quality or actual attention.
 */
export function computeLearningForDay(
  dateKey: string,
  schedules: readonly Schedule[],
  holidayDates: ReadonlySet<string>,
  now: Date,
): LearningDayResult {
  if (holidayDates.has(dateKey)) return { ms: 0, sessions: 0 };

  const dayStart = startOfLocalDay(dateKey).getTime();
  const dayEnd = endOfLocalDay(dateKey).getTime();
  const cutoff = Math.min(dayEnd, now.getTime());
  if (cutoff <= dayStart) return { ms: 0, sessions: 0 };

  const previousKey = addDaysToKey(dateKey, -1);
  const intervals: MergedInterval[] = [];
  let sessions = 0;

  for (const schedule of schedules) {
    if (!schedule.enabled || (schedule.type !== 'learning' && schedule.type !== 'focus')) continue;

    // Part of an overnight session that began yesterday and continues today.
    const fromYesterday = getOccurrenceStartingOn(schedule, previousKey);
    if (fromYesterday) {
      const start = Math.max(fromYesterday.start.getTime(), dayStart);
      const end = Math.min(fromYesterday.end.getTime(), cutoff);
      if (end > start) intervals.push({ start, end });
    }

    // A session that starts today (and may continue into tomorrow).
    const fromToday = getOccurrenceStartingOn(schedule, dateKey);
    if (fromToday) {
      if (fromToday.start.getTime() <= now.getTime()) sessions += 1;
      const start = Math.max(fromToday.start.getTime(), dayStart);
      const end = Math.min(fromToday.end.getTime(), cutoff);
      if (end > start) intervals.push({ start, end });
    }
  }

  return { ms: totalIntervalMs(mergeIntervals(intervals)), sessions };
}

/** Actual elapsed break time overlapping a local day, limited to elapsed time. */
export function computeBreakMsForDay(
  dateKey: string,
  breaks: readonly BreakSession[],
  now: Date,
): number {
  const dayStart = startOfLocalDay(dateKey).getTime();
  const dayEnd = endOfLocalDay(dateKey).getTime();
  const cutoff = Math.min(dayEnd, now.getTime());
  if (cutoff <= dayStart) return 0;

  const intervals: MergedInterval[] = [];
  for (const session of breaks) {
    const startMs = new Date(session.startedAt).getTime();
    const endMs = getBreakEffectiveEnd(session, now);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;
    const start = Math.max(startMs, dayStart);
    const end = Math.min(endMs, cutoff);
    if (end > start) intervals.push({ start, end });
  }
  return totalIntervalMs(mergeIntervals(intervals));
}

function toMinutes(ms: number): number {
  return Math.round(ms / 60_000);
}

function buildWeeklyAttempts(
  attempts: readonly BlockedAttempt[],
  todayKey: string,
): WeeklyAttemptsPoint[] {
  const currentWeekStart = getWeekStartKey(todayKey);
  const points: WeeklyAttemptsPoint[] = [];
  for (let offset = WEEKLY_ATTEMPTS_WEEKS - 1; offset >= 0; offset -= 1) {
    const weekStart = addDaysToKey(currentWeekStart, -7 * offset);
    const weekEnd = addDaysToKey(weekStart, 6);
    let count = 0;
    for (const attempt of attempts) {
      const timestamp = new Date(attempt.timestamp);
      if (Number.isNaN(timestamp.getTime())) continue;
      const key = toLocalDateKey(timestamp);
      if (key >= weekStart && key <= weekEnd) count += 1;
    }
    points.push({ weekStart, label: formatDateKeyShort(weekStart), attempts: count });
  }
  return points;
}

function buildWeeklyProductivity(
  todayKey: string,
  now: Date,
  schedules: readonly Schedule[],
  holidayDates: ReadonlySet<string>,
  breaks: readonly BreakSession[],
  tasks: readonly DistractionTask[],
): WeeklyProductivityPoint[] {
  const currentWeekStart = getWeekStartKey(todayKey);
  const points: WeeklyProductivityPoint[] = [];
  for (let offset = WEEKLY_PRODUCTIVITY_WEEKS - 1; offset >= 0; offset -= 1) {
    const weekStart = addDaysToKey(currentWeekStart, -7 * offset);
    let learningMs = 0;
    let breakMs = 0;
    let completedTasks = 0;
    for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
      const dateKey = addDaysToKey(weekStart, dayOffset);
      if (dateKey > todayKey) break;
      learningMs += computeLearningForDay(dateKey, schedules, holidayDates, now).ms;
      breakMs += computeBreakMsForDay(dateKey, breaks, now);
    }
    for (const task of tasks) {
      if (task.status !== 'completed' || !task.completedAt) continue;
      const completed = new Date(task.completedAt);
      if (Number.isNaN(completed.getTime())) continue;
      const key = toLocalDateKey(completed);
      if (key >= weekStart && key <= addDaysToKey(weekStart, 6) && key <= todayKey) {
        completedTasks += 1;
      }
    }
    points.push({
      weekStart,
      label: formatDateKeyShort(weekStart),
      learningMinutes: toMinutes(learningMs),
      breakMinutes: toMinutes(breakMs),
      completedTasks,
    });
  }
  return points;
}

export function buildAnalyticsReport(input: AnalyticsInput): AnalyticsReport {
  const { now, attempts, breaks, tasks, holidays, schedules } = input;
  const range = normalizeAnalyticsRange(input.range, now);
  const todayKey = toLocalDateKey(now);
  const dayKeys = eachDateKeyInclusive(range.from, range.to);
  const holidayDates = new Set(
    holidays.filter((holiday) => isValidDateKey(holiday.date)).map((holiday) => holiday.date),
  );

  const dailyAccumulator = new Map<
    string,
    { learningMs: number; breakMs: number; sessions: number; blocked: number; completed: number; captured: number }
  >();
  for (const key of dayKeys) {
    const learning = computeLearningForDay(key, schedules, holidayDates, now);
    dailyAccumulator.set(key, {
      learningMs: learning.ms,
      breakMs: computeBreakMsForDay(key, breaks, now),
      sessions: learning.sessions,
      blocked: 0,
      completed: 0,
      captured: 0,
    });
  }

  const websiteCounts = new Map<string, WebsiteAnalyticsRow>();
  const categoryCounts = new Map<WebsiteCategory, number>();
  let blockedAttempts = 0;

  for (const attempt of attempts) {
    const timestamp = new Date(attempt.timestamp);
    if (Number.isNaN(timestamp.getTime())) continue;
    const key = toLocalDateKey(timestamp);
    const day = dailyAccumulator.get(key);
    if (!day) continue;
    day.blocked += 1;
    blockedAttempts += 1;

    const existing = websiteCounts.get(attempt.domain);
    if (existing) existing.attempts += 1;
    else {
      websiteCounts.set(attempt.domain, {
        domain: attempt.domain,
        label: siteLabelForDomain(attempt.domain),
        category: attempt.category,
        attempts: 1,
      });
    }
    categoryCounts.set(attempt.category, (categoryCounts.get(attempt.category) ?? 0) + 1);
  }

  for (const task of tasks) {
    const created = new Date(task.createdAt);
    if (!Number.isNaN(created.getTime())) {
      const day = dailyAccumulator.get(toLocalDateKey(created));
      if (day) day.captured += 1;
    }
    if (task.status === 'completed' && task.completedAt) {
      const completed = new Date(task.completedAt);
      if (!Number.isNaN(completed.getTime())) {
        const day = dailyAccumulator.get(toLocalDateKey(completed));
        if (day) day.completed += 1;
      }
    }
  }

  const daily: DailyAnalyticsPoint[] = [];
  let totalLearningMs = 0;
  let totalBreakMs = 0;
  let focusSessions = 0;
  let completedTasks = 0;
  let tasksCaptured = 0;
  for (const key of dayKeys) {
    const day = dailyAccumulator.get(key);
    if (!day) continue;
    totalLearningMs += day.learningMs;
    totalBreakMs += day.breakMs;
    focusSessions += day.sessions;
    completedTasks += day.completed;
    tasksCaptured += day.captured;
    daily.push({
      date: key,
      label: formatDateKeyShort(key),
      blockedAttempts: day.blocked,
      learningMinutes: toMinutes(day.learningMs),
      breakMinutes: toMinutes(day.breakMs),
      tasksCompleted: day.completed,
      tasksCaptured: day.captured,
    });
  }

  const byWebsite = [...websiteCounts.values()].sort(
    (a, b) => b.attempts - a.attempts || a.label.localeCompare(b.label),
  );

  const byCategory: CategoryAnalyticsRow[] = WEBSITE_CATEGORIES.map((category) => ({
    category,
    attempts: categoryCounts.get(category) ?? 0,
  }))
    .filter((row) => row.attempts > 0)
    .sort(
      (a, b) =>
        b.attempts - a.attempts ||
        WEBSITE_CATEGORY_LABELS[a.category].localeCompare(WEBSITE_CATEGORY_LABELS[b.category]),
    );

  const pendingTasks = tasks.filter((task) => task.status === 'pending').length;
  let holidayCount = 0;
  for (const date of holidayDates) {
    if (date >= range.from && date <= range.to) holidayCount += 1;
  }

  return {
    range,
    totals: {
      blockedAttempts,
      learningMinutes: toMinutes(totalLearningMs),
      breakMinutes: toMinutes(totalBreakMs),
      focusSessions,
      completedTasks,
      pendingTasks,
      tasksCaptured,
      holidayCount,
    },
    daily,
    byWebsite,
    byCategory,
    weeklyAttempts: buildWeeklyAttempts(attempts, todayKey),
    weeklyProductivity: buildWeeklyProductivity(
      todayKey,
      now,
      schedules,
      holidayDates,
      breaks,
      tasks,
    ),
  };
}
