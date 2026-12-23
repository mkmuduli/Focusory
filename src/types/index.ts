export const SCHEMA_VERSION = 5;

export type WebsiteCategory = 'entertainment' | 'social-media' | 'job-search' | 'other';

export type TaskCategory =
  | 'job-search'
  | 'email'
  | 'learning'
  | 'personal'
  | 'entertainment'
  | 'other';

export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'pending' | 'in-progress' | 'completed' | 'skipped' | 'postponed';
export type ScheduleType = string;
export type BreakStatus = 'active' | 'completed' | 'ended-early';
export type BreakSource = 'manual' | 'pomodoro';
export type FreeTimePolicy = 'relaxed' | 'strict';
export type ThemePreference = 'dark' | 'light';
export type FocusMode = 'learning' | 'job-search' | 'custom' | 'focus' | 'break' | 'free';
export type PomodoroPhase = 'focus' | 'break';
export type PomodoroStatus = 'active' | 'paused' | 'completed' | 'interrupted';

export interface WebsiteRule {
  id: string;
  domain: string;
  category: WebsiteCategory;
  createdAt: string;
  enabled: boolean;
}

export interface Schedule {
  id: string;
  name: string;
  type: ScheduleType;
  /** Local weekdays on which the session starts. 0 = Sunday … 6 = Saturday. */
  daysOfWeek: number[];
  /** Local wall-clock time in HH:mm. */
  startTime: string;
  /** Local wall-clock time in HH:mm. May be earlier than startTime for overnight sessions. */
  endTime: string;
  enabled: boolean;
  createdAt: string;
  /** Allowed categories and individual sites for custom modes. */
  allowedCategories?: WebsiteCategory[];
  allowedWebsiteIds?: string[];
}

export interface SessionTypeDefinition {
  id: string;
  name: string;
  allowedCategories: WebsiteCategory[];
  allowedWebsiteIds: string[];
  createdAt: string;
  builtIn: 'focus' | 'job-search' | null;
}

export interface DistractionTask {
  id: string;
  title: string;
  description: string;
  website: string | null;
  originalUrl: string | null;
  category: TaskCategory;
  priority: TaskPriority;
  reminderAt: string | null;
  status: TaskStatus;
  createdAt: string;
  completedAt: string | null;
  /** Set after a reminder notification has been delivered for the current reminderAt. */
  remindedAt: string | null;
  updatedAt: string;
  plannedDate: string | null;
  sessionId: string | null;
  sessionLabel: string | null;
  estimatedMinutes: number | null;
}

export interface BreakSession {
  id: string;
  startedAt: string;
  expiresAt: string;
  durationMinutes: number;
  status: BreakStatus;
  /** Actual end for completed / ended-early breaks. */
  endedAt: string | null;
  /** Manual breaks count toward the daily limit; Pomodoro breaks belong to a focus session. */
  source?: BreakSource;
}

export interface PomodoroPreferences {
  focusMinutes: number;
  breakMinutes: number;
}

/**
 * A Pomodoro session owns a focus countdown followed by an automatic break.
 * All timing is expressed with absolute timestamps so a suspended service
 * worker, closed popup, sleep, or browser restart can reconcile from storage.
 */
export interface PomodoroSession {
  id: string;
  /** When the original focus timer was started. */
  startedAt: string;
  focusDurationMinutes: number;
  breakDurationMinutes: number;
  phase: PomodoroPhase;
  /** `active` / `paused` while current; `completed` / `interrupted` in history. */
  status: PomodoroStatus;
  /** Start of the current running segment (used to measure elapsed focus time). */
  phaseStartedAt: string;
  /** Absolute end of the current running segment, or null while paused. */
  phaseEndsAt: string | null;
  /** Remaining time captured when the focus timer is paused. */
  phaseRemainingMs: number;
  /** Focus time actually elapsed, excluding paused time. */
  focusElapsedMs: number;
  focusCompletedAt: string | null;
  breakStartedAt: string | null;
  /** Planned end of the automatic break. */
  breakEndsAt: string | null;
  /** Actual elapsed break time. */
  breakElapsedMs: number;
  /** Links the automatic break in `breaks` so existing break policy and analytics apply. */
  breakSessionId: string | null;
  endedAt: string | null;
}

export interface PomodoroState {
  active: PomodoroSession | null;
  /** Finalized sessions in chronological order (oldest first). */
  history: PomodoroSession[];
  /** The durations chosen for the most recently started (or restored) session. */
  preferences: PomodoroPreferences;
}

export interface Holiday {
  id: string;
  /** Local calendar date in YYYY-MM-DD. */
  date: string;
  reason: string;
  createdAt: string;
}

export interface BlockedAttempt {
  id: string;
  /** The configured rule domain that matched the attempt. */
  domain: string;
  url: string;
  timestamp: string;
  category: WebsiteCategory;
}

export interface BreakPolicy {
  durations: number[];
  dailyLimit: number;
}

export interface AdministratorSettings {
  passwordHash: string | null;
  passwordSalt: string | null;
  passwordAlgorithm: string | null;
  passwordIterations: number;
  unlockDurationSeconds: number;
  strictMode: boolean;
  freeTimePolicy: FreeTimePolicy;
  breakPolicy: BreakPolicy;
  timezone: string;
}

export interface MetaState {
  onboardingComplete: boolean;
  theme: ThemePreference;
  createdAt: string;
  updatedAt: string;
  notifiedWindowKeys: string[];
  storageRecoveredAt: string | null;
}

export interface PersistedState {
  schemaVersion: number;
  settings: AdministratorSettings;
  websites: WebsiteRule[];
  schedules: Schedule[];
  sessionTypes: SessionTypeDefinition[];
  tasks: DistractionTask[];
  breaks: BreakSession[];
  holidays: Holiday[];
  attempts: BlockedAttempt[];
  pomodoro: PomodoroState;
  meta: MetaState;
}

export interface PolicyBlockedDomain {
  websiteId: string;
  domain: string;
  category: WebsiteCategory;
}

export type PolicyReason =
  | 'holiday'
  | 'break'
  | 'pomodoro-focus'
  | 'focus-schedule'
  | 'learning-schedule'
  | 'job-search-schedule'
  | 'custom-schedule'
  | 'free-relaxed'
  | 'free-strict';

export interface PolicyResult {
  mode: FocusMode;
  modeLabel?: string;
  reason: PolicyReason;
  isHoliday: boolean;
  holiday: Holiday | null;
  activeSchedule: Schedule | null;
  activeSchedules: Schedule[];
  activeBreak: BreakSession | null;
  /** The active or paused Pomodoro session, regardless of whether a holiday outranks it. */
  activePomodoro: PomodoroSession | null;
  /** Domains that the central policy says must be blocked right now. */
  blockedDomains: PolicyBlockedDomain[];
  /** Categories that are explicitly accessible during the active job-search window. */
  allowedCategories: WebsiteCategory[];
}

export interface PublicSettings {
  unlockDurationSeconds: number;
  strictMode: boolean;
  freeTimePolicy: FreeTimePolicy;
  breakPolicy: BreakPolicy;
  timezone: string;
}

export interface AuthSnapshot {
  unlocked: boolean;
  unlockedUntil: number | null;
}

export interface AppSnapshot {
  hasPassword: boolean;
  onboardingComplete: boolean;
  settings: PublicSettings;
  websites: WebsiteRule[];
  schedules: Schedule[];
  sessionTypes: SessionTypeDefinition[];
  tasks: DistractionTask[];
  breaks: BreakSession[];
  holidays: Holiday[];
  pomodoro: PomodoroState;
  policy: PolicyResult;
  auth: AuthSnapshot;
  hostPermissions: Record<string, boolean>;
  /** Blocked domains for which the browser host permission is missing. */
  unprotectedDomains: string[];
  theme: ThemePreference;
  now: number;
  storageRecoveredAt: string | null;
}

export interface AnalyticsRange {
  from: string;
  to: string;
}

export interface DailyAnalyticsPoint {
  date: string;
  label: string;
  blockedAttempts: number;
  learningMinutes: number;
  breakMinutes: number;
  tasksCompleted: number;
  tasksCaptured: number;
}

export interface WebsiteAnalyticsRow {
  domain: string;
  label: string;
  category: WebsiteCategory;
  attempts: number;
}

export interface CategoryAnalyticsRow {
  category: WebsiteCategory;
  attempts: number;
}

export interface WeeklyAttemptsPoint {
  weekStart: string;
  label: string;
  attempts: number;
}

export interface WeeklyProductivityPoint {
  weekStart: string;
  label: string;
  learningMinutes: number;
  breakMinutes: number;
  completedTasks: number;
}

export interface AnalyticsTotals {
  blockedAttempts: number;
  learningMinutes: number;
  breakMinutes: number;
  focusSessions: number;
  completedTasks: number;
  pendingTasks: number;
  tasksCaptured: number;
  holidayCount: number;
}

export interface AnalyticsReport {
  range: AnalyticsRange;
  totals: AnalyticsTotals;
  daily: DailyAnalyticsPoint[];
  byWebsite: WebsiteAnalyticsRow[];
  byCategory: CategoryAnalyticsRow[];
  weeklyAttempts: WeeklyAttemptsPoint[];
  weeklyProductivity: WeeklyProductivityPoint[];
}

export interface BlockedContext {
  blocked: boolean;
  domain: string | null;
  websiteName: string;
  category: WebsiteCategory | null;
  mode: FocusMode;
  modeLabel?: string;
  reason: PolicyReason;
  isHoliday: boolean;
  scheduleName: string | null;
  activeBreak: BreakSession | null;
  attemptId: string | null;
  theme: ThemePreference;
  hasPassword: boolean;
}

export interface ScheduleInput {
  name: string;
  type: ScheduleType;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  enabled: boolean;
  allowedCategories?: WebsiteCategory[];
  allowedWebsiteIds?: string[];
}

export interface SessionTypeInput {
  name: string;
  allowedCategories: WebsiteCategory[];
  allowedWebsiteIds: string[];
}

export interface TaskInput {
  title: string;
  description?: string;
  website?: string | null;
  originalUrl?: string | null;
  category: TaskCategory;
  priority?: TaskPriority;
  reminderAt?: string | null;
  plannedDate?: string | null;
  sessionId?: string | null;
  sessionLabel?: string | null;
  estimatedMinutes?: number | null;
  status?: TaskStatus;
}

export interface WebsiteInput {
  domain: string;
  category: WebsiteCategory;
}

export interface BreakAllowance {
  used: number;
  limit: number;
  remaining: number;
  activeBreak: BreakSession | null;
}

export interface ActiveBreakStatus {
  breakSession: BreakSession;
  remainingMs: number;
  totalMs: number;
  progress: number;
}

export interface NextWindow {
  schedule: Schedule;
  start: Date;
  end: Date;
}

export interface PomodoroTodayStats {
  totalSessions: number;
  completed: number;
  interrupted: number;
  focusMs: number;
  breakMs: number;
}
