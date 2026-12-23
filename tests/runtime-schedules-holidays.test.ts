import { describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createHarness, makeScheduleInput, makeTaskInput } from './helpers/harness';

async function setupWorld() {
  const h = createHarness();
  await h.setupAdmin();
  await h.addSite('youtube.com', 'entertainment');
  await h.addSite('linkedin.com', 'job-search');
  const schedule = await h.addSchedule(
    makeScheduleInput({ name: 'Morning study', daysOfWeek: [1, 2, 3, 4, 5], startTime: '06:00', endTime: '12:00' }),
  );
  await h.ok({ type: 'LOCK' });
  return { h, schedule };
}

const TUESDAY = (hour: number, minute = 0) => new Date(2026, 2, 10, hour, minute, 0);

describe('schedule management', () => {
  it('rejects overlapping sessions with a clear time conflict', async () => {
    const { h } = await setupWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });

    const overlap = await h.error({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({ name: 'Overlapping study', startTime: '11:00', endTime: '13:00' }),
    });
    expect(overlap).toMatchObject({ code: 'CONFLICT', field: 'time' });
    expect(overlap.message).toContain('Morning study');

    const equal = await h.error({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({ name: 'Zero length', startTime: '15:00', endTime: '15:00' }),
    });
    expect(equal).toMatchObject({ code: 'VALIDATION_ERROR', field: 'endTime' });

    // A session that starts exactly when the previous one ends is allowed.
    const job = await h.ok({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({
        name: 'Job hunt',
        type: 'job-search',
        startTime: '12:00',
        endTime: '13:00',
      }),
    });
    expect(job).toMatchObject({ name: 'Job hunt', type: 'job-search', startTime: '12:00', endTime: '13:00' });
  });

  it('supports updating, pausing, re-enabling, and deleting sessions only while unlocked', async () => {
    const { h, schedule } = await setupWorld();
    const existing = h.persisted().schedules.find((entry) => entry.id === schedule.id)!;
    const protectedCalls = [
      { type: 'UPDATE_SCHEDULE' as const, id: existing.id, input: makeScheduleInput({ name: 'Renamed' }) },
      { type: 'SET_SCHEDULE_ENABLED' as const, id: existing.id, enabled: false },
      { type: 'DELETE_SCHEDULE' as const, id: existing.id },
    ];
    for (const call of protectedCalls) {
      expect((await h.error(call)).code).toBe('AUTH_REQUIRED');
    }

    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    const job = await h.ok({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({ name: 'Job hunt', type: 'job-search', startTime: '14:00', endTime: '15:00' }),
    });
    const secondJob = await h.ok({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({ name: 'Second job hunt', type: 'job-search', startTime: '15:00', endTime: '16:00' }),
    });

    const clash = await h.error({
      type: 'UPDATE_SCHEDULE',
      id: secondJob.id,
      input: makeScheduleInput({ name: 'Second job hunt', type: 'job-search', startTime: '14:30', endTime: '16:00' }),
    });
    expect(clash).toMatchObject({ code: 'CONFLICT', field: 'time' });

    // Disabling one session frees its slot for the other.
    const paused = await h.ok({ type: 'SET_SCHEDULE_ENABLED', id: job.id, enabled: false });
    expect(paused.enabled).toBe(false);
    const moved = await h.ok({
      type: 'UPDATE_SCHEDULE',
      id: secondJob.id,
      input: makeScheduleInput({ name: 'Job hunt', type: 'job-search', startTime: '14:00', endTime: '15:00' }),
    });
    expect(moved).toMatchObject({ name: 'Job hunt', startTime: '14:00', endTime: '15:00', enabled: true });

    // Re-enabling the paused session would now overlap and is rejected.
    expect((await h.error({ type: 'SET_SCHEDULE_ENABLED', id: job.id, enabled: true })).code).toBe('CONFLICT');

    // At 14:30 the enabled job-search session governs the policy.
    h.at(TUESDAY(14, 30));
    let state = await h.getState();
    expect(state.policy.mode).toBe('job-search');
    expect(state.policy.activeSchedule?.id).toBe(secondJob.id);
    expect(h.gateway.rules).toHaveLength(1); // youtube blocked, linkedin allowed

    // Pausing the active job-search schedule removes its restrictions.
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'SET_SCHEDULE_ENABLED', id: secondJob.id, enabled: false });
    state = await h.getState();
    expect(state.policy.mode).toBe('free');
    expect(h.gateway.rules).toEqual([]);

    await h.ok({ type: 'DELETE_SCHEDULE', id: secondJob.id });
    expect(h.persisted().schedules.map((entry) => entry.id)).toEqual([schedule.id, job.id]);
    expect((await h.error({ type: 'DELETE_SCHEDULE', id: secondJob.id })).code).toBe('NOT_FOUND');
  });

  it('persists schedules and resumes enforcement after a browser restart', async () => {
    const { h } = await setupWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.addSchedule(makeScheduleInput({ name: 'Job hunt', type: 'job-search', startTime: '14:00', endTime: '15:00' }));
    await h.ok({ type: 'LOCK' });

    h.gateway.rules = [];
    h.gateway.session.clear();
    h.restartRuntime();
    h.at(TUESDAY(14, 30));
    await h.runtime.onStartup();

    const state = await h.getState();
    expect(state.auth.unlocked).toBe(false);
    expect(state.policy.mode).toBe('job-search');
    expect(state.policy.activeSchedule?.name).toBe('Job hunt');
    expect(h.gateway.rules).toHaveLength(1);
  });
});

describe('holidays', () => {
  it('requires admin access to declare or cancel a holiday and validates input', async () => {
    const { h } = await setupWorld();
    expect((await h.error({ type: 'CREATE_HOLIDAY', date: '2026-03-15', reason: 'Trip' })).code).toBe('AUTH_REQUIRED');
    expect((await h.error({ type: 'CANCEL_HOLIDAY', id: 'missing' })).code).toBe('AUTH_REQUIRED');

    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    for (const date of ['2026-03-09', '2026-02-30', 'tomorrow', '2027-13-01', '']) {
      const error = await h.error({ type: 'CREATE_HOLIDAY', date, reason: 'Trip' });
      expect(error, `date ${date} must be rejected`).toMatchObject({ code: 'VALIDATION_ERROR', field: 'date' });
    }
    const tooLong = await h.error({ type: 'CREATE_HOLIDAY', date: '2026-03-15', reason: 'x'.repeat(161) });
    expect(tooLong).toMatchObject({ code: 'VALIDATION_ERROR', field: 'reason' });

    const holiday = await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: '  Family day  ' });
    expect(holiday).toMatchObject({ date: '2026-03-10', reason: 'Family day' });
    const duplicate = await h.error({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: 'Again' });
    expect(duplicate).toMatchObject({ code: 'CONFLICT', field: 'date' });

    // Holidays are stored sorted by date.
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-20', reason: '' });
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-15', reason: 'Long weekend' });
    expect(h.persisted().holidays.map((entry) => entry.date)).toEqual(['2026-03-10', '2026-03-15', '2026-03-20']);
    expect((await h.error({ type: 'CANCEL_HOLIDAY', id: 'missing' })).code).toBe('NOT_FOUND');
  });

  it('suspends blocking and schedules for the whole holiday, then resumes automatically the next day', async () => {
    const { h } = await setupWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    const holiday = await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: 'Family day' });
    await h.ok({ type: 'LOCK' });

    let state = await h.getState();
    expect(state.policy).toMatchObject({
      mode: 'free',
      reason: 'holiday',
      isHoliday: true,
      blockedDomains: [],
    });
    expect(state.policy.holiday?.id).toBe(holiday.id);
    expect(state.policy.activeSchedules.map((entry) => entry.name)).toEqual(['Morning study']);
    expect(h.gateway.rules).toEqual([]);
    expect(h.gateway.badge).toMatchObject({ text: '', title: expect.stringContaining('Holiday') });
    expect((await h.error({ type: 'START_BREAK', durationMinutes: 5 })).code).toBe('NO_ACTIVE_RESTRICTIONS');

    const open = await h.ok({ type: 'OPEN_BLOCKED_PAGE', url: 'https://www.youtube.com/watch?v=1' });
    expect(open.blocked).toBe(false);
    expect(open.isHoliday).toBe(true);
    expect(h.persisted().attempts).toEqual([]);

    // Cancelling the holiday restores the active learning session right away.
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'CANCEL_HOLIDAY', id: holiday.id });
    await h.ok({ type: 'LOCK' });
    state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.isHoliday).toBe(false);
    expect(h.gateway.rules).toHaveLength(2);

    // Declare the holiday again and cross midnight: schedules resume on their own.
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: 'Family day' });
    await h.ok({ type: 'LOCK' });
    expect((await h.getState()).policy.isHoliday).toBe(true);

    h.at(new Date(2026, 2, 11, 9, 0, 0));
    await h.runtime.onAlarm('fg:transition');
    state = await h.getState();
    expect(state.policy.mode).toBe('learning');
    expect(state.policy.isHoliday).toBe(false);
    expect(h.persisted().holidays.map((entry) => entry.date)).toEqual(['2026-03-10']);
    expect(h.gateway.rules).toHaveLength(2);
  });

  it('suppresses job-search window notifications on a holiday', async () => {
    const { h } = await setupWorld();
    await h.ok({ type: 'UNLOCK', password: TEST_PASSWORD });
    const job = await h.ok({
      type: 'CREATE_SCHEDULE',
      input: makeScheduleInput({ name: 'Job hunt', type: 'job-search', startTime: '14:00', endTime: '15:00' }),
    });
    await h.addTask(makeTaskInput({ category: 'job-search', reminderAt: null }));
    await h.ok({ type: 'CREATE_HOLIDAY', date: '2026-03-10', reason: 'Family day' });
    await h.ok({ type: 'LOCK' });

    h.at(TUESDAY(14, 0));
    await h.runtime.onAlarm('fg:transition');
    const state = await h.getState();
    expect(state.policy.reason).toBe('holiday');
    expect(h.gateway.notifications.size).toBe(0);
    expect(h.persisted().meta.notifiedWindowKeys).toEqual([]);
    expect(state.policy.activeSchedules.map((entry) => entry.id)).toContain(job.id);
  });
});
