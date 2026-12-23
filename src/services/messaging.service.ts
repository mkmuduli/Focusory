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
} from '../types';
import type {
  ErrorCode,
  RequestPayloads,
  RequestType,
  ResponseData,
  ResponseEnvelope,
} from '../types/messages';

export type ClientErrorCode = ErrorCode | 'RUNTIME_ERROR';

export class FocusGuardApiError extends Error {
  readonly code: ClientErrorCode;
  readonly field?: string;

  constructor(code: ClientErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'FocusGuardApiError';
    this.code = code;
    this.field = field;
  }
}

export async function sendRequest<T extends RequestType>(
  type: T,
  ...args: RequestPayloads[T] extends undefined ? [] : [payload: RequestPayloads[T]]
): Promise<ResponseData[T]> {
  const payload = args[0];
  let raw: unknown;
  try {
    raw = await chrome.runtime.sendMessage({ type, ...(payload ?? {}) });
  } catch {
    throw new FocusGuardApiError(
      'RUNTIME_ERROR',
      'Focusory’s background service is unavailable. Close and reopen the extension.',
    );
  }
  const response = raw as ResponseEnvelope<ResponseData[T]> | undefined;
  if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') {
    throw new FocusGuardApiError(
      'RUNTIME_ERROR',
      'Focusory’s background service returned an unexpected response.',
    );
  }
  if (!response.ok) {
    throw new FocusGuardApiError(response.error.code, response.error.message, response.error.field);
  }
  return response.data;
}

export const api = {
  getState: (): Promise<AppSnapshot> => sendRequest('GET_STATE'),

  setupPassword: (password: string, confirmPassword: string): Promise<AuthSnapshot> =>
    sendRequest('SETUP_PASSWORD', { password, confirmPassword }),
  completeOnboarding: (): Promise<void> => sendRequest('COMPLETE_ONBOARDING'),
  unlock: (password: string): Promise<AuthSnapshot> => sendRequest('UNLOCK', { password }),
  lock: (): Promise<void> => sendRequest('LOCK'),
  changePassword: (currentPassword: string, newPassword: string, confirmPassword: string): Promise<void> =>
    sendRequest('CHANGE_PASSWORD', { currentPassword, newPassword, confirmPassword }),

  addWebsite: (input: WebsiteInput): Promise<WebsiteRule> => sendRequest('ADD_WEBSITE', input),
  addWebsites: (items: WebsiteInput[]): Promise<WebsiteRule[]> => sendRequest('ADD_WEBSITES', { items }),
  updateWebsiteCategory: (id: string, category: WebsiteCategory): Promise<WebsiteRule> =>
    sendRequest('UPDATE_WEBSITE_CATEGORY', { id, category }),
  setWebsiteEnabled: (id: string, enabled: boolean): Promise<WebsiteRule> =>
    sendRequest('SET_WEBSITE_ENABLED', { id, enabled }),
  removeWebsite: (id: string): Promise<{ id: string; domain: string }> =>
    sendRequest('REMOVE_WEBSITE', { id }),

  createSchedule: (input: ScheduleInput): Promise<Schedule> => sendRequest('CREATE_SCHEDULE', { input }),
  saveSessionTypeDefinition: (input: SessionTypeInput, id?: string): Promise<SessionTypeDefinition> => sendRequest('SAVE_SESSION_TYPE', { input, id }),
  deleteSessionTypeDefinition: (id: string): Promise<void> => sendRequest('DELETE_SESSION_TYPE', { id }),
  updateSchedule: (id: string, input: ScheduleInput): Promise<Schedule> =>
    sendRequest('UPDATE_SCHEDULE', { id, input }),
  deleteSchedule: (id: string): Promise<void> => sendRequest('DELETE_SCHEDULE', { id }),
  setScheduleEnabled: (id: string, enabled: boolean): Promise<Schedule> =>
    sendRequest('SET_SCHEDULE_ENABLED', { id, enabled }),

  createHoliday: (date: string, reason: string): Promise<Holiday> =>
    sendRequest('CREATE_HOLIDAY', { date, reason }),
  cancelHoliday: (id: string): Promise<void> => sendRequest('CANCEL_HOLIDAY', { id }),

  createTask: (input: TaskInput): Promise<DistractionTask> => sendRequest('CREATE_TASK', { input }),
  updateTask: (id: string, input: TaskInput): Promise<DistractionTask> =>
    sendRequest('UPDATE_TASK', { id, input }),
  deleteTask: (id: string): Promise<void> => sendRequest('DELETE_TASK', { id }),
  completeTask: (id: string): Promise<DistractionTask> => sendRequest('COMPLETE_TASK', { id }),
  reopenTask: (id: string): Promise<DistractionTask> => sendRequest('REOPEN_TASK', { id }),
  postponeTask: (id: string, reminderAt: string): Promise<DistractionTask> =>
    sendRequest('POSTPONE_TASK', { id, reminderAt }),

  startBreak: (durationMinutes: number): Promise<BreakSession> =>
    sendRequest('START_BREAK', { durationMinutes }),
  endBreakEarly: (): Promise<BreakSession> => sendRequest('END_BREAK_EARLY'),

  startPomodoro: (focusDurationMinutes: number, breakDurationMinutes: number): Promise<PomodoroSession> =>
    sendRequest('START_POMODORO', { focusDurationMinutes, breakDurationMinutes }),
  pausePomodoro: (): Promise<PomodoroSession> => sendRequest('PAUSE_POMODORO'),
  resumePomodoro: (): Promise<PomodoroSession> => sendRequest('RESUME_POMODORO'),
  endPomodoro: (): Promise<PomodoroSession> => sendRequest('END_POMODORO'),
  updateBreakPolicy: (breakPolicy: BreakPolicy): Promise<BreakPolicy> =>
    sendRequest('UPDATE_BREAK_POLICY', { breakPolicy }),

  updateUnlockDuration: (seconds: number): Promise<{ seconds: number }> =>
    sendRequest('UPDATE_UNLOCK_DURATION', { seconds }),
  setStrictMode: (strictMode: boolean): Promise<{ strictMode: boolean }> =>
    sendRequest('SET_STRICT_MODE', { strictMode }),
  setFreeTimePolicy: (policy: FreeTimePolicy): Promise<{ policy: FreeTimePolicy }> =>
    sendRequest('SET_FREE_TIME_POLICY', { policy }),
  resetProtectedSettings: (): Promise<void> => sendRequest('RESET_PROTECTED_SETTINGS'),
  setTheme: (theme: ThemePreference): Promise<{ theme: ThemePreference }> => sendRequest('SET_THEME', { theme }),

  getAnalytics: (range: AnalyticsRange): Promise<AnalyticsReport> => sendRequest('GET_ANALYTICS', { range }),
  openBlockedPage: (url: string | null): Promise<BlockedContext> => sendRequest('OPEN_BLOCKED_PAGE', { url }),
  notifyHostPermissionsChanged: (): Promise<void> => sendRequest('HOST_PERMISSIONS_CHANGED'),
};
