import type {
  AdministratorSettings,
  BreakSession,
  FreeTimePolicy,
  Holiday,
  PolicyBlockedDomain,
  PolicyResult,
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

/**
 * The single source of truth for access decisions.
 *
 * Priority:
 *   1. Holiday exception — all recurring restrictions suspended.
 *   2. Active break — applicable restrictions suspended until expiry.
 *   3. Active recurring schedule — learning blocks everything enabled;
 *      job-search allows job-search sites and blocks other restricted categories.
 *   4. Free time — follow the configured default access policy.
 */
export function evaluatePolicy(input: PolicyInput): PolicyResult {
  const { now, websites, schedules, holidays, breaks, settings } = input;
  const todayKey = toLocalDateKey(now);

  const holiday = holidays.find((entry) => entry.date === todayKey) ?? null;
  const activeBreak = findActiveBreak(breaks, now);
  const activeSchedules = getActiveSchedules(schedules, now);
  const activeSchedule = selectPrimarySchedule(activeSchedules);

  if (holiday) {
    return {
      mode: 'free',
      reason: 'holiday',
      isHoliday: true,
      holiday,
      activeSchedule,
      activeSchedules,
      activeBreak,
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
      blockedDomains: [],
      allowedCategories: [],
    };
  }

  if (activeSchedule?.type === 'learning') {
    return {
      mode: 'learning',
      reason: 'learning-schedule',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak: null,
      blockedDomains: blockedFromWebsites(websites),
      allowedCategories: [],
    };
  }

  if (activeSchedule?.type === 'job-search') {
    const allowed: WebsiteCategory[] = ['job-search'];
    return {
      mode: 'job-search',
      reason: 'job-search-schedule',
      isHoliday: false,
      holiday: null,
      activeSchedule,
      activeSchedules,
      activeBreak: null,
      blockedDomains: blockedFromWebsites(websites).filter(
        (website) => website.category !== 'job-search',
      ),
      allowedCategories: allowed,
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
