import type {
  AdministratorSettings,
  BreakSession,
  SessionTypeDefinition,
  FreeTimePolicy,
  Holiday,
  PolicyBlockedDomain,
  PolicyResult,
  PomodoroSession,
  Schedule,
  WebsiteCategory,
  WebsiteRule,
} from '../types';
import { toLocalDateKey } from '../utils/date';
import { findMostSpecificDomain } from './domain.service';
import { getActiveSchedules, selectPrimarySchedule } from './schedule.service';

export interface PolicyInput {
  now: Date;
  websites: readonly WebsiteRule[];
  schedules: readonly Schedule[];
  holidays: readonly Holiday[];
  breaks: readonly BreakSession[];
  settings: Pick<AdministratorSettings, 'freeTimePolicy'>;
  /** The active/paused Pomodoro session, if any. Expired timers are ignored defensively. */
  activePomodoro?: PomodoroSession | null;
  sessionTypes?: readonly SessionTypeDefinition[];
}

export function findActiveBreak(breaks: readonly BreakSession[], now: Date): BreakSession | null {
  const nowMs = now.getTime();
  return (
    breaks.find(
      (breakSession) =>
        breakSession.status === 'active' && new Date(breakSession.expiresAt).getTime() > nowMs,
    ) ?? null
  );
}

function blockedFromWebsites(websites: readonly WebsiteRule[]): PolicyBlockedDomain[] {
  return websites
    .filter((website) => website.enabled)
    .map((website) => ({
      websiteId: website.id,
      domain: website.domain,
      category: website.category,
    }))
    .sort((a, b) => a.domain.localeCompare(b.domain) || a.websiteId.localeCompare(b.websiteId));
}

function getEffectivePomodoro(
  session: PomodoroSession | null | undefined,
  nowMs: number,
): PomodoroSession | null {
  if (!session || (session.status !== 'active' && session.status !== 'paused')) return null;
  // A paused focus session remains a focus session until resumed or ended.
  if (session.status === 'paused') return session.phase === 'focus' ? session : null;
  const endsAt = session.phaseEndsAt ? new Date(session.phaseEndsAt).getTime() : Number.NaN;
  if (!Number.isFinite(endsAt) || endsAt <= nowMs) return null;
  return session;
}

function syntheticPomodoroBreak(
  session: PomodoroSession,
  nowMs: number,
): BreakSession | null {
  const startsAt = session.breakStartedAt ?? session.phaseStartedAt;
  const expiresAt = session.breakEndsAt ?? session.phaseEndsAt;
  if (!startsAt || !expiresAt) return null;
  const startMs = new Date(startsAt).getTime();
  const endMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs <= nowMs) {
    return null;
  }
  return {
    id: session.breakSessionId ?? `pomodoro-break:${session.id}`,
    startedAt: startsAt,
    expiresAt,
    durationMinutes: session.breakDurationMinutes,
    status: 'active',
    endedAt: null,
    source: 'pomodoro',
  };
}

/**
 * The single source of truth for access decisions.
 *
 * Priority:
 *   1. Holiday exception — all recurring restrictions suspended.
 *   2. Active break (manual or Pomodoro) — applicable restrictions suspended until expiry.
 *   3. Active Pomodoro focus session — enforces the full focus restriction set
 *      (all enabled websites blocked), even outside a recurring schedule.
 *   4. Active recurring schedule — learning blocks everything enabled;
 *      job-search allows job-search sites and blocks other restricted categories.
 *   5. Free time — follow the configured default access policy.
 *
 * Expired Pomodoro timers are ignored defensively so a stale timestamp can never
 * keep sites unblocked or blocked indefinitely, even before reconciliation runs.
 */
export function evaluatePolicy(input: PolicyInput): PolicyResult {
  const { now, websites, schedules, holidays, breaks, settings } = input;
  const todayKey = toLocalDateKey(now);
  const nowMs = now.getTime();

  const holiday = holidays.find((entry) => entry.date === todayKey) ?? null;
  const effectivePomodoro = getEffectivePomodoro(input.activePomodoro, nowMs);
  const pomodoroFocus =
    effectivePomodoro?.phase === 'focus' && effectivePomodoro.status !== 'completed'
      ? effectivePomodoro
      : null;
  const pomodoroBreak =
    effectivePomodoro?.phase === 'break' && effectivePomodoro.status === 'active'
      ? effectivePomodoro
      : null;
  let activeBreak = findActiveBreak(breaks, now);
  if (!activeBreak && pomodoroBreak) {
    activeBreak = syntheticPomodoroBreak(pomodoroBreak, nowMs);
  }
  const activeSchedules = getActiveSchedules(schedules, now);
  const activeSchedule = selectPrimarySchedule(activeSchedules);
  const activeType = activeSchedule ? input.sessionTypes?.find((item) => item.id === activeSchedule.type) : undefined;

  if (holiday) {
    return {
      mode: 'free',
      reason: 'holiday',
      isHoliday: true,
      holiday,
      activeSchedule,
      activeSchedules,
      activeBreak,
      activePomodoro: effectivePomodoro,
      blockedDomains: [],
      allowedCategories: [],
    };
  }

  if (activeBreak) {
    return {
      mode: 'break',
      reason: 'break',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak,
      activePomodoro: effectivePomodoro,
      blockedDomains: [],
      allowedCategories: [],
    };
  }

  if (pomodoroFocus) {
    return {
      mode: 'focus',
      modeLabel: 'Focus Session',
      reason: 'pomodoro-focus',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak: null,
      activePomodoro: pomodoroFocus,
      blockedDomains: blockedFromWebsites(websites),
      allowedCategories: [],
    };
  }

  if (activeSchedule && (activeSchedule.type === 'learning' || activeSchedule.type === 'focus')) {
    return {
      mode: activeSchedule.type === 'learning' ? 'learning' : 'focus',
      modeLabel: activeType?.name ?? 'Focus Mode',
      reason: activeSchedule.type === 'learning' ? 'learning-schedule' : 'focus-schedule',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak: null,
      activePomodoro: null,
      blockedDomains: blockedFromWebsites(websites),
      allowedCategories: [],
    };
  }

  if (activeSchedule) {
    const mode = input.sessionTypes?.find((item) => item.id === activeSchedule.type);
    if (mode?.builtIn === 'focus') {
      return {
        mode: 'focus', reason: 'focus-schedule', isHoliday: false, holiday: null,
        activeSchedule, activeSchedules, activeBreak: null, activePomodoro: null,
        blockedDomains: blockedFromWebsites(websites), allowedCategories: [],
      };
    }
    const allowedCategories: WebsiteCategory[] = mode?.allowedCategories ?? (activeSchedule.type === 'job-search' ? ['job-search'] : []);
    const allowedWebsiteIds = mode?.allowedWebsiteIds ?? [];
    return {
      mode: activeSchedule.type === 'job-search' ? 'job-search' : 'custom',
      modeLabel: activeType?.name ?? (activeSchedule.type === 'job-search' ? 'Job Search' : 'Session'),
      reason: activeSchedule.type === 'job-search' ? 'job-search-schedule' : 'custom-schedule',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak: null,
      activePomodoro: null,
      blockedDomains: blockedFromWebsites(websites).filter(
        (website) => !allowedCategories.includes(website.category) && !allowedWebsiteIds.includes(website.websiteId),
      ),
      allowedCategories,
    };
  }

  const freeTimePolicy: FreeTimePolicy = settings.freeTimePolicy;
  return {
    mode: 'free',
    reason: freeTimePolicy === 'strict' ? 'free-strict' : 'free-relaxed',
    isHoliday: false,
    holiday: null,
    activeSchedule: null,
    activeSchedules: [],
    activeBreak: null,
    activePomodoro: null,
    blockedDomains: freeTimePolicy === 'strict' ? blockedFromWebsites(websites) : [],
    allowedCategories: [],
  };
}

/** Finds the most specific configured blocked domain that matches a hostname. */
export function findBlockedDomainForHostname(
  hostname: string,
  policy: PolicyResult,
): PolicyBlockedDomain | null {
  return findMostSpecificDomain(hostname, policy.blockedDomains);
}

/** True when the policy currently blocks the given hostname. */
export function isHostnameBlockedByPolicy(hostname: string, policy: PolicyResult): boolean {
  return findBlockedDomainForHostname(hostname, policy) !== null;
}
