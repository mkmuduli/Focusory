import type { DistractionTask, Schedule } from '../types';
import {
  getPendingTasks,
  summarizePendingByCategory,
} from '../services/task.service';
import { TASK_CATEGORY_LABELS } from '../services/domain.service';
import type { BrowserNotificationOptions } from './gateway';

export const TASK_REMINDER_NOTIFICATION_ID = 'fg:task-reminders';

export function windowNotificationKey(schedule: Schedule, occurrenceStartDateKey: string): string {
  return `${schedule.id}:${occurrenceStartDateKey}:${schedule.startTime}`;
}

export function windowNotificationId(schedule: Schedule): string {
  return `fg:window:${schedule.id}`;
}

function describeGrouping(tasks: readonly DistractionTask[]): string {
  const groups = summarizePendingByCategory(tasks);
  const shown = groups.slice(0, 3).map((group) => `${group.label} (${group.count})`);
  const remaining = groups.length - shown.length;
  return remaining > 0 ? `${shown.join(', ')}, +${remaining} more` : shown.join(', ');
}

function pluralizeTasks(count: number): string {
  return `${count} pending ${count === 1 ? 'task' : 'tasks'}`;
}

/**
 * Notification for the start of a job-search window. It only reports what the
 * user captured; it never opens a distracting website.
 */
export function buildWindowNotification(
  schedule: Schedule,
  pendingTasks: readonly DistractionTask[],
): BrowserNotificationOptions | null {
  const pending = getPendingTasks(pendingTasks);
  if (pending.length === 0) return null;
  return {
    title: 'FocusGuard · Job search window started',
    message: `Your job-search window has started. You have ${pluralizeTasks(pending.length)} — ${describeGrouping(pending)}.`,
    contextMessage: `${schedule.name} · Open FocusGuard to review your distraction inbox.`,
    priority: 1,
  };
}

export function buildReminderNotification(
  pendingTasks: readonly DistractionTask[],
): BrowserNotificationOptions | null {
  const pending = getPendingTasks(pendingTasks);
  if (pending.length === 0) return null;
  return {
    title: 'FocusGuard · Time to revisit captured tasks',
    message: `You have ${pluralizeTasks(pending.length)} — ${describeGrouping(pending)}.`,
    contextMessage: 'Open FocusGuard to review, complete, or postpone them.',
    priority: 0,
  };
}

export function describePendingByCategoryForTest(tasks: readonly DistractionTask[]): string {
  return summarizePendingByCategory(tasks)
    .map((group) => `${TASK_CATEGORY_LABELS[group.category]} (${group.count})`)
    .join(', ');
}
