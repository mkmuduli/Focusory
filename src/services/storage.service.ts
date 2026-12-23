import type {
  AdministratorSettings,
  BlockedAttempt,
  BreakPolicy,
  BreakSession,
  SessionTypeDefinition,
  DistractionTask,
  FreeTimePolicy,
  Holiday,
  MetaState,
  PersistedState,
  Schedule,
  ScheduleType,
  TaskCategory,
  TaskPriority,
  TaskStatus,
  ThemePreference,
  WebsiteCategory,
  WebsiteRule,
} from '../types';
import { SCHEMA_VERSION } from '../types';
import { isValidDateKey, parseTimeString } from '../utils/date';
import { FocusGuardError } from '../utils/id';
import { DEFAULT_BREAK_POLICY, normalizeBreakPolicy } from './break.service';
import {
  TASK_CATEGORIES,
  WEBSITE_CATEGORIES,
  isIpv4,
  normalizeDomainInput,
} from './domain.service';
import { PBKDF2_ITERATIONS, PASSWORD_ALGORITHM } from './password.service';
import { createDefaultPomodoroState, sanitizePomodoroState } from './pomodoro.service';

export const STORAGE_KEY = 'focusguard:state';
export const CORRUPT_BACKUP_PREFIX = 'focusguard:corrupt-backup:';
export const MAX_WEBSITE_RULES = 500;
export const MAX_SCHEDULES = 200;
export const MAX_TASKS = 5000;
export const MAX_BREAK_SESSIONS = 2000;
export const MAX_HOLIDAYS = 500;
export const MAX_BLOCKED_ATTEMPTS = 10_000;
export const MAX_NOTIFIED_WINDOW_KEYS = 100;

export const DEFAULT_UNLOCK_DURATION_SECONDS = 60;
export const MIN_UNLOCK_DURATION_SECONDS = 15;
export const MAX_UNLOCK_DURATION_SECONDS = 600;

export interface KeyValueStore {
  getLocal(key: string): Promise<unknown>;
  setLocal(key: string, value: unknown): Promise<void>;
}

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;
export type MigrationMap = Record<number, Migration>;

/** Schema migrations are registered here, keyed by the version they upgrade from. */
export const SCHEMA_MIGRATIONS: MigrationMap = {
  1: (raw) => ({
    ...raw,
    pomodoro: isRecord(raw.pomodoro) ? raw.pomodoro : createDefaultPomodoroState(),
  }),
  2: (raw) => ({
    ...raw,
    tasks: Array.isArray(raw.tasks)
      ? raw.tasks.map((task) => isRecord(task)
          ? { plannedDate: null, sessionId: null, sessionLabel: null, estimatedMinutes: null, ...task }
          : task)
      : raw.tasks,
  }),
  3: (raw) => ({
    ...raw,
    schedules: Array.isArray(raw.schedules)
      ? raw.schedules.map((schedule) => isRecord(schedule)
          ? { allowedCategories: [], allowedWebsiteIds: [], ...schedule }
          : schedule)
      : raw.schedules,
  }),
  4: (raw) => {
    const baseDate = isRecord(raw.meta) && typeof raw.meta.createdAt === 'string' ? raw.meta.createdAt : new Date(0).toISOString();
    const types: Record<string, unknown>[] = [
      { id: 'focus', name: 'Focus Mode', allowedCategories: [], allowedWebsiteIds: [], builtIn: 'focus', createdAt: baseDate },
      { id: 'job-search', name: 'Job Search', allowedCategories: ['job-search'], allowedWebsiteIds: [], builtIn: 'job-search', createdAt: baseDate },
    ];
    const schedules = Array.isArray(raw.schedules) ? raw.schedules.map((entry) => {
      if (!isRecord(entry)) return entry;
      if (entry.type === 'learning') return { ...entry, type: 'focus' };
      if (entry.type !== 'custom') return entry;
      const id = `legacy-type-${String(entry.id)}`;
      types.push({ id, name: typeof entry.name === 'string' ? entry.name : 'Custom Type', allowedCategories: entry.allowedCategories, allowedWebsiteIds: entry.allowedWebsiteIds, builtIn: null, createdAt: entry.createdAt });
      return { ...entry, type: id };
    }) : raw.schedules;
    return { ...raw, schedules, sessionTypes: [...types, ...(Array.isArray(raw.sessionTypes) ? raw.sessionTypes : [])] };
  },
};

export function createDefaultSettings(timeZone: string): AdministratorSettings {
  return {
    passwordHash: null,
    passwordSalt: null,
    passwordAlgorithm: null,
    passwordIterations: PBKDF2_ITERATIONS,
    unlockDurationSeconds: DEFAULT_UNLOCK_DURATION_SECONDS,
    strictMode: true,
    freeTimePolicy: 'relaxed',
    breakPolicy: { ...DEFAULT_BREAK_POLICY, durations: [...DEFAULT_BREAK_POLICY.durations] },
    timezone: timeZone,
  };
}

export function createDefaultState(now: Date, timeZone: string): PersistedState {
  const timestamp = now.toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: createDefaultSettings(timeZone),
    websites: [],
    schedules: [],
    sessionTypes: [
      { id: 'focus', name: 'Focus Mode', allowedCategories: [], allowedWebsiteIds: [], builtIn: 'focus', createdAt: timestamp },
      { id: 'job-search', name: 'Job Search', allowedCategories: ['job-search'], allowedWebsiteIds: [], builtIn: 'job-search', createdAt: timestamp },
    ],
    tasks: [],
    breaks: [],
    holidays: [],
    attempts: [],
    pomodoro: createDefaultPomodoroState(),
    meta: {
      onboardingComplete: false,
      theme: 'dark',
      createdAt: timestamp,
      updatedAt: timestamp,
      notifiedWindowKeys: [],
      storageRecoveredAt: null,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime());
}

function asIsoOrNull(value: unknown): string | null {
  return isValidIsoDate(value) ? new Date(value).toISOString() : null;
}

function isBreakStatus(value: unknown): value is BreakSession['status'] {
  return value === 'active' || value === 'completed' || value === 'ended-early';
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return value === 'pending' || value === 'in-progress' || value === 'completed' || value === 'skipped' || value === 'postponed';
}

function isTaskCategory(value: unknown): value is TaskCategory {
  return typeof value === 'string' && (TASK_CATEGORIES as readonly string[]).includes(value);
}

function isTaskPriority(value: unknown): value is TaskPriority {
  return value === 'low' || value === 'medium' || value === 'high';
}

function isWebsiteCategory(value: unknown): value is WebsiteCategory {
  return typeof value === 'string' && (WEBSITE_CATEGORIES as readonly string[]).includes(value);
}

function isScheduleType(value: unknown): value is ScheduleType {
  return typeof value === 'string' && value.length > 0 && value.length <= 120;
}

function isTheme(value: unknown): value is ThemePreference {
  return value === 'dark' || value === 'light';
}

function isFreeTimePolicy(value: unknown): value is FreeTimePolicy {
  return value === 'relaxed' || value === 'strict';
}

/**
 * Applies sequential migrations to a raw persisted object. Throws for data
 * written by a newer version (never destroys it). Returns null when no
 * migration path is available.
 */
export function migrateRawState(raw: unknown, migrations: MigrationMap = SCHEMA_MIGRATIONS): unknown {
  if (!isRecord(raw)) return null;
  const rawVersion = raw.schemaVersion;
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) return null;
  if (rawVersion > SCHEMA_VERSION) {
    throw new FocusGuardError(
      'STORAGE_ERROR',
      'Focusory data was saved by a newer version. Update the extension before using it.',
    );
  }
  let data: Record<string, unknown> = raw;
  let version = rawVersion;
  while (version < SCHEMA_VERSION) {
    const migration = migrations[version];
    if (!migration) return null;
    data = migration(data);
    version += 1;
    data = { ...data, schemaVersion: version };
  }
  return data;
}

function sanitizeBreakPolicy(raw: unknown): BreakPolicy {
  if (!isRecord(raw)) return { ...DEFAULT_BREAK_POLICY, durations: [...DEFAULT_BREAK_POLICY.durations] };
  try {
    return normalizeBreakPolicy({
      durations: Array.isArray(raw.durations) ? (raw.durations as number[]) : [],
      dailyLimit: typeof raw.dailyLimit === 'number' ? raw.dailyLimit : DEFAULT_BREAK_POLICY.dailyLimit,
    });
  } catch {
    return { ...DEFAULT_BREAK_POLICY, durations: [...DEFAULT_BREAK_POLICY.durations] };
  }
}

function sanitizeSettings(raw: unknown, timeZone: string): AdministratorSettings | null {
  if (!isRecord(raw)) return null;
  const defaults = createDefaultSettings(timeZone);

  const hash = raw.passwordHash;
  const salt = raw.passwordSalt;
  const algorithm = raw.passwordAlgorithm;
  const iterations = raw.passwordIterations;

  let passwordHash: string | null = null;
  let passwordSalt: string | null = null;
  let passwordAlgorithm: string | null = null;
  let passwordIterations = defaults.passwordIterations;

  if (hash === null || hash === undefined) {
    // A password must be entirely absent; a partial credential set is corruption.
    if (
      (salt !== null && salt !== undefined) ||
      (algorithm !== null && algorithm !== undefined)
    ) {
      return null;
    }
  } else {
    if (
      !isNonEmptyString(hash) ||
      !isNonEmptyString(salt) ||
      algorithm !== PASSWORD_ALGORITHM ||
      typeof iterations !== 'number' ||
      !Number.isInteger(iterations) ||
      iterations < 1
    ) {
      return null;
    }
    passwordHash = hash;
    passwordSalt = salt;
    passwordAlgorithm = algorithm;
    passwordIterations = iterations;
  }

  const unlockRaw = raw.unlockDurationSeconds;
  const unlockDurationSeconds =
    typeof unlockRaw === 'number' &&
    Number.isInteger(unlockRaw) &&
    unlockRaw >= MIN_UNLOCK_DURATION_SECONDS &&
    unlockRaw <= MAX_UNLOCK_DURATION_SECONDS
      ? unlockRaw
      : defaults.unlockDurationSeconds;

  return {
    passwordHash,
    passwordSalt,
    passwordAlgorithm,
    passwordIterations,
    unlockDurationSeconds,
    strictMode: typeof raw.strictMode === 'boolean' ? raw.strictMode : defaults.strictMode,
    freeTimePolicy: isFreeTimePolicy(raw.freeTimePolicy)
      ? raw.freeTimePolicy
      : defaults.freeTimePolicy,
    breakPolicy: sanitizeBreakPolicy(raw.breakPolicy),
    timezone: isNonEmptyString(raw.timezone) ? raw.timezone : timeZone,
  };
}

function sanitizeWebsites(raw: unknown): WebsiteRule[] {
  if (!Array.isArray(raw)) return [];
  const result: WebsiteRule[] = [];
  const seenDomains = new Set<string>();
  for (const entry of raw) {
    if (result.length >= MAX_WEBSITE_RULES) break;
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || !isNonEmptyString(entry.domain)) continue;
    if (!isWebsiteCategory(entry.category) || !isValidIsoDate(entry.createdAt)) continue;
    if (typeof entry.enabled !== 'boolean') continue;
    let domain: string;
    try {
      domain = normalizeDomainInput(entry.domain);
    } catch {
      continue;
    }
    if (domain !== entry.domain.toLowerCase() && !isIpv4(domain)) {
      // Stored domains are always normalized; reject records that are not.
      if (normalizeDomainInput(entry.domain) !== domain) continue;
    }
    if (seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    result.push({
      id: entry.id,
      domain,
      category: entry.category,
      createdAt: new Date(entry.createdAt).toISOString(),
      enabled: entry.enabled,
    });
  }
  return result;
}

function sanitizeSchedules(raw: unknown): Schedule[] {
  if (!Array.isArray(raw)) return [];
  const result: Schedule[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (result.length >= MAX_SCHEDULES) break;
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || ids.has(entry.id)) continue;
    if (!isNonEmptyString(entry.name) || entry.name.trim().length > 60) continue;
    if (!isScheduleType(entry.type) || typeof entry.enabled !== 'boolean') continue;
    if (!Array.isArray(entry.daysOfWeek) || entry.daysOfWeek.length === 0) continue;
    const days = [...new Set(entry.daysOfWeek)];
    if (days.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6)) continue;
    if (typeof entry.startTime !== 'string' || typeof entry.endTime !== 'string') continue;
    if (parseTimeString(entry.startTime) === null || parseTimeString(entry.endTime) === null) continue;
    if (entry.startTime === entry.endTime) continue;
    if (!isValidIsoDate(entry.createdAt)) continue;
    ids.add(entry.id);
    result.push({
      id: entry.id,
      name: entry.name.trim(),
      type: entry.type,
      daysOfWeek: (days as number[]).sort((a, b) => a - b),
      startTime: entry.startTime,
      endTime: entry.endTime,
      enabled: entry.enabled,
      createdAt: new Date(entry.createdAt).toISOString(),
      allowedCategories: Array.isArray(entry.allowedCategories)
        ? entry.allowedCategories.filter(isWebsiteCategory)
        : [],
      allowedWebsiteIds: Array.isArray(entry.allowedWebsiteIds)
        ? entry.allowedWebsiteIds.filter((id): id is string => typeof id === 'string')
        : [],
    });
  }
  return result;
}

function sanitizeSessionTypeDefinitions(raw: unknown): SessionTypeDefinition[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const result: SessionTypeDefinition[] = [];
  for (const entry of raw) {
    if (!isRecord(entry) || !isNonEmptyString(entry.id) || ids.has(entry.id)) continue;
    if (!isNonEmptyString(entry.name) || entry.name.trim().length > 60 || !isValidIsoDate(entry.createdAt)) continue;
    ids.add(entry.id);
    result.push({
      id: entry.id,
      name: entry.name.trim(),
      allowedCategories: Array.isArray(entry.allowedCategories) ? entry.allowedCategories.filter(isWebsiteCategory) : [],
      allowedWebsiteIds: Array.isArray(entry.allowedWebsiteIds) ? entry.allowedWebsiteIds.filter((id): id is string => typeof id === 'string') : [],
      createdAt: new Date(entry.createdAt).toISOString(),
      builtIn: entry.builtIn === 'focus' || entry.builtIn === 'job-search' ? entry.builtIn : null,
    });
  }
  return result;
}

function sanitizeTasks(raw: unknown): DistractionTask[] {
  if (!Array.isArray(raw)) return [];
  const result: DistractionTask[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (result.length >= MAX_TASKS) break;
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || ids.has(entry.id)) continue;
    if (!isNonEmptyString(entry.title) || entry.title.length > 500) continue;
    if (!isTaskCategory(entry.category) || !isTaskPriority(entry.priority)) continue;
    if (!isTaskStatus(entry.status) || !isValidIsoDate(entry.createdAt)) continue;
    const description = typeof entry.description === 'string' ? entry.description.slice(0, 4000) : '';
    const website = typeof entry.website === 'string' && entry.website.trim() ? entry.website : null;
    const originalUrl =
      typeof entry.originalUrl === 'string' && entry.originalUrl.trim() ? entry.originalUrl : null;
    const completedAt = asIsoOrNull(entry.completedAt);
    const remindedAt = asIsoOrNull(entry.remindedAt);
    const reminderAt = asIsoOrNull(entry.reminderAt);
    const createdAt = new Date(entry.createdAt).toISOString();
    const updatedAt = isValidIsoDate(entry.updatedAt) ? new Date(entry.updatedAt).toISOString() : createdAt;
    ids.add(entry.id);
    result.push({
      id: entry.id,
      title: entry.title,
      description,
      website,
      originalUrl,
      category: entry.category,
      priority: entry.priority,
      reminderAt,
      status: entry.status,
      createdAt,
      completedAt: entry.status === 'completed' ? completedAt : null,
      remindedAt,
      updatedAt,
      plannedDate: typeof entry.plannedDate === 'string' && isValidDateKey(entry.plannedDate) ? entry.plannedDate : null,
      sessionId: typeof entry.sessionId === 'string' && entry.sessionId ? entry.sessionId : null,
      sessionLabel: typeof entry.sessionLabel === 'string' && entry.sessionLabel ? entry.sessionLabel.slice(0, 120) : null,
      estimatedMinutes: typeof entry.estimatedMinutes === 'number' && Number.isInteger(entry.estimatedMinutes) && entry.estimatedMinutes > 0 && entry.estimatedMinutes <= 1440 ? entry.estimatedMinutes : null,
    });
  }
  return result;
}

function sanitizeBreaks(raw: unknown): BreakSession[] {
  if (!Array.isArray(raw)) return [];
  const result: BreakSession[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (result.length >= MAX_BREAK_SESSIONS) break;
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || ids.has(entry.id)) continue;
    if (!isValidIsoDate(entry.startedAt) || !isValidIsoDate(entry.expiresAt)) continue;
    const startedMs = new Date(entry.startedAt).getTime();
    const expiresMs = new Date(entry.expiresAt).getTime();
    if (expiresMs <= startedMs) continue;
    if (
      typeof entry.durationMinutes !== 'number' ||
      !Number.isInteger(entry.durationMinutes) ||
      entry.durationMinutes < 1 ||
      entry.durationMinutes > 120
    ) {
      continue;
    }
    if (!isBreakStatus(entry.status)) continue;
    if (entry.endedAt !== null && entry.endedAt !== undefined && !isValidIsoDate(entry.endedAt)) continue;
    ids.add(entry.id);
    result.push({
      id: entry.id,
      startedAt: new Date(entry.startedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      durationMinutes: entry.durationMinutes,
      status: entry.status,
      endedAt: asIsoOrNull(entry.endedAt),
      source: entry.source === 'pomodoro' ? 'pomodoro' : 'manual',
    });
  }
  return result;
}

function sanitizeHolidays(raw: unknown): Holiday[] {
  if (!Array.isArray(raw)) return [];
  const result: Holiday[] = [];
  const seenDates = new Set<string>();
  for (const entry of raw) {
    if (result.length >= MAX_HOLIDAYS) break;
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || !isValidIsoDate(entry.createdAt)) continue;
    if (typeof entry.date !== 'string' || !isValidDateKey(entry.date)) continue;
    if (typeof entry.reason !== 'string' || entry.reason.length > 500) continue;
    if (seenDates.has(entry.date)) continue;
    seenDates.add(entry.date);
    result.push({
      id: entry.id,
      date: entry.date,
      reason: entry.reason.trim(),
      createdAt: new Date(entry.createdAt).toISOString(),
    });
  }
  return result;
}

function sanitizeAttempts(raw: unknown): BlockedAttempt[] {
  if (!Array.isArray(raw)) return [];
  const result: BlockedAttempt[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.id) || !isNonEmptyString(entry.domain)) continue;
    if (typeof entry.url !== 'string' || !isValidIsoDate(entry.timestamp)) continue;
    if (!isWebsiteCategory(entry.category)) continue;
    result.push({
      id: entry.id,
      domain: entry.domain,
      url: entry.url,
      timestamp: new Date(entry.timestamp).toISOString(),
      category: entry.category,
    });
  }
  return result.length > MAX_BLOCKED_ATTEMPTS
    ? result.slice(result.length - MAX_BLOCKED_ATTEMPTS)
    : result;
}

function sanitizeMeta(raw: unknown, now: Date, fallbackCreatedAt: string): MetaState {
  const defaults: MetaState = {
    onboardingComplete: false,
    theme: 'dark',
    createdAt: fallbackCreatedAt,
    updatedAt: now.toISOString(),
    notifiedWindowKeys: [],
    storageRecoveredAt: null,
  };
  if (!isRecord(raw)) return defaults;
  const createdAt = isValidIsoDate(raw.createdAt) ? new Date(raw.createdAt).toISOString() : fallbackCreatedAt;
  const updatedAt = isValidIsoDate(raw.updatedAt) ? new Date(raw.updatedAt).toISOString() : now.toISOString();
  const keys = Array.isArray(raw.notifiedWindowKeys)
    ? raw.notifiedWindowKeys.filter((key): key is string => typeof key === 'string').slice(-MAX_NOTIFIED_WINDOW_KEYS)
    : [];
  return {
    onboardingComplete: typeof raw.onboardingComplete === 'boolean' ? raw.onboardingComplete : false,
    theme: isTheme(raw.theme) ? raw.theme : 'dark',
    createdAt,
    updatedAt,
    notifiedWindowKeys: keys,
    storageRecoveredAt: isValidIsoDate(raw.storageRecoveredAt)
      ? new Date(raw.storageRecoveredAt).toISOString()
      : null,
  };
}

/**
 * Validates and repairs a persisted state object. Returns null when critical
 * structure or password credentials are corrupt (the caller backs up the raw
 * value and starts fresh rather than silently weakening protection).
 */
export function normalizePersistedState(
  raw: unknown,
  now: Date,
  timeZone: string,
): PersistedState | null {
  if (!isRecord(raw)) return null;
  if (raw.schemaVersion !== SCHEMA_VERSION) return null;
  if (
    !Array.isArray(raw.websites) ||
    !Array.isArray(raw.schedules) ||
    !Array.isArray(raw.sessionTypes) ||
    !Array.isArray(raw.tasks) ||
    !Array.isArray(raw.breaks) ||
    !Array.isArray(raw.holidays) ||
    !Array.isArray(raw.attempts) ||
    !isRecord(raw.meta)
  ) {
    return null;
  }
  const settings = sanitizeSettings(raw.settings, timeZone);
  if (!settings) return null;

  const meta = sanitizeMeta(raw.meta, now, now.toISOString());
  if (!settings.passwordHash) meta.onboardingComplete = false;

  return {
    schemaVersion: SCHEMA_VERSION,
    settings,
    websites: sanitizeWebsites(raw.websites),
    schedules: sanitizeSchedules(raw.schedules),
    sessionTypes: sanitizeSessionTypeDefinitions(raw.sessionTypes),
    tasks: sanitizeTasks(raw.tasks),
    breaks: sanitizeBreaks(raw.breaks),
    holidays: sanitizeHolidays(raw.holidays),
    attempts: sanitizeAttempts(raw.attempts),
    pomodoro: sanitizePomodoroState(raw.pomodoro),
    meta,
  };
}

export interface LoadStateResult {
  state: PersistedState;
  created: boolean;
  recovered: boolean;
}

/**
 * Owns loading, validation, migration, corruption recovery and saving of the
 * single persisted state document in chrome.storage.local.
 */
export class StateRepository {
  constructor(private readonly store: KeyValueStore) {}

  async load(now: Date, timeZone: string): Promise<LoadStateResult> {
    let raw: unknown;
    try {
      raw = await this.store.getLocal(STORAGE_KEY);
    } catch {
      throw new FocusGuardError(
        'STORAGE_ERROR',
        'Focusory could not read its local data. Check that browser storage is available.',
      );
    }

    if (raw === undefined || raw === null) {
      const state = createDefaultState(now, timeZone);
      await this.save(state);
      return { state, created: true, recovered: false };
    }

    let migrated: unknown;
    try {
      migrated = migrateRawState(raw);
    } catch (error) {
      if (error instanceof FocusGuardError) throw error;
      migrated = null;
    }

    const normalized = migrated === null ? null : normalizePersistedState(migrated, now, timeZone);
    if (normalized) return { state: normalized, created: false, recovered: false };

    // Preserve the unreadable value under a backup key before starting fresh.
    try {
      const backupKey = `${CORRUPT_BACKUP_PREFIX}${now.getTime()}`;
      await this.store.setLocal(backupKey, raw);
    } catch {
      // A failed backup must not prevent the extension from recovering.
    }
    const state = createDefaultState(now, timeZone);
    state.meta.storageRecoveredAt = now.toISOString();
    await this.save(state);
    return { state, created: false, recovered: true };
  }

  async save(state: PersistedState): Promise<void> {
    try {
      await this.store.setLocal(STORAGE_KEY, state);
    } catch {
      throw new FocusGuardError(
        'STORAGE_ERROR',
        'Focusory could not save your changes to browser storage. Please try again.',
      );
    }
  }
}
