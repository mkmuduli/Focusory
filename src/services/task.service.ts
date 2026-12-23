import type { DistractionTask, TaskCategory, TaskInput, TaskPriority, TaskStatus } from '../types';
import { toLocalDateKey } from '../utils/date';
import { FocusGuardError } from '../utils/id';
import {
  hostnameFromUrl,
  isHttpUrl,
  normalizeDomainInput,
  TASK_CATEGORIES,
  TASK_CATEGORY_LABELS,
} from './domain.service';

export const MAX_TASK_TITLE_LENGTH = 160;
export const MAX_TASK_DESCRIPTION_LENGTH = 2000;
export const MAX_TASK_URL_LENGTH = 2048;

const TASK_PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high'];
const PRIORITY_ORDER: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

export interface NormalizedTaskInput {
  title: string;
  description: string;
  website: string | null;
  originalUrl: string | null;
  category: TaskCategory;
  priority: TaskPriority;
  reminderAt: string | null;
  plannedDate: string | null;
  sessionId: string | null;
  sessionLabel: string | null;
  estimatedMinutes: number | null;
  status: TaskStatus;
}

export function parseReminderTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function normalizeReminderAt(
  value: string | null | undefined,
  now: Date,
  existingReminderAt?: string | null,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid reminder time.', 'reminderAt');
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid reminder time.', 'reminderAt');
  }
  const existingMs = parseReminderTimestamp(existingReminderAt);
  const unchangedPastReminder =
    existingMs !== null && Math.abs(existingMs - parsed.getTime()) < 1000 && existingMs <= now.getTime();
  if (parsed.getTime() <= now.getTime() && !unchangedPastReminder) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a reminder time in the future.', 'reminderAt');
  }
  return parsed.toISOString();
}

/**
 * Validates and normalizes task input. Optional fields may be omitted.
 * Reminder times must be in the future, unless an existing past reminder is
 * being kept unchanged while editing other fields.
 */
export function normalizeTaskInput(
  input: TaskInput,
  now: Date,
  existingReminderAt?: string | null,
): NormalizedTaskInput {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw new FocusGuardError('VALIDATION_ERROR', 'What did you want to do? Add a short title.', 'title');
  }
  if (title.length > MAX_TASK_TITLE_LENGTH) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Keep the title under ${MAX_TASK_TITLE_LENGTH} characters.`,
      'title',
    );
  }

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > MAX_TASK_DESCRIPTION_LENGTH) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Keep the description under ${MAX_TASK_DESCRIPTION_LENGTH} characters.`,
      'description',
    );
  }

  let originalUrl: string | null = null;
  if (typeof input.originalUrl === 'string' && input.originalUrl.trim() !== '') {
    const candidate = input.originalUrl.trim();
    if (candidate.length > MAX_TASK_URL_LENGTH || !isHttpUrl(candidate)) {
      throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid http(s) website address.', 'originalUrl');
    }
    originalUrl = candidate;
  }

  let website: string | null = null;
  if (typeof input.website === 'string' && input.website.trim() !== '') {
    try {
      website = normalizeDomainInput(input.website);
    } catch {
      throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid website domain.', 'website');
    }
  } else if (originalUrl) {
    const hostname = hostnameFromUrl(originalUrl);
    if (hostname) {
      try {
        website = normalizeDomainInput(hostname);
      } catch {
        website = hostname;
      }
    }
  }

  if (!TASK_CATEGORIES.includes(input.category)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid task category.', 'category');
  }

  const priority = input.priority ?? 'medium';
  if (!TASK_PRIORITIES.includes(priority)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid priority.', 'priority');
  }

  const reminderAt = normalizeReminderAt(input.reminderAt, now, existingReminderAt);
  const status = input.status ?? 'pending';
  if (!['pending', 'in-progress', 'completed', 'skipped', 'postponed'].includes(status)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid task status.', 'status');
  }
  const plannedDate = input.plannedDate ?? null;
  if (plannedDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid planned date.', 'plannedDate');
  }
  const estimatedMinutes = input.estimatedMinutes ?? null;
  if (estimatedMinutes !== null && (!Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 1440)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Estimated duration must be between 1 and 1440 minutes.', 'estimatedMinutes');
  }

  return {
    title,
    description,
    website,
    originalUrl,
    category: input.category,
    priority,
    reminderAt,
    plannedDate,
    sessionId: input.sessionId ?? null,
    sessionLabel: input.sessionLabel ?? null,
    estimatedMinutes,
    status,
  };
}

export function validatePostponeTime(reminderAt: string, now: Date): string {
  if (!reminderAt) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a new reminder time.', 'reminderAt');
  }
  const parsed = new Date(reminderAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid reminder time.', 'reminderAt');
  }
  if (parsed.getTime() <= now.getTime()) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a reminder time in the future.', 'reminderAt');
  }
  return parsed.toISOString();
}

export type TaskStatusFilter = TaskStatus | 'all';
export type TaskSortOption = 'priority' | 'reminder' | 'newest';

export interface TaskFilters {
  status: TaskStatusFilter;
  category: TaskCategory | 'all';
  website: string | 'all';
  createdFrom: string;
  createdTo: string;
  search: string;
  sort: TaskSortOption;
}

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  status: 'pending',
  category: 'all',
  website: 'all',
  createdFrom: '',
  createdTo: '',
  search: '',
  sort: 'priority',
};

function compareByPriority(a: DistractionTask, b: DistractionTask): number {
  const priorityDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
  if (priorityDiff !== 0) return priorityDiff;
  const aReminder = parseReminderTimestamp(a.reminderAt) ?? Number.POSITIVE_INFINITY;
  const bReminder = parseReminderTimestamp(b.reminderAt) ?? Number.POSITIVE_INFINITY;
  if (aReminder !== bReminder) return aReminder - bReminder;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

function compareByReminder(a: DistractionTask, b: DistractionTask): number {
  const aReminder = parseReminderTimestamp(a.reminderAt) ?? Number.POSITIVE_INFINITY;
  const bReminder = parseReminderTimestamp(b.reminderAt) ?? Number.POSITIVE_INFINITY;
  if (aReminder !== bReminder) return aReminder - bReminder;
  const priorityDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
  if (priorityDiff !== 0) return priorityDiff;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

function compareByNewest(a: DistractionTask, b: DistractionTask): number {
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

export function filterAndSortTasks(
  tasks: readonly DistractionTask[],
  filters: TaskFilters,
): DistractionTask[] {
  const search = filters.search.trim().toLowerCase();
  const filtered = tasks.filter((task) => {
    if (filters.status !== 'all' && task.status !== filters.status) return false;
    if (filters.category !== 'all' && task.category !== filters.category) return false;
    if (filters.website !== 'all' && task.website !== filters.website) return false;
    if (filters.createdFrom || filters.createdTo) {
      const createdKey = toLocalDateKey(new Date(task.createdAt));
      if (filters.createdFrom && createdKey < filters.createdFrom) return false;
      if (filters.createdTo && createdKey > filters.createdTo) return false;
    }
    if (search) {
      const haystack = [task.title, task.description, task.website ?? '', task.originalUrl ?? '']
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  const comparator =
    filters.sort === 'reminder'
      ? compareByReminder
      : filters.sort === 'newest'
        ? compareByNewest
        : compareByPriority;

  return filtered.sort((a, b) => {
    if (filters.status === 'all' && a.status !== b.status) {
      return a.status === 'pending' ? -1 : 1;
    }
    return comparator(a, b);
  });
}

export function getTaskWebsites(tasks: readonly DistractionTask[]): string[] {
  const websites = new Set<string>();
  for (const task of tasks) {
    if (task.website) websites.add(task.website);
  }
  return [...websites].sort((a, b) => a.localeCompare(b));
}

export function getDueReminderTasks(tasks: readonly DistractionTask[], now: Date): DistractionTask[] {
  const nowMs = now.getTime();
  return tasks.filter((task) => {
    if (task.status !== 'pending' || task.remindedAt) return false;
    const reminderMs = parseReminderTimestamp(task.reminderAt);
    return reminderMs !== null && reminderMs <= nowMs;
  });
}

export function getNextReminderAt(tasks: readonly DistractionTask[], now: Date): Date | null {
  const nowMs = now.getTime();
  let next: number | null = null;
  for (const task of tasks) {
    if (task.status !== 'pending' || task.remindedAt) continue;
    const reminderMs = parseReminderTimestamp(task.reminderAt);
    if (reminderMs === null || reminderMs <= nowMs) continue;
    if (next === null || reminderMs < next) next = reminderMs;
  }
  return next === null ? null : new Date(next);
}

export interface PendingCategorySummary {
  category: TaskCategory;
  label: string;
  count: number;
}

/** Groups pending tasks by category, largest group first. */
export function summarizePendingByCategory(
  tasks: readonly DistractionTask[],
): PendingCategorySummary[] {
  const counts = new Map<TaskCategory, number>();
  for (const task of tasks) {
    if (task.status !== 'pending') continue;
    counts.set(task.category, (counts.get(task.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, label: TASK_CATEGORY_LABELS[category], count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function getPendingTasks(tasks: readonly DistractionTask[]): DistractionTask[] {
  return tasks.filter((task) => task.status === 'pending');
}

export function countCompletedTasksInRange(
  tasks: readonly DistractionTask[],
  fromKey: string,
  toKey: string,
): number {
  return tasks.filter((task) => {
    if (task.status !== 'completed' || !task.completedAt) return false;
    const key = toLocalDateKey(new Date(task.completedAt));
    return key >= fromKey && key <= toKey;
  }).length;
}
