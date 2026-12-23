import { describe, expect, it } from 'vitest';
import {
  MAX_ANALYTICS_DAYS,
  buildAnalyticsReport,
  computeBreakMsForDay,
  computeLearningForDay,
  normalizeAnalyticsRange,
} from '../src/services/analytics.service';
import type { BlockedAttempt, BreakSession, DistractionTask, Holiday, Schedule } from '../src/types';
import { FocusGuardError } from '../src/utils/id';

// Wednesday 11 March 2026, 10:30 local (EDT, UTC-4).
const NOW = new Date(2026, 2, 11, 10, 30, 0);

const WEEKDAY_LEARNING: Schedule = {
  id: 's-learning',
  name: 'Morning study',
  type: 'learning',
  daysOfWeek: [1, 2, 3, 4, 5],
  startTime: '06:00',
  endTime: '12:00',
  enabled: true,
  createdAt: '',
};

const JOB_SEARCH: Schedule = {
  id: 's-job',
  name: 'Job hunt',
  type: 'job-search',
  daysOfWeek: [1, 2, 3, 4, 5],
  startTime: '14:00',
  endTime: '15:00',
  enabled: true,
  createdAt: '',
};

function attempt(iso: string, domain = 'youtube.com', category: BlockedAttempt['category'] = 'entertainment'): BlockedAttempt {
  return { id: `a-${iso}-${domain}`, domain, url: `https://${domain}/`, timestamp: iso, category };
}

function completedBreak(start: Date, minutes: number, status: BreakSession['status'] = 'completed', endedAt?: Date): BreakSession {
  return {
    id: `b-${start.getTime()}`,
    startedAt: start.toISOString(),
    expiresAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
    durationMinutes: minutes,
    status,
    endedAt: endedAt ? endedAt.toISOString() : status === 'completed' ? new Date(start.getTime() + minutes * 60_000).toISOString() : null,
  };
}

function task(overrides: Partial<DistractionTask>): DistractionTask {
  return {
    id: 't1',
    title: 'Captured thought',
    description: '',
    website: null,
    originalUrl: null,
    category: 'other',
    priority: 'medium',
    reminderAt: null,
    status: 'pending',
    createdAt: NOW.toISOString(),
    completedAt: null,
    remindedAt: null,
    updatedAt: NOW.toISOString(),
    ...overrides,
    plannedDate: overrides.plannedDate ?? null,
    sessionId: overrides.sessionId ?? null,
    sessionLabel: overrides.sessionLabel ?? null,
    estimatedMinutes: overrides.estimatedMinutes ?? null,
  };
}

describe('learning and break time computations', () => {
  it('counts only elapsed time of scheduled learning sessions on enabled learning schedules', () => {
    // NOW is Wednesday 10:30, so Tuesday's 06:00–12:00 session is fully in the past
    // and Wednesday's session has 4.5 elapsed hours.
    const tuesday = computeLearningForDay('2026-03-10', [WEEKDAY_LEARNING, JOB_SEARCH], new Set(), NOW);
    expect(tuesday).toEqual({ ms: 6 * 60 * 60_000, sessions: 1 });
    const wednesday = computeLearningForDay('2026-03-11', [WEEKDAY_LEARNING, JOB_SEARCH], new Set(), NOW);
    expect(wednesday).toEqual({ ms: 4.5 * 60 * 60_000, sessions: 1 });
    // Saturday has no learning session.
    expect(computeLearningForDay('2026-03-07', [WEEKDAY_LEARNING], new Set(), NOW)).toEqual({ ms: 0, sessions: 0 });
  });

  it('excludes holidays, disabled schedules, and future time', () => {
    expect(computeLearningForDay('2026-03-11', [WEEKDAY_LEARNING], new Set(['2026-03-11']), NOW).ms).toBe(0);
    expect(computeLearningForDay('2026-03-11', [{ ...WEEKDAY_LEARNING, enabled: false }], new Set(), NOW).ms).toBe(0);
    expect(computeLearningForDay('2026-03-12', [WEEKDAY_LEARNING], new Set(), NOW).ms).toBe(0);
  });

  it('handles overnight learning sessions across midnight', () => {
    const overnight: Schedule = {
      ...WEEKDAY_LEARNING,
      id: 'night',
      daysOfWeek: [3],
      startTime: '22:00',
      endTime: '02:00',
    };
    // Wednesday 11 March 2026, 23:00: 1 hour elapsed since 22:00.
    const lateWednesday = new Date(2026, 2, 11, 23, 0, 0);
    expect(computeLearningForDay('2026-03-11', [overnight], new Set(), lateWednesday).ms).toBe(60 * 60_000);
    // Thursday 12 March 2026, 01:00: the session that started Wednesday contributes 1 hour.
    const earlyThursday = new Date(2026, 2, 12, 1, 0, 0);
    expect(computeLearningForDay('2026-03-12', [overnight], new Set(), earlyThursday)).toEqual({
      ms: 60 * 60_000,
      sessions: 0,
    });
  });

  it('counts actual elapsed break time, using the effective end for early-ended breaks', () => {
    const start = new Date(2026, 2, 11, 9, 0, 0);
    const full = completedBreak(start, 10);
    expect(computeBreakMsForDay('2026-03-11', [full], NOW)).toBe(10 * 60_000);
    const early = completedBreak(start, 10, 'ended-early', new Date(2026, 2, 11, 9, 4, 0));
    expect(computeBreakMsForDay('2026-03-11', [early], NOW)).toBe(4 * 60_000);
    // An active break is only counted up to "now".
    const active = { ...full, status: 'active' as const, endedAt: null };
    expect(computeBreakMsForDay('2026-03-11', [active], new Date(2026, 2, 11, 9, 3, 0))).toBe(3 * 60_000);
    // A break on another day does not contribute.
    expect(computeBreakMsForDay('2026-03-10', [full], NOW)).toBe(0);
  });
});

describe('analytics report', () => {
  const attempts: BlockedAttempt[] = [
    attempt(new Date(2026, 2, 10, 9, 15).toISOString(), 'youtube.com', 'entertainment'),
    attempt(new Date(2026, 2, 10, 9, 20).toISOString(), 'youtube.com', 'entertainment'),
    attempt(new Date(2026, 2, 10, 14, 10).toISOString(), 'instagram.com', 'social-media'),
    // Outside the requested range, but inside the same Monday-based week.
    attempt(new Date(2026, 2, 9, 10, 0).toISOString(), 'reddit.com', 'social-media'),
  ];

  const breaks: BreakSession[] = [
    completedBreak(new Date(2026, 2, 10, 10, 0, 0), 10),
    completedBreak(new Date(2026, 2, 10, 11, 0, 0), 5, 'ended-early', new Date(2026, 2, 10, 11, 2, 0)),
  ];

  const tasks: DistractionTask[] = [
    task({ id: 't1', createdAt: new Date(2026, 2, 10, 9, 30).toISOString() }),
    task({
      id: 't2',
      createdAt: new Date(2026, 2, 10, 9, 40).toISOString(),
      status: 'completed',
      completedAt: new Date(2026, 2, 10, 13, 0).toISOString(),
    }),
    task({ id: 't3', createdAt: new Date(2026, 2, 11, 8, 0).toISOString(), status: 'completed', completedAt: new Date(2026, 2, 11, 8, 30).toISOString() }),
  ];

  const holidays: Holiday[] = [{ id: 'h1', date: '2026-03-10', reason: 'Rest', createdAt: '' }];

  it('reports blocked attempts separately from scheduled learning minutes and actual break minutes', () => {
    const report = buildAnalyticsReport({
      range: { from: '2026-03-10', to: '2026-03-11' },
      now: NOW,
      attempts,
      breaks,
      tasks,
      holidays: [],
      schedules: [WEEKDAY_LEARNING, JOB_SEARCH],
    });

    expect(report.range).toEqual({ from: '2026-03-10', to: '2026-03-11' });
    expect(report.daily.map((point) => point.date)).toEqual(['2026-03-10', '2026-03-11']);
    // Tuesday: 6 scheduled learning hours (06:00–12:00), 12 actual break minutes, 3 blocked attempts.
    expect(report.daily[0]).toMatchObject({
      blockedAttempts: 3,
      learningMinutes: 360,
      breakMinutes: 12,
      tasksCaptured: 2,
      tasksCompleted: 1,
    });
    // Wednesday: 4.5 elapsed hours → 270 minutes, 1 task captured & completed, 0 attempts.
    expect(report.daily[1]).toMatchObject({
      blockedAttempts: 0,
      learningMinutes: 270,
      breakMinutes: 0,
      tasksCaptured: 1,
      tasksCompleted: 1,
    });
    expect(report.totals).toEqual({
      blockedAttempts: 3,
      learningMinutes: 630,
      breakMinutes: 12,
      focusSessions: 2,
      completedTasks: 2,
      pendingTasks: 1,
      tasksCaptured: 3,
      holidayCount: 0,
    });
    expect(report.byWebsite).toEqual([
      { domain: 'youtube.com', label: 'YouTube', category: 'entertainment', attempts: 2 },
      { domain: 'instagram.com', label: 'Instagram', category: 'social-media', attempts: 1 },
    ]);
    expect(report.byCategory).toEqual([
      { category: 'entertainment', attempts: 2 },
      { category: 'social-media', attempts: 1 },
    ]);
    expect(report.weeklyAttempts).toHaveLength(8);
    expect(report.weeklyAttempts.at(-1)?.attempts).toBe(4);
    expect(report.weeklyProductivity).toHaveLength(6);
    // The current week also includes Monday's 06:00–12:00 session: 360 + 360 + 270.
    expect(report.weeklyProductivity.at(-1)).toMatchObject({
      learningMinutes: 990,
      breakMinutes: 12,
      completedTasks: 2,
    });
  });

  it('excludes learning minutes on holidays while retaining blocked attempts and break time', () => {
    const report = buildAnalyticsReport({
      range: { from: '2026-03-10', to: '2026-03-10' },
      now: NOW,
      attempts,
      breaks,
      tasks,
      holidays,
      schedules: [WEEKDAY_LEARNING],
    });
    expect(report.daily[0]).toMatchObject({
      learningMinutes: 0,
      blockedAttempts: 3,
      breakMinutes: 12,
      tasksCompleted: 1,
      tasksCaptured: 2,
    });
    expect(report.totals.learningMinutes).toBe(0);
    expect(report.totals.focusSessions).toBe(0);
    expect(report.totals.holidayCount).toBe(1);
  });

  it('counts attempts outside the selected range in weekly charts but not in daily totals', () => {
    const report = buildAnalyticsReport({
      range: { from: '2026-03-10', to: '2026-03-11' },
      now: NOW,
      attempts,
      breaks: [],
      tasks: [],
      holidays: [],
      schedules: [],
    });
    expect(report.totals.blockedAttempts).toBe(3);
    expect(report.weeklyAttempts.at(-1)?.attempts).toBe(4);
  });
});

describe('range validation', () => {
  it('rejects invalid, reversed, or future ranges and clamps the end date to today', () => {
    const fail = (from: string, to: string) => {
      try {
        normalizeAnalyticsRange({ from, to }, NOW);
        throw new Error('Expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(FocusGuardError);
        expect((error as FocusGuardError).field).toBe('range');
      }
    };
    fail('not-a-date', '2026-03-10');
    fail('2026-03-11', '2026-03-10');
    fail('2026-03-12', '2026-03-12');
    fail('2024-01-01', '2026-03-11');

    expect(normalizeAnalyticsRange({ from: '2026-03-01', to: '2026-12-31' }, NOW)).toEqual({
      from: '2026-03-01',
      to: '2026-03-11',
    });
    expect(MAX_ANALYTICS_DAYS).toBe(366);
  });
});
