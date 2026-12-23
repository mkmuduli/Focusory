import { describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createHarness, makeScheduleInput } from './helpers/harness';

async function setupBreakWorld(options: { strictMode?: boolean } = {}) {
  const h = createHarness();
  await h.setupAdmin();
  await h.addSite('youtube.com', 'entertainment');
  await h.addSite('instagram.com', 'social-media');
  await h.addSchedule(
    makeScheduleInput({ name: 'Morning study', daysOfWeek: [2, 3, 4], startTime: '06:00', endTime: '12:00' }),
  );
  if (options.strictMode === false) {
    await h.ok({ type: 'SET_STRICT_MODE', strictMode: false });
  }
  await h.ok({ type: 'LOCK' });
  return h;
}

describe('taking a break during a focus session', () => {
  it('starts a break without the admin password, pauses blocking, and restores it when the timer expires', async () => {
    const h = await setupBreakWorld();
    expect((await h.getState()).policy.mode).toBe('learning');

    const session = await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    expect(session).toMatchObject({
      durationMinutes: 5,
      status: 'active',
      endedAt: null,
      startedAt: new Date(2026, 2, 10, 9, 0, 0).toISOString(),
      expiresAt: new Date(2026, 2, 10, 9, 5, 0).toISOString(),
    });

    let state = await h.getState();
    expect(state.auth.unlocked).toBe(false);
    expect(state.policy.mode).toBe('break');
    expect(state.policy.reason).toBe('break');
    expect(state.policy.activeBreak?.id).toBe(session.id);
    expect(state.policy.blockedDomains).toEqual([]);
    expect(h.gateway.rules).toEqual([]);
    expect(h.gateway.badge).toMatchObject({ text: 'BRK', color: '#d97706' });
    // The transition alarm is scheduled for the break expiry.
    expect(h.gateway.alarms.get('fg:transition')?.scheduledTime).toBe(new Date(2026, 2, 10, 9, 5, 0).getTime());

    // A second break cannot start while one is active.
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 10 })).code).toBe('BREAK_ALREADY_ACTIVE');

    // Two minutes in, a service-worker restart keeps the break active from storage.
    h.advance(2 * 60_000);
    h.restartRuntime();
    state = await h.getState();
    expect(state.policy.mode).toBe('break');
    expect(state.policy.activeBreak?.id).toBe(session.id);
    expect(h.gateway.rules).toEqual([]);

    // One millisecond after expiry the break is settled and restrictions return.
    h.advance(3 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');
    state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.blockedDomains.map((entry) => entry.domain)).toEqual(['instagram.com', 'youtube.com']);
    expect(h.gateway.rules).toHaveLength(2);
    expect(h.gateway.badge.text).toBe('2');
    expect(state.breaks[0]).toMatchObject({
      status: 'completed',
      endedAt: new Date(2026, 2, 10, 9, 5, 0).toISOString(),
    });
  });

  it('validates the chosen duration against the admin-configured policy', async () => {
    const h = await setupBreakWorld();
    for (const durationMinutes of [0, 7, 5.5, -5, 31, 999]) {
      const error = await h.error({ type: 'START_BREAK', durationMinutes });
      expect(error).toMatchObject({ code: 'VALIDATION_ERROR', field: 'durationMinutes' });
    }
    expect(h.persisted().breaks).toEqual([]);
    // Every default duration is accepted.
    for (const durationMinutes of [5, 10, 15, 30]) {
      expect(h.persisted().settings.breakPolicy.durations).toContain(durationMinutes);
    }
  });

  it('enforces the daily limit and resets it on the next local day', async () => {
    const h = await setupBreakWorld();

    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    h.advance(5 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');
    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    h.advance(5 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');

    const third = await h.error({ type: 'START_BREAK', durationMinutes: 5 });
    expect(third.code).toBe('BREAK_LIMIT_REACHED');

    // Next day (Wednesday) the allowance is fresh again.
    h.at(new Date(2026, 2, 11, 9, 0, 0));
    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    const session = await h.ok({ type: 'START_BREAK', durationMinutes: 10 });
    expect(session.status).toBe('active');
  });

  it('refuses a break when there is nothing to pause', async () => {
    const h = await setupBreakWorld();
    // Free time (relaxed) has no active restrictions.
    h.at(new Date(2026, 2, 10, 16, 0, 0));
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('NO_ACTIVE_RESTRICTIONS');

    // Before onboarding is complete, breaks are unavailable.
    const fresh = createHarness();
    await fresh.ok({ type: 'SETUP_PASSWORD', password: TEST_PASSWORD, confirmPassword: TEST_PASSWORD });
    const notOnboarded = await fresh.error({ type: 'START_BREAK', durationMinutes: 5 });
    expect(notOnboarded.code).toBe('VALIDATION_ERROR');
  });

  it('allows a break during strict free time and restores strict blocking afterwards', async () => {
    const h = await setupBreakWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'SET_FREE_TIME_POLICY', policy: 'strict' });
    await h.ok({ type: 'LOCK' });

    h.at(new Date(2026, 2, 10, 16, 0, 0));
    let state = await h.getState();
    expect(state.policy.reason).toBe('free-strict');
    expect(h.gateway.rules).toHaveLength(2);

    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    state = await h.getState();
    expect(state.policy.mode).toBe('break');
    expect(h.gateway.rules).toEqual([]);

    h.advance(5 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');
    state = await h.getState();
    expect(state.policy.reason).toBe('free-strict');
    expect(h.gateway.rules).toHaveLength(2);
  });

  it('cannot start a break on a holiday because schedules are suspended', async () => {
    const h = await setupBreakWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: 'Family day' });
    await h.ok({ type: 'LOCK' });
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('NO_ACTIVE_RESTRICTIONS');
    expect(h.persisted().breaks).toEqual([]);
  });
});

describe('ending breaks early and strict mode', () => {
  it('blocks ending a break early while strict mode is on', async () => {
    const h = await setupBreakWorld();
    const session = await h.ok({ type: 'START_BREAK', durationMinutes: 10 });
    h.advance(60_000);
    const error = await h.error({ type: 'END_BREAK_EARLY' });
    expect(error.code).toBe('STRICT_MODE');
    expect(h.persisted().breaks[0]).toMatchObject({ id: session.id, status: 'active', endedAt: null });
    expect((await h.getState()).policy.mode).toBe('break');
  });

  it('allows ending a break early when strict mode is off, restores blocking, and counts it toward the limit', async () => {
    const h = await setupBreakWorld({ strictMode: false });
    expect(h.persisted().settings.strictMode).toBe(false);
    const session = await h.ok({ type: 'START_BREAK', durationMinutes: 10 });
    h.advance(2 * 60_000);
    const endedAt = new Date(h.clock.now).toISOString();

    const ended = await h.ok({ type: 'END_BREAK_EARLY' });
    expect(ended).toMatchObject({ id: session.id, status: 'ended-early', endedAt });

    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(h.gateway.rules).toHaveLength(2);
    expect(state.breaks[0]).toMatchObject({ status: 'ended-early', endedAt });

    // The early-ended break still used one of today's two breaks.
    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    h.advance(5 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('BREAK_LIMIT_REACHED');
  });

  it('reports NOT_FOUND when no break is active and strict mode is off', async () => {
    const h = await setupBreakWorld({ strictMode: false });
    expect((await h.error({ type: 'END_BREAK_EARLY' })).code).toBe('NOT_FOUND');
  });

  it('requires administrator access to change break settings', async () => {
    const h = await setupBreakWorld();
    const locked = await h.error({ type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [5], dailyLimit: 1 } });
    expect(locked.code).toBe('AUTH_REQUIRED');

    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    expect(
      (await h.error({ type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [], dailyLimit: 1 } })).code,
    ).toBe('VALIDATION_ERROR');
    expect(
      (await h.error({ type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [5], dailyLimit: 11 } })).code,
    ).toBe('VALIDATION_ERROR');
    expect(
      (await h.error({ type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [5], dailyLimit: 2.5 } })).code,
    ).toBe('VALIDATION_ERROR');

    const updated = await h.ok({
      type: 'UPDATE_BREAK_POLICY',
      breakPolicy: { durations: [20, 5, 5], dailyLimit: 1 },
    });
    expect(updated).toEqual({ durations: [5, 20], dailyLimit: 1 });
    await h.ok({ type: 'LOCK' });

    // The previous 30-minute option is no longer offered, and the new limit applies.
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 30 })).code).toBe('VALIDATION_ERROR');
    await h.ok({ type: 'START_BREAK', durationMinutes: 20 });
    h.advance(20 * 60_000 + 1);
    await h.runtime.onAlarm('fg:tick');
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('BREAK_LIMIT_REACHED');
  });
});

describe('break persistence across browser restarts', () => {
  it('settles an expired break after a restart without any in-memory timer', async () => {
    const h = await setupBreakWorld();
    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    const storedBreak = h.persisted().breaks[0]!;

    // Browser restart: DNR rules and session storage are cleared; only storage.local survives.
    h.gateway.rules = [];
    h.gateway.session.clear();
    h.restartRuntime();
    h.at(new Date(new Date(storedBreak.expiresAt).getTime() + 60_000));
    await h.runtime.onStartup();

    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.breaks[0]).toMatchObject({ status: 'completed', endedAt: storedBreak.expiresAt });
    expect(h.gateway.rules).toHaveLength(2);
    expect(state.auth.unlocked).toBe(false);
  });

  it('keeps an unexpired break active across a restart and reschedules its expiry alarm', async () => {
    const h = await setupBreakWorld();
    await h.ok({ type: 'START_BREAK', durationMinutes: 5 });
    const storedBreak = h.persisted().breaks[0]!;

    h.gateway.rules = [];
    h.gateway.alarms.clear();
    h.gateway.session.clear();
    h.restartRuntime();
    h.at(new Date(new Date(storedBreak.startedAt).getTime() + 60_000));
    await h.runtime.onStartup();

    const state = await h.getState();
    expect(state.policy.mode).toBe('break');
    expect(state.policy.activeBreak?.id).toBe(storedBreak.id);
    expect(h.gateway.rules).toEqual([]);
    expect(h.gateway.alarms.get('fg:transition')?.scheduledTime).toBe(new Date(storedBreak.expiresAt).getTime());
  });
});
