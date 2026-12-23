import type {
  AnalyticsRange,
  AnalyticsReport,
  AppSnapshot,
  AuthSnapshot,
  BlockedContext,
  BreakPolicy,
  BreakSession,
  SessionTypeDefinition,
  SessionTypeInput,
  DistractionTask,
  FreeTimePolicy,
  Holiday,
  PomodoroSession,
  Schedule,
  ScheduleInput,
  TaskInput,
  ThemePreference,
  WebsiteCategory,
  WebsiteInput,
  WebsiteRule,
} from './index';

export interface RequestPayloads {
  GET_STATE: undefined;
  SETUP_PASSWORD: { password: string; confirmPassword: string };
  COMPLETE_ONBOARDING: undefined;
  UNLOCK: { password: string };
  LOCK: undefined;
  CHANGE_PASSWORD: { currentPassword: string; newPassword: string; confirmPassword: string };
  ADD_WEBSITE: WebsiteInput;
  ADD_WEBSITES: { items: WebsiteInput[] };
  UPDATE_WEBSITE_CATEGORY: { id: string; category: WebsiteCategory };
  SET_WEBSITE_ENABLED: { id: string; enabled: boolean };
  REMOVE_WEBSITE: { id: string };
  CREATE_SCHEDULE: { input: ScheduleInput };
  SAVE_SESSION_TYPE: { id?: string; input: SessionTypeInput };
  DELETE_SESSION_TYPE: { id: string };
  UPDATE_SCHEDULE: { id: string; input: ScheduleInput };
  DELETE_SCHEDULE: { id: string };
  SET_SCHEDULE_ENABLED: { id: string; enabled: boolean };
  CREATE_HOLIDAY: { date: string; reason: string };
  CANCEL_HOLIDAY: { id: string };
  CREATE_TASK: { input: TaskInput };
  UPDATE_TASK: { id: string; input: TaskInput };
  DELETE_TASK: { id: string };
  COMPLETE_TASK: { id: string };
  REOPEN_TASK: { id: string };
  POSTPONE_TASK: { id: string; reminderAt: string };
  START_BREAK: { durationMinutes: number };
  END_BREAK_EARLY: undefined;
  START_POMODORO: { focusDurationMinutes: number; breakDurationMinutes: number };
  PAUSE_POMODORO: undefined;
  RESUME_POMODORO: undefined;
  END_POMODORO: undefined;
  UPDATE_BREAK_POLICY: { breakPolicy: BreakPolicy };
  UPDATE_UNLOCK_DURATION: { seconds: number };
  SET_STRICT_MODE: { strictMode: boolean };
  SET_FREE_TIME_POLICY: { policy: FreeTimePolicy };
  RESET_PROTECTED_SETTINGS: undefined;
  SET_THEME: { theme: ThemePreference };
  GET_ANALYTICS: { range: AnalyticsRange };
  OPEN_BLOCKED_PAGE: { url: string | null };
  HOST_PERMISSIONS_CHANGED: undefined;
}

export interface ResponseData {
  GET_STATE: AppSnapshot;
  SETUP_PASSWORD: AuthSnapshot;
  COMPLETE_ONBOARDING: undefined;
  UNLOCK: AuthSnapshot;
  LOCK: undefined;
  CHANGE_PASSWORD: undefined;
  ADD_WEBSITE: WebsiteRule;
  ADD_WEBSITES: WebsiteRule[];
  UPDATE_WEBSITE_CATEGORY: WebsiteRule;
  SET_WEBSITE_ENABLED: WebsiteRule;
  REMOVE_WEBSITE: { id: string; domain: string };
  CREATE_SCHEDULE: Schedule;
  SAVE_SESSION_TYPE: SessionTypeDefinition;
  DELETE_SESSION_TYPE: undefined;
  UPDATE_SCHEDULE: Schedule;
  DELETE_SCHEDULE: undefined;
  SET_SCHEDULE_ENABLED: Schedule;
  CREATE_HOLIDAY: Holiday;
  CANCEL_HOLIDAY: undefined;
  CREATE_TASK: DistractionTask;
  UPDATE_TASK: DistractionTask;
  DELETE_TASK: undefined;
  COMPLETE_TASK: DistractionTask;
  REOPEN_TASK: DistractionTask;
  POSTPONE_TASK: DistractionTask;
  START_BREAK: BreakSession;
  END_BREAK_EARLY: BreakSession;
  START_POMODORO: PomodoroSession;
  PAUSE_POMODORO: PomodoroSession;
  RESUME_POMODORO: PomodoroSession;
  END_POMODORO: PomodoroSession;
  UPDATE_BREAK_POLICY: BreakPolicy;
  UPDATE_UNLOCK_DURATION: { seconds: number };
  SET_STRICT_MODE: { strictMode: boolean };
  SET_FREE_TIME_POLICY: { policy: FreeTimePolicy };
  RESET_PROTECTED_SETTINGS: undefined;
  SET_THEME: { theme: ThemePreference };
  GET_ANALYTICS: AnalyticsReport;
  OPEN_BLOCKED_PAGE: BlockedContext;
  HOST_PERMISSIONS_CHANGED: undefined;
}

export type RequestType = keyof RequestPayloads;

export type RequestMessage = {
  [K in RequestType]: RequestPayloads[K] extends undefined
    ? { type: K }
    : { type: K } & RequestPayloads[K];
}[RequestType];

export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_PASSWORD'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'HOST_PERMISSION_REQUIRED'
  | 'PASSWORD_ALREADY_SET'
  | 'PASSWORD_NOT_SET'
  | 'STRICT_MODE'
  | 'BREAK_LIMIT_REACHED'
  | 'BREAK_ALREADY_ACTIVE'
  | 'NO_ACTIVE_RESTRICTIONS'
  | 'POMODORO_ALREADY_ACTIVE'
  | 'POMODORO_NOT_ACTIVE'
  | 'STORAGE_ERROR'
  | 'INTERNAL_ERROR';

export interface SerializedError {
  code: ErrorCode;
  message: string;
  field?: string;
}

export type ResponseEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: SerializedError };

export const REQUEST_TYPES: readonly RequestType[] = [
  'GET_STATE',
  'SETUP_PASSWORD',
  'COMPLETE_ONBOARDING',
  'UNLOCK',
  'LOCK',
  'CHANGE_PASSWORD',
  'ADD_WEBSITE',
  'ADD_WEBSITES',
  'UPDATE_WEBSITE_CATEGORY',
  'SET_WEBSITE_ENABLED',
  'REMOVE_WEBSITE',
  'CREATE_SCHEDULE',
  'UPDATE_SCHEDULE',
  'DELETE_SCHEDULE',
  'SET_SCHEDULE_ENABLED',
  'CREATE_HOLIDAY',
  'CANCEL_HOLIDAY',
  'CREATE_TASK',
  'UPDATE_TASK',
  'DELETE_TASK',
  'COMPLETE_TASK',
  'REOPEN_TASK',
  'POSTPONE_TASK',
  'START_BREAK',
  'END_BREAK_EARLY',
  'START_POMODORO',
  'PAUSE_POMODORO',
  'RESUME_POMODORO',
  'END_POMODORO',
  'UPDATE_BREAK_POLICY',
  'UPDATE_UNLOCK_DURATION',
  'SET_STRICT_MODE',
  'SET_FREE_TIME_POLICY',
  'RESET_PROTECTED_SETTINGS',
  'SET_THEME',
  'GET_ANALYTICS',
  'OPEN_BLOCKED_PAGE',
  'HOST_PERMISSIONS_CHANGED',
];

const REQUEST_TYPE_SET: ReadonlySet<string> = new Set(REQUEST_TYPES);

export function isRequestType(value: unknown): value is RequestType {
  return typeof value === 'string' && REQUEST_TYPE_SET.has(value);
}

export const STATE_DIRTY_MESSAGE = 'FG_STATE_DIRTY';

export interface StateDirtyMessage {
  type: typeof STATE_DIRTY_MESSAGE;
}
