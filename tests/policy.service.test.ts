import { describe, expect, it } from 'vitest';
import { evaluatePolicy, findBlockedDomainForHostname, isHostnameBlockedByPolicy } from '../src/services/policy.service';
import type {
  BreakSession,
  FreeTimePolicy,
  Holiday,
  Schedule,
  WebsiteRule,
} from '../src/types';

const NOW = new Date(2026, 2, 10, 9, 0, 0); // Tuesday 09:00 local

const WEBSITES: WebsiteRule[] = [
  { id: 'w1', domain: 'youtube.com', category: 'entertainment', createdAt: '', enabled: true },
  { id: 'w2', domain: 'instagram.com', category: 'social-media', createdAt: '', enabled: true },
  { id: 'w3', domain: 'linkedin.com', category: 'job-search', createdAt: '', enabled: true },
  { id: 'w4', domain: 'disabled.example', category: 'entertainment', createdAt: '', enabled: false },
];

const LEARNING: Schedule = {
  id: 's-learning',
  name: 'Morning study',
  type: 'learning',
  daysOfWeek: [2],
  startTime: '06:00',
  endTime: '12:00',
  enabled: true,
  createdAt: '',
};

const JOB_SEARCH: Schedule = {
  id: 's-job',
  name: 'Job hunt',
  type: 'job-search',
  daysOfWeek: [2],
  startTime: '08:00',
  endTime: '10:00',
  enabled: true,
  createdAt: '',
};

const ACTIVE_BREAK: BreakSession = {
  id: 'b1',
  startedAt: new Date(NOW.getTime() - 60_000).toISOString(),
  expiresAt: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
  durationMinutes: 5,
  status: 'active',
  endedAt: null,
};

const HOLIDAY: Holiday = {
  id: 'h1',
  date: '2026-03-10',
  reason: 'Family day',
  createdAt: '',
};

function evaluate(overrides: Partial<Parameters<typeof evaluatePolicy>[0]> = {}) {
  return evaluatePolicy({
    now: NOW,
    websites: WEBSITES,
    schedules: [],
    holidays: [],
    breaks: [],
    settings: { freeTimePolicy: 'relaxed' as FreeTimePolicy },
    ...overrides,
  });
}

describe('central policy evaluator', () => {
  it('defaults to relaxed free time with nothing blocked', () => {
    const policy = evaluate();
    expect(policy.mode).toBe('free');
    expect(policy.reason).toBe('free-relaxed');
    expect(policy.blockedDomains).toEqual([]);
    expect(policy.isHoliday).toBe(false);
  });

  it('strict free time blocks every enabled website regardless of category', () => {
    const policy = evaluate({ settings: { freeTimePolicy: 'strict' } });
    expect(policy.mode).toBe('free');
    expect(policy.reason).toBe('free-strict');
    expect(policy.blockedDomains.map((entry) => entry.domain)).toEqual([
      'instagram.com',
      'linkedin.com',
      'youtube.com',
    ]);
  });

  it('learning schedules block every enabled website', () => {
    const policy = evaluate({ schedules: [LEARNING] });
    expect(policy.mode).toBe('learning');
    expect(policy.reason).toBe('learning-schedule');
    expect(policy.activeSchedule?.id).toBe('s-learning');
    expect(policy.blockedDomains.map((entry) => entry.domain)).toEqual([
      'instagram.com',
      'linkedin.com',
      'youtube.com',
    ]);
    expect(policy.allowedCategories).toEqual([]);
    expect(isHostnameBlockedByPolicy('www.linkedin.com', policy)).toBe(true);
    expect(isHostnameBlockedByPolicy('www.youtube.com', policy)).toBe(true);
  });

  it('job-search schedules allow only job-search websites and block the rest', () => {
    const policy = evaluate({ schedules: [JOB_SEARCH] });
    expect(policy.mode).toBe('job-search');
    expect(policy.reason).toBe('job-search-schedule');
    expect(policy.allowedCategories).toEqual(['job-search']);
    expect(policy.blockedDomains.map((entry) => entry.domain)).toEqual(['instagram.com', 'youtube.com']);
    expect(isHostnameBlockedByPolicy('www.linkedin.com', policy)).toBe(false);
    expect(isHostnameBlockedByPolicy('www.youtube.com', policy)).toBe(true);
  });

  it('applies reusable schedule-type category and individual-site allowances', () => {
    const policy = evaluate({
      schedules: [{ ...LEARNING, id: 'writing', type: 'writing', name: 'Writing hour' }],
      sessionTypes: [{
        id: 'writing', name: 'Writing', allowedCategories: ['social-media'], allowedWebsiteIds: ['w1'],
        builtIn: null, createdAt: '',
      }],
    });
    expect(policy.mode).toBe('custom');
    expect(policy.modeLabel).toBe('Writing');
    expect(policy.blockedDomains.map((site) => site.websiteId).sort()).toEqual(['w3']);
  });

  it('job-search schedules never block job-search sites, even when job-search sites are all that is configured', () => {
    const onlyJobSites = WEBSITES.filter((site) => site.category === 'job-search');
    const policy = evaluate({ schedules: [JOB_SEARCH], websites: onlyJobSites });
    expect(policy.mode).toBe('job-search');
    expect(policy.blockedDomains).toEqual([]);
  });

  it('an active break suspends all restrictions, even during a learning schedule', () => {
    const policy = evaluate({ schedules: [LEARNING], breaks: [ACTIVE_BREAK] });
    expect(policy.mode).toBe('break');
    expect(policy.reason).toBe('break');
    expect(policy.activeBreak?.id).toBe('b1');
    expect(policy.blockedDomains).toEqual([]);
    expect(policy.activeSchedule?.id).toBe('s-learning');
  });

  it('a holiday outranks an active break and suspends schedules', () => {
    const policy = evaluate({ schedules: [LEARNING], breaks: [ACTIVE_BREAK], holidays: [HOLIDAY] });
    expect(policy.mode).toBe('free');
    expect(policy.reason).toBe('holiday');
    expect(policy.isHoliday).toBe(true);
    expect(policy.holiday?.id).toBe('h1');
    expect(policy.blockedDomains).toEqual([]);
    expect(policy.activeBreak?.id).toBe('b1');
  });

  it('a holiday suspends even strict free-time blocking', () => {
    const policy = evaluate({ holidays: [HOLIDAY], settings: { freeTimePolicy: 'strict' } });
    expect(policy.reason).toBe('holiday');
    expect(policy.blockedDomains).toEqual([]);
  });

  it('ignores expired breaks, other-day holidays, and disabled schedules', () => {
    const expiredBreak: BreakSession = { ...ACTIVE_BREAK, expiresAt: new Date(NOW.getTime() - 1).toISOString() };
    const completedBreak: BreakSession = { ...ACTIVE_BREAK, status: 'completed' };
    const tomorrowHoliday: Holiday = { ...HOLIDAY, date: '2026-03-11' };
    const policy = evaluate({
      schedules: [{ ...LEARNING, enabled: false }],
      breaks: [expiredBreak, completedBreak],
      holidays: [tomorrowHoliday],
    });
    expect(policy.mode).toBe('free');
    expect(policy.reason).toBe('free-relaxed');
    expect(policy.activeBreak).toBeNull();
  });

  it('resolves blocked domains using the most specific match', () => {
    const policy = evaluate({ schedules: [LEARNING] });
    expect(findBlockedDomainForHostname('www.youtube.com', policy)?.websiteId).toBe('w1');
    expect(findBlockedDomainForHostname('notyoutube.com', policy)).toBeNull();
    expect(findBlockedDomainForHostname('disabled.example', policy)).toBeNull();
  });
});
