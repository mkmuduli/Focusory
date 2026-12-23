import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useNow } from '../../hooks/useNow';
import { useToast } from '../../hooks/ToastProvider';
import { getBreakAllowance } from '../../services/break.service';
import { api } from '../../services/messaging.service';
import type { BreakSession, BreakStatus } from '../../types';
import {
  formatCountdown,
  formatTimeLocal,
  toLocalDateKey,
} from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

const STATUS_META: Record<BreakStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'In progress', tone: 'amber' },
  completed: { label: 'Completed', tone: 'green' },
  'ended-early': { label: 'Ended early', tone: 'slate' },
};

function breakMinutesLabel(session: BreakSession): string {
  const minutes = session.durationMinutes;
  return `${minutes} min`;
}

function breakEndedLabel(session: BreakSession): string {
  if (session.status === 'active') return 'running now';
  const endIso = session.endedAt ?? session.expiresAt;
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return '—';
  if (session.status === 'ended-early') {
    const elapsed = Math.max(0, Math.round((end.getTime() - new Date(session.startedAt).getTime()) / 60_000));
    return `ended after ${elapsed} min at ${formatTimeLocal(end)}`;
  }
  return `ended at ${formatTimeLocal(end)}`;
}

export function BreaksPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const toast = useToast();

  const activeBreak = snapshot.policy.mode === 'break' ? snapshot.policy.activeBreak : null;
  const isBreaking = Boolean(activeBreak);
  const tickingMs = useNow(1000, isBreaking);
  const nowMs = isBreaking ? tickingMs : Date.now();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [startingDuration, setStartingDuration] = useState<number | null>(null);
  const [ending, setEnding] = useState(false);
  const expiryRefresh = useRef<number | null>(null);

  const policy = snapshot.settings.breakPolicy;
  const allowance = getBreakAllowance(snapshot.breaks, policy, now);
  const blockedCount = snapshot.policy.blockedDomains.length;
  const isHoliday = snapshot.policy.isHoliday;

  const expiryMs = activeBreak ? new Date(activeBreak.expiresAt).getTime() : null;
  const remainingMs = activeBreak && expiryMs !== null ? Math.max(0, expiryMs - nowMs) : 0;
  const totalMs =
    activeBreak && expiryMs !== null
      ? Math.max(1, expiryMs - new Date(activeBreak.startedAt).getTime())
      : 1;
  const progress = activeBreak ? Math.min(1, Math.max(0, 1 - remainingMs / totalMs)) : 0;

  useEffect(() => {
    if (!activeBreak || expiryMs === null) {
      expiryRefresh.current = null;
      return;
    }
    if (nowMs < expiryMs) return;
    if (expiryRefresh.current === expiryMs) return;
    expiryRefresh.current = expiryMs;
    void refresh();
  }, [activeBreak, expiryMs, nowMs, refresh]);

  const todayKey = toLocalDateKey(now);
  const todaysBreaks = useMemo(
    () =>
      snapshot.breaks
        .filter((session) => {
          const started = new Date(session.startedAt);
          return !Number.isNaN(started.getTime()) && toLocalDateKey(started) === todayKey;
        })
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    [snapshot.breaks, todayKey],
  );

  const startBlockedReason: string | null = activeBreak
    ? 'A break is already in progress.'
    : allowance.limit === 0
      ? 'Breaks are disabled by the administrator.'
      : allowance.remaining <= 0
        ? 'You have used all of today’s breaks. They reset at local midnight.'
        : isHoliday
          ? 'Today is a holiday, so schedules and restrictions are already paused.'
          : blockedCount === 0
            ? snapshot.websites.length === 0
              ? 'Add websites to your blocklist first — breaks only pause active restrictions.'
              : 'No restrictions are active right now, so there is nothing to pause.'
            : null;

  const handleStart = async (durationMinutes: number) => {
    if (startingDuration !== null) return;
    setStartingDuration(durationMinutes);
    try {
      const session = await api.startBreak(durationMinutes);
      await refresh();
      toast.success(
        `${durationMinutes}-minute break started. Restrictions return at ${formatTimeLocal(new Date(session.expiresAt))}.`,
      );
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setStartingDuration(null);
    }
  };

  const handleEndEarly = async () => {
    setEnding(true);
    try {
      await api.endBreakEarly();
      await refresh();
      toast.info('Break ended. Restrictions are back in place.');
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setEnding(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Breaks"
        subtitle="Short, limited pauses from restrictions. Starting a break never needs the admin password."
      />

      {activeBreak ? (
        <section
          className="relative overflow-hidden rounded-2xl border border-amber-300/60 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-4 shadow-sm dark:border-amber-400/20 dark:from-amber-400/[0.12] dark:via-slate-900/80 dark:to-orange-400/[0.06]"
          aria-label="Active break"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow text-amber-700 dark:text-amber-300">Break in progress</p>
              <p className="mono mt-1 text-4xl font-bold leading-none tracking-tight text-slate-900 dark:text-white">
                {formatCountdown(remainingMs)}
              </p>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                {remainingMs > 0 ? 'remaining' : 'Time is up — restoring restrictions…'}
              </p>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-700 dark:text-amber-300">
              <Icon name="coffee" size={22} />
            </span>
          </div>

          <div
            className="mt-4 h-2 w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-white/[0.08]"
            role="progressbar"
            aria-label="Break progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500 transition-[width] duration-1000 ease-linear"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span>
              {breakMinutesLabel(activeBreak)} break · started {formatTimeLocal(new Date(activeBreak.startedAt))} · ends{' '}
              {formatTimeLocal(new Date(activeBreak.expiresAt))}
            </span>
          </div>

          <div className="mt-3">
            {snapshot.settings.strictMode ? (
              <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] leading-relaxed text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/[0.07] dark:text-amber-100">
                <Icon name="lock" size={13} className="mt-0.5 shrink-0" />
                Strict mode is on. This break runs until the timer ends, then restrictions return automatically.
              </p>
            ) : (
              <Button variant="secondary" size="sm" loading={ending} onClick={() => void handleEndEarly()}>
                End break early
              </Button>
            )}
          </div>
        </section>
      ) : (
        <section className="surface p-3.5" aria-label="Take a break">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="section-title">Take a break</h2>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Restrictions pause everywhere until your timer ends.
              </p>
            </div>
            <Badge tone={allowance.remaining > 0 ? 'amber' : 'slate'}>
              {allowance.remaining} of {allowance.limit} left today
            </Badge>
          </div>

          {allowance.limit > 0 ? (
            <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
              {Array.from({ length: allowance.limit }).map((_, index) => (
                <span
                  key={index}
                  className={`h-2 flex-1 rounded-full ${
                    index < allowance.used
                      ? 'bg-amber-400 dark:bg-amber-400/80'
                      : 'bg-slate-200 dark:bg-white/[0.08]'
                  }`}
                />
              ))}
            </div>
          ) : null}

          <div className="mt-3.5 grid grid-cols-2 gap-2">
            {policy.durations.map((duration) => (
              <Button
                key={duration}
                variant="secondary"
                loading={startingDuration === duration}
                disabled={startBlockedReason !== null || startingDuration !== null}
                onClick={() => void handleStart(duration)}
                icon={<Icon name="timer" size={15} />}
                aria-label={`Take a ${duration} minute break`}
              >
                {duration} min
              </Button>
            ))}
          </div>

          {startBlockedReason ? (
            <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-300">
              {startBlockedReason}
            </p>
          ) : (
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {blockedCount} {blockedCount === 1 ? 'site is' : 'sites are'} restricted right now and will be paused
              during the break.
            </p>
          )}
        </section>
      )}

      {policy.dailyLimit === 0 ? (
        <Notice tone="warning" icon="lock">
          Breaks are currently disabled by the administrator. Restrictions stay in place through scheduled
          windows and strict free time.
        </Notice>
      ) : null}

      <section className="surface p-3.5" aria-label="Today’s breaks">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">Today’s breaks</h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {allowance.used} started · limit {allowance.limit}
          </span>
        </div>
        {todaysBreaks.length === 0 ? (
          <div className="mt-2">
            <EmptyState
              icon="coffee"
              title="No breaks taken today"
              description="When you start a break, its countdown and history appear here."
            />
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {todaysBreaks.map((session) => {
              const meta = STATUS_META[session.status];
              return (
                <li key={session.id} className="surface-subtle flex items-center gap-2.5 px-3 py-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
                    <Icon name="coffee" size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {breakMinutesLabel(session)}
                      <span className="ml-1.5 font-medium text-slate-500 dark:text-slate-400">
                        · started {formatTimeLocal(new Date(session.startedAt))}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {breakEndedLabel(session)}
                    </p>
                  </div>
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="px-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Every break you start counts toward the daily limit, even if you end it early, and the limit resets at
        local midnight. Breaks cannot be started on holidays or when no restrictions are active. Break minutes
        are tracked separately in Analytics and never count as learning time.
      </p>
    </div>
  );
}
