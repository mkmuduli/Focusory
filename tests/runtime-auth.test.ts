import { describe, expect, it } from 'vitest';
import { PBKDF2_ITERATIONS } from '../src/services/password.service';
import { STORAGE_KEY } from '../src/services/storage.service';
import type { RequestMessage } from '../src/types/messages';
import { TEST_PASSWORD, createHarness, DEFAULT_START, makeScheduleInput } from './helpers/harness';

describe('administrator password setup', () => {
  it('rejects unconfigured mutations and onboarding before a password exists', async () => {
    const h = createHarness();
    expect((await h.error({ type: 'COMPLETE_ONBOARDING' })).code).toBe('PASSWORD_NOT_SET');
    expect((await h.error({ type: 'ADD_WEBSITE', domain: 'youtube.com', category: 'entertainment' })).code).toBe(
      'PASSWORD_NOT_SET',
    );
    expect((await h.error({ type: 'CREATE_TASK', input: { title: 'x', category: 'other' } })).code).toBe(
      'PASSWORD_NOT_SET',
    );
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('PASSWORD_NOT_SET');
    expect((await h.error({ type: 'UNLOCK', password: 'anything' })).code).toBe('PASSWORD_NOT_SET');
    const state = await h.getState();
    expect(state.hasPassword).toBe(false);
    expect(state.onboardingComplete).toBe(false);
  });

  it('validates password length and confirmation without storing anything', async () => {
    const h = createHarness();
    const short = await h.error({ type: 'SETUP_PASSWORD', password: 'short', confirmPassword: 'short' });
    expect(short).toMatchObject({ code: 'VALIDATION_ERROR', field: 'password' });

    const mismatch = await h.error({
      type: 'SETUP_PASSWORD',
      password: 'long enough password',
      confirmPassword: 'long enough password!',
    });
    expect(mismatch).toMatchObject({ code: 'VALIDATION_ERROR', field: 'confirmPassword' });

    expect(h.gateway.local.has(STORAGE_KEY)).toBe(true);
    expect(h.persisted().settings.passwordHash).toBeNull();
    expect(h.persisted().settings.passwordSalt).toBeNull();
    expect((await h.getState()).hasPassword).toBe(false);
  });

  it('stores only a salted PBKDF2 hash, never the plaintext, and unlocks briefly for setup', async () => {
    const h = createHarness();
    const auth = await h.ok({
      type: 'SETUP_PASSWORD',
      password: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD,
    });
    expect(auth.unlocked).toBe(true);
    expect(auth.unlockedUntil).toBe(DEFAULT_START().getTime() + 60_000);

    const persisted = h.persisted();
    expect(persisted.settings.passwordHash).toBeTruthy();
    expect(persisted.settings.passwordSalt).toBeTruthy();
    expect(persisted.settings.passwordAlgorithm).toBe('PBKDF2-SHA-256');
    // The harness lowers iterations to 1,000 for test speed; production uses 600,000.
    expect(persisted.settings.passwordIterations).toBe(1000);
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    expect(persisted.settings.passwordHash).not.toBe(TEST_PASSWORD);
    expect(persisted.settings.passwordSalt).not.toBe(TEST_PASSWORD);
    expect(JSON.stringify([...h.gateway.local.values()])).not.toContain(TEST_PASSWORD);
    expect(JSON.stringify([...h.gateway.session.values()])).not.toContain(TEST_PASSWORD);

    expect((await h.error({ type: 'SETUP_PASSWORD', password: 'another password', confirmPassword: 'another password' })).code).toBe(
      'PASSWORD_ALREADY_SET',
    );
  });

  it('keeps onboarding incomplete until explicitly finished', async () => {
    const h = createHarness();
    await h.ok({ type: 'SETUP_PASSWORD', password: TEST_PASSWORD, confirmPassword: TEST_PASSWORD });
    let state = await h.getState();
    expect(state.hasPassword).toBe(true);
    expect(state.onboardingComplete).toBe(false);

    await h.ok({ type: 'COMPLETE_ONBOARDING' });
    state = await h.getState();
    expect(state.onboardingComplete).toBe(true);
  });
});

const PROTECTED_REQUESTS: RequestMessage[] = [
  { type: 'REMOVE_WEBSITE', id: 'missing' },
  { type: 'SET_WEBSITE_ENABLED', id: 'missing', enabled: false },
  { type: 'UPDATE_WEBSITE_CATEGORY', id: 'missing', category: 'other' },
  { type: 'CREATE_SCHEDULE', input: makeScheduleInput() },
  { type: 'UPDATE_SCHEDULE', id: 'missing', input: makeScheduleInput() },
  { type: 'DELETE_SCHEDULE', id: 'missing' },
  { type: 'SET_SCHEDULE_ENABLED', id: 'missing', enabled: false },
  { type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [5], dailyLimit: 1 } },
  { type: 'UPDATE_UNLOCK_DURATION', seconds: 120 },
  { type: 'SET_STRICT_MODE', strictMode: false },
  { type: 'SET_FREE_TIME_POLICY', policy: 'strict' },
  { type: 'RESET_PROTECTED_SETTINGS' },
  { type: 'CREATE_HOLIDAY', date: '2026-03-20', reason: 'Trip' },
  { type: 'CANCEL_HOLIDAY', id: 'missing' },
];

describe('administrator unlock sessions', () => {
  it('rejects every protected operation while locked', async () => {
    const h = createHarness();
    await h.setupAdmin();
    await h.ok({ type: 'LOCK' });
    for (const request of PROTECTED_REQUESTS) {
      const error = await h.error(request);
      expect(error.code, `${request.type} must require an unlock`).toBe('AUTH_REQUIRED');
    }
    // Nothing was mutated by the rejected calls.
    const state = await h.getState();
    expect(state.websites).toEqual([]);
    expect(state.schedules).toEqual([]);
    expect(state.holidays).toEqual([]);
    expect(state.settings.unlockDurationSeconds).toBe(60);
    expect(state.settings.strictMode).toBe(true);
    expect(state.settings.freeTimePolicy).toBe('relaxed');
  });

  it('unlocks with the correct password, rejects wrong ones, and relocks at expiry', async () => {
    const h = createHarness();
    await h.setupAdmin({ lockAfter: true });

    const wrong = await h.error({ type: 'UNLOCK', password: 'wrong password' });
    expect(wrong.code).toBe('INVALID_PASSWORD');
    expect(wrong.message).not.toContain('wrong password');
    expect((await h.getState()).auth.unlocked).toBe(false);

    const auth = await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    expect(auth).toEqual({ unlocked: true, unlockedUntil: DEFAULT_START().getTime() + 60_000 });
    // The unlock expiry alarm is scheduled.
    expect(h.gateway.alarms.get('fg:auth-lock')?.scheduledTime).toBe(auth.unlockedUntil);

    await h.ok({ type: 'SET_FREE_TIME_POLICY', policy: 'strict' });

    // One millisecond before expiry the session is still valid.
    h.advance(59_999);
    const before = await h.getState();
    expect(before.auth.unlocked).toBe(true);

    // At expiry the auth lock alarm fires and protected operations require a new unlock.
    h.advance(1);
    await h.runtime.onAlarm('fg:auth-lock');
    const after = await h.getState();
    expect(after.auth).toEqual({ unlocked: false, unlockedUntil: null });
    expect((await h.error({ type: 'SET_FREE_TIME_POLICY', policy: 'relaxed' })).code).toBe('AUTH_REQUIRED');
    expect(h.gateway.alarms.has('fg:auth-lock')).toBe(false);
  });

  it('rejects protected operations as soon as the unlock window has passed, even before the alarm runs', async () => {
    const h = createHarness();
    await h.setupAdmin();
    h.advance(60_000);
    expect((await h.error({ type: 'SET_STRICT_MODE', strictMode: false })).code).toBe('AUTH_REQUIRED');
    expect((await h.getState()).auth.unlocked).toBe(false);
  });

  it('can be locked manually and survives a runtime restart through storage.session', async () => {
    const h = createHarness();
    await h.setupAdmin();
    expect((await h.getState()).auth.unlocked).toBe(true);

    h.restartRuntime();
    // A new runtime instance reads the session record instead of trusting memory.
    expect((await h.getState()).auth.unlocked).toBe(true);
    await h.ok({ type: 'LOCK' });
    expect((await h.getState()).auth.unlocked).toBe(false);
    expect((await h.error({ type: 'SET_STRICT_MODE', strictMode: false })).code).toBe('AUTH_REQUIRED');
  });

  it('falls back to in-memory auth when storage.session is unavailable', async () => {
    const h = createHarness();
    await h.setupAdmin({ lockAfter: true });
    h.gateway.sessionAvailable = false;
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'SET_FREE_TIME_POLICY', policy: 'strict' });

    // A fresh runtime (simulating a service-worker restart) has no memory and is locked.
    h.restartRuntime();
    expect((await h.error({ type: 'SET_FREE_TIME_POLICY', policy: 'relaxed' })).code).toBe('AUTH_REQUIRED');
  });

  it('does not require an unlock for viewing state or changing the theme', async () => {
    const h = createHarness();
    await h.setupAdmin({ lockAfter: true });
    await h.ok({ type: 'SET_THEME', theme: 'light' });
    const state = await h.getState();
    expect(state.theme).toBe('light');
    expect(state.auth.unlocked).toBe(false);
    expect((await h.error({ type: 'SET_THEME', theme: 'blue' as never })).code).toBe('VALIDATION_ERROR');
  });
});

describe('changing the administrator password', () => {
  it('requires the current password even when settings are locked', async () => {
    const h = createHarness();
    await h.setupAdmin({ lockAfter: true });
    const wrong = await h.error({
      type: 'CHANGE_PASSWORD',
      currentPassword: 'not the password',
      newPassword: 'new secure password',
      confirmPassword: 'new secure password',
    });
    expect(wrong.code).toBe('INVALID_PASSWORD');
  });

  it('validates the new password and rejects reusing the current one', async () => {
    const h = createHarness();
    await h.setupAdmin();
    const short = await h.error({
      type: 'CHANGE_PASSWORD',
      currentPassword: TEST_PASSWORD,
      newPassword: 'short',
      confirmPassword: 'short',
    });
    expect(short).toMatchObject({ code: 'VALIDATION_ERROR', field: 'password' });

    const mismatch = await h.error({
      type: 'CHANGE_PASSWORD',
      currentPassword: TEST_PASSWORD,
      newPassword: 'new secure password',
      confirmPassword: 'new secure password!',
    });
    expect(mismatch).toMatchObject({ code: 'VALIDATION_ERROR', field: 'confirmPassword' });

    const same = await h.error({
      type: 'CHANGE_PASSWORD',
      currentPassword: TEST_PASSWORD,
      newPassword: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD,
    });
    expect(same).toMatchObject({ code: 'VALIDATION_ERROR', field: 'newPassword' });
  });

  it('rehashes with a fresh salt, logs out, invalidates the old password, and accepts the new one', async () => {
    const h = createHarness();
    await h.setupAdmin();
    const before = h.persisted().settings;

    await h.ok({
      type: 'CHANGE_PASSWORD',
      currentPassword: TEST_PASSWORD,
      newPassword: 'a brand new passphrase',
      confirmPassword: 'a brand new passphrase',
    });

    const after = h.persisted().settings;
    expect(after.passwordHash).not.toBe(before.passwordHash);
    expect(after.passwordSalt).not.toBe(before.passwordSalt);
    expect(JSON.stringify([...h.gateway.local.values()])).not.toContain('a brand new passphrase');
    expect((await h.getState()).auth.unlocked).toBe(false);
    expect((await h.error({ type: 'SET_STRICT_MODE', strictMode: false })).code).toBe('AUTH_REQUIRED');
    expect(h.gateway.alarms.has('fg:auth-lock')).toBe(false);

    expect((await h.error({ type: 'UNLOCK', password: TEST_PASSWORD })).code).toBe('INVALID_PASSWORD');
    const unlocked = await h.ok({ type: 'UNLOCK', password: 'a brand new passphrase' });
    expect(unlocked.unlocked).toBe(true);
  });
});

describe('unlock duration setting', () => {
  it('validates bounds and applies the new duration to future unlocks', async () => {
    const h = createHarness();
    await h.setupAdmin();

    for (const seconds of [14, 601, 60.5, 0, -10]) {
      const error = await h.error({ type: 'UPDATE_UNLOCK_DURATION', seconds });
      expect(error).toMatchObject({ code: 'VALIDATION_ERROR', field: 'seconds' });
    }

    expect(await h.ok({ type: 'UPDATE_UNLOCK_DURATION', seconds: 120 })).toEqual({ seconds: 120 });
    await h.ok({ type: 'LOCK' });
    const auth = await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    expect(auth.unlockedUntil).toBe(h.clock.now + 120_000);
  });
});
