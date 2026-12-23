import { describe, expect, it } from 'vitest';
import { buildDomainRegex } from '../src/services/domain.service';
import { createHarness, makeScheduleInput, makeTaskInput } from './helpers/harness';

async function setupBlockingWorld() {
  const h = createHarness();
  await h.setupAdmin();
  await h.addSite('youtube.com', 'entertainment');
  await h.addSite('instagram.com', 'social-media');
  await h.addSite('linkedin.com', 'job-search');
  await h.addSchedule(makeScheduleInput({ name: 'Morning study', startTime: '06:00', endTime: '12:00' }));
  await h.addSchedule(
    makeScheduleInput({
      name: 'Job hunt',
      type: 'job-search',
      startTime: '14:00',
      endTime: '15:00',
    }),
  );
  await h.ok({ type: 'LOCK' });
  return h;
}

function ruleDomains(h: ReturnType<typeof createHarness>): string[] {
  return h.gateway.rules.map((rule) => rule.condition.regexFilter).sort();
}

describe('website rules and browser permissions', () => {
  it('requires host permission before a website can be added', async () => {
    const h = createHarness();
    await h.setupAdmin();
    const denied = await h.error({ type: 'ADD_WEBSITE', domain: 'youtube.com', category: 'entertainment' });
    expect(denied).toMatchObject({ code: 'HOST_PERMISSION_REQUIRED', field: 'domain' });
    expect(h.persisted().websites).toEqual([]);

    const added = await h.addSite('youtube.com', 'entertainment');
    expect(added).toMatchObject({ domain: 'youtube.com', category: 'entertainment', enabled: true });

    const duplicate = await h.error({ type: 'ADD_WEBSITE', domain: 'www.youtube.com', category: 'other' });
    expect(duplicate).toMatchObject({ code: 'CONFLICT', field: 'domain' });
  });

  it('adds a batch only when every domain has host permission, skipping duplicates', async () => {
    const h = createHarness();
    await h.setupAdmin();
    h.gateway.grantDomain('youtube.com');
    h.gateway.grantDomain('reddit.com');
    h.gateway.grantDomain('instagram.com');

    const denied = await h.error({
      type: 'ADD_WEBSITES',
      items: [
        { domain: 'youtube.com', category: 'entertainment' },
        { domain: 'not-granted.example', category: 'other' },
      ],
    });
    expect(denied.code).toBe('HOST_PERMISSION_REQUIRED');
    expect(h.persisted().websites).toEqual([]);

    const added = await h.ok({
      type: 'ADD_WEBSITES',
      items: [
        { domain: 'youtube.com', category: 'entertainment' },
        { domain: 'www.youtube.com', category: 'other' },
        { domain: 'instagram.com', category: 'social-media' },
      ],
    });
    expect(added.map((site) => site.domain)).toEqual(['youtube.com', 'instagram.com']);

    const again = await h.ok({
      type: 'ADD_WEBSITES',
      items: [{ domain: 'youtube.com', category: 'entertainment' }],
    });
    expect(again).toEqual([]);
    expect((await h.error({ type: 'ADD_WEBSITES', items: [] })).code).toBe('VALIDATION_ERROR');
  });

  it('lets the user disable, recategorize, and remove websites only while unlocked', async () => {
    const h = await setupBlockingWorld();
    const youtube = h.persisted().websites.find((site) => site.domain === 'youtube.com')!;
    expect((await h.error({ type: 'SET_WEBSITE_ENABLED', id: youtube.id, enabled: false })).code).toBe('AUTH_REQUIRED');

    await h.ok({ type: 'UNLOCK', password: 'correct horse battery' });
    const disabled = await h.ok({ type: 'SET_WEBSITE_ENABLED', id: youtube.id, enabled: false });
    expect(disabled.enabled).toBe(false);
    let state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.blockedDomains.map((entry) => entry.domain).sort()).toEqual(['instagram.com', 'linkedin.com']);
    expect(ruleDomains(h)).not.toContain(buildDomainRegex('youtube.com'));

    const recategorized = await h.ok({ type: 'UPDATE_WEBSITE_CATEGORY', id: youtube.id, category: 'job-search' });
    expect(recategorized.category).toBe('job-search');

    const removed = await h.ok({ type: 'REMOVE_WEBSITE', id: youtube.id });
    expect(removed).toEqual({ id: youtube.id, domain: 'youtube.com' });
    // Removing a rule also releases the optional host permission.
    expect(h.gateway.permissions.has('*://*.youtube.com/*')).toBe(false);
    state = await h.getState();
    expect(state.websites.map((site) => site.domain)).toEqual(['instagram.com', 'linkedin.com']);
    expect((await h.error({ type: 'REMOVE_WEBSITE', id: youtube.id })).code).toBe('NOT_FOUND');
  });
});

describe('policy enforcement through DNR rules', () => {
  it('blocks every enabled website during a learning session', async () => {
    const h = await setupBlockingWorld();
    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.reason).toBe('learning-schedule');
    expect(state.policy.activeSchedule?.name).toBe('Morning study');
    expect(state.policy.blockedDomains.map((entry) => entry.domain)).toEqual([
      'instagram.com',
      'linkedin.com',
      'youtube.com',
    ]);
    expect(ruleDomains(h)).toEqual(
      ['instagram.com', 'linkedin.com', 'youtube.com'].map(buildDomainRegex).sort(),
    );
    expect(h.gateway.badge.text).toBe('3');
  });

  it('keeps job-search sites open during a job-search window and blocks the rest', async () => {
    const h = await setupBlockingWorld();
    h.at(new Date(2026, 2, 10, 14, 30, 0));
    const state = await h.getState();
    expect(state.policy.mode).toBe('job-search');
    expect(state.policy.reason).toBe('job-search-schedule');
    expect(state.policy.allowedCategories).toEqual(['job-search']);
    expect(state.policy.blockedDomains.map((entry) => entry.domain)).toEqual(['instagram.com', 'youtube.com']);
    expect(ruleDomains(h)).toEqual(['instagram.com', 'youtube.com'].map(buildDomainRegex).sort());
    expect(h.gateway.badge.text).toBe('2');
    expect(h.gateway.badge.color).toBe('#2563eb');
  });

  it('applies relaxed or strict free-time policy outside sessions', async () => {
    const h = await setupBlockingWorld();
    h.at(new Date(2026, 2, 10, 16, 0, 0));

    let state = await h.getState();
    expect(state.policy.mode).toBe('free');
    expect(state.policy.reason).toBe('free-relaxed');
    expect(state.policy.blockedDomains).toEqual([]);
    expect(ruleDomains(h)).toEqual([]);
    expect(state.unprotectedDomains).toEqual([]);

    await h.ok({ type: 'UNLOCK', password: 'correct horse battery' });
    await h.ok({ type: 'SET_FREE_TIME_POLICY', policy: 'strict' });
    state = await h.getState();
    expect(state.policy.reason).toBe('free-strict');
    expect(state.policy.blockedDomains.map((entry) => entry.domain)).toEqual([
      'instagram.com',
      'linkedin.com',
      'youtube.com',
    ]);
    expect(ruleDomains(h)).toHaveLength(3);
  });

  it('restores blocking automatically when the next scheduled session starts and removes it when it ends', async () => {
    const h = await setupBlockingWorld();
    h.at(new Date(2026, 2, 10, 12, 0, 0));
    let state = await h.getState();
    expect(state.policy.mode).toBe('free');
    expect(ruleDomains(h)).toEqual([]);

    // 14:00 job-search window begins.
    h.at(new Date(2026, 2, 10, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    state = await h.getState();
    expect(state.policy.mode).toBe('job-search');
    expect(ruleDomains(h)).toHaveLength(2);

    // 15:00 window ends.
    h.at(new Date(2026, 2, 10, 15, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    expect((await h.getState()).policy.mode).toBe('free');
    expect(ruleDomains(h)).toEqual([]);

    // Next morning 06:00 learning session begins.
    h.at(new Date(2026, 2, 11, 6, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(ruleDomains(h)).toHaveLength(3);
  });

  it('schedules one-shot transition alarms at the next boundary', async () => {
    const h = await setupBlockingWorld();
    const next = h.gateway.alarms.get('fg:transition');
    expect(next?.scheduledTime).toBe(new Date(2026, 2, 10, 12, 0, 0).getTime());
    expect(h.gateway.alarms.get('fg:tick')).toBeDefined();
  });

  it('rebuilds rules and restores blocking after a browser restart', async () => {
    const h = await setupBlockingWorld();
    // Simulate a full browser restart: dynamic rules are gone and session auth is cleared.
    h.gateway.rules = [];
    h.gateway.session.clear();
    h.restartRuntime();
    h.at(new Date(2026, 2, 10, 9, 30, 0));
    await h.runtime.onStartup();

    const state = await h.getState();
    expect(state.auth.unlocked).toBe(false);
    expect(state.policy.mode).toBe('learning');
    expect(ruleDomains(h)).toHaveLength(3);
    expect(h.gateway.badge.text).toBe('3');
  });

  it('skips domains whose host permission was revoked and reports them as unprotected', async () => {
    const h = await setupBlockingWorld();
    h.gateway.revokeDomain('youtube.com');
    await h.runtime.onPermissionsChanged();

    const state = await h.getState();
    expect(state.policy.blockedDomains).toHaveLength(3);
    expect(state.unprotectedDomains).toEqual(['youtube.com']);
    expect(state.hostPermissions['youtube.com']).toBe(false);
    expect(ruleDomains(h)).toEqual(['instagram.com', 'linkedin.com'].map(buildDomainRegex).sort());

    // Restoring the permission reinstalls the rule.
    h.gateway.grantDomain('youtube.com');
    await h.runtime.onPermissionsChanged();
    expect(ruleDomains(h)).toHaveLength(3);
    expect((await h.getState()).unprotectedDomains).toEqual([]);
  });
});

describe('blocked attempts and the capture promise', () => {
  it('records a blocked attempt once per visit and reports the blocking context', async () => {
    const h = await setupBlockingWorld();
    const url = 'https://www.youtube.com/watch?v=abc&t=10';
    const context = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url });

    expect(context).toMatchObject({
      blocked: true,
      domain: 'youtube.com',
      websiteName: 'YouTube',
      category: 'entertainment',
      mode: 'learning',
      reason: 'learning-schedule',
      scheduleName: 'Morning study',
      isHoliday: false,
      attemptId: expect.any(String),
    });
    expect(h.persisted().attempts).toHaveLength(1);
    expect(h.persisted().attempts[0]).toMatchObject({ domain: 'youtube.com', url, category: 'entertainment' });

    // A duplicate load (React StrictMode, reload) within the dedupe window reuses the attempt.
    const duplicate = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url });
    expect(duplicate.attemptId).toBe(context.attemptId);
    expect(h.persisted().attempts).toHaveLength(1);

    // A different URL, or the same URL after the dedupe window, is a new attempt.
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://youtube.com/' });
    expect(h.persisted().attempts).toHaveLength(2);
    h.advance(3001);
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url });
    expect(h.persisted().attempts).toHaveLength(3);
  });

  it('does not record attempts when the site is allowed or the URL is invalid', async () => {
    const h = await setupBlockingWorld();
    // Linkedin is allowed during the job-search window.
    h.at(new Date(2026, 2, 10, 14, 30, 0));
    const allowed = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.linkedin.com/jobs' });
    expect(allowed.blocked).toBe(false);
    expect(allowed.domain).toBe('www.linkedin.com');
    expect(allowed.attemptId).toBeNull();

    h.at(new Date(2026, 2, 10, 16, 0, 0));
    const free = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/' });
    expect(free.blocked).toBe(false);

    const invalid = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: null });
    expect(invalid.blocked).toBe(false);
    const nonHttp = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'chrome://settings' });
    expect(nonHttp.blocked).toBe(false);

    expect(h.persisted().attempts).toEqual([]);
  });

  it('capturing a distraction task never unblocks the site or changes the policy', async () => {
    const h = await setupBlockingWorld();
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/watch?v=abc' });
    const rulesBefore = JSON.stringify(h.gateway.rules);
    const attemptsBefore = h.persisted().attempts.length;

    const task = await h.addTask(
      makeTaskInput({ title: 'Watch the conference talk later', category: 'learning', website: 'youtube.com' }),
    );
    expect(task.status).toBe('pending');

    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.blockedDomains.map((entry) => entry.domain)).toContain('youtube.com');
    expect(JSON.stringify(h.gateway.rules)).toBe(rulesBefore);
    expect(h.persisted().attempts).toHaveLength(attemptsBefore);

    // Opening the site again is still blocked and is recorded as another attempt.
    h.advance(5000);
    const second = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/watch?v=abc' });
    expect(second.blocked).toBe(true);
    expect(h.persisted().attempts).toHaveLength(attemptsBefore + 1);
  });

  it('feeds blocked attempts into analytics without inflating learning minutes', async () => {
    const h = await setupBlockingWorld();
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/' });
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.instagram.com/' });
    // DEFAULT_START is 09:00; the learning session began at 06:00, so 180 scheduled minutes have elapsed.
    const report = await h.ok({ type: 'GET_ANALYTICS', range: { from: '2026-03-10', to: '2026-03-10' } });
    expect(report.totals.blockedAttempts).toBe(2);
    expect(report.daily[0]?.blockedAttempts).toBe(2);
    expect(report.totals.learningMinutes).toBe(180);
    expect(report.byWebsite.map((row) => row.label)).toEqual(['Instagram', 'YouTube'].sort());
  });
});

describe('open-tab and navigation enforcement', () => {
  it('redirects already-open tabs for newly blocked domains during reconciliation', async () => {
    const h = await setupBlockingWorld();
    // Free time: nothing is blocked and open tabs are ignored.
    h.at(new Date(2026, 2, 10, 12, 30, 0));
    h.gateway.tabs = [
      { id: 1, url: 'https://www.youtube.com/watch?v=1' },
      { id: 2, url: 'https://example.com/article' },
      { id: 3, url: 'https://www.linkedin.com/jobs' },
    ];
    await h.runtime.onAlarm('fg:tick');
    expect(h.gateway.tabs.map((tab) => tab.url)).toEqual([
      'https://www.youtube.com/watch?v=1',
      'https://example.com/article',
      'https://www.linkedin.com/jobs',
    ]);

    // When the job-search window starts, YouTube and Instagram tabs are redirected; LinkedIn stays.
    h.at(new Date(2026, 2, 10, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    expect(h.gateway.tabs[0]?.url).toBe(
      'chrome-extension://focusguard-test/blocked.html?url=https://www.youtube.com/watch?v=1',
    );
    expect(h.gateway.tabs[1]?.url).toBe('https://example.com/article');
    expect(h.gateway.tabs[2]?.url).toBe('https://www.linkedin.com/jobs');
  });

  it('does not redirect tabs for domains without host permission', async () => {
    const h = await setupBlockingWorld();
    h.gateway.revokeDomain('instagram.com');
    h.gateway.tabs = [{ id: 7, url: 'https://www.instagram.com/' }];
    await h.runtime.onPermissionsChanged();
    expect(h.gateway.tabs[0]?.url).toBe('https://www.instagram.com/');
  });

  it('provides a webNavigation fallback redirect for navigations that bypass DNR', async () => {
    const h = await setupBlockingWorld();
    const url = 'https://www.youtube.com/watch?v=late';
    h.gateway.tabs = [{ id: 5, url }];
    await h.runtime.handleNavigation(url, 5);
    expect(h.gateway.tabs[0]?.url).toBe(
      `chrome-extension://focusguard-test/blocked.html?url=${url}`,
    );

    // An allowed site (LinkedIn during the job-search window), or a navigation in
    // free time, is left alone.
    h.at(new Date(2026, 2, 10, 14, 30, 0));
    h.gateway.tabs = [{ id: 6, url: 'https://www.linkedin.com/jobs' }];
    await h.runtime.handleNavigation('https://www.linkedin.com/jobs', 6);
    expect(h.gateway.tabs[0]?.url).toBe('https://www.linkedin.com/jobs');

    h.at(new Date(2026, 2, 10, 16, 0, 0));
    h.gateway.tabs = [{ id: 8, url }];
    await h.runtime.handleNavigation(url, 8);
    expect(h.gateway.tabs[0]?.url).toBe(url);
  });
});
