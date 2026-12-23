import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TASK_FILTERS,
  filterAndSortTasks,
  getDueReminderTasks,
  getNextReminderAt,
  getTaskWebsites,
  normalizeTaskInput,
  summarizePendingByCategory,
  validatePostponeTime,
} from '../src/services/task.service';
import type { DistractionTask } from '../src/types';
import { FocusGuardError } from '../src/utils/id';

const NOW = new Date(2026, 2, 10, 9, 0, 0);

function task(overrides: Partial<DistractionTask> = {}): DistractionTask {
  return {
    id: 't1',
    title: 'Check a video',
    description: '',
    website: 'youtube.com',
    originalUrl: 'https://www.youtube.com/watch?v=1',
    category: 'entertainment',
    priority: 'medium',
    reminderAt: null,
    status: 'pending',
    createdAt: '2026-03-10T08:00:00.000Z',
    completedAt: null,
    remindedAt: null,
    updatedAt: '2026-03-10T08:00:00.000Z',
    ...overrides,
    plannedDate: overrides.plannedDate ?? null,
    sessionId: overrides.sessionId ?? null,
    sessionLabel: overrides.sessionLabel ?? null,
    estimatedMinutes: overrides.estimatedMinutes ?? null,
  };
}

function expectError(fn: () => unknown, field: string, pattern?: RegExp): FocusGuardError {
  try {
    fn();
    throw new Error('Expected error');
  } catch (error) {
    expect(error).toBeInstanceOf(FocusGuardError);
    const fg = error as FocusGuardError;
    expect(fg.code).toBe('VALIDATION_ERROR');
    expect(fg.field).toBe(field);
    if (pattern) expect(fg.message).toMatch(pattern);
    return fg;
  }
}

describe('normalizeTaskInput', () => {
  it('trims fields, defaults priority to medium, and normalizes the website from the original URL', () => {
    const result = normalizeTaskInput(
      {
        title: '  Read the article  ',
        description: '  saved for later  ',
        originalUrl: 'https://www.youtube.com/watch?v=abc',
        category: 'learning',
      },
      NOW,
    );
    expect(result).toEqual({
      title: 'Read the article',
      description: 'saved for later',
      website: 'youtube.com',
      originalUrl: 'https://www.youtube.com/watch?v=abc',
      category: 'learning',
      priority: 'medium',
      reminderAt: null,
      plannedDate: null,
      sessionId: null,
      sessionLabel: null,
      estimatedMinutes: null,
      status: 'pending',
    });
  });

  it('keeps date-specific planning fields optional and validates estimated duration', () => {
    const planned = normalizeTaskInput({
      title: 'Study collections', category: 'learning', plannedDate: '2026-03-12',
      sessionId: '2026-03-12::schedule-1', sessionLabel: 'Learning: 07:00 – 10:00', estimatedMinutes: 40,
      status: 'in-progress',
    }, NOW);
    expect(planned).toMatchObject({
      plannedDate: '2026-03-12', sessionId: '2026-03-12::schedule-1',
      sessionLabel: 'Learning: 07:00 – 10:00', estimatedMinutes: 40, status: 'in-progress',
    });
    expectError(() => normalizeTaskInput({ title: 'x', category: 'learning', plannedDate: 'tomorrow' }, NOW), 'plannedDate');
    expectError(() => normalizeTaskInput({ title: 'x', category: 'learning', estimatedMinutes: 0 }, NOW), 'estimatedMinutes');
  });

  it('requires a non-empty title within the limit', () => {
    expectError(() => normalizeTaskInput({ title: '   ', category: 'other' }, NOW), 'title');
    expectError(() => normalizeTaskInput({ title: 'x'.repeat(161), category: 'other' }, NOW), 'title');
  });

  it('validates original URL, website, category, priority, and description length', () => {
    expectError(
      () => normalizeTaskInput({ title: 'x', category: 'other', originalUrl: 'javascript:alert(1)' }, NOW),
      'originalUrl',
    );
    expectError(() => normalizeTaskInput({ title: 'x', category: 'other', website: 'not a domain' }, NOW), 'website');
    expectError(
      () => normalizeTaskInput({ title: 'x', category: 'nope' as never }, NOW),
      'category',
    );
    expectError(
      () => normalizeTaskInput({ title: 'x', category: 'other', priority: 'urgent' as never }, NOW),
      'priority',
    );
    expectError(
      () => normalizeTaskInput({ title: 'x', category: 'other', description: 'd'.repeat(2001) }, NOW),
      'description',
    );
  });

  it('requires reminders to be in the future, except an unchanged past reminder while editing', () => {
    const past = new Date(NOW.getTime() - 60_000).toISOString();
    const future = new Date(NOW.getTime() + 60_000).toISOString();
    expectError(() => normalizeTaskInput({ title: 'x', category: 'other', reminderAt: past }, NOW), 'reminderAt');
    expectError(() => normalizeTaskInput({ title: 'x', category: 'other', reminderAt: 'not-a-date' }, NOW), 'reminderAt');

    const kept = normalizeTaskInput({ title: 'x', category: 'other', reminderAt: past }, NOW, past);
    expect(kept.reminderAt).toBe(past);

    const changed = normalizeTaskInput({ title: 'x', category: 'other', reminderAt: future }, NOW);
    expect(changed.reminderAt).toBe(future);
  });

  it('validatePostponeTime accepts only future valid timestamps', () => {
    const future = new Date(NOW.getTime() + 3_600_000).toISOString();
    expect(validatePostponeTime(future, NOW)).toBe(future);
    expectError(() => validatePostponeTime(new Date(NOW.getTime()).toISOString(), NOW), 'reminderAt');
    expectError(() => validatePostponeTime('', NOW), 'reminderAt');
  });
});

describe('task filters and sorting', () => {
  const tasks: DistractionTask[] = [
    task({ id: 'low', priority: 'low', createdAt: '2026-03-10T07:00:00.000Z' }),
    task({
      id: 'high-reminder',
      priority: 'high',
      reminderAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
      createdAt: '2026-03-10T06:00:00.000Z',
    }),
    task({
      id: 'high-none',
      priority: 'high',
      website: 'instagram.com',
      category: 'personal',
      createdAt: '2026-03-10T07:30:00.000Z',
    }),
    task({
      id: 'done',
      status: 'completed',
      priority: 'high',
      completedAt: '2026-03-10T08:30:00.000Z',
      createdAt: '2026-03-09T07:30:00.000Z',
    }),
  ];

  it('defaults to pending tasks sorted by priority, then soonest reminder, then newest', () => {
    expect(DEFAULT_TASK_FILTERS.status).toBe('pending');
    expect(DEFAULT_TASK_FILTERS.sort).toBe('priority');
    const visible = filterAndSortTasks(tasks, DEFAULT_TASK_FILTERS);
    expect(visible.map((entry) => entry.id)).toEqual(['high-reminder', 'high-none', 'low']);
  });

  it('filters by status, category, website, created date range, and search text', () => {
    expect(filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, status: 'all' }).map((t) => t.id)[0]).toBe(
      'high-reminder',
    );
    expect(filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, status: 'all' }).at(-1)?.id).toBe('done');
    expect(filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, category: 'personal' }).map((t) => t.id)).toEqual([
      'high-none',
    ]);
    expect(filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, website: 'youtube.com' }).map((t) => t.id)).toEqual([
      'high-reminder',
      'low',
    ]);
    expect(
      filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, createdFrom: '2026-03-10', createdTo: '2026-03-10' }).map(
        (t) => t.id,
      ),
    ).toEqual(['high-reminder', 'high-none', 'low']);
    expect(filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, search: 'INSTAGRAM' }).map((t) => t.id)).toEqual([
      'high-none',
    ]);
  });

  it('supports reminder and newest sort orders, and collects website options', () => {
    expect(
      filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, sort: 'newest' }).map((t) => t.id),
    ).toEqual(['high-none', 'low', 'high-reminder']);
    expect(
      filterAndSortTasks(tasks, { ...DEFAULT_TASK_FILTERS, sort: 'reminder' }).map((t) => t.id),
    ).toEqual(['high-reminder', 'high-none', 'low']);
    expect(getTaskWebsites(tasks)).toEqual(['instagram.com', 'youtube.com']);
  });
});

describe('task reminders and summaries', () => {
  it('selects due pending, unreminded tasks and never reminds completed ones', () => {
    const due = new Date(NOW.getTime() - 1000).toISOString();
    const later = new Date(NOW.getTime() + 60_000).toISOString();
    const list = [
      task({ id: 'due', reminderAt: due }),
      task({ id: 'reminded', reminderAt: due, remindedAt: due }),
      task({ id: 'later', reminderAt: later }),
      task({ id: 'done', reminderAt: due, status: 'completed' }),
      task({ id: 'none' }),
    ];
    expect(getDueReminderTasks(list, NOW).map((t) => t.id)).toEqual(['due']);
    expect(getNextReminderAt(list, NOW)?.getTime()).toBe(new Date(later).getTime());
  });

  it('groups pending tasks by category, largest group first, and ignores completed tasks', () => {
    const summary = summarizePendingByCategory([
      task({ id: 'a', category: 'learning' }),
      task({ id: 'b', category: 'learning' }),
      task({ id: 'c', category: 'email' }),
      task({ id: 'd', category: 'email', status: 'completed' }),
    ]);
    expect(summary).toEqual([
      { category: 'learning', label: 'Learning', count: 2 },
      { category: 'email', label: 'Email', count: 1 },
    ]);
  });
});
