import type { BreakSession, PomodoroSession, Schedule } from '../types';
import { getNextTransitionAt } from '../services/schedule.service';
import { getNextReminderAt } from '../services/task.service';

export const ALARM_TICK = 'fg:tick';
export const ALARM_TRANSITION = 'fg:transition';
export const ALARM_REMINDER = 'fg:reminder';
export const ALARM_AUTH_LOCK = 'fg:auth-lock';
export const TICK_PERIOD_MINUTES = 1;

export interface AlarmPlan {
  nextTransitionAt: Date;
  nextReminderAt: Date | null;
}

export function buildAlarmPlan(
  now: Date,
  schedules: readonly Schedule[],
  tasks: Parameters<typeof getNextReminderAt>[0],
  activeBreak: BreakSession | null,
  activePomodoro: PomodoroSession | null = null,
): AlarmPlan {
  const breakExpiry = activeBreak ? new Date(activeBreak.expiresAt) : null;
  const pomodoroExpiry =
    activePomodoro &&
    activePomodoro.status === 'active' &&
    activePomodoro.phaseEndsAt &&
    !Number.isNaN(new Date(activePomodoro.phaseEndsAt).getTime())
      ? new Date(activePomodoro.phaseEndsAt)
      : null;
  return {
    nextTransitionAt: getNextTransitionAt(schedules, now, breakExpiry, pomodoroExpiry),
    nextReminderAt: getNextReminderAt(tasks, now),
  };
}
