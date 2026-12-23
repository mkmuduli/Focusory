import type {
  AdministratorSettings,
  AnalyticsReport,
  AppSnapshot,
  AuthSnapshot,
  BlockedContext,
  BreakPolicy,
  BreakSession,
  SessionTypeInput,
  DistractionTask,
  FreeTimePolicy,
  Holiday,
  PersistedState,
  PolicyResult,
  PomodoroSession,
  Schedule,
  TaskInput,
  ThemePreference,
  WebsiteInput,
  WebsiteRule,
} from '../types';
import type { RequestMessage, ResponseEnvelope } from '../types/messages';
import {
  buildAnalyticsReport,
} from '../services/analytics.service';
import {
  DEFAULT_BREAK_POLICY,
  getActiveBreak,
  getBreakAllowance,
  normalizeBreakPolicy,
  settleExpiredBreaks,
} from '../services/break.service';
import {
  WEBSITE_CATEGORIES,
  hostPermissionPatternForDomain,
  hostnameFromUrl,
  normalizeDomainInput,
  siteLabelForDomain,
} from '../services/domain.service';
import {
  normalizeHolidayReason,
  validateHolidayDate,
} from '../services/holiday.service';
import {
  PBKDF2_ITERATIONS,
  createPasswordCredentials,
  validateNewPassword,
  verifyPassword,
} from '../services/password.service';
import {
  evaluatePolicy,
  findBlockedDomainForHostname,
} from '../services/policy.service';
import {
  endPomodoroSession,
  getPomodoroRemainingMs,
  pausePomodoroSession,
  resumePomodoroSession,
  settlePomodoro,
  validatePomodoroDurations,
} from '../services/pomodoro.service';
import {
  getActiveOccurrence,
  validateScheduleInput,
} from '../services/schedule.service';
import {
  MAX_TASKS,
  MAX_WEBSITE_RULES,
  MAX_BLOCKED_ATTEMPTS,
  MAX_NOTIFIED_WINDOW_KEYS,
  MIN_UNLOCK_DURATION_SECONDS,
  MAX_UNLOCK_DURATION_SECONDS,
  StateRepository,
  createDefaultSettings,
  DEFAULT_UNLOCK_DURATION_SECONDS,
} from '../services/storage.service';
import {
  getDueReminderTasks,
  normalizeTaskInput,
  validatePostponeTime,
} from '../services/task.service';
import {
  getLocalTimeZone,
  toLocalDateKey,
} from '../utils/date';
import { FocusGuardError, newId, toFocusGuardError } from '../utils/id';
import {
  enforceOpenTabs,
  findBlockedRuleForUrl,
  urlMatchesAnyConfiguredDomain,
} from './blocking-engine';
import type { BrowserNotificationOptions, RuntimeGateway } from './gateway';
import {
  POMODORO_NOTIFICATION_IDS,
  TASK_REMINDER_NOTIFICATION_ID,
  buildPomodoroNotification,
  buildReminderNotification,
  buildWindowNotification,
  isPomodoroNotificationId,
  windowNotificationId,
  windowNotificationKey,
  type PomodoroNotificationKind,
} from './notification-manager';
import { buildBlockedPageUrl, syncDynamicRules } from './rule-manager';
import type { RuleSyncResult } from './rule-manager';
import {
  ALARM_AUTH_LOCK,
  ALARM_REMINDER,
  ALARM_TICK,
  ALARM_TRANSITION,
  buildAlarmPlan,
} from './scheduler';

const AUTH_SESSION_KEY = 'focusguard:auth';
const RECENT_ATTEMPT_DEDUPE_MS = 3000;
const KNOWN_ALARMS = new Set([ALARM_TICK, ALARM_TRANSITION, ALARM_REMINDER, ALARM_AUTH_LOCK]);

interface AuthRecord {
  unlockedUntil: number | null;
}

interface ReconcileOptions {
  notify: boolean;
  enforceTabs: boolean;
}

interface ReconcileResult {
  state: PersistedState;
  policy: PolicyResult;
  auth: AuthRecord;
  stateChanged: boolean;
  authChanged: boolean;
  ruleSync: RuleSyncResult | null;
}

interface PendingNotification {
  id: string;
  options: BrowserNotificationOptions;
}

export interface FocusGuardRuntimeOptions {
  now?: () => number;
  timeZone?: () => string;
  uuid?: () => string;
  /** Production uses PBKDF2_ITERATIONS (600,000); tests may lower this for speed. */
  passwordIterations?: number;
}

function isAuthRecord(value: unknown): value is AuthRecord {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { unlockedUntil?: unknown };
  return (
    candidate.unlockedUntil === null ||
    (typeof candidate.unlockedUntil === 'number' && Number.isFinite(candidate.unlockedUntil))
  );
}

function clonePublicSettings(settings: AdministratorSettings) {
  return {
    unlockDurationSeconds: settings.unlockDurationSeconds,
    strictMode: settings.strictMode,
    freeTimePolicy: settings.freeTimePolicy,
    breakPolicy: {
      durations: [...settings.breakPolicy.durations],
      dailyLimit: settings.breakPolicy.dailyLimit,
    },
    timezone: settings.timezone,
  };
}

/**
 * Background application runtime. It is the only component allowed to mutate
 * persisted state, verifies every protected operation, keeps DNR rules and
 * alarms synchronized, and recovers everything from storage after a service
 * worker suspension or browser restart.
 */
export class FocusGuardRuntime {
  private readonly repository: StateRepository;
  private queue: Promise<void> = Promise.resolve();
  private memoryAuth: AuthRecord | null = null;
  private readonly recentAttempts = new Map<string, { id: string; at: number }>();

  constructor(
    private readonly gateway: RuntimeGateway,
    private readonly options: FocusGuardRuntimeOptions = {},
  ) {
    this.repository = new StateRepository(gateway);
  }

  private now(): Date {
    return new Date(this.options.now ? this.options.now() : Date.now());
  }

  private timeZone(): string {
    return this.options.timeZone ? this.options.timeZone() : getLocalTimeZone();
  }

  private uuid(): string {
    return this.options.uuid ? this.options.uuid() : newId();
  }

  private passwordIterations(): number {
    return this.options.passwordIterations ?? PBKDF2_ITERATIONS;
  }

  /** Serializes all background work so storage, auth and DNR updates cannot race. */
  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // ───────────────────────────── Lifecycle ─────────────────────────────

  async initialize(): Promise<void> {
    await this.runEvent(async () => {
      const now = this.now();
      const result = await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
      if (result.stateChanged || result.authChanged) await this.gateway.broadcast();
    });
  }

  async onInstalled(reason: string): Promise<void> {
    await this.runEvent(async () => {
      const now = this.now();
      const result = await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
      if (reason === 'install') {
        try {
          await this.gateway.openTab(this.gateway.getExtensionUrl('index.html?view=tab#onboarding'));
        } catch (error) {
          console.warn('Focusory could not open the setup tab.', error);
        }
      }
      if (result.stateChanged || result.authChanged) await this.gateway.broadcast();
    });
  }

  async onStartup(): Promise<void> {
    await this.runEvent(async () => {
      const now = this.now();
      await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
      await this.gateway.broadcast();
    });
  }

  async onAlarm(name: string): Promise<void> {
    if (!KNOWN_ALARMS.has(name)) return;
    await this.runEvent(async () => {
      const now = this.now();
      await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
      // Always notify open views: a schedule boundary or break expiry changes
      // the active policy even when nothing was persisted.
      await this.gateway.broadcast();
    });
  }

  async onPermissionsChanged(): Promise<void> {
    await this.runEvent(async () => {
      const now = this.now();
      const result = await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
      if (result.stateChanged || result.authChanged) await this.gateway.broadcast();
    });
  }

  /**
   * Fallback for navigations that committed despite DNR (for example during a
   * rule transition or BFCache restore). DNR remains the primary mechanism.
   */
  async handleNavigation(url: string, tabId: number): Promise<void> {
    if (!/^https?:\/\//i.test(url)) return;
    await this.runEvent(async () => {
      const now = this.now();
      const loaded = await this.repository.load(now, this.timeZone());
      if (!urlMatchesAnyConfiguredDomain(url, loaded.state.websites)) return;

      const result = await this.reconcileUnlocked(now, { notify: true, enforceTabs: false });
      const match = findBlockedRuleForUrl(url, result.policy.blockedDomains);
      if (!match) {
        if (result.stateChanged || result.authChanged) await this.gateway.broadcast();
        return;
      }
      const granted = await this.gateway.containsPermissions([
        hostPermissionPatternForDomain(match.domain),
      ]);
      if (!granted) return;
      try {
        await this.gateway.updateTab(
          tabId,
          buildBlockedPageUrl(this.gateway.getExtensionUrl('blocked.html'), url),
        );
      } catch {
        // Tab may have closed in the meantime.
      }
      if (result.stateChanged || result.authChanged) await this.gateway.broadcast();
    });
  }

  async handleNotificationClick(notificationId: string): Promise<void> {
    await this.runEvent(async () => {
      await this.gateway.clearNotification(notificationId);
      // Pomodoro notifications are informational; dismissing them should not
      // open the dashboard or task inbox.
      if (isPomodoroNotificationId(notificationId)) return;
      try {
        await this.gateway.openTab(this.gateway.getExtensionUrl('index.html?view=tab#tasks'));
      } catch (error) {
        console.warn('Focusory could not open the task inbox.', error);
      }
    });
  }

  private async runEvent(task: () => Promise<void>): Promise<void> {
    try {
      await this.runExclusive(task);
    } catch (error) {
      console.error('Focusory background event failed.', error);
    }
  }

  // ───────────────────────────── Messaging ─────────────────────────────

  async handleMessage(message: RequestMessage): Promise<ResponseEnvelope<unknown>> {
    try {
      const data: unknown = await this.runExclusive(() => this.dispatch(message));
      return { ok: true, data };
    } catch (error) {
      if (!(error instanceof FocusGuardError)) {
        console.error('Focusory background request failed.', error);
      }
      const safe = error instanceof FocusGuardError ? error : toFocusGuardError(error);
      try {
        await this.gateway.broadcast();
      } catch {
        // Ignore broadcast failures while reporting an error.
      }
      return {
        ok: false,
        error: {
          code: safe.code,
          message:
            error instanceof FocusGuardError
              ? error.message
              : 'Something went wrong in Focusory. Please try again.',
          ...(safe.field ? { field: safe.field } : {}),
        },
      };
    }
  }

  private async dispatch(message: RequestMessage): Promise<unknown> {
    const now = this.now();
    const prep = await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
    const { state, policy, auth } = prep;
    const endRead = async <T>(result: T): Promise<T> => {
      if (prep.stateChanged || prep.authChanged) await this.gateway.broadcast();
      return result;
    };

    switch (message.type) {
      case 'GET_STATE':
        return endRead(await this.buildSnapshot(state, policy, now, auth));

      case 'SETUP_PASSWORD': {
        if (state.settings.passwordHash) {
          throw new FocusGuardError('PASSWORD_ALREADY_SET', 'An administrator password is already configured.');
        }
        const password = message.password;
        const confirmPassword = message.confirmPassword;
        if (typeof password !== 'string' || typeof confirmPassword !== 'string') {
          throw new FocusGuardError('VALIDATION_ERROR', 'Enter and confirm the administrator password.', 'password');
        }
        validateNewPassword(password, confirmPassword);
        const credentials = await createPasswordCredentials(password, this.passwordIterations());
        state.settings = { ...state.settings, ...credentials };
        await this.repository.save(state);
        const afterSetup = this.now();
        const unlockedUntil = afterSetup.getTime() + state.settings.unlockDurationSeconds * 1000;
        await this.writeAuth({ unlockedUntil });
        await this.reconcileUnlocked(afterSetup, { notify: true, enforceTabs: true });
        await this.gateway.broadcast();
        return this.toAuthSnapshot({ unlockedUntil }, afterSetup.getTime());
      }

      case 'COMPLETE_ONBOARDING': {
        this.ensurePasswordConfigured(state);
        state.meta.onboardingComplete = true;
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'UNLOCK': {
        this.ensurePasswordConfigured(state);
        const password = message.password;
        const valid = typeof password === 'string' && (await verifyPassword(password, state.settings));
        if (!valid) throw new FocusGuardError('INVALID_PASSWORD', 'Incorrect administrator password.');
        const unlockedAt = this.now();
        const unlockedUntil = unlockedAt.getTime() + state.settings.unlockDurationSeconds * 1000;
        await this.writeAuth({ unlockedUntil });
        await this.reconcileUnlocked(unlockedAt, { notify: true, enforceTabs: true });
        await this.gateway.broadcast();
        return this.toAuthSnapshot({ unlockedUntil }, unlockedAt.getTime());
      }

      case 'LOCK': {
        await this.writeAuth({ unlockedUntil: null });
        await this.reconcileUnlocked(now, { notify: false, enforceTabs: false });
        await this.gateway.broadcast();
        return undefined;
      }

      case 'CHANGE_PASSWORD': {
        this.ensurePasswordConfigured(state);
        const currentPassword = message.currentPassword;
        const newPassword = message.newPassword;
        const confirmPassword = message.confirmPassword;
        const currentValid =
          typeof currentPassword === 'string' && (await verifyPassword(currentPassword, state.settings));
        if (!currentValid) throw new FocusGuardError('INVALID_PASSWORD', 'Current administrator password is incorrect.');
        if (typeof newPassword !== 'string' || typeof confirmPassword !== 'string') {
          throw new FocusGuardError('VALIDATION_ERROR', 'Enter and confirm the new password.', 'newPassword');
        }
        validateNewPassword(newPassword, confirmPassword);
        if (newPassword === currentPassword) {
          throw new FocusGuardError(
            'VALIDATION_ERROR',
            'Choose a new password that differs from the current one.',
            'newPassword',
          );
        }
        const credentials = await createPasswordCredentials(newPassword, this.passwordIterations());
        state.settings = { ...state.settings, ...credentials };
        await this.writeAuth({ unlockedUntil: null });
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'ADD_WEBSITE': {
        this.ensurePasswordConfigured(state);
        const input: WebsiteInput = { domain: message.domain, category: message.category };
        const rule = await this.addWebsite(state, input, now);
        await this.saveState(state, now);
        return this.endMutation(now, rule);
      }

      case 'ADD_WEBSITES': {
        this.ensurePasswordConfigured(state);
        const items = Array.isArray(message.items) ? message.items : [];
        if (items.length === 0) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose at least one website to add.', 'items');
        }
        const existingDomains = new Set(state.websites.map((website) => website.domain));
        const additions: WebsiteRule[] = [];
        const batchDomains = new Set<string>();
        for (const item of items) {
          if (!WEBSITE_CATEGORIES.includes(item.category)) {
            throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid website category.', 'category');
          }
          const domain = normalizeDomainInput(item.domain);
          if (batchDomains.has(domain)) continue;
          batchDomains.add(domain);
          if (existingDomains.has(domain)) continue;
          additions.push({
            id: this.uuid(),
            domain,
            category: item.category,
            createdAt: now.toISOString(),
            enabled: true,
          });
        }
        if (state.websites.length + additions.length > MAX_WEBSITE_RULES) {
          throw new FocusGuardError(
            'VALIDATION_ERROR',
            `Focusory supports up to ${MAX_WEBSITE_RULES} website rules.`,
            'domain',
          );
        }
        for (const addition of additions) {
          const granted = await this.gateway.containsPermissions([
            hostPermissionPatternForDomain(addition.domain),
          ]);
          if (!granted) {
            throw new FocusGuardError(
              'HOST_PERMISSION_REQUIRED',
              'Browser access is required for each selected website before it can be blocked.',
              'domain',
            );
          }
        }
        state.websites.push(...additions);
        await this.saveState(state, now);
        return this.endMutation(now, additions);
      }

      case 'UPDATE_WEBSITE_CATEGORY': {
        await this.requireUnlocked(now);
        if (!WEBSITE_CATEGORIES.includes(message.category)) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid website category.', 'category');
        }
        const website = this.findWebsite(state, message.id);
        website.category = message.category;
        await this.saveState(state, now);
        return this.endMutation(now, website);
      }

      case 'SET_WEBSITE_ENABLED': {
        await this.requireUnlocked(now);
        const website = this.findWebsite(state, message.id);
        website.enabled = Boolean(message.enabled);
        await this.saveState(state, now);
        return this.endMutation(now, website);
      }

      case 'REMOVE_WEBSITE': {
        await this.requireUnlocked(now);
        const website = this.findWebsite(state, message.id);
        state.websites = state.websites.filter((entry) => entry.id !== website.id);
        await this.saveState(state, now);
        await this.gateway.removePermissions([hostPermissionPatternForDomain(website.domain)]);
        return this.endMutation(now, { id: website.id, domain: website.domain });
      }

      case 'CREATE_SCHEDULE': {
        await this.requireUnlocked(now);
        const input = validateScheduleInput(message.input, state.schedules, undefined, [...state.sessionTypes.map((type) => type.id), 'learning']);
        if (input.type !== 'learning' && !state.sessionTypes.some((type) => type.id === input.type)) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose an available schedule type.', 'type');
        }
        const schedule: Schedule = {
          ...input,
          id: this.uuid(),
          createdAt: now.toISOString(),
        };
        state.schedules.push(schedule);
        await this.saveState(state, now);
        return this.endMutation(now, schedule);
      }

      case 'SAVE_SESSION_TYPE': {
        await this.requireUnlocked(now);
        const input = message.input as SessionTypeInput;
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name || name.length > 60) throw new FocusGuardError('VALIDATION_ERROR', 'Enter a type name up to 60 characters.', 'name');
        const allowedCategories = Array.isArray(input.allowedCategories)
          ? [...new Set(input.allowedCategories)].filter((category) => ['entertainment', 'social-media', 'job-search', 'other'].includes(category))
          : [];
        const allowedWebsiteIds = Array.isArray(input.allowedWebsiteIds)
          ? [...new Set(input.allowedWebsiteIds)].filter((id) => state.websites.some((website) => website.id === id))
          : [];
        let mode = message.id ? state.sessionTypes.find((entry) => entry.id === message.id) : undefined;
        if (message.id && !mode) throw new FocusGuardError('NOT_FOUND', 'That schedule type no longer exists.');
        if (!mode && state.sessionTypes.length >= 100) throw new FocusGuardError('VALIDATION_ERROR', 'You can create up to 100 schedule types.');
        if (mode) {
          mode.name = name;
          if (mode.builtIn !== 'focus') {
            mode.allowedCategories = allowedCategories;
            mode.allowedWebsiteIds = allowedWebsiteIds;
          }
        } else {
          mode = { id: this.uuid(), name, allowedCategories, allowedWebsiteIds, builtIn: null, createdAt: now.toISOString() };
          state.sessionTypes.push(mode);
        }
        await this.saveState(state, now);
        return this.endMutation(now, mode);
      }

      case 'DELETE_SESSION_TYPE': {
        await this.requireUnlocked(now);
        const id = message.id;
        const type = state.sessionTypes.find((mode) => mode.id === id);
        if (!type) throw new FocusGuardError('NOT_FOUND', 'That schedule type no longer exists.');
        if (type.builtIn === 'focus') throw new FocusGuardError('CONFLICT', 'Focus Mode cannot be deleted.');
        if (state.schedules.some((schedule) => schedule.type === id)) throw new FocusGuardError('CONFLICT', 'Remove or change schedules using this type first.');
        state.sessionTypes = state.sessionTypes.filter((mode) => mode.id !== id);
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'UPDATE_SCHEDULE': {
        await this.requireUnlocked(now);
        const existing = this.findSchedule(state, message.id);
        const input = validateScheduleInput(message.input, state.schedules, existing.id, [...state.sessionTypes.map((type) => type.id), 'learning']);
        if (input.type !== 'learning' && !state.sessionTypes.some((type) => type.id === input.type)) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose an available schedule type.', 'type');
        }
        existing.name = input.name;
        existing.type = input.type;
        existing.daysOfWeek = input.daysOfWeek;
        existing.startTime = input.startTime;
        existing.endTime = input.endTime;
        existing.enabled = input.enabled;
        await this.saveState(state, now);
        return this.endMutation(now, existing);
      }

      case 'DELETE_SCHEDULE': {
        await this.requireUnlocked(now);
        this.findSchedule(state, message.id);
        state.schedules = state.schedules.filter((schedule) => schedule.id !== message.id);
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'SET_SCHEDULE_ENABLED': {
        await this.requireUnlocked(now);
        const schedule = this.findSchedule(state, message.id);
        const enabled = Boolean(message.enabled);
        if (enabled) {
          const input = validateScheduleInput({ ...schedule, enabled: true }, state.schedules, schedule.id, [...state.sessionTypes.map((type) => type.id), 'learning']);
          schedule.enabled = input.enabled;
        } else {
          schedule.enabled = false;
        }
        await this.saveState(state, now);
        return this.endMutation(now, schedule);
      }

      case 'CREATE_HOLIDAY': {
        await this.requireUnlocked(now);
        const date = message.date;
        validateHolidayDate(date, toLocalDateKey(now));
        const reason = normalizeHolidayReason(typeof message.reason === 'string' ? message.reason : '');
        if (state.holidays.some((holiday) => holiday.date === date)) {
          throw new FocusGuardError('CONFLICT', 'That date is already marked as a holiday.', 'date');
        }
        const holiday: Holiday = {
          id: this.uuid(),
          date,
          reason,
          createdAt: now.toISOString(),
        };
        state.holidays.push(holiday);
        state.holidays.sort((a, b) => a.date.localeCompare(b.date));
        await this.saveState(state, now);
        return this.endMutation(now, holiday);
      }

      case 'CANCEL_HOLIDAY': {
        await this.requireUnlocked(now);
        const holiday = state.holidays.find((entry) => entry.id === message.id);
        if (!holiday) throw new FocusGuardError('NOT_FOUND', 'That holiday no longer exists.');
        state.holidays = state.holidays.filter((entry) => entry.id !== message.id);
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'CREATE_TASK': {
        this.ensurePasswordConfigured(state);
        if (state.tasks.length >= MAX_TASKS) {
          throw new FocusGuardError('VALIDATION_ERROR', 'The task inbox is full. Complete or delete old tasks first.');
        }
        const normalized = normalizeTaskInput(message.input as TaskInput, now);
        const task: DistractionTask = {
          id: this.uuid(),
          ...normalized,
          createdAt: now.toISOString(),
          completedAt: normalized.status === 'completed' ? now.toISOString() : null,
          remindedAt: null,
          updatedAt: now.toISOString(),
        };
        state.tasks.push(task);
        await this.saveState(state, now);
        return this.endMutation(now, task);
      }

      case 'UPDATE_TASK': {
        const existing = this.findTask(state, message.id);
        const editInput = message.input as TaskInput;
        const normalized = normalizeTaskInput({
          ...editInput,
          plannedDate: editInput.plannedDate === undefined ? existing.plannedDate : editInput.plannedDate,
          sessionId: editInput.sessionId === undefined ? existing.sessionId : editInput.sessionId,
          sessionLabel: editInput.sessionLabel === undefined ? existing.sessionLabel : editInput.sessionLabel,
          estimatedMinutes: editInput.estimatedMinutes === undefined ? existing.estimatedMinutes : editInput.estimatedMinutes,
          status: editInput.status ?? existing.status,
        }, now, existing.reminderAt);
        const reminderChanged = normalized.reminderAt !== existing.reminderAt;
        existing.title = normalized.title;
        existing.description = normalized.description;
        existing.website = normalized.website;
        existing.originalUrl = normalized.originalUrl;
        existing.category = normalized.category;
        existing.priority = normalized.priority;
        existing.reminderAt = normalized.reminderAt;
        existing.plannedDate = normalized.plannedDate;
        existing.sessionId = normalized.sessionId;
        existing.sessionLabel = normalized.sessionLabel;
        existing.estimatedMinutes = normalized.estimatedMinutes;
        existing.status = normalized.status;
        if (normalized.status === 'completed') existing.completedAt = existing.completedAt ?? now.toISOString();
        if (reminderChanged) existing.remindedAt = null;
        existing.updatedAt = now.toISOString();
        await this.saveState(state, now);
        return this.endMutation(now, existing);
      }

      case 'DELETE_TASK': {
        this.findTask(state, message.id);
        state.tasks = state.tasks.filter((task) => task.id !== message.id);
        await this.saveState(state, now);
        return this.endMutation(now, undefined);
      }

      case 'COMPLETE_TASK': {
        const task = this.findTask(state, message.id);
        if (task.status !== 'completed') {
          task.status = 'completed';
          task.completedAt = now.toISOString();
          task.updatedAt = now.toISOString();
          await this.saveState(state, now);
        }
        return this.endMutation(now, task);
      }

      case 'REOPEN_TASK': {
        const task = this.findTask(state, message.id);
        if (task.status !== 'pending') {
          task.status = 'pending';
          task.completedAt = null;
          task.updatedAt = now.toISOString();
          await this.saveState(state, now);
        }
        return this.endMutation(now, task);
      }

      case 'POSTPONE_TASK': {
        const task = this.findTask(state, message.id);
        if (task.status !== 'pending') {
          throw new FocusGuardError('CONFLICT', 'Reopen this task before postponing it.');
        }
        task.reminderAt = validatePostponeTime(message.reminderAt, now);
        task.remindedAt = null;
        task.updatedAt = now.toISOString();
        await this.saveState(state, now);
        return this.endMutation(now, task);
      }

      case 'START_BREAK': {
        this.ensurePasswordConfigured(state);
        if (!state.meta.onboardingComplete) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Finish setup before starting a break.');
        }
        const durationMinutes = message.durationMinutes;
        if (
          !Number.isInteger(durationMinutes) ||
          !state.settings.breakPolicy.durations.includes(durationMinutes)
        ) {
          throw new FocusGuardError(
            'VALIDATION_ERROR',
            'Choose one of the break durations configured by the administrator.',
            'durationMinutes',
          );
        }
        if (getActiveBreak(state.breaks, now)) {
          throw new FocusGuardError('BREAK_ALREADY_ACTIVE', 'A break is already in progress.');
        }
        if (state.pomodoro.active) {
          throw new FocusGuardError(
            'CONFLICT',
            'A focus session is already in progress. End it before taking a separate break.',
          );
        }
        const allowance = getBreakAllowance(state.breaks, state.settings.breakPolicy, now);
        if (allowance.remaining <= 0) {
          throw new FocusGuardError(
            'BREAK_LIMIT_REACHED',
            allowance.limit === 0
              ? 'Breaks are disabled by the administrator.'
              : 'You have used all of today’s breaks. Restrictions stay in place until your next free window.',
          );
        }
        if (policy.blockedDomains.length === 0) {
          throw new FocusGuardError(
            'NO_ACTIVE_RESTRICTIONS',
            'No website restrictions are active right now, so there is nothing to pause.',
          );
        }
        const startedAt = now;
        const session: BreakSession = {
          id: this.uuid(),
          startedAt: startedAt.toISOString(),
          expiresAt: new Date(startedAt.getTime() + durationMinutes * 60_000).toISOString(),
          durationMinutes,
          status: 'active',
          endedAt: null,
          source: 'manual',
        };
        state.breaks.push(session);
        await this.saveState(state, now);
        return this.endMutation(now, session);
      }

      case 'END_BREAK_EARLY': {
        if (state.settings.strictMode) {
          throw new FocusGuardError(
            'STRICT_MODE',
            'Strict mode is on. Breaks end automatically when the timer finishes.',
          );
        }
        const active = getActiveBreak(state.breaks, now);
        if (!active) throw new FocusGuardError('NOT_FOUND', 'There is no active break to end.');
        const activePomodoro = state.pomodoro.active;
        if (activePomodoro && activePomodoro.phase === 'break') {
          // Ending an automatic Pomodoro break early must also finish the
          // Pomodoro session so it cannot remain stuck waiting for a break.
          const ended = endPomodoroSession(state.pomodoro, state.breaks, now, false);
          state.pomodoro = ended.pomodoro;
          state.breaks = ended.breaks;
          await this.saveState(state, now);
          const finished =
            ended.breaks.find((entry) => entry.id === active.id) ?? {
              ...active,
              status: 'ended-early' as const,
              endedAt: now.toISOString(),
            };
          const result = await this.endMutation(now, { ...finished });
          await this.notifyPomodoro('break-interrupted', ended.session);
          return result;
        }
        active.status = 'ended-early';
        active.endedAt = now.toISOString();
        await this.saveState(state, now);
        const finished = { ...active };
        return this.endMutation(now, finished);
      }

      case 'START_POMODORO': {
        // Starting a focus session is intentionally not an admin-protected
        // action; changing break policy, limits and other protected settings
        // still requires an unlocked administrator session.
        this.ensurePasswordConfigured(state);
        if (!state.meta.onboardingComplete) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Finish setup before starting a focus session.');
        }
        const preferences = validatePomodoroDurations(
          message.focusDurationMinutes,
          message.breakDurationMinutes,
        );
        if (state.pomodoro.active) {
          throw new FocusGuardError(
            'POMODORO_ALREADY_ACTIVE',
            'A focus session is already in progress. Pause, resume, or end it before starting another.',
          );
        }
        if (getActiveBreak(state.breaks, now)) {
          throw new FocusGuardError(
            'BREAK_ALREADY_ACTIVE',
            'A break is already in progress. Wait for it to end before starting a focus session.',
          );
        }
        const startedAt = now.toISOString();
        const focusMs = preferences.focusMinutes * 60_000;
        const session: PomodoroSession = {
          id: this.uuid(),
          startedAt,
          focusDurationMinutes: preferences.focusMinutes,
          breakDurationMinutes: preferences.breakMinutes,
          phase: 'focus',
          status: 'active',
          phaseStartedAt: startedAt,
          phaseEndsAt: new Date(now.getTime() + focusMs).toISOString(),
          phaseRemainingMs: focusMs,
          focusElapsedMs: 0,
          focusCompletedAt: null,
          breakStartedAt: null,
          breakEndsAt: null,
          breakElapsedMs: 0,
          breakSessionId: null,
          endedAt: null,
        };
        state.pomodoro = {
          active: session,
          history: state.pomodoro.history,
          preferences: {
            focusMinutes: preferences.focusMinutes,
            breakMinutes: preferences.breakMinutes,
          },
        };
        await this.saveState(state, now);
        const result = await this.endMutation(now, { ...session });
        await this.notifyPomodoro('focus-started', session);
        return result;
      }

      case 'PAUSE_POMODORO': {
        if (!state.pomodoro.active) {
          throw new FocusGuardError('POMODORO_NOT_ACTIVE', 'There is no focus session to pause.');
        }
        const paused = pausePomodoroSession(state.pomodoro.active, now);
        state.pomodoro = { ...state.pomodoro, active: paused };
        await this.saveState(state, now);
        return this.endMutation(now, { ...paused });
      }

      case 'RESUME_POMODORO': {
        if (!state.pomodoro.active) {
          throw new FocusGuardError('POMODORO_NOT_ACTIVE', 'There is no focus session to resume.');
        }
        const resumed = resumePomodoroSession(state.pomodoro.active, now);
        state.pomodoro = { ...state.pomodoro, active: resumed };
        await this.saveState(state, now);
        return this.endMutation(now, { ...resumed });
      }

      case 'END_POMODORO': {
        if (!state.pomodoro.active) {
          throw new FocusGuardError('POMODORO_NOT_ACTIVE', 'There is no focus session to end.');
        }
        const ended = endPomodoroSession(
          state.pomodoro,
          state.breaks,
          now,
          state.settings.strictMode,
        );
        state.pomodoro = ended.pomodoro;
        state.breaks = ended.breaks;
        await this.saveState(state, now);
        const result = await this.endMutation(now, { ...ended.session });
        await this.notifyPomodoro(
          ended.endedDuringBreak ? 'break-interrupted' : 'focus-interrupted',
          ended.session,
        );
        return result;
      }

      case 'UPDATE_BREAK_POLICY': {
        await this.requireUnlocked(now);
        const normalized = normalizeBreakPolicy(message.breakPolicy as BreakPolicy);
        state.settings.breakPolicy = normalized;
        await this.saveState(state, now);
        return this.endMutation(now, normalized);
      }

      case 'UPDATE_UNLOCK_DURATION': {
        await this.requireUnlocked(now);
        const seconds = message.seconds;
        if (
          !Number.isInteger(seconds) ||
          seconds < MIN_UNLOCK_DURATION_SECONDS ||
          seconds > MAX_UNLOCK_DURATION_SECONDS
        ) {
          throw new FocusGuardError(
            'VALIDATION_ERROR',
            `Unlock duration must be between ${MIN_UNLOCK_DURATION_SECONDS} and ${MAX_UNLOCK_DURATION_SECONDS} seconds.`,
            'seconds',
          );
        }
        state.settings.unlockDurationSeconds = seconds;
        await this.saveState(state, now);
        return this.endMutation(now, { seconds });
      }

      case 'SET_STRICT_MODE': {
        await this.requireUnlocked(now);
        state.settings.strictMode = Boolean(message.strictMode);
        await this.saveState(state, now);
        return this.endMutation(now, { strictMode: state.settings.strictMode });
      }

      case 'SET_FREE_TIME_POLICY': {
        await this.requireUnlocked(now);
        const value = message.policy;
        const valid: FreeTimePolicy[] = ['relaxed', 'strict'];
        if (!valid.includes(value)) {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid free-time policy.', 'policy');
        }
        state.settings.freeTimePolicy = value;
        await this.saveState(state, now);
        return this.endMutation(now, { policy: value });
      }

      case 'RESET_PROTECTED_SETTINGS': {
        await this.requireUnlocked(now);
        const removedDomains = [...new Set(state.websites.map((website) => website.domain))];
        state.websites = [];
        state.schedules = [];
        state.holidays = [];
        const defaults = createDefaultSettings(this.timeZone());
        state.settings.unlockDurationSeconds = DEFAULT_UNLOCK_DURATION_SECONDS;
        state.settings.strictMode = defaults.strictMode;
        state.settings.freeTimePolicy = defaults.freeTimePolicy;
        state.settings.breakPolicy = {
          ...DEFAULT_BREAK_POLICY,
          durations: [...DEFAULT_BREAK_POLICY.durations],
        };
        state.meta.notifiedWindowKeys = [];
        await this.saveState(state, now);
        if (removedDomains.length > 0) {
          await this.gateway.removePermissions(removedDomains.map(hostPermissionPatternForDomain));
        }
        return this.endMutation(now, undefined);
      }

      case 'SET_THEME': {
        const theme: ThemePreference = message.theme;
        if (theme !== 'dark' && theme !== 'light') {
          throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid theme.', 'theme');
        }
        state.meta.theme = theme;
        await this.saveState(state, now);
        return this.endMutation(now, { theme });
      }

      case 'GET_ANALYTICS': {
        const report: AnalyticsReport = buildAnalyticsReport({
          range: message.range,
          now,
          attempts: state.attempts,
          breaks: state.breaks,
          tasks: state.tasks,
          holidays: state.holidays,
          schedules: state.schedules,
        });
        return endRead(report);
      }

      case 'OPEN_BLOCKED_PAGE': {
        const context = await this.openBlockedPage(message.url, state, policy, now);
        return this.endMutation(now, context);
      }

      case 'HOST_PERMISSIONS_CHANGED': {
        return endRead(undefined);
      }

      default: {
        const exhaustive: never = message;
        throw new FocusGuardError('VALIDATION_ERROR', `Unsupported request: ${String(exhaustive)}`);
      }
    }
  }

  private async endMutation<T>(now: Date, result: T): Promise<T> {
    await this.reconcileUnlocked(now, { notify: true, enforceTabs: true });
    await this.gateway.broadcast();
    return result;
  }

  private async notifyPomodoro(kind: PomodoroNotificationKind, session: PomodoroSession): Promise<void> {
    try {
      await this.gateway.createNotification(
        POMODORO_NOTIFICATION_IDS[kind],
        buildPomodoroNotification(kind, session),
      );
    } catch (error) {
      console.warn('Focusory could not display a Pomodoro notification.', error);
    }
  }

  private async saveState(state: PersistedState, now: Date): Promise<void> {
    state.meta.updatedAt = now.toISOString();
    await this.repository.save(state);
  }

  private ensurePasswordConfigured(state: PersistedState): void {
    if (!state.settings.passwordHash) {
      throw new FocusGuardError('PASSWORD_NOT_SET', 'Finish administrator setup first.');
    }
  }

  private async addWebsite(
    state: PersistedState,
    input: WebsiteInput,
    now: Date,
  ): Promise<WebsiteRule> {
    if (!WEBSITE_CATEGORIES.includes(input.category)) {
      throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid website category.', 'category');
    }
    const domain = normalizeDomainInput(typeof input.domain === 'string' ? input.domain : '');
    if (state.websites.some((website) => website.domain === domain)) {
      throw new FocusGuardError('CONFLICT', 'That website is already in your blocklist.', 'domain');
    }
    if (state.websites.length >= MAX_WEBSITE_RULES) {
      throw new FocusGuardError(
        'VALIDATION_ERROR',
        `Focusory supports up to ${MAX_WEBSITE_RULES} website rules.`,
        'domain',
      );
    }
    const granted = await this.gateway.containsPermissions([hostPermissionPatternForDomain(domain)]);
    if (!granted) {
      throw new FocusGuardError(
        'HOST_PERMISSION_REQUIRED',
        'Allow Focusory to access this website in the browser prompt before adding it.',
        'domain',
      );
    }
    const rule: WebsiteRule = {
      id: this.uuid(),
      domain,
      category: input.category,
      createdAt: now.toISOString(),
      enabled: true,
    };
    state.websites.push(rule);
    return rule;
  }

  private findWebsite(state: PersistedState, id: string): WebsiteRule {
    const website = state.websites.find((entry) => entry.id === id);
    if (!website) throw new FocusGuardError('NOT_FOUND', 'That website rule no longer exists.');
    return website;
  }

  private findSchedule(state: PersistedState, id: string): Schedule {
    const schedule = state.schedules.find((entry) => entry.id === id);
    if (!schedule) throw new FocusGuardError('NOT_FOUND', 'That session no longer exists.');
    return schedule;
  }

  private findTask(state: PersistedState, id: string): DistractionTask {
    const task = state.tasks.find((entry) => entry.id === id);
    if (!task) throw new FocusGuardError('NOT_FOUND', 'That task no longer exists.');
    return task;
  }

  // ───────────────────────────── Auth ─────────────────────────────

  private async readAuth(): Promise<AuthRecord> {
    try {
      const raw = await this.gateway.getSession(AUTH_SESSION_KEY);
      if (isAuthRecord(raw)) {
        this.memoryAuth = raw;
        return raw;
      }
    } catch {
      // Fall through to memory (used when storage.session is unavailable).
    }
    return this.memoryAuth ?? { unlockedUntil: null };
  }

  private async writeAuth(record: AuthRecord): Promise<void> {
    this.memoryAuth = record;
    try {
      await this.gateway.setSession(AUTH_SESSION_KEY, record);
    } catch {
      // Memory fallback keeps auth working for this service-worker lifetime.
    }
  }

  private toAuthSnapshot(record: AuthRecord, nowMs: number): AuthSnapshot {
    const unlocked = record.unlockedUntil !== null && record.unlockedUntil > nowMs;
    return {
      unlocked,
      unlockedUntil: unlocked ? record.unlockedUntil : null,
    };
  }

  private async requireUnlocked(now: Date): Promise<void> {
    const auth = await this.readAuth();
    if (auth.unlockedUntil === null || auth.unlockedUntil <= now.getTime()) {
      throw new FocusGuardError(
        'AUTH_REQUIRED',
        'Administrator settings are locked. Enter the administrator password to continue.',
      );
    }
  }

  // ───────────────────────────── Reconciliation ─────────────────────────────

  private async reconcileUnlocked(now: Date, options: ReconcileOptions): Promise<ReconcileResult> {
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const loaded = await this.repository.load(now, this.timeZone());
    const state = loaded.state;
    let stateChanged = loaded.created || loaded.recovered;
    let authChanged = false;

    if (state.settings.timezone !== this.timeZone()) {
      state.settings.timezone = this.timeZone();
      stateChanged = true;
    }

    const settled = settleExpiredBreaks(state.breaks, now);
    if (settled.changed) {
      state.breaks = settled.breaks;
      stateChanged = true;
    }

    const pendingNotifications: PendingNotification[] = [];
    const settledPomodoro = settlePomodoro(state.pomodoro, state.breaks, now);
    if (settledPomodoro.changed) {
      state.pomodoro = settledPomodoro.pomodoro;
      state.breaks = settledPomodoro.breaks;
      stateChanged = true;
    }
    if (options.notify) {
      for (const event of settledPomodoro.events) {
        pendingNotifications.push({
          id: POMODORO_NOTIFICATION_IDS[event.type],
          options: buildPomodoroNotification(event.type, event.session),
        });
      }
    }

    let auth = await this.readAuth();
    if (auth.unlockedUntil !== null && auth.unlockedUntil <= nowMs) {
      auth = { unlockedUntil: null };
      await this.writeAuth(auth);
      authChanged = true;
    }

    const policy = evaluatePolicy({
      now,
      websites: state.websites,
      schedules: state.schedules,
      sessionTypes: state.sessionTypes,
      holidays: state.holidays,
      breaks: state.breaks,
      settings: state.settings,
      activePomodoro: state.pomodoro.active,
    });

    if (options.notify) {
      // Job-search window-start notifications. Each occurrence is announced once.
      if (!policy.isHoliday) {
        for (const schedule of policy.activeSchedules) {
          if (schedule.type !== 'job-search') continue;
          const occurrence = getActiveOccurrence(schedule, now);
          if (!occurrence) continue;
          const key = windowNotificationKey(schedule, occurrence.startDateKey);
          if (state.meta.notifiedWindowKeys.includes(key)) continue;
          state.meta.notifiedWindowKeys = [
            ...state.meta.notifiedWindowKeys,
            key,
          ].slice(-MAX_NOTIFIED_WINDOW_KEYS);
          stateChanged = true;
          const optionsForWindow = buildWindowNotification(schedule, state.tasks);
          if (optionsForWindow) {
            pendingNotifications.push({
              id: windowNotificationId(schedule),
              options: optionsForWindow,
            });
          }
        }
      }

      // Due task reminders. remindedAt prevents duplicate notifications.
      const dueTasks = getDueReminderTasks(state.tasks, now);
      if (dueTasks.length > 0) {
        const dueIds = new Set(dueTasks.map((task) => task.id));
        state.tasks = state.tasks.map((task) =>
          dueIds.has(task.id) ? { ...task, remindedAt: nowIso, updatedAt: nowIso } : task,
        );
        stateChanged = true;
        const reminderOptions = buildReminderNotification(state.tasks);
        if (reminderOptions) {
          pendingNotifications.push({ id: TASK_REMINDER_NOTIFICATION_ID, options: reminderOptions });
        }
      }
    }

    if (stateChanged) {
      state.meta.updatedAt = nowIso;
      await this.repository.save(state);
    }

    let ruleSync: RuleSyncResult | null = null;
    try {
      ruleSync = await syncDynamicRules(this.gateway, policy.blockedDomains);
    } catch (error) {
      console.warn('Focusory could not synchronize blocking rules. It will retry on the next tick.', error);
    }

    if (options.enforceTabs && policy.blockedDomains.length > 0) {
      const enforced = new Set(
        ruleSync
          ? ruleSync.enforcedDomains
          : policy.blockedDomains.map((entry) => entry.domain),
      );
      await enforceOpenTabs(
        this.gateway,
        policy.blockedDomains.filter((entry) => enforced.has(entry.domain)),
      );
    }

    await this.ensureAlarmsUnlocked(now, state, policy, auth);
    await this.updateBadge(now, state, policy, ruleSync);

    for (const pending of pendingNotifications) {
      try {
        await this.gateway.createNotification(pending.id, pending.options);
      } catch (error) {
        console.warn('Focusory could not display a notification.', error);
      }
    }

    return {
      state,
      policy,
      auth,
      stateChanged,
      authChanged,
      ruleSync,
    };
  }

  private async ensureAlarmsUnlocked(
    now: Date,
    state: PersistedState,
    policy: PolicyResult,
    auth: AuthRecord,
  ): Promise<void> {
    const nowMs = now.getTime();
    try {
      if (!(await this.gateway.getAlarm(ALARM_TICK))) {
        await this.gateway.createAlarm(ALARM_TICK, {
          delayInMinutes: 1,
          periodInMinutes: 1,
        });
      }

      const plan = buildAlarmPlan(
        now,
        state.schedules,
        state.tasks,
        policy.activeBreak,
        state.pomodoro.active,
      );
      const transitionAt = Math.max(plan.nextTransitionAt.getTime(), nowMs + 500);
      const existingTransition = await this.gateway.getAlarm(ALARM_TRANSITION);
      if (!existingTransition || Math.abs(existingTransition.scheduledTime - transitionAt) > 1000) {
        await this.gateway.createAlarm(ALARM_TRANSITION, { when: transitionAt });
      }

      const reminderAt = plan.nextReminderAt ? Math.max(plan.nextReminderAt.getTime(), nowMs + 250) : null;
      const existingReminder = await this.gateway.getAlarm(ALARM_REMINDER);
      if (reminderAt === null) {
        if (existingReminder) await this.gateway.clearAlarm(ALARM_REMINDER);
      } else if (!existingReminder || Math.abs(existingReminder.scheduledTime - reminderAt) > 1000) {
        await this.gateway.createAlarm(ALARM_REMINDER, { when: reminderAt });
      }

      const existingAuthLock = await this.gateway.getAlarm(ALARM_AUTH_LOCK);
      if (auth.unlockedUntil !== null && auth.unlockedUntil > nowMs) {
        if (
          !existingAuthLock ||
          Math.abs(existingAuthLock.scheduledTime - auth.unlockedUntil) > 500
        ) {
          await this.gateway.createAlarm(ALARM_AUTH_LOCK, { when: auth.unlockedUntil });
        }
      } else if (existingAuthLock) {
        await this.gateway.clearAlarm(ALARM_AUTH_LOCK);
      }
    } catch (error) {
      console.warn('Focusory could not schedule background alarms.', error);
    }
  }

  private async updateBadge(
    now: Date,
    state: PersistedState,
    policy: PolicyResult,
    ruleSync: RuleSyncResult | null,
  ): Promise<void> {
    const configured = Boolean(state.settings.passwordHash) && state.meta.onboardingComplete;
    if (!configured) {
      await this.gateway.setBadge('', '#059669', 'Focusory — Finish setup');
      return;
    }
    if (policy.isHoliday) {
      await this.gateway.setBadge('', '#0ea5e9', 'Focusory — Holiday: schedules suspended');
      return;
    }
    if (policy.mode === 'break' && policy.activeBreak) {
      await this.gateway.setBadge('BRK', '#d97706', 'Focusory — Break in progress');
      return;
    }
    if (policy.mode === 'focus' && policy.activePomodoro) {
      const remainingMinutes = Math.max(
        0,
        Math.ceil(getPomodoroRemainingMs(policy.activePomodoro, now.getTime()) / 60_000),
      );
      await this.gateway.setBadge(
        remainingMinutes > 0 ? String(Math.min(999, remainingMinutes)) : 'FOC',
        '#059669',
        `Focusory — Pomodoro focus · ${remainingMinutes} min until break`,
      );
      return;
    }
    if (policy.mode === 'free') {
      await this.gateway.setBadge(
        '',
        '#059669',
        policy.reason === 'free-strict'
          ? 'Focusory — Free time · strict restrictions active'
          : 'Focusory — Free time',
      );
      return;
    }
    const count = ruleSync
      ? ruleSync.enforcedDomains.length
      : new Set(policy.blockedDomains.map((entry) => entry.domain)).size;
    if (policy.mode === 'learning' || policy.mode === 'focus') {
      const modeName = policy.modeLabel ?? 'Focus Mode';
      await this.gateway.setBadge(
        count > 0 ? String(count) : 'ON',
        '#059669',
        `Focusory — ${modeName} · ${count} ${count === 1 ? 'site' : 'sites'} restricted`,
      );
      return;
    }
    if (policy.mode === 'custom') {
      await this.gateway.setBadge(count > 0 ? String(count) : 'ON', '#7c3aed', `Focusory — ${policy.modeLabel ?? 'Session'} · ${count} ${count === 1 ? 'site' : 'sites'} restricted`);
      return;
    }
    await this.gateway.setBadge(
      count > 0 ? String(count) : 'JOB',
      '#2563eb',
      `Focusory — ${policy.modeLabel ?? 'Job Search'} · ${count} ${count === 1 ? 'site' : 'sites'} restricted`,
    );
  }

  private async buildSnapshot(
    state: PersistedState,
    policy: PolicyResult,
    now: Date,
    auth: AuthRecord,
  ): Promise<AppSnapshot> {
    const domains = [...new Set(state.websites.map((website) => website.domain))].sort((a, b) =>
      a.localeCompare(b),
    );
    const permissionEntries = await Promise.all(
      domains.map(async (domain) => {
        const granted = await this.gateway.containsPermissions([
          hostPermissionPatternForDomain(domain),
        ]);
        return [domain, granted] as const;
      }),
    );
    const hostPermissions: Record<string, boolean> = {};
    for (const [domain, granted] of permissionEntries) hostPermissions[domain] = granted;

    const unprotectedDomains = [
      ...new Set(
        policy.blockedDomains
          .filter((entry) => !hostPermissions[entry.domain])
          .map((entry) => entry.domain),
      ),
    ];

    const hasPassword = Boolean(state.settings.passwordHash);
    return {
      hasPassword,
      onboardingComplete: state.meta.onboardingComplete && hasPassword,
      settings: clonePublicSettings(state.settings),
      websites: state.websites.map((website) => ({ ...website })),
      schedules: state.schedules.map((schedule) => ({
        ...schedule,
        daysOfWeek: [...schedule.daysOfWeek],
      })),
      sessionTypes: state.sessionTypes.map((mode) => ({ ...mode, allowedCategories: [...mode.allowedCategories], allowedWebsiteIds: [...mode.allowedWebsiteIds] })),
      tasks: state.tasks.map((task) => ({ ...task })),
      breaks: state.breaks.map((session) => ({ ...session })),
      holidays: state.holidays.map((holiday) => ({ ...holiday })),
      pomodoro: {
        active: state.pomodoro.active ? { ...state.pomodoro.active } : null,
        history: state.pomodoro.history.map((session) => ({ ...session })),
        preferences: { ...state.pomodoro.preferences },
      },
      policy,
      auth: this.toAuthSnapshot(auth, now.getTime()),
      hostPermissions,
      unprotectedDomains,
      theme: state.meta.theme,
      now: now.getTime(),
      storageRecoveredAt: state.meta.storageRecoveredAt,
    };
  }

  private async openBlockedPage(
    rawAttemptedUrl: string | null,
    state: PersistedState,
    policy: PolicyResult,
    now: Date,
  ): Promise<BlockedContext> {
    const nowMs = now.getTime();
    const hasPassword = Boolean(state.settings.passwordHash);
    const baseContext = {
      mode: policy.mode,
      modeLabel: policy.modeLabel,
      reason: policy.reason,
      isHoliday: policy.isHoliday,
      scheduleName: policy.activeSchedule?.name ?? null,
      activeBreak: policy.activeBreak,
      theme: state.meta.theme,
      hasPassword,
    };

    const attemptedUrl = typeof rawAttemptedUrl === 'string' ? rawAttemptedUrl : null;
    const hostname = attemptedUrl ? hostnameFromUrl(attemptedUrl) : null;
    if (!attemptedUrl || !hostname) {
      return {
        ...baseContext,
        blocked: false,
        domain: null,
        websiteName: '',
        category: null,
        attemptId: null,
      };
    }

    const match = findBlockedDomainForHostname(hostname, policy);
    if (!match) {
      return {
        ...baseContext,
        blocked: false,
        domain: hostname,
        websiteName: siteLabelForDomain(hostname),
        category: null,
        attemptId: null,
      };
    }

    const dedupeKey = `${match.domain}|${attemptedUrl}`;
    const recent = this.recentAttempts.get(dedupeKey);
    let attemptId: string;
    if (recent && nowMs - recent.at < RECENT_ATTEMPT_DEDUPE_MS) {
      attemptId = recent.id;
    } else {
      attemptId = this.uuid();
      state.attempts.push({
        id: attemptId,
        domain: match.domain,
        url: attemptedUrl,
        timestamp: now.toISOString(),
        category: match.category,
      });
      if (state.attempts.length > MAX_BLOCKED_ATTEMPTS) {
        state.attempts = state.attempts.slice(state.attempts.length - MAX_BLOCKED_ATTEMPTS);
      }
      this.recentAttempts.set(dedupeKey, { id: attemptId, at: nowMs });
      if (this.recentAttempts.size > 200) {
        for (const [key, value] of this.recentAttempts) {
          if (nowMs - value.at > RECENT_ATTEMPT_DEDUPE_MS) this.recentAttempts.delete(key);
        }
      }
      await this.saveState(state, now);
    }

    return {
      ...baseContext,
      blocked: true,
      domain: match.domain,
      websiteName: siteLabelForDomain(match.domain),
      category: match.category,
      attemptId,
    };
  }
}

