import type { BreakAllowance, BreakPolicy, BreakSession } from '../types';
import { toLocalDateKey } from '../utils/date';
import { FocusGuardError } from '../utils/id';

export const DEFAULT_BREAK_POLICY: BreakPolicy = {
  durations: [5, 10, 15, 30],
  dailyLimit: 2,
};

export const DEFAULT_BREAK_DURATIONS = [5, 10, 15, 30] as const;
export const MAX_BREAK_DURATION_MINUTES = 120;
export const MAX_DAILY_BREAKS = 10;

export function normalizeBreakPolicy(input: BreakPolicy): BreakPolicy {
  if (!input || !Array.isArray(input.durations)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose at least one break duration.', 'durations');
  }
  const durations = [...new Set(input.durations)].sort((a, b) => a - b);
  if (durations.length === 0) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose at least one break duration.', 'durations');
  }
  if (durations.length > 8) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose no more than eight break durations.', 'durations');
  }
  for (const duration of durations) {
    if (
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > MAX_BREAK_DURATION_MINUTES
    ) {
      throw new FocusGuardError(
        'VALIDATION_ERROR',
        `Break durations must be whole minutes between 1 and ${MAX_BREAK_DURATION_MINUTES}.`,
        'durations',
      );
    }
  }
  if (
    !Number.isInteger(input.dailyLimit) ||
    input.dailyLimit < 0 ||
    input.dailyLimit > MAX_DAILY_BREAKS
  ) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Daily break limit must be a whole number between 0 and ${MAX_DAILY_BREAKS}.`,
      'dailyLimit',
    );
  }
  return { durations, dailyLimit: input.dailyLimit };
}

export function getActiveBreak(breaks: readonly BreakSession[], now: Date): BreakSession | null {
  const nowMs = now.getTime();
  return (
    breaks.find(
      (session) => session.status === 'active' && new Date(session.expiresAt).getTime() > nowMs,
    ) ?? null
  );
}

/**
 * Marks active breaks whose expiry has passed as completed. Returns a new array
 * only when something changed. Uses the persisted expiry timestamp rather than
 * a JavaScript timer, so it also works after sleep or browser restart.
 */
export function settleExpiredBreaks(
  breaks: readonly BreakSession[],
  now: Date,
): { breaks: BreakSession[]; changed: boolean } {
  const nowMs = now.getTime();
  let changed = false;
  const next = breaks.map((session) => {
    if (session.status !== 'active') return session;
    const expiry = new Date(session.expiresAt).getTime();
    if (Number.isNaN(expiry) || expiry > nowMs) return session;
    changed = true;
    return {
      ...session,
      status: 'completed' as const,
      endedAt: session.expiresAt,
    };
  });
  return { breaks: changed ? next : [...breaks], changed };
}

/**
 * Counts manual breaks started on the local date. Automatic Pomodoro breaks
 * belong to a focus session and do not consume the administrator's manual
 * daily break allowance.
 */
export function countBreaksStartedOnDate(breaks: readonly BreakSession[], now: Date): number {
  const today = toLocalDateKey(now);
  return breaks.filter((session) => {
    if ((session.source ?? 'manual') !== 'manual') return false;
    const started = new Date(session.startedAt);
    return !Number.isNaN(started.getTime()) && toLocalDateKey(started) === today;
  }).length;
}

export function getBreakAllowance(
  breaks: readonly BreakSession[],
  policy: BreakPolicy,
  now: Date,
): BreakAllowance {
  const used = countBreaksStartedOnDate(breaks, now);
  return {
    used,
    limit: policy.dailyLimit,
    remaining: Math.max(0, policy.dailyLimit - used),
    activeBreak: getActiveBreak(breaks, now),
  };
}

/** Actual elapsed end timestamp used by analytics. */
export function getBreakEffectiveEnd(session: BreakSession, now: Date): number {
  const startedMs = new Date(session.startedAt).getTime();
  const expiryMs = new Date(session.expiresAt).getTime();
  if (session.status === 'active') return Math.min(now.getTime(), expiryMs);
  if (session.endedAt) {
    const endedMs = new Date(session.endedAt).getTime();
    if (!Number.isNaN(endedMs)) return Math.min(Math.max(endedMs, startedMs), expiryMs);
  }
  return expiryMs;
}
