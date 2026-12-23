import { describe, expect, it } from 'vitest';
import {
  CORRUPT_BACKUP_PREFIX,
  DEFAULT_UNLOCK_DURATION_SECONDS,
  SCHEMA_MIGRATIONS,
  STORAGE_KEY,
  StateRepository,
  createDefaultState,
  migrateRawState,
  normalizePersistedState,
} from '../src/services/storage.service';
import { SCHEMA_VERSION } from '../src/types';
import { FocusGuardError } from '../src/utils/id';
import { FakeGateway } from './helpers/fake-gateway';

const NOW = new Date(2026, 2, 10, 9, 0, 0);
const TZ = 'America/New_York';
const clock = { now: NOW.getTime() };

function repoWith(raw?: unknown) {
  const gateway = new FakeGateway(clock);
  if (raw !== undefined) gateway.local.set(STORAGE_KEY, raw);
  return { gateway, repository: new StateRepository(gateway) };
}

describe('default state', () => {
  it('matches the specified defaults', () => {
    const state = createDefaultState(NOW, TZ);
    expect(state.schemaVersion).toBe(SCHEMA_VERSION);
    expect(state.settings).toMatchObject({
      passwordHash: null,
      passwordSalt: null,
      passwordAlgorithm: null,
      unlockDurationSeconds: 60,
      strictMode: true,
      freeTimePolicy: 'relaxed',
      breakPolicy: { durations: [5, 10, 15, 30], dailyLimit: 2 },
      timezone: TZ,
    });
    expect(state.meta.theme).toBe('dark');
    expect(state.meta.onboardingComplete).toBe(false);
    expect(state.websites).toEqual([]);
    expect(state.schedules).toEqual([]);
    expect(state.tasks).toEqual([]);
    expect(state.breaks).toEqual([]);
    expect(state.holidays).toEqual([]);
    expect(state.attempts).toEqual([]);
    expect(DEFAULT_UNLOCK_DURATION_SECONDS).toBe(60);
    expect(SCHEMA_MIGRATIONS[1]).toEqual(expect.any(Function));
  });
});

describe('StateRepository', () => {
  it('creates and persists default state on first load', async () => {
    const { gateway, repository } = repoWith();
    const result = await repository.load(NOW, TZ);
    expect(result.created).toBe(true);
    expect(result.recovered).toBe(false);
    expect(gateway.local.get(STORAGE_KEY)).toEqual(result.state);

    const second = await repository.load(NOW, TZ);
    expect(second.created).toBe(false);
    expect(second.recovered).toBe(false);
  });

  it('round-trips a saved state', async () => {
    const { repository, gateway } = repoWith();
    const state = createDefaultState(NOW, TZ);
    state.meta.theme = 'light';
    state.websites.push({
      id: 'w1',
      domain: 'youtube.com',
      category: 'entertainment',
      createdAt: NOW.toISOString(),
      enabled: true,
    });
    await repository.save(state);
    const loaded = await repository.load(NOW, TZ);
    expect(loaded.state.meta.theme).toBe('light');
    expect(loaded.state.websites).toHaveLength(1);
    expect(gateway.local.get(STORAGE_KEY)).toEqual(state);
  });

  it('backs up corrupt data before starting fresh', async () => {
    const corrupt = { hello: 'world' };
    const { gateway, repository } = repoWith(corrupt);
    const result = await repository.load(NOW, TZ);
    expect(result.recovered).toBe(true);
    expect(result.created).toBe(false);
    expect(result.state.meta.storageRecoveredAt).toBe(NOW.toISOString());
    expect(result.state.websites).toEqual([]);
    expect(gateway.local.get(`${CORRUPT_BACKUP_PREFIX}${NOW.getTime()}`)).toEqual(corrupt);
    expect(gateway.local.get(STORAGE_KEY)).toEqual(result.state);
  });

  it('treats partial password credentials as corruption instead of silently dropping protection', async () => {
    const state = createDefaultState(NOW, TZ) as unknown as Record<string, unknown>;
    const settings = state.settings as Record<string, unknown>;
    settings.passwordHash = null;
    settings.passwordSalt = 'c29tZXNhbHQ=';
    const { gateway, repository } = repoWith(state);
    const result = await repository.load(NOW, TZ);
    expect(result.recovered).toBe(true);
    expect(result.state.settings.passwordHash).toBeNull();
    expect([...gateway.local.keys()].some((key) => key.startsWith(CORRUPT_BACKUP_PREFIX))).toBe(true);
  });

  it('refuses to overwrite data saved by a newer schema version', async () => {
    const future = { ...createDefaultState(NOW, TZ), schemaVersion: SCHEMA_VERSION + 1 };
    const { gateway, repository } = repoWith(future);
    await expect(repository.load(NOW, TZ)).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    expect(gateway.local.get(STORAGE_KEY)).toEqual(future);
  });

  it('wraps storage write failures in a STORAGE_ERROR', async () => {
    const gateway = new FakeGateway(clock);
    gateway.setLocal = async () => {
      throw new Error('quota exceeded');
    };
    const repository = new StateRepository(gateway);
    await expect(repository.save(createDefaultState(NOW, TZ))).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
  });

  it('wraps storage read failures in a STORAGE_ERROR', async () => {
    const gateway = new FakeGateway(clock);
    gateway.getLocal = async () => {
      throw new Error('storage unavailable');
    };
    const repository = new StateRepository(gateway);
    await expect(repository.load(NOW, TZ)).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
  });
});

describe('migrateRawState', () => {
  it('applies sequential migrations and bumps the schema version', () => {
    const raw = { schemaVersion: 0, legacy: true };
    const migrations = {
      0: (input: Record<string, unknown>) => ({ ...input, stepOne: true }),
      1: (input: Record<string, unknown>) => ({ ...input, stepTwo: true }),
      2: (input: Record<string, unknown>) => ({ ...input, stepThree: true }),
      3: (input: Record<string, unknown>) => ({ ...input, stepFour: true }),
      4: (input: Record<string, unknown>) => ({ ...input, stepFive: true }),
    };
    expect(migrateRawState(raw, migrations)).toEqual({
      schemaVersion: 5,
      legacy: true,
      stepOne: true,
      stepTwo: true,
      stepThree: true,
      stepFour: true,
      stepFive: true,
    });
  });

  it('returns null when no migration path exists and throws for newer versions', () => {
    expect(migrateRawState({ schemaVersion: 0 }, {})).toBeNull();
    expect(migrateRawState(null)).toBeNull();
    expect(migrateRawState({ schemaVersion: 'one' })).toBeNull();
    try {
      migrateRawState({ schemaVersion: SCHEMA_VERSION + 1 });
      throw new Error('Expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(FocusGuardError);
      expect((error as FocusGuardError).code).toBe('STORAGE_ERROR');
    }
  });
});

describe('normalizePersistedState repairs untrusted data', () => {
  it('drops malformed, duplicate, and out-of-range records while keeping valid ones', () => {
    const base = createDefaultState(NOW, TZ);
    const raw = {
      ...base,
      websites: [
        { id: 'w1', domain: 'youtube.com', category: 'entertainment', createdAt: NOW.toISOString(), enabled: true },
        { id: 'w2', domain: 'youtube.com', category: 'social-media', createdAt: NOW.toISOString(), enabled: true },
        { id: 'w3', domain: 'not a domain', category: 'other', createdAt: NOW.toISOString(), enabled: true },
        { id: 'w4', domain: 'example.com', category: 'bogus', createdAt: NOW.toISOString(), enabled: true },
        'garbage',
      ],
      schedules: [
        {
          id: 's1',
          name: '  Study  ',
          type: 'learning',
          daysOfWeek: [5, 1, 1],
          startTime: '06:00',
          endTime: '12:00',
          enabled: true,
          createdAt: NOW.toISOString(),
        },
        {
          id: 's2',
          name: 'Equal times',
          type: 'learning',
          daysOfWeek: [1],
          startTime: '09:00',
          endTime: '09:00',
          enabled: true,
          createdAt: NOW.toISOString(),
        },
        {
          id: 's3',
          name: 'Bad days',
          type: 'learning',
          daysOfWeek: [9],
          startTime: '06:00',
          endTime: '12:00',
          enabled: true,
          createdAt: NOW.toISOString(),
        },
      ],
      holidays: [
        { id: 'h1', date: '2026-03-20', reason: '  Trip  ', createdAt: NOW.toISOString() },
        { id: 'h2', date: '2026-03-20', reason: 'Duplicate', createdAt: NOW.toISOString() },
        { id: 'h3', date: '2026-02-30', reason: 'Impossible date', createdAt: NOW.toISOString() },
      ],
      settings: { ...base.settings, unlockDurationSeconds: 9999, freeTimePolicy: 'chaotic' },
      meta: { ...base.meta, onboardingComplete: true, theme: 'neon' },
    };

    const normalized = normalizePersistedState(raw, NOW, TZ);
    expect(normalized).not.toBeNull();
    expect(normalized?.websites.map((w) => w.id)).toEqual(['w1']);
    expect(normalized?.schedules.map((s) => s.id)).toEqual(['s1']);
    expect(normalized?.schedules[0]?.daysOfWeek).toEqual([1, 5]);
    expect(normalized?.schedules[0]?.name).toBe('Study');
    expect(normalized?.holidays.map((h) => h.reason)).toEqual(['Trip']);
    expect(normalized?.settings.unlockDurationSeconds).toBe(60);
    expect(normalized?.settings.freeTimePolicy).toBe('relaxed');
    expect(normalized?.meta.theme).toBe('dark');
    // Without a password, onboarding can never be considered complete.
    expect(normalized?.meta.onboardingComplete).toBe(false);
  });

  it('returns null for missing arrays or wrong schema', () => {
    expect(normalizePersistedState({ schemaVersion: 99 }, NOW, TZ)).toBeNull();
    expect(normalizePersistedState(null, NOW, TZ)).toBeNull();
    const base = createDefaultState(NOW, TZ) as unknown as Record<string, unknown>;
    expect(normalizePersistedState({ ...base, tasks: 'nope' }, NOW, TZ)).toBeNull();
  });
});
