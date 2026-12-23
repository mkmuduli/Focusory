import type {
  BreakSession,
  PomodoroPhase,
  PomodoroPreferences,
  PomodoroSession,
  PomodoroState,
  PomodoroTodayStats,
} from '../types';
import { toLocalDateKey } from '../utils/date';
import { FocusGuardError } from '../utils/id';

export const POMODORO_FOCUS_PRESETS = [25, 30, 45, 60] as const;
export const POMODORO_BREAK_PRESETS = [5, 10, 15] as const;
export const MIN_POMODORO_FOCUS_MINUTES = 1;
export const MAX_POMODORO_FOCUS_MINUTES = 240;
export const MIN_POMODORO_BREAK_MINUTES = 1;
export const MAX_POMODORO_BREAK_MINUTES = 120;
export const MAX_POMODORO_HISTORY = 500;

export const DEFAULT_POMODORO_PREFERENCES: PomodoroPreferences = {
  focusMinutes: 25,
  breakMinutes: 5,
};

export interface PomodoroSettleEvent {
  type: 'focus-completed' | 'break-started' | 'break-completed';
  session: PomodoroSession;
}

export interface PomodoroSettleResult {
  pomodoro: PomodoroState;
  breaks: BreakSession[];
  changed: boolean;
  events: PomodoroSettleEvent[];
}

export function createDefaultPomodoroState(): PomodoroState {
  return {
    active: null,
    history: [],
    preferences: { ...DEFAULT_POMODORO_PREFERENCES },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIso(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime());
}

function asIso(value: unknown): string | null {
  return isValidIso(value) ? new Date(value).toISOString() : null;
}

function timeMs(value: string | null): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function isPomodoroPhase(value: unknown): value is PomodoroPhase {
  return value === 'focus' || value === 'break';
}

function isWholeMinutesInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function clampDuration(value: unknown, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(0, Math.round(value)));
}

export function validatePomodoroDurations(
  focusDurationMinutes: unknown,
  breakDurationMinutes: unknown,
): PomodoroPreferences {
  if (!isWholeMinutesInRange(focusDurationMinutes, MIN_POMODORO_FOCUS_MINUTES, MAX_POMODORO_FOCUS_MINUTES)) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Focus duration must be a whole number of minutes between ${MIN_POMODORO_FOCUS_MINUTES} and ${MAX_POMODORO_FOCUS_MINUTES}.`,
      'focusDurationMinutes',
    );
  }
  if (!isWholeMinutesInRange(breakDurationMinutes, MIN_POMODORO_BREAK_MINUTES, MAX_POMODORO_BREAK_MINUTES)) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Break duration must be a whole number of minutes between ${MIN_POMODORO_BREAK_MINUTES} and ${MAX_POMODORO_BREAK_MINUTES}.`,
      'breakDurationMinutes',
    );
  }
  return { focusMinutes: focusDurationMinutes, breakMinutes: breakDurationMinutes };
}

export function normalizePomodoroPreferences(raw: unknown): PomodoroPreferences {
  if (!isRecord(raw)) return { ...DEFAULT_POMODORO_PREFERENCES };
  return {
    focusMinutes: isWholeMinutesInRange(
      raw.focusMinutes,
      MIN_POMODORO_FOCUS_MINUTES,
      MAX_POMODORO_FOCUS_MINUTES,
    )
      ? raw.focusMinutes
      : DEFAULT_POMODORO_PREFERENCES.focusMinutes,
    breakMinutes: isWholeMinutesInRange(
      raw.breakMinutes,
      MIN_POMODORO_BREAK_MINUTES,
      MAX_POMODORO_BREAK_MINUTES,
    )
      ? raw.breakMinutes
      : DEFAULT_POMODORO_PREFERENCES.breakMinutes,
  };
}

export function getPomodoroPhaseTotalMs(session: PomodoroSession): number {
  const minutes =
    session.phase === 'focus' ? session.focusDurationMinutes : session.breakDurationMinutes;
  return Math.max(1, minutes * 60_000);
}

/** Remaining time in the current phase. Safe for paused, completed and suspended states. */
export function getPomodoroRemainingMs(session: PomodoroSession, nowMs: number): number {
  if (session.status === 'paused') return Math.max(0, session.phaseRemainingMs);
  if (session.status !== 'active') return 0;
  const endsAt = timeMs(session.phaseEndsAt);
  if (endsAt === null) return Math.max(0, session.phaseRemainingMs);
  return Math.max(0, endsAt - nowMs);
}

/** Progress through the current phase, from 0 to 1. */
export function getPomodoroProgress(session: PomodoroSession, nowMs: number): number {
  const total = getPomodoroPhaseTotalMs(session);
  const remaining = Math.min(total, getPomodoroRemainingMs(session, nowMs));
  return Math.min(1, Math.max(0, 1 - remaining / total));
}

/** Actual focus time elapsed, excluding paused periods and never counting the break. */
export function getPomodoroFocusElapsedMs(session: PomodoroSession, nowMs: number): number {
  const totalFocusMs = session.focusDurationMinutes * 60_000;
  let elapsed = Math.max(0, session.focusElapsedMs);
  if (session.status === 'active' && session.phase === 'focus') {
    const startedAt = timeMs(session.phaseStartedAt);
    const endsAt = timeMs(session.phaseEndsAt);
    if (startedAt !== null) {
      const segmentEnd = Math.min(nowMs, endsAt ?? nowMs);
      if (segmentEnd > startedAt) elapsed += segmentEnd - startedAt;
    }
  }
  return Math.min(totalFocusMs, elapsed);
}

/** Actual break time elapsed for a session, limited to the break timer. */
export function getPomodoroBreakElapsedMs(session: PomodoroSession, nowMs: number): number {
  const totalBreakMs = session.breakDurationMinutes * 60_000;
  let elapsed = Math.max(0, session.breakElapsedMs);
  if (session.status === 'active' && session.phase === 'break') {
    const startedAt = timeMs(session.breakStartedAt ?? session.phaseStartedAt);
    const endsAt = timeMs(session.breakEndsAt ?? session.phaseEndsAt);
    if (startedAt !== null) {
      const segmentEnd = Math.min(nowMs, endsAt ?? nowMs);
      if (segmentEnd > startedAt) elapsed += segmentEnd - startedAt;
    }
  }
  return Math.min(totalBreakMs, elapsed);
}

/**
 * Reconciles an active Pomodoro session against absolute timestamps. This can
 * advance focus → break, or settle both phases at once after sleep/restart.
 * Paused sessions do not advance in wall-clock time.
 */
export function settlePomodoro(
  pomodoro: PomodoroState,
  breaks: readonly BreakSession[],
  now: Date,
): PomodoroSettleResult {
  const active = pomodoro.active;
  if (!active || active.status !== 'active') {
    return { pomodoro, breaks: [...breaks], changed: false, events: [] };
  }

  const nowMs = now.getTime();
  let session: PomodoroSession = { ...active };
  let nextBreaks = [...breaks];
  let changed = false;
  const events: PomodoroSettleEvent[] = [];

  const focusMs = session.focusDurationMinutes * 60_000;
  const breakMs = session.breakDurationMinutes * 60_000;

  if (session.phase === 'focus') {
    const focusEndsMs = timeMs(session.phaseEndsAt);
    if (focusEndsMs === null || focusEndsMs > nowMs) {
      return { pomodoro, breaks: nextBreaks, changed: false, events: [] };
    }

    // The focus timer reached zero. The break starts exactly on time, even if
    // the browser was asleep or the service worker was suspended.
    const breakStartsAt = new Date(focusEndsMs).toISOString();
    const breakEndsMs = focusEndsMs + breakMs;
    const breakEndsAt = new Date(breakEndsMs).toISOString();
    const breakSessionId = session.breakSessionId ?? `pomodoro-break:${session.id}`;

    session = {
      ...session,
      phase: 'break',
      status: 'active',
      phaseStartedAt: breakStartsAt,
      phaseEndsAt: breakEndsAt,
      phaseRemainingMs: breakMs,
      focusElapsedMs: focusMs,
      focusCompletedAt: breakStartsAt,
      breakStartedAt: breakStartsAt,
      breakEndsAt,
      breakElapsedMs: 0,
      breakSessionId,
    };

    if (!nextBreaks.some((entry) => entry.id === breakSessionId)) {
      nextBreaks.push({
        id: breakSessionId,
        startedAt: breakStartsAt,
        expiresAt: breakEndsAt,
        durationMinutes: session.breakDurationMinutes,
        status: 'active',
        endedAt: null,
        source: 'pomodoro',
      });
    }
    changed = true;
    events.push({ type: 'focus-completed', session: { ...session } });
    events.push({ type: 'break-started', session: { ...session } });
  }

  if (session.phase === 'break') {
    const breakEndsMs = timeMs(session.phaseEndsAt);
    if (breakEndsMs === null || breakEndsMs > nowMs) {
      return {
        pomodoro: changed ? { ...pomodoro, active: session } : pomodoro,
        breaks: nextBreaks,
        changed,
        events,
      };
    }

    const breakEndsAt = new Date(breakEndsMs).toISOString();
    const breakStartedMs = timeMs(session.breakStartedAt ?? session.phaseStartedAt);
    const elapsedMs =
      breakStartedMs !== null
        ? Math.min(breakMs, Math.max(0, breakEndsMs - breakStartedMs))
        : breakMs;
    const breakId = session.breakSessionId ?? `pomodoro-break:${session.id}`;
    let foundBreak = false;
    nextBreaks = nextBreaks.map((entry) => {
      if (entry.id !== breakId) return entry;
      foundBreak = true;
      return {
        ...entry,
        status: 'completed' as const,
        endedAt: breakEndsAt,
      };
    });
    if (!foundBreak) {
      const startedAt = session.breakStartedAt ?? new Date(breakEndsMs - breakMs).toISOString();
      nextBreaks.push({
        id: breakId,
        startedAt,
        expiresAt: breakEndsAt,
        durationMinutes: session.breakDurationMinutes,
        status: 'completed',
        endedAt: breakEndsAt,
        source: 'pomodoro',
      });
    }

    const finished: PomodoroSession = {
      ...session,
      phase: 'break',
      status: 'completed',
      phaseEndsAt: null,
      phaseRemainingMs: 0,
      focusElapsedMs: session.focusElapsedMs > 0 ? session.focusElapsedMs : focusMs,
      breakElapsedMs: elapsedMs,
      breakSessionId: breakId,
      endedAt: breakEndsAt,
    };

    const history = [...pomodoro.history, finished].slice(-MAX_POMODORO_HISTORY);
    events.push({ type: 'break-completed', session: { ...finished } });
    return {
      pomodoro: { ...pomodoro, active: null, history },
      breaks: nextBreaks,
      changed: true,
      events,
    };
  }

  return { pomodoro, breaks: nextBreaks, changed, events };
}

export function pausePomodoroSession(session: PomodoroSession, now: Date): PomodoroSession {
  if (session.phase !== 'focus') {
    throw new FocusGuardError('CONFLICT', 'A Pomodoro break cannot be paused. It runs until the timer ends.');
  }
  if (session.status === 'paused') {
    throw new FocusGuardError('CONFLICT', 'This focus session is already paused.');
  }
  if (session.status !== 'active') {
    throw new FocusGuardError('POMODORO_NOT_ACTIVE', 'There is no focus session to pause.');
  }
  const nowMs = now.getTime();
  const remaining = getPomodoroRemainingMs(session, nowMs);
  if (remaining <= 0) {
    throw new FocusGuardError('CONFLICT', 'The focus timer has already finished.');
  }
  const focusElapsedMs = getPomodoroFocusElapsedMs(session, nowMs);
  return {
    ...session,
    status: 'paused',
    phaseStartedAt: now.toISOString(),
    phaseEndsAt: null,
    phaseRemainingMs: remaining,
    focusElapsedMs,
  };
}

export function resumePomodoroSession(session: PomodoroSession, now: Date): PomodoroSession {
  if (session.phase !== 'focus') {
    throw new FocusGuardError('CONFLICT', 'A Pomodoro break cannot be paused or resumed.');
  }
  if (session.status !== 'paused') {
    throw new FocusGuardError('CONFLICT', 'This focus session is not paused.');
  }
  const remaining = Math.max(1, session.phaseRemainingMs);
  const nowIso = now.toISOString();
  return {
    ...session,
    status: 'active',
    phaseStartedAt: nowIso,
    phaseEndsAt: new Date(now.getTime() + remaining).toISOString(),
    phaseRemainingMs: remaining,
  };
}

export interface EndPomodoroResult {
  session: PomodoroSession;
  pomodoro: PomodoroState;
  breaks: BreakSession[];
  /** True when the focus timer had already completed and this ended the automatic break. */
  endedDuringBreak: boolean;
}

/**
 * Ends the current Pomodoro session early. Ending a Pomodoro break early obeys
 * strict mode, just like a manual break. The caller is responsible for
 * persisting the returned session history and re-evaluating policy.
 */
export function endPomodoroSession(
  pomodoro: PomodoroState,
  breaks: readonly BreakSession[],
  now: Date,
  strictMode: boolean,
): EndPomodoroResult {
  const session = pomodoro.active;
  if (!session) {
    throw new FocusGuardError('POMODORO_NOT_ACTIVE', 'There is no focus session to end.');
  }
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const focusMs = session.focusDurationMinutes * 60_000;
  const breakMs = session.breakDurationMinutes * 60_000;
  let nextBreaks = [...breaks];
  let finished: PomodoroSession;

  if (session.phase === 'focus') {
    finished = {
      ...session,
      status: 'interrupted',
      phaseEndsAt: null,
      phaseRemainingMs: 0,
      focusElapsedMs: getPomodoroFocusElapsedMs(session, nowMs),
      breakElapsedMs: 0,
      endedAt: nowIso,
    };
  } else {
    if (strictMode) {
      throw new FocusGuardError(
        'STRICT_MODE',
        'Strict mode is on. This Pomodoro break runs until the timer ends.',
      );
    }
    const breakStartedMs = timeMs(session.breakStartedAt ?? session.phaseStartedAt);
    const elapsedMs =
      breakStartedMs !== null
        ? Math.min(breakMs, Math.max(0, nowMs - breakStartedMs))
        : getPomodoroBreakElapsedMs(session, nowMs);
    const breakId = session.breakSessionId ?? `pomodoro-break:${session.id}`;
    let foundBreak = false;
    nextBreaks = nextBreaks.map((entry) => {
      if (entry.id !== breakId) return entry;
      foundBreak = true;
      return {
        ...entry,
        status: 'ended-early' as const,
        endedAt: nowIso,
      };
    });
    if (!foundBreak) {
      nextBreaks.push({
        id: breakId,
        startedAt: session.breakStartedAt ?? nowIso,
        expiresAt: session.breakEndsAt ?? new Date(nowMs + breakMs).toISOString(),
        durationMinutes: session.breakDurationMinutes,
        status: 'ended-early',
        endedAt: nowIso,
        source: 'pomodoro',
      });
    }
    finished = {
      ...session,
      status: 'interrupted',
      phaseEndsAt: null,
      phaseRemainingMs: 0,
      focusElapsedMs: session.focusElapsedMs > 0 ? session.focusElapsedMs : focusMs,
      breakElapsedMs: elapsedMs,
      breakSessionId: breakId,
      endedAt: nowIso,
    };
  }

  const history = [...pomodoro.history, finished].slice(-MAX_POMODORO_HISTORY);
  return {
    session: { ...finished },
    pomodoro: { ...pomodoro, active: null, history },
    breaks: nextBreaks,
    endedDuringBreak: session.phase === 'break',
  };
}

export function getPomodoroTodayStats(pomodoro: PomodoroState, now: Date): PomodoroTodayStats {
  const nowMs = now.getTime();
  const todayKey = toLocalDateKey(now);
  const sessions = [...pomodoro.history, ...(pomodoro.active ? [pomodoro.active] : [])];
  let totalSessions = 0;
  let completed = 0;
  let interrupted = 0;
  let focusMs = 0;
  let breakMs = 0;

  for (const session of sessions) {
    const started = timeMs(session.startedAt);
    if (started === null || toLocalDateKey(new Date(started)) !== todayKey) continue;
    totalSessions += 1;
    if (session.status === 'completed') completed += 1;
    if (session.status === 'interrupted') interrupted += 1;
    focusMs += getPomodoroFocusElapsedMs(session, nowMs);
    breakMs += getPomodoroBreakElapsedMs(session, nowMs);
  }

  return { totalSessions, completed, interrupted, focusMs, breakMs };
}

/** Returns the active session, or the most recently finalized one. */
export function getMostRecentPomodoro(pomodoro: PomodoroState): PomodoroSession | null {
  return pomodoro.active ?? pomodoro.history[pomodoro.history.length - 1] ?? null;
}

function sanitizeHistoryEntry(raw: unknown): PomodoroSession | null {
  if (!isRecord(raw)) return null;
  if (!isNonEmptyString(raw.id)) return null;
  const startedAt = asIso(raw.startedAt);
  const phaseStartedAt = asIso(raw.phaseStartedAt ?? raw.startedAt);
  const endedAt = asIso(raw.endedAt);
  if (!startedAt || !phaseStartedAt || !endedAt) return null;
  if (!isPomodoroPhase(raw.phase)) return null;
  if (raw.status !== 'completed' && raw.status !== 'interrupted') return null;
  if (!isWholeMinutesInRange(raw.focusDurationMinutes, MIN_POMODORO_FOCUS_MINUTES, MAX_POMODORO_FOCUS_MINUTES)) {
    return null;
  }
  if (!isWholeMinutesInRange(raw.breakDurationMinutes, MIN_POMODORO_BREAK_MINUTES, MAX_POMODORO_BREAK_MINUTES)) {
    return null;
  }
  if (raw.status === 'completed' && raw.phase !== 'break') return null;

  const focusMs = raw.focusDurationMinutes * 60_000;
  const breakMs = raw.breakDurationMinutes * 60_000;
  return {
    id: raw.id,
    startedAt,
    focusDurationMinutes: raw.focusDurationMinutes,
    breakDurationMinutes: raw.breakDurationMinutes,
    phase: raw.phase,
    status: raw.status,
    phaseStartedAt,
    phaseEndsAt: null,
    phaseRemainingMs: 0,
    focusElapsedMs: clampDuration(
      raw.focusElapsedMs,
      focusMs,
      raw.status === 'completed' || raw.phase === 'break' ? focusMs : 0,
    ),
    focusCompletedAt: asIso(raw.focusCompletedAt),
    breakStartedAt: asIso(raw.breakStartedAt),
    breakEndsAt: asIso(raw.breakEndsAt),
    breakElapsedMs: clampDuration(raw.breakElapsedMs, breakMs, raw.status === 'completed' ? breakMs : 0),
    breakSessionId: isNonEmptyString(raw.breakSessionId) ? raw.breakSessionId : null,
    endedAt,
  };
}

function sanitizeActiveEntry(raw: unknown): PomodoroSession | null {
  if (!isRecord(raw)) return null;
  if (!isNonEmptyString(raw.id)) return null;
  const startedAt = asIso(raw.startedAt);
  const phaseStartedAt = asIso(raw.phaseStartedAt ?? raw.startedAt);
  if (!startedAt || !phaseStartedAt) return null;
  if (!isPomodoroPhase(raw.phase)) return null;
  if (raw.status !== 'active' && raw.status !== 'paused') return null;
  if (!isWholeMinutesInRange(raw.focusDurationMinutes, MIN_POMODORO_FOCUS_MINUTES, MAX_POMODORO_FOCUS_MINUTES)) {
    return null;
  }
  if (!isWholeMinutesInRange(raw.breakDurationMinutes, MIN_POMODORO_BREAK_MINUTES, MAX_POMODORO_BREAK_MINUTES)) {
    return null;
  }
  if (raw.status === 'paused' && raw.phase !== 'focus') return null;

  const focusMs = raw.focusDurationMinutes * 60_000;
  const breakMs = raw.breakDurationMinutes * 60_000;
  const phaseEndsAt = raw.phaseEndsAt === null || raw.phaseEndsAt === undefined ? null : asIso(raw.phaseEndsAt);
  if (raw.status === 'active' && phaseEndsAt === null) return null;

  let phaseRemainingMs = clampDuration(
    raw.phaseRemainingMs,
    raw.phase === 'focus' ? focusMs : breakMs,
    raw.status === 'paused' ? 0 : raw.phase === 'focus' ? focusMs : breakMs,
  );
  if (raw.status === 'paused' && (raw.phase !== 'focus' || phaseRemainingMs <= 0)) return null;

  const focusElapsedMs = clampDuration(raw.focusElapsedMs, focusMs, 0);
  const breakElapsedMs = clampDuration(raw.breakElapsedMs, breakMs, 0);
  const breakStartedAt = asIso(raw.breakStartedAt);
  const breakEndsAt = asIso(raw.breakEndsAt);

  if (raw.phase === 'focus') {
    phaseRemainingMs = raw.status === 'paused' ? phaseRemainingMs : focusMs;
  } else {
    phaseRemainingMs = raw.status === 'paused' ? phaseRemainingMs : breakMs;
  }

  return {
    id: raw.id,
    startedAt,
    focusDurationMinutes: raw.focusDurationMinutes,
    breakDurationMinutes: raw.breakDurationMinutes,
    phase: raw.phase,
    status: raw.status,
    phaseStartedAt,
    phaseEndsAt: raw.status === 'paused' ? null : phaseEndsAt,
    phaseRemainingMs,
    focusElapsedMs,
    focusCompletedAt: asIso(raw.focusCompletedAt),
    breakStartedAt: raw.phase === 'break' ? breakStartedAt ?? phaseStartedAt : null,
    breakEndsAt: raw.phase === 'break' ? breakEndsAt ?? phaseEndsAt : null,
    breakElapsedMs,
    breakSessionId: raw.phase === 'break' && isNonEmptyString(raw.breakSessionId) ? raw.breakSessionId : null,
    endedAt: null,
  };
}

/** Validates and repairs a persisted Pomodoro state without trusting stored data. */
export function sanitizePomodoroState(raw: unknown): PomodoroState {
  if (!isRecord(raw)) return createDefaultPomodoroState();
  const active = sanitizeActiveEntry(raw.active);
  const seen = new Set<string>(active ? [active.id] : []);
  const history: PomodoroSession[] = [];
  if (Array.isArray(raw.history)) {
    for (const entry of raw.history) {
      const session = sanitizeHistoryEntry(entry);
      if (!session || seen.has(session.id)) continue;
      seen.add(session.id);
      history.push(session);
    }
  }
  history.sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());
  return {
    active,
    history: history.slice(-MAX_POMODORO_HISTORY),
    preferences: normalizePomodoroPreferences(raw.preferences),
  };
}
