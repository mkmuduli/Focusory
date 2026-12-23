import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BREAK_POLICY,
  countBreaksStartedOnDate,
  getActiveBreak,
  getBreakAllowance,
  getBreakEffectiveEnd,
  normalizeBreakPolicy,
  settleExpiredBreaks,
} from '../src/services/break.service';
import type { BreakSession } from '../src/types';
import { FocusGuardError } from '../src/utils/id';

const NOW = new Date(2026, 2, 10, 9, 0, 0);

function session(overrides: Partial<BreakSession> = {}): BreakSession {
  const start = new Date(NOW.getTime() - 60_000);
  return {
    id: 'b1',
    startedAt: start.toISOString(),
    expiresAt: new Date(start.getTime() + 5 * 60_000).toISOString(),
    durationMinutes: 5,
    status: 'active',
    endedAt: null,
    ...overrides,
  };
}

describe('break policy defaults and validation', () => {
  it('uses default durations [5, 10, 15, 30] and a daily limit of 2', () => {
    expect(DEFAULT_BREAK_POLICY).toEqual({ durations: [5, 10, 15, 30], dailyLimit: 2 });
  });

  it('normalizes durations by sorting and deduplicating', () => {
    expect(normalizeBreakPolicy({ durations: [30, 5, 5, 15, 10], dailyLimit: 3 })).toEqual({
      durations: [5, 10, 15, 30],
      dailyLimit: 3,
    });
    expect(normalizeBreakPolicy({ durations: [1], dailyLimit: 0 })).toEqual({ durations: [1], dailyLimit: 0 });
  });

  it.each([
    [{ durations: [], dailyLimit: 2 }, 'durations'],
    [{ durations: [0], dailyLimit: 2 }, 'durations'],
    [{ durations: [121], dailyLimit: 2 }, 'durations'],
    [{ durations: [5.5], dailyLimit: 2 }, 'durations'],
    [{ durations: [1, 2, 3, 4, 5, 6, 7, 8, 9], dailyLimit: 2 }, 'durations'],
    [{ durations: [5], dailyLimit: -1 }, 'dailyLimit'],
    [{ durations: [5], dailyLimit: 11 }, 'dailyLimit'],
    [{ durations: [5], dailyLimit: 1.5 }, 'dailyLimit'],
  ])('rejects invalid policy %j', (policy, field) => {
    try {
      normalizeBreakPolicy(policy);
      throw new Error('Expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(FocusGuardError);
      expect((error as FocusGuardError).field).toBe(field);
    }
  });
});

describe('break lifecycle helpers', () => {
  it('finds an active, unexpired break only', () => {
    expect(getActiveBreak([session()], NOW)?.id).toBe('b1');
    expect(getActiveBreak([{ ...session(), expiresAt: new Date(NOW.getTime()).toISOString() }], NOW)).toBeNull();
    expect(getActiveBreak([{ ...session(), status: 'completed' }], NOW)).toBeNull();
  });

  it('settles expired breaks as completed with endedAt equal to their expiry', () => {
    const expired = session({ expiresAt: new Date(NOW.getTime() - 5_000).toISOString() });
    const running = session({ id: 'b2', expiresAt: new Date(NOW.getTime() + 60_000).toISOString() });
    const result = settleExpiredBreaks([expired, running], NOW);
    expect(result.changed).toBe(true);
    expect(result.breaks[0]).toMatchObject({ status: 'completed', endedAt: expired.expiresAt });
    expect(result.breaks[1]).toMatchObject({ status: 'active', endedAt: null });

    const unchanged = settleExpiredBreaks([running], NOW);
    expect(unchanged.changed).toBe(false);
    expect(unchanged.breaks).toEqual([running]);
  });

  it('counts breaks per local day and computes remaining allowance', () => {
    const today = session({ id: 'today' });
    const yesterday = session({
      id: 'yesterday',
      startedAt: new Date(2026, 2, 9, 23, 0).toISOString(),
      expiresAt: new Date(2026, 2, 9, 23, 30).toISOString(),
      status: 'completed',
    });
    expect(countBreaksStartedOnDate([today, yesterday], NOW)).toBe(1);
    const allowance = getBreakAllowance([today, yesterday], { durations: [5], dailyLimit: 2 }, NOW);
    expect(allowance).toMatchObject({ used: 1, limit: 2, remaining: 1 });
    expect(allowance.activeBreak?.id).toBe('today');
    expect(getBreakAllowance([today, { ...today, id: 'b2' }], { durations: [5], dailyLimit: 2 }, NOW).remaining).toBe(0);
  });

  it('computes effective end for active, completed, and early-ended breaks', () => {
    const start = NOW.getTime() - 60_000;
    const expiry = start + 10 * 60_000;
    const base = session({ startedAt: new Date(start).toISOString(), expiresAt: new Date(expiry).toISOString() });
    expect(getBreakEffectiveEnd(base, NOW)).toBe(NOW.getTime());
    expect(getBreakEffectiveEnd({ ...base, status: 'completed', endedAt: new Date(expiry).toISOString() }, NOW)).toBe(
      expiry,
    );
    expect(
      getBreakEffectiveEnd(
        { ...base, status: 'ended-early', endedAt: new Date(start + 2 * 60_000).toISOString() },
        NOW,
      ),
    ).toBe(start + 2 * 60_000);
    // An early-ended timestamp later than expiry is clamped to expiry.
    expect(
      getBreakEffectiveEnd(
        { ...base, status: 'ended-early', endedAt: new Date(expiry + 99_000).toISOString() },
        NOW,
      ),
    ).toBe(expiry);
  });
});
