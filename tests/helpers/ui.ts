import { vi } from 'vitest';
import type { AppSnapshot, DistractionTask, Schedule } from '../../src/types';
import type { ErrorCode, RequestMessage } from '../../src/types/messages';

export type SentRequest = Record<string, unknown> & { type: string };

export type MockResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: ErrorCode; message: string; field?: string } };

export function ok<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

export function fail(code: ErrorCode, message: string, field?: string): MockResponse {
  return { ok: false, error: field ? { code, message, field } : { code, message } };
}

type MessageListener = (message: unknown, sender?: unknown) => unknown;

export interface ChromeMock {
  sent: SentRequest[];
  tabsCreate: ReturnType<typeof vi.fn>;
  /** Delivers a runtime message (for example FG_STATE_DIRTY) to UI listeners. */
  broadcast: (message: unknown) => void;
  runtime: {
    sendMessage: ReturnType<typeof vi.fn>;
    getURL: ReturnType<typeof vi.fn>;
    onMessage: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
}

/**
 * Installs a minimal `chrome` global so UI code goes through the real
 * `sendRequest` envelope handling while tests act as the background runtime.
 */
export function installChromeMock(
  handler: (message: RequestMessage, raw: SentRequest) => unknown | Promise<unknown>,
): ChromeMock {
  const sent: SentRequest[] = [];
  const listeners: MessageListener[] = [];
  const tabsCreate = vi.fn(async (options: { url: string }) => ({ id: 1, url: options.url }));
  const runtime = {
    sendMessage: vi.fn(async (raw: SentRequest) => {
      sent.push(raw);
      return await handler(raw as unknown as RequestMessage, raw);
    }),
    getURL: vi.fn((path: string) => `chrome-extension://focusguard-test/${path}`),
    onMessage: {
      addListener: vi.fn((listener: MessageListener) => {
        listeners.push(listener);
      }),
      removeListener: vi.fn((listener: MessageListener) => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      }),
    },
  };
  const broadcast = (message: unknown) => {
    for (const listener of [...listeners]) listener(message, {});
  };
  vi.stubGlobal('chrome', { runtime, tabs: { create: tabsCreate } });
  return { sent, tabsCreate, broadcast, runtime };
}

export function requestsOfType(mock: ChromeMock, type: string): SentRequest[] {
  return mock.sent.filter((message) => message.type === type);
}

export function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'schedule-1',
    name: 'Morning study',
    type: 'learning',
    daysOfWeek: [1, 2, 3, 4, 5],
    startTime: '06:00',
    endTime: '12:00',
    enabled: true,
    createdAt: '2026-03-01T12:00:00.000Z',
    ...overrides,
  };
}

export function makeTask(overrides: Partial<DistractionTask> = {}): DistractionTask {
  return {
    id: 'task-1',
    title: 'Watch the system design talk',
    description: 'Chapter 3 example',
    website: 'youtube.com',
    originalUrl: 'https://www.youtube.com/watch?v=abc123',
    category: 'entertainment',
    priority: 'medium',
    reminderAt: null,
    status: 'pending',
    createdAt: '2026-03-10T13:00:00.000Z',
    completedAt: null,
    remindedAt: null,
    updatedAt: '2026-03-10T13:00:00.000Z',
    ...overrides,
    plannedDate: overrides.plannedDate ?? null,
    sessionId: overrides.sessionId ?? null,
    sessionLabel: overrides.sessionLabel ?? null,
    estimatedMinutes: overrides.estimatedMinutes ?? null,
  };
}

export function makeSnapshot(overrides: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    hasPassword: false,
    onboardingComplete: false,
    settings: {
      unlockDurationSeconds: 60,
      strictMode: false,
      freeTimePolicy: 'relaxed',
      breakPolicy: { durations: [5, 10, 15, 30], dailyLimit: 2 },
      timezone: 'America/New_York',
    },
    websites: [],
    schedules: [],
    sessionTypes: [],
    tasks: [],
    breaks: [],
    holidays: [],
    pomodoro: {
      active: null,
      history: [],
      preferences: { focusMinutes: 25, breakMinutes: 5 },
    },
    policy: {
      mode: 'free',
      reason: 'free-relaxed',
      isHoliday: false,
      holiday: null,
      activeSchedule: null,
      activeSchedules: [],
      activeBreak: null,
      activePomodoro: null,
      blockedDomains: [],
      allowedCategories: [],
    },
    auth: { unlocked: false, unlockedUntil: null },
    hostPermissions: {},
    unprotectedDomains: [],
    theme: 'dark',
    now: Date.now(),
    storageRecoveredAt: null,
    ...overrides,
  };
}
