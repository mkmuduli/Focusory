import { FocusGuardRuntime } from '../../src/background/runtime';
import type {
  AppSnapshot,
  PersistedState,
  Schedule,
  ScheduleInput,
  TaskInput,
  WebsiteCategory,
  WebsiteRule,
} from '../../src/types';
import type {
  RequestMessage,
  ResponseData,
  SerializedError,
} from '../../src/types/messages';
import { STORAGE_KEY } from '../../src/services/storage.service';
import { FakeGateway } from './fake-gateway';

/** Tuesday, 10 March 2026, 09:00 local time (America/New_York in tests). */
export const DEFAULT_START = () => new Date(2026, 2, 10, 9, 0, 0, 0);

export const TEST_PASSWORD = 'correct horse battery';

export interface Harness {
  clock: { now: number };
  gateway: FakeGateway;
  runtime: FocusGuardRuntime;
  ok: <M extends RequestMessage>(message: M) => Promise<ResponseData[M['type']]>;
  error: <M extends RequestMessage>(message: M) => Promise<SerializedError>;
  at: (date: Date) => void;
  advance: (ms: number) => void;
  getState: () => Promise<AppSnapshot>;
  addSite: (domain: string, category?: WebsiteCategory) => Promise<WebsiteRule>;
  addSchedule: (input: ScheduleInput) => Promise<Schedule>;
  addTask: (input: TaskInput) => Promise<ResponseData['CREATE_TASK']>;
  setupAdmin: (options?: { completeOnboarding?: boolean; lockAfter?: boolean }) => Promise<void>;
  restartRuntime: () => FocusGuardRuntime;
  persisted: () => PersistedState;
}

export interface HarnessOptions {
  start?: Date;
  passwordIterations?: number;
}

/**
 * Builds a runtime backed by an in-memory gateway with a controllable clock.
 * Tests can advance time and construct a second runtime over the same gateway
 * to simulate service-worker suspension or browser restart.
 */
export function createHarness(options: HarnessOptions = {}): Harness {
  const clock = { now: (options.start ?? DEFAULT_START()).getTime() };
  const gateway = new FakeGateway(clock);
  let idCounter = 0;

  const buildRuntime = () =>
    new FocusGuardRuntime(gateway, {
      now: () => clock.now,
      timeZone: () => 'America/New_York',
      uuid: () => `id-${(idCounter += 1)}`,
      passwordIterations: options.passwordIterations ?? 1000,
    });

  const harness: Harness = {
    clock,
    gateway,
    runtime: buildRuntime(),

    async ok<M extends RequestMessage>(message: M): Promise<ResponseData[M['type']]> {
      const response = await harness.runtime.handleMessage(message);
      if (!response.ok) {
        throw new Error(
          `Expected ${message.type} to succeed but got ${response.error.code}: ${response.error.message}`,
        );
      }
      return response.data as ResponseData[M['type']];
    },

    async error(message) {
      const response = await harness.runtime.handleMessage(message);
      if (response.ok) throw new Error(`Expected ${message.type} to fail, but it succeeded.`);
      return response.error;
    },

    at(date) {
      clock.now = date.getTime();
    },

    advance(ms) {
      clock.now += ms;
    },

    getState() {
      return harness.ok({ type: 'GET_STATE' });
    },

    async addSite(domain, category = 'entertainment') {
      gateway.grantDomain(domain);
      return harness.ok({ type: 'ADD_WEBSITE', domain, category });
    },

    addSchedule(input) {
      return harness.ok({ type: 'CREATE_SCHEDULE', input });
    },

    addTask(input) {
      return harness.ok({ type: 'CREATE_TASK', input });
    },

    async setupAdmin(setupOptions = {}) {
      const { completeOnboarding = true, lockAfter = false } = setupOptions;
      if (!gateway.snapshotLocal<PersistedState | undefined>(STORAGE_KEY)?.settings.passwordHash) {
        await harness.ok({
          type: 'SETUP_PASSWORD',
          password: TEST_PASSWORD,
          confirmPassword: TEST_PASSWORD,
        });
      }
      if (completeOnboarding) {
        await harness.ok({ type: 'COMPLETE_ONBOARDING' });
      }
      if (lockAfter) {
        await harness.ok({ type: 'LOCK' });
      }
    },

    restartRuntime() {
      harness.runtime = buildRuntime();
      return harness.runtime;
    },

    persisted() {
      return gateway.snapshotLocal<PersistedState>(STORAGE_KEY);
    },
  };

  return harness;
}

export function makeScheduleInput(overrides: Partial<ScheduleInput> = {}): ScheduleInput {
  return {
    name: 'Morning study',
    type: 'learning',
    daysOfWeek: [1, 2, 3, 4, 5],
    startTime: '06:00',
    endTime: '12:00',
    enabled: true,
    ...overrides,
  };
}

export function makeTaskInput(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
    title: 'Watch the system design talk',
    description: 'Chapter 3 example',
    website: 'youtube.com',
    originalUrl: 'https://www.youtube.com/watch?v=abc123',
    category: 'learning',
    priority: 'medium',
    reminderAt: null,
    ...overrides,
  };
}
