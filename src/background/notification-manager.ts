import type { DistractionTask, PomodoroSession, Schedule } from '../types';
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
    title: 'MindGate · Job search window started',
    message: `Your job-search window has started. You have ${pluralizeTasks(pending.length)} — ${describeGrouping(pending)}.`,
    contextMessage: `${schedule.name} · Open MindGate to review your distraction inbox.`,
    priority: 1,
  };
}

export function buildReminderNotification(
  pendingTasks: readonly DistractionTask[],
): BrowserNotificationOptions | null {
  const pending = getPendingTasks(pendingTasks);
  if (pending.length === 0) return null;
  return {
    title: 'MindGate · Time to revisit captured tasks',
    message: `You have ${pluralizeTasks(pending.length)} — ${describeGrouping(pending)}.`,
    contextMessage: 'Open MindGate to review, complete, or postpone them.',
    priority: 0,
  };
}

export function describePendingByCategoryForTest(tasks: readonly DistractionTask[]): string {
  return summarizePendingByCategory(tasks)
    .map((group) => `${TASK_CATEGORY_LABELS[group.category]} (${group.count})`)
    .join(', ');
}

export const POMODORO_NOTIFICATION_IDS = {
  'focus-started': 'fg:pomodoro:focus-started',
  'focus-completed': 'fg:pomodoro:focus-completed',
  'break-started': 'fg:pomodoro:break-started',
  'break-completed': 'fg:pomodoro:break-completed',
  'focus-interrupted': 'fg:pomodoro:focus-interrupted',
  'break-interrupted': 'fg:pomodoro:break-interrupted',
} as const;

export type PomodoroNotificationKind = keyof typeof POMODORO_NOTIFICATION_IDS;

function minutesLabel(minutes: number): string {
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/**
 * Concise, action-oriented Pomodoro notifications. Clicking any of these only
 * dismisses the notification; it never opens a dashboard page.
 */
export function buildPomodoroNotification(
  kind: PomodoroNotificationKind,
  session: PomodoroSession,
): BrowserNotificationOptions {
  const focus = minutesLabel(session.focusDurationMinutes);
  const breakLength = minutesLabel(session.breakDurationMinutes);
  switch (kind) {
    case 'focus-started':
      return {
        title: 'Focus session started',
        message: `Focus for ${focus}, then a ${breakLength} break.`,
        contextMessage: 'Distracting sites stay blocked until the timer ends.',
        priority: 1,
      };
    case 'focus-completed':
      return {
        title: 'Focus session completed',
        message: `Nice work — your ${breakLength} break starts now.`,
        contextMessage: 'A Pomodoro break is active; restrictions pause until it ends.',
        priority: 1,
      };
    case 'break-started':
      return {
        title: 'Break started',
        message: `Enjoy your break. Restrictions pause for ${breakLength}.`,
        contextMessage: 'Your schedule is re-evaluated automatically when the break ends.',
        priority: 0,
      };
    case 'break-completed':
      return {
        title: 'Break completed',
        message: 'Break is over. Your current schedule and focus rules apply again.',
        contextMessage: 'Start another focus session whenever you are ready.',
        priority: 1,
      };
    case 'focus-interrupted':
      return {
        title: 'Focus session interrupted',
        message: 'Session ended early. Your schedule and holiday rules apply again.',
        contextMessage: 'Nothing else is running. Start another session when ready.',
        priority: 0,
      };
    case 'break-interrupted':
      return {
        title: 'Break ended early',
        message: 'Your Pomodoro break ended before the timer finished.',
        contextMessage: 'Your current schedule and holiday rules apply again.',
        priority: 0,
      };
  }
}

export function isPomodoroNotificationId(notificationId: string): boolean {
  return notificationId.startsWith('fg:pomodoro:');
}
