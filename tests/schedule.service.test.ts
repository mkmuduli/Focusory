import { describe, expect, it } from 'vitest';
import {
  formatScheduleDays,
  getActiveOccurrence,
  getActiveSchedules,
  getNextTransitionAt,
  getNextWindowStart,
  isOvernightSchedule,
  isScheduleActiveAt,
  schedulesOverlap,
  selectPrimarySchedule,
  validateScheduleInput,
} from '../src/services/schedule.service';
import type { Schedule, ScheduleInput } from '../src/types';
import { FocusGuardError } from '../src/utils/id';

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'sched-1',
    name: 'Morning study',
    type: 'learning',
    daysOfWeek: [1, 2, 3, 4, 5],
    startTime: '06:00',
    endTime: '12:00',
    enabled: true,
    createdAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

function input(overrides: Partial<ScheduleInput> = {}): ScheduleInput {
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

function expectValidationError(fn: () => unknown, code: string, field?: string): FocusGuardError {
  try {
    fn();
    throw new Error('Expected validation to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(FocusGuardError);
    const fg = error as FocusGuardError;
    expect(fg.code).toBe(code);
    if (field) expect(fg.field).toBe(field);
    return fg;
  }
}

describe('schedule activation', () => {
  it('is active on configured weekdays within [start, end)', () => {
    const s = schedule();
    // Tuesday 10 March 2026
    expect(isScheduleActiveAt(s, new Date(2026, 2, 10, 5, 59))).toBe(false);
    expect(isScheduleActiveAt(s, new Date(2026, 2, 10, 6, 0))).toBe(true);
    expect(isScheduleActiveAt(s, new Date(2026, 2, 10, 11, 59))).toBe(true);
    expect(isScheduleActiveAt(s, new Date(2026, 2, 10, 12, 0))).toBe(false);
    // Saturday
    expect(isScheduleActiveAt(s, new Date(2026, 2, 14, 9, 0))).toBe(false);
  });

  it('never activates a disabled schedule', () => {
    const s = schedule({ enabled: false });
    expect(isScheduleActiveAt(s, new Date(2026, 2, 10, 9, 0))).toBe(false);
  });

  it('handles overnight sessions using the weekday on which they start', () => {
    const fridayNight = schedule({
      name: 'Friday night',
      daysOfWeek: [5],
      startTime: '22:00',
      endTime: '02:00',
    });
    expect(isOvernightSchedule(fridayNight)).toBe(true);
    // Friday 13 March 2026, 23:00 — active.
    expect(isScheduleActiveAt(fridayNight, new Date(2026, 2, 13, 23, 0))).toBe(true);
    // Saturday 14 March 2026, 01:30 — still active from Friday.
    expect(isScheduleActiveAt(fridayNight, new Date(2026, 2, 14, 1, 30))).toBe(true);
    // Saturday 14 March 2026, 02:00 — ended.
    expect(isScheduleActiveAt(fridayNight, new Date(2026, 2, 14, 2, 0))).toBe(false);
    // Thursday 12 March 23:00 — not started.
    expect(isScheduleActiveAt(fridayNight, new Date(2026, 2, 12, 23, 0))).toBe(false);
    // Saturday 14 March 23:00 — wrong weekday.
    expect(isScheduleActiveAt(fridayNight, new Date(2026, 2, 14, 23, 0))).toBe(false);
  });

  it('reports the active occurrence with correct local start and end dates for overnight schedules', () => {
    const fridayNight = schedule({
      daysOfWeek: [5],
      startTime: '22:00',
      endTime: '02:00',
    });
    const earlySaturday = getActiveOccurrence(fridayNight, new Date(2026, 2, 14, 1, 30));
    expect(earlySaturday?.startDateKey).toBe('2026-03-13');
    expect(earlySaturday?.endDateKey).toBe('2026-03-14');
    expect(earlySaturday?.start.getHours()).toBe(22);
    expect(earlySaturday?.end.getHours()).toBe(2);

    const lateFriday = getActiveOccurrence(fridayNight, new Date(2026, 2, 13, 23, 0));
    expect(lateFriday?.startDateKey).toBe('2026-03-13');
    expect(getActiveOccurrence(fridayNight, new Date(2026, 2, 13, 12, 0))).toBeNull();
  });

  it('selects learning as the primary schedule if legacy data overlaps', () => {
    const learning = schedule({ id: 'l', type: 'learning' });
    const job = schedule({ id: 'j', type: 'job-search' });
    expect(selectPrimarySchedule([job, learning])?.id).toBe('l');
    expect(getActiveSchedules([learning, schedule({ id: 'off', enabled: false })], new Date(2026, 2, 10, 9, 0)).map((s) => s.id)).toEqual(['l']);
  });
});

describe('schedule validation', () => {
  it('normalizes names, sorts and dedupes days', () => {
    const result = validateScheduleInput(
      input({ name: '  Deep work  ', daysOfWeek: [5, 1, 3, 1] }),
      [],
    );
    expect(result.name).toBe('Deep work');
    expect(result.daysOfWeek).toEqual([1, 3, 5]);
  });

  it('rejects missing name, empty days, invalid times, and equal start/end', () => {
    expectValidationError(() => validateScheduleInput(input({ name: '   ' }), []), 'VALIDATION_ERROR', 'name');
    expectValidationError(() => validateScheduleInput(input({ daysOfWeek: [] }), []), 'VALIDATION_ERROR', 'daysOfWeek');
    expectValidationError(() => validateScheduleInput(input({ daysOfWeek: [7] }), []), 'VALIDATION_ERROR', 'daysOfWeek');
    expectValidationError(() => validateScheduleInput(input({ startTime: '6:00' }), []), 'VALIDATION_ERROR', 'startTime');
    expectValidationError(() => validateScheduleInput(input({ endTime: '24:00' }), []), 'VALIDATION_ERROR', 'endTime');
    expectValidationError(
      () => validateScheduleInput(input({ startTime: '09:00', endTime: '09:00' }), []),
      'VALIDATION_ERROR',
      'endTime',
    );
  });

  it('rejects overlaps between enabled sessions with a time field error', () => {
    const existing = schedule();
    const error = expectValidationError(
      () => validateScheduleInput(input({ name: 'Overlapping', startTime: '11:00', endTime: '13:00' }), [existing]),
      'CONFLICT',
      'time',
    );
    expect(error.message).toContain('Morning study');
  });

  it('detects overlaps across midnight and between different session types', () => {
    const night = schedule({ id: 'night', name: 'Night', daysOfWeek: [1], startTime: '22:00', endTime: '02:00' });
    const tuesdayEarly = input({
      name: 'Early Tuesday',
      type: 'job-search',
      daysOfWeek: [2],
      startTime: '01:00',
      endTime: '03:00',
    });
    expectValidationError(() => validateScheduleInput(tuesdayEarly, [night]), 'CONFLICT', 'time');

    const tuesdayMorning = input({ name: 'Tuesday morning', daysOfWeek: [2], startTime: '03:00', endTime: '04:00' });
    expect(() => validateScheduleInput(tuesdayMorning, [night])).not.toThrow();
  });

  it('treats touching sessions as non-overlapping and ignores disabled sessions', () => {
    const existing = schedule();
    expect(() =>
      validateScheduleInput(input({ name: 'Next block', startTime: '12:00', endTime: '13:00' }), [existing]),
    ).not.toThrow();
    expect(() =>
      validateScheduleInput(input({ name: 'Paused overlap', startTime: '09:00', endTime: '10:00' }), [
        { ...existing, enabled: false },
      ]),
    ).not.toThrow();
    expect(() =>
      validateScheduleInput(input({ name: 'Touching overnight', daysOfWeek: [1], startTime: '22:00', endTime: '23:00' }), [
        schedule({ id: 'late', daysOfWeek: [1], startTime: '23:00', endTime: '23:30' }),
      ]),
    ).not.toThrow();
  });

  it('allows updating a schedule without conflicting with itself', () => {
    const existing = schedule();
    expect(() => validateScheduleInput(input({ name: 'Renamed' }), [existing], existing.id)).not.toThrow();
  });

  it('schedulesOverlap returns false when either session is disabled', () => {
    expect(schedulesOverlap(schedule(), schedule({ id: 'b' }))).toBe(true);
    expect(schedulesOverlap(schedule(), schedule({ id: 'b', enabled: false }))).toBe(false);
  });
});

describe('schedule helpers', () => {
  it('finds the next future start of a given type, skipping the current occurrence', () => {
    const schedules = [
      schedule({ id: 'learning', type: 'learning' }),
      schedule({
        id: 'job',
        type: 'job-search',
        name: 'Job hunt',
        daysOfWeek: [1, 2, 3, 4, 5],
        startTime: '14:00',
        endTime: '15:00',
      }),
    ];
    const next = getNextWindowStart(schedules, 'job-search', new Date(2026, 2, 10, 9, 0));
    expect(next?.schedule.id).toBe('job');
    expect(next?.start).toEqual(new Date(2026, 2, 10, 14, 0));
    expect(next?.end).toEqual(new Date(2026, 2, 10, 15, 0));

    const afterJobWindow = getNextWindowStart(schedules, 'job-search', new Date(2026, 2, 10, 14, 30));
    expect(afterJobWindow?.start).toEqual(new Date(2026, 2, 11, 14, 0));

    const nextLearning = getNextWindowStart(schedules, 'learning', new Date(2026, 2, 10, 12, 30));
    expect(nextLearning?.start).toEqual(new Date(2026, 2, 11, 6, 0));
    expect(getNextWindowStart([], 'learning', new Date(2026, 2, 10, 9, 0))).toBeNull();
  });

  it('finds the next transition among schedule boundaries, break expiry, and midnight', () => {
    const s = schedule();
    const now = new Date(2026, 2, 10, 9, 0);
    // Active session ends at 12:00, before midnight.
    expect(getNextTransitionAt([s], now)).toEqual(new Date(2026, 2, 10, 12, 0));
    // Break expiring sooner wins.
    expect(getNextTransitionAt([s], now, new Date(2026, 2, 10, 9, 5))).toEqual(new Date(2026, 2, 10, 9, 5));
    // Next day's session starts before next midnight+? Wednesday 6:00 comes after Tuesday midnight, so midnight wins.
    expect(getNextTransitionAt([s], new Date(2026, 2, 10, 12, 30))).toEqual(new Date(2026, 2, 11, 0, 0));
  });

  it('formats weekday sets for display', () => {
    expect(formatScheduleDays([1, 2, 3, 4, 5])).toBe('Weekdays');
    expect(formatScheduleDays([0, 6])).toBe('Weekends');
    expect(formatScheduleDays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(formatScheduleDays([5, 1, 3])).toBe('Mon, Wed, Fri');
  });
});
