import { describe, expect, it, vi } from 'vitest';
import { TEST_PASSWORD, createHarness, DEFAULT_START, makeScheduleInput, makeTaskInput } from './helpers/harness';

const TEN_MINUTES = 10 * 60_000;

function futureIso(h: ReturnType<typeof createHarness>, offsetMs = TEN_MINUTES): string {
  return new Date(h.clock.now + offsetMs).toISOString();
}

async function setupTaskWorld() {
  const h = createHarness();
  await h.setupAdmin();
  await h.addSite('youtube.com', 'entertainment');
  await h.addSchedule(makeScheduleInput({ name: 'Morning study', startTime: '06:00', endTime: '12:00' }));
  await h.ok({ type: 'LOCK' });
  return h;
}

describe('distraction task inbox operations', () => {
  it('lets anyone capture, edit, complete, reopen, postpone, and delete tasks while admin settings stay locked', async () => {
    const h = await setupTaskWorld();
    expect((await h.getState()).auth.unlocked).toBe(false);

    const created = await h.addTask(
      makeTaskInput({ title: '  Watch the system design talk  ', priority: 'high', description: '  later  ' }),
    );
    expect(created).toMatchObject({
      title: 'Watch the system design talk',
      description: 'later',
      website: 'youtube.com',
      originalUrl: 'https://www.youtube.com/watch?v=abc123',
      category: 'learning',
      priority: 'high',
      status: 'pending',
      completedAt: null,
      remindedAt: null,
    });

    const updated = await h.ok({
      type: 'UPDATE_TASK',
      id: created.id,
      input: makeTaskInput({ title: 'Rewatch chapter 3', category: 'learning', priority: 'low' }),
    });
    expect(updated).toMatchObject({ id: created.id, title: 'Rewatch chapter 3', priority: 'low' });

    const completed = await h.ok({ type: 'COMPLETE_TASK', id: created.id });
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).toBe(new Date(h.clock.now).toISOString());

    const reopened = await h.ok({ type: 'REOPEN_TASK', id: created.id });
    expect(reopened.status).toBe('pending');
    expect(reopened.completedAt).toBeNull();

    const reminderAt = futureIso(h, 60 * 60_000);
    const postponed = await h.ok({ type: 'POSTPONE_TASK', id: created.id, reminderAt });
    expect(postponed.reminderAt).toBe(reminderAt);
    expect(postponed.remindedAt).toBeNull();

    await h.ok({ type: 'DELETE_TASK', id: created.id });
    expect(h.persisted().tasks).toEqual([]);
    expect((await h.error({ type: 'DELETE_TASK', id: created.id })).code).toBe('NOT_FOUND');
    expect((await h.error({ type: 'COMPLETE_TASK', id: 'nope' })).code).toBe('NOT_FOUND');
  });

  it('validates captured task input and rejects invalid IDs or state transitions', async () => {
    const h = await setupTaskWorld();

    expect((await h.error({ type: 'CREATE_TASK', input: { title: '   ', category: 'other' } })).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      (await h.error({ type: 'CREATE_TASK', input: { title: 'x', category: 'other', reminderAt: new Date(h.clock.now - 1).toISOString() } }))
        .field,
    ).toBe('reminderAt');
    expect(
      (await h.error({ type: 'CREATE_TASK', input: { title: 'x', category: 'other', originalUrl: 'javascript:alert(1)' } }))
        .field,
    ).toBe('originalUrl');

    const task = await h.addTask(makeTaskInput());
    expect((await h.error({ type: 'POSTPONE_TASK', id: task.id, reminderAt: new Date(h.clock.now).toISOString() })).field).toBe(
      'reminderAt',
    );
    expect((await h.error({ type: 'POSTPONE_TASK', id: 'missing', reminderAt: futureIso(h) })).code).toBe('NOT_FOUND');
    await h.ok({ type: 'COMPLETE_TASK', id: task.id });
    expect((await h.error({ type: 'POSTPONE_TASK', id: task.id, reminderAt: futureIso(h) })).code).toBe('CONFLICT');
  });

  it('never unblocks websites or alters the active policy when tasks are added or completed', async () => {
    const h = await setupTaskWorld();
    const rulesBefore = JSON.stringify(h.gateway.rules);
    const task = await h.addTask(makeTaskInput());
    await h.ok({ type: 'COMPLETE_TASK', id: task.id });
    const state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(JSON.stringify(h.gateway.rules)).toBe(rulesBefore);
    expect(state.policy.blockedDomains).toHaveLength(1);
  });
});

describe('task reminders', () => {
  it('delivers one local notification when a reminder is due and never opens a website', async () => {
    const h = await setupTaskWorld();
    const reminderAt = futureIso(h);
    const task = await h.addTask(makeTaskInput({ reminderAt, category: 'learning' }));
    expect(h.gateway.alarms.get('fg:reminder')?.scheduledTime).toBe(Date.parse(reminderAt));

    // One millisecond early nothing fires.
    h.advance(TEN_MINUTES - 1);
    await h.runtime.onAlarm('fg:reminder');
    expect(h.gateway.notifications.size).toBe(0);
    expect(h.persisted().tasks[0]?.remindedAt).toBeNull();

    h.advance(1);
    await h.runtime.onAlarm('fg:reminder');

    const notification = h.gateway.notifications.get('fg:task-reminders');
    expect(notification).toMatchObject({
      title: 'FocusGuard · Time to revisit captured tasks',
      message: 'You have 1 pending task — Learning (1).',
    });
    expect(notification?.message).not.toContain('http');
    expect(h.persisted().tasks[0]).toMatchObject({
      id: task.id,
      status: 'pending',
      remindedAt: new Date(h.clock.now).toISOString(),
    });
    // Reminders do not pause blocking, do not capture sites, and do not open tabs.
    expect(h.gateway.rules).toHaveLength(1);
    expect(h.gateway.openedTabs).toEqual([]);
    expect(h.persisted().attempts).toEqual([]);
    expect(h.gateway.alarms.has('fg:reminder')).toBe(false);
    expect((await h.getState()).policy.mode).toBe('learning');

    // The same reminder is never delivered twice.
    const createSpy = vi.spyOn(h.gateway, 'createNotification');
    await h.runtime.onAlarm('fg:tick');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('opens the task inbox (not a distracting site) when a reminder notification is clicked', async () => {
    const h = await setupTaskWorld();
    await h.addTask(makeTaskInput({ reminderAt: futureIso(h) }));
    h.advance(TEN_MINUTES);
    await h.runtime.onAlarm('fg:reminder');
    expect(h.gateway.notifications.has('fg:task-reminders')).toBe(true);

    await h.runtime.handleNotificationClick('fg:task-reminders');
    expect(h.gateway.notifications.has('fg:task-reminders')).toBe(false);
    expect(h.gateway.clearedNotifications).toContain('fg:task-reminders');
    expect(h.gateway.openedTabs).toEqual(['chrome-extension://focusguard-test/index.html?view=tab#tasks']);
  });

  it('skips reminders for completed tasks and tasks without a reminder', async () => {
    const h = await setupTaskWorld();
    const completed = await h.addTask(makeTaskInput({ reminderAt: futureIso(h), title: 'Already done' }));
    await h.ok({ type: 'COMPLETE_TASK', id: completed.id });
    await h.addTask(makeTaskInput({ reminderAt: null, title: 'No reminder' }));

    h.advance(TEN_MINUTES);
    await h.runtime.onAlarm('fg:reminder');
    expect(h.gateway.notifications.size).toBe(0);
    expect(h.persisted().tasks.find((t) => t.id === completed.id)?.remindedAt).toBeNull();
    expect(h.gateway.alarms.has('fg:reminder')).toBe(false);
  });

  it('resets remindedAt when a reminder changes, re-reminds after postponing, and keeps an unchanged past reminder', async () => {
    const h = await setupTaskWorld();
    const task = await h.addTask(makeTaskInput({ reminderAt: futureIso(h) }));

    h.advance(TEN_MINUTES);
    await h.runtime.onAlarm('fg:reminder');
    const firstRemindedAt = h.persisted().tasks[0]!.remindedAt;
    expect(firstRemindedAt).not.toBeNull();

    // Editing the title while keeping the (now past) reminder unchanged is allowed
    // and must not re-trigger the reminder.
    const edited = await h.ok({
      type: 'UPDATE_TASK',
      id: task.id,
      input: makeTaskInput({ title: 'Same reminder, new title', reminderAt: task.reminderAt }),
    });
    expect(edited.remindedAt).toBe(firstRemindedAt);
    expect(edited.title).toBe('Same reminder, new title');

    // Postponing clears remindedAt, schedules a new alarm, and notifies again.
    const newReminder = futureIso(h, 30 * 60_000);
    const postponed = await h.ok({ type: 'POSTPONE_TASK', id: task.id, reminderAt: newReminder });
    expect(postponed.remindedAt).toBeNull();
    expect(h.gateway.alarms.get('fg:reminder')?.scheduledTime).toBe(Date.parse(newReminder));

    h.advance(30 * 60_000);
    await h.runtime.onAlarm('fg:reminder');
    expect(h.persisted().tasks[0]?.remindedAt).toBe(new Date(h.clock.now).toISOString());
  });
});

describe('job-search window notifications', () => {
  async function setupJobSearchWorld(taskMode: 'pending' | 'completed' | 'none') {
    const h = createHarness();
    await h.setupAdmin();
    await h.addSite('youtube.com', 'entertainment');
    await h.addSite('linkedin.com', 'job-search');
    const schedule = await h.addSchedule(
      makeScheduleInput({
        name: 'Job hunt',
        type: 'job-search',
        daysOfWeek: [2],
        startTime: '14:00',
        endTime: '15:00',
      }),
    );
    if (taskMode !== 'none') {
      const task = await h.addTask(
        makeTaskInput({
          title: 'Apply to three backend roles',
          category: 'job-search',
          website: 'linkedin.com',
          originalUrl: 'https://www.linkedin.com/jobs',
          reminderAt: null,
        }),
      );
      if (taskMode === 'completed') await h.ok({ type: 'COMPLETE_TASK', id: task.id });
    }
    await h.ok({ type: 'LOCK' });
    return { h, schedule };
  }

  it('notifies once per window when pending tasks exist, with a category summary', async () => {
    const { h, schedule } = await setupJobSearchWorld('pending');
    h.at(new Date(2026, 2, 10, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');

    const notification = h.gateway.notifications.get(`fg:window:${schedule.id}`);
    expect(notification).toMatchObject({
      title: 'FocusGuard · Job search window started',
      message: 'Your job-search window has started. You have 1 pending task — Job Search (1).',
    });
    expect(notification?.contextMessage).toContain('Job hunt');
    expect(h.persisted().meta.notifiedWindowKeys).toEqual([`${schedule.id}:2026-03-10:14:00`]);
    expect((await h.getState()).policy.mode).toBe('job-search');
    expect(h.gateway.openedTabs).toEqual([]);

    // No duplicate notification on later ticks within the same window.
    const createSpy = vi.spyOn(h.gateway, 'createNotification');
    h.advance(60_000);
    await h.runtime.onAlarm('fg:tick');
    expect(createSpy).not.toHaveBeenCalled();

    // The next week's occurrence is announced again.
    h.at(new Date(2026, 2, 17, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    expect(h.persisted().meta.notifiedWindowKeys).toEqual([
      `${schedule.id}:2026-03-10:14:00`,
      `${schedule.id}:2026-03-17:14:00`,
    ]);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('does not notify when there are no pending tasks, and still marks the window as announced', async () => {
    const { h, schedule } = await setupJobSearchWorld('none');
    h.at(new Date(2026, 2, 10, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');

    expect(h.gateway.notifications.size).toBe(0);
    expect(h.persisted().meta.notifiedWindowKeys).toEqual([`${schedule.id}:2026-03-10:14:00`]);

    // Adding a task later in the same window does not fire a late notification.
    h.at(new Date(2026, 2, 10, 14, 10, 0));
    await h.addTask(makeTaskInput({ category: 'job-search', reminderAt: null }));
    expect(h.gateway.notifications.size).toBe(0);
  });

  it('does not notify for completed-only tasks', async () => {
    const { h } = await setupJobSearchWorld('completed');
    h.at(new Date(2026, 2, 10, 14, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    expect(h.gateway.notifications.size).toBe(0);
  });
});

describe('resetting protected settings', () => {
  it('requires admin access, restores protected defaults, removes site permissions, and keeps the password and inbox', async () => {
    const h = createHarness();
    await h.setupAdmin();
    await h.addSite('youtube.com', 'entertainment');
    await h.addSite('linkedin.com', 'job-search');
    await h.addSchedule(makeScheduleInput({ startTime: '06:00', endTime: '12:00' }));
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-20', reason: 'Trip' });
    await h.ok({ type: 'UPDATE_BREAK_POLICY', breakPolicy: { durations: [5, 25], dailyLimit: 1 } });
    await h.ok({ type: 'UPDATE_UNLOCK_DURATION', seconds: 180 });
    await h.ok({ type: 'SET_STRICT_MODE', strictMode: false });
    await h.ok({ type: 'SET_FREE_TIME_POLICY', policy: 'strict' });
    await h.ok({ type: 'SET_THEME', theme: 'light' });
    const task = await h.addTask(makeTaskInput({ title: 'Keep me', reminderAt: null }));
    const passwordBefore = h.persisted().settings.passwordHash;
    const saltBefore = h.persisted().settings.passwordSalt;
    await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/watch?v=1' });

    // Locked: reset is rejected.
    await h.ok({ type: 'LOCK' });
    expect((await h.error({ type: 'RESET_PROTECTED_SETTINGS' })).code).toBe('AUTH_REQUIRED');

    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'RESET_PROTECTED_SETTINGS' });

    const state = await h.getState();
    expect(state.websites).toEqual([]);
    expect(state.schedules).toEqual([]);
    expect(state.holidays).toEqual([]);
    expect(state.settings).toMatchObject({
      unlockDurationSeconds: 60,
      strictMode: true,
      freeTimePolicy: 'relaxed',
      breakPolicy: { durations: [5, 10, 15, 30], dailyLimit: 2 },
    });
    expect(state.tasks.map((entry) => entry.id)).toEqual([task.id]);
    expect(state.theme).toBe('light');
    expect(h.persisted().attempts).toHaveLength(1);
    expect(h.persisted().settings.passwordHash).toBe(passwordBefore);
    expect(h.persisted().settings.passwordSalt).toBe(saltBefore);
    expect(h.persisted().meta.notifiedWindowKeys).toEqual([]);
    expect(h.gateway.rules).toEqual([]);
    expect(h.gateway.permissions.size).toBe(0);

    // The same password still protects the extension after the reset.
    await h.ok({ type: 'LOCK' });
    expect((await h.error({ type: 'SET_STRICT_MODE', strictMode: false })).code).toBe('AUTH_REQUIRED');
    const auth = await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    expect(auth.unlockedUntil).toBe(h.clock.now + 60_000);
    expect(DEFAULT_START()).toBeInstanceOf(Date);
  });
});
