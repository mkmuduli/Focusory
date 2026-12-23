import { useEffect, useRef, useState } from 'react';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { BrandMark, Icon, type IconName } from '../components/ui/Icon';
import { useAppSnapshot, useExtension } from '../hooks/ExtensionProvider';
import { useNow } from '../hooks/useNow';
import { useToast } from '../hooks/ToastProvider';
import { openExtensionTab } from '../blocked/openTab';
import {
  getPomodoroProgress,
  getPomodoroRemainingMs,
  MAX_POMODORO_BREAK_MINUTES,
  MAX_POMODORO_FOCUS_MINUTES,
  MIN_POMODORO_BREAK_MINUTES,
  MIN_POMODORO_FOCUS_MINUTES,
  POMODORO_BREAK_PRESETS,
  POMODORO_FOCUS_PRESETS,
} from '../services/pomodoro.service';
import { api } from '../services/messaging.service';
import { getActiveOccurrence, getNextWindowStart } from '../services/schedule.service';
import type { AnalyticsReport, AppSnapshot, NextWindow, PolicyResult } from '../types';
import {
  formatCountdown,
  formatDurationMinutes,
  formatTimeLocal,
  toLocalDateKey,
} from '../utils/date';
import { errorMessage } from '../utils/errors';
import { cn } from '../utils/cn';
import { APP_NAME } from '../config/brand';

type DurationChoice = number | 'custom';

export interface PopupModeIndicator {
  label: string;
  tone: BadgeTone;
  icon: IconName;
}

export function getPopupModeIndicator(policy: PolicyResult): PopupModeIndicator {
  if (policy.isHoliday) return { label: 'Holiday', tone: 'blue', icon: 'sun' };
  switch (policy.mode) {
    case 'learning':
      return { label: policy.modeLabel ?? 'Focus Mode', tone: 'green', icon: 'book' };
    case 'job-search':
      return { label: policy.modeLabel ?? 'Job Search', tone: 'blue', icon: 'briefcase' };
    case 'custom':
      return { label: policy.modeLabel ?? 'Session', tone: 'violet', icon: 'settings' };
    case 'focus':
      return { label: policy.modeLabel ?? (policy.reason === 'pomodoro-focus' ? 'Focus Session' : 'Focus Mode'), tone: 'green', icon: policy.reason === 'pomodoro-focus' ? 'timer' : 'book' };
    case 'break':
      return { label: 'Break', tone: 'amber', icon: 'coffee' };
    case 'free':
    default:
      return { label: 'Free Time', tone: 'slate', icon: 'clock' };
  }
}

function earliestWindow(a: NextWindow | null, b: NextWindow | null): NextWindow | null {
  if (!a) return b;
  if (!b) return a;
  return a.start.getTime() <= b.start.getTime() ? a : b;
}

/** Short "what's next" sentence for the popup based on the recurring schedule. */
export function describeNextActivity(
  snapshot: Pick<AppSnapshot, 'schedules' | 'policy' | 'sessionTypes'>,
  now: Date,
): string {
  const { policy, schedules, sessionTypes } = snapshot;
  if (policy.isHoliday) return 'Next: No scheduled activity.';

  const nextWindow = sessionTypes
    .map((type) => getNextWindowStart(schedules, type.id, now))
    .filter((window): window is NextWindow => window !== null)
    .reduce<NextWindow | null>((best, candidate) => earliestWindow(best, candidate), null);

  let activeEnd: Date | null = null;
  if (policy.activeSchedule) {
    const occurrence = getActiveOccurrence(policy.activeSchedule, now);
    if (occurrence && occurrence.end.getTime() > now.getTime()) activeEnd = occurrence.end;
  }

  if (activeEnd && (!nextWindow || activeEnd.getTime() <= nextWindow.start.getTime())) {
    return `Next: Free Time at ${formatTimeLocal(activeEnd)}.`;
  }
  if (nextWindow) {
    const label = sessionTypes.find((type) => type.id === nextWindow.schedule.type)?.name ?? nextWindow.schedule.type;
    return `Next: ${label} at ${formatTimeLocal(nextWindow.start)}.`;
  }
  return 'Next: No scheduled activity.';
}

function initialChoice(value: number, presets: readonly number[]): DurationChoice {
  return presets.includes(value) ? value : 'custom';
}

function parseDurationInput(choice: DurationChoice, customValue: string): number {
  if (choice !== 'custom') return choice;
  const trimmed = customValue.trim();
  if (!/^\d+$/.test(trimmed)) return Number.NaN;
  return Number(trimmed);
}

function idleSupportCopy(policy: PolicyResult, websitesCount: number): string {
  if (policy.isHoliday) {
    return 'Today is a holiday. Schedules and restrictions are paused, and holiday rules take priority over focus sessions.';
  }
  if (policy.mode === 'focus' || policy.mode === 'learning') {
    return 'Focus Mode is active. A timed focus session can add an automatic break.';
  }
  if (policy.mode === 'job-search') {
    return 'Job Search mode is active. During a focus session, all configured sites stay blocked until your break starts.';
  }
  if (policy.reason === 'free-strict') {
    return 'Strict free time keeps configured sites blocked. Start a focus session to add a timed break.';
  }
  if (websitesCount === 0) {
    return 'Free time — no restrictions active. Add websites in the dashboard to block them during focus sessions.';
  }
  return 'Free time — no restrictions active. Start a focus session to block your configured sites until the break.';
}

function DurationPicker({
  label,
  value,
  customValue,
  presets,
  min,
  max,
  unitLabel,
  onSelect,
  onCustomChange,
  disabled,
}: {
  label: string;
  value: DurationChoice;
  customValue: string;
  presets: readonly number[];
  min: number;
  max: number;
  unitLabel: string;
  onSelect: (next: DurationChoice) => void;
  onCustomChange: (next: string) => void;
  disabled: boolean;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="eyebrow">{label}</span>
        <span className="text-[10px] text-slate-500 dark:text-slate-400">
          {value === 'custom' ? 'Whole minutes' : `${value} min`}
        </span>
      </div>
      <div className={cn('grid gap-1', presets.length === 4 ? 'grid-cols-5' : 'grid-cols-4')}>
        {presets.map((preset) => {
          const selected = value === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onSelect(preset)}
              className={cn(
                'rounded-lg border px-1 py-1.5 text-[11px] font-bold leading-none transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-50',
                selected
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/60 dark:bg-emerald-400/15 dark:text-emerald-200'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:border-white/20',
              )}
            >
              {preset}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={value === 'custom'}
          disabled={disabled}
          onClick={() => onSelect('custom')}
          className={cn(
            'rounded-lg border px-1 py-1.5 text-[10.5px] font-bold leading-none transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-50',
            value === 'custom'
              ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/60 dark:bg-emerald-400/15 dark:text-emerald-200'
              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:border-white/20',
          )}
        >
          Custom
        </button>
      </div>
      {value === 'custom' ? (
        <div className="mt-1.5 flex items-center gap-2">
          <input
            type="number"
            min={min}
            max={max}
            step={1}
            inputMode="numeric"
            value={customValue}
            disabled={disabled}
            onChange={(event) => onCustomChange(event.target.value)}
            aria-label={`Custom ${unitLabel} duration in minutes`}
            placeholder={`${min}–${max}`}
            className="input input-sm w-24"
          />
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            minutes ({min}–{max})
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function PopupPanel() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const toast = useToast();
  const active = snapshot.pomodoro.active;
  const policy = snapshot.policy;
  const manualBreak = policy.mode === 'break' ? policy.activeBreak : null;
  const hasCountdown = Boolean(active) || Boolean(manualBreak);
  const tickingMs = useNow(1000, hasCountdown);
  const nowMs = hasCountdown ? tickingMs : Date.now();
  const now = new Date(nowMs);
  const todayKey = toLocalDateKey(now);
  const modeIndicator = getPopupModeIndicator(policy);

  const initialFocus = snapshot.pomodoro.preferences.focusMinutes;
  const initialBreak = snapshot.pomodoro.preferences.breakMinutes;
  const [focusChoice, setFocusChoice] = useState<DurationChoice>(() =>
    initialChoice(initialFocus, POMODORO_FOCUS_PRESETS),
  );
  const [focusCustom, setFocusCustom] = useState(() =>
    POMODORO_FOCUS_PRESETS.some((preset) => preset === initialFocus) ? '' : String(initialFocus),
  );
  const [breakChoice, setBreakChoice] = useState<DurationChoice>(() =>
    initialChoice(initialBreak, POMODORO_BREAK_PRESETS),
  );
  const [breakCustom, setBreakCustom] = useState(() =>
    POMODORO_BREAK_PRESETS.some((preset) => preset === initialBreak) ? '' : String(initialBreak),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'start' | 'pause' | 'resume' | 'end' | null>(null);
  const [todayReport, setTodayReport] = useState<AnalyticsReport | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getAnalytics({ from: todayKey, to: todayKey })
      .then((report) => {
        if (!cancelled) setTodayReport(report);
      })
      .catch(() => {
        if (!cancelled) setTodayReport(null);
      });
    return () => {
      cancelled = true;
    };
  }, [todayKey, snapshot.now]);

  const activeExpiryMs =
    active && active.status === 'active' && active.phaseEndsAt
      ? new Date(active.phaseEndsAt).getTime()
      : null;
  const manualBreakExpiryMs =
    !active && manualBreak ? new Date(manualBreak.expiresAt).getTime() : null;
  const watchedExpiryMs = activeExpiryMs ?? manualBreakExpiryMs;
  const expiryRefreshRef = useRef<number | null>(null);
  useEffect(() => {
    if (watchedExpiryMs === null) {
      expiryRefreshRef.current = null;
      return;
    }
    if (!Number.isFinite(watchedExpiryMs) || nowMs < watchedExpiryMs) return;
    if (expiryRefreshRef.current === watchedExpiryMs) return;
    expiryRefreshRef.current = watchedExpiryMs;
    void refresh();
  }, [watchedExpiryMs, nowMs, refresh]);

  const focusRemainingMs = active ? getPomodoroRemainingMs(active, nowMs) : 0;
  const focusProgress = active ? getPomodoroProgress(active, nowMs) : 0;
  const focusCountdown = formatCountdown(focusRemainingMs);

  const pomodoroBreakExpiryMs =
    active && active.phase === 'break' && active.breakEndsAt
      ? new Date(active.breakEndsAt).getTime()
      : null;
  const breakExpiryMs = pomodoroBreakExpiryMs ?? manualBreakExpiryMs;
  const breakRemainingMs =
    breakExpiryMs !== null ? Math.max(0, breakExpiryMs - nowMs) : 0;
  const breakStartedMs =
    active && active.phase === 'break'
      ? new Date(active.breakStartedAt ?? active.phaseStartedAt).getTime()
      : manualBreak
        ? new Date(manualBreak.startedAt).getTime()
        : null;
  const breakTotalMs =
    breakStartedMs !== null && breakExpiryMs !== null
      ? Math.max(1, breakExpiryMs - breakStartedMs)
      : 1;
  const breakProgress =
    breakExpiryMs !== null ? Math.min(1, Math.max(0, 1 - breakRemainingMs / breakTotalMs)) : 0;
  const breakCountdown = formatCountdown(breakRemainingMs);

  const isBreakCard = Boolean(active && active.phase === 'break') || Boolean(manualBreak);
  const isFocusSession = Boolean(active && active.phase === 'focus');

  const handleStart = async () => {
    if (busy) return;
    const focusMinutes = parseDurationInput(focusChoice, focusCustom);
    const breakMinutes = parseDurationInput(breakChoice, breakCustom);
    if (
      !Number.isInteger(focusMinutes) ||
      focusMinutes < MIN_POMODORO_FOCUS_MINUTES ||
      focusMinutes > MAX_POMODORO_FOCUS_MINUTES
    ) {
      setFormError(
        `Focus duration must be a whole number of minutes between ${MIN_POMODORO_FOCUS_MINUTES} and ${MAX_POMODORO_FOCUS_MINUTES}.`,
      );
      return;
    }
    if (
      !Number.isInteger(breakMinutes) ||
      breakMinutes < MIN_POMODORO_BREAK_MINUTES ||
      breakMinutes > MAX_POMODORO_BREAK_MINUTES
    ) {
      setFormError(
        `Break duration must be a whole number of minutes between ${MIN_POMODORO_BREAK_MINUTES} and ${MAX_POMODORO_BREAK_MINUTES}.`,
      );
      return;
    }
    setFormError(null);
    setBusy('start');
    try {
      await api.startPomodoro(focusMinutes, breakMinutes);
      await refresh();
      toast.success(`${focusMinutes}-minute focus session started.`);
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const handlePause = async () => {
    if (busy) return;
    setBusy('pause');
    try {
      await api.pausePomodoro();
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const handleResume = async () => {
    if (busy) return;
    setBusy('resume');
    try {
      await api.resumePomodoro();
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const handleEnd = async () => {
    if (busy) return;
    setBusy('end');
    try {
      await api.endPomodoro();
      await refresh();
      toast.info('Focus session ended. Your current schedule rules apply.');
    } catch (error) {
      toast.error(errorMessage(error));
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const focusBreakLabel = active
    ? `${active.breakDurationMinutes}-minute`
    : `${snapshot.pomodoro.preferences.breakMinutes}-minute`;

  return (
    <div className="popup-root ambient-grid flex flex-col bg-[#f4f7f5] dark:bg-[#070b0f]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/75 px-3 py-2.5 backdrop-blur dark:border-white/[0.06] dark:bg-slate-950/55">
        <div className="flex min-w-0 items-center gap-2">
          <BrandMark size={26} />
          <span className="text-[13px] font-bold leading-none tracking-tight text-slate-900 dark:text-white">
            {APP_NAME}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone={modeIndicator.tone}>
            <Icon name={modeIndicator.icon} size={11} strokeWidth={2.1} />
            {modeIndicator.label}
          </Badge>
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
            aria-label={snapshot.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={snapshot.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={() => {
              void api
                .setTheme(snapshot.theme === 'dark' ? 'light' : 'dark')
                .then(() => refresh())
                .catch((error) => toast.error(errorMessage(error)));
            }}
          >
            <Icon name={snapshot.theme === 'dark' ? 'sun' : 'moon'} size={15} />
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 pb-3.5 pt-3">
        {isFocusSession && active ? (
          <section
            className="relative overflow-hidden rounded-2xl border border-emerald-300/60 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-3.5 shadow-sm dark:border-emerald-400/20 dark:from-emerald-400/[0.13] dark:via-slate-900/85 dark:to-teal-400/[0.05]"
            aria-label="Focus session timer"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="eyebrow text-emerald-700 dark:text-emerald-300">FOCUS SESSION</p>
                  {active.status === 'paused' ? <Badge tone="amber">Paused</Badge> : null}
                </div>
                <p
                  className="mono mt-2 text-[46px] font-bold leading-none tracking-tight text-slate-900 dark:text-white"
                  role="timer"
                  aria-live="off"
                >
                  {focusCountdown}
                </p>
                <p className="mt-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Until your {focusBreakLabel} break
                </p>
                <p className="sr-only">{focusCountdown} remaining until your break</p>
              </div>
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                aria-hidden="true"
              >
                <Icon name="timer" size={20} />
              </span>
            </div>

            <div
              className="mt-3 h-2 w-full overflow-hidden rounded-full bg-emerald-200/70 dark:bg-white/[0.08]"
              role="progressbar"
              aria-label="Focus progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(focusProgress * 100)}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-1000 ease-linear"
                style={{ width: `${Math.round(focusProgress * 100)}%` }}
              />
            </div>

            {policy.isHoliday ? (
              <p className="mt-2.5 rounded-lg border border-sky-200/80 bg-sky-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/[0.07] dark:text-sky-100">
                Holiday rules take priority today, so sites stay unblocked during this timer.
              </p>
            ) : (
              <p className="mt-2.5 text-[10.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                {active.status === 'paused'
                  ? 'Timer paused. Restrictions stay active until you resume or end the session.'
                  : 'Configured sites stay blocked. Your break starts automatically at 00:00.'}
              </p>
            )}

            <div className="mt-3 flex items-center gap-2">
              {active.status === 'paused' ? (
                <Button
                  variant="primary"
                  fullWidth
                  loading={busy === 'resume'}
                  disabled={busy !== null}
                  onClick={() => void handleResume()}
                  icon={<Icon name="timer" size={15} />}
                >
                  Resume session
                </Button>
              ) : (
                <Button
                  variant="primary"
                  fullWidth
                  loading={busy === 'pause'}
                  disabled={busy !== null}
                  onClick={() => void handlePause()}
                >
                  Pause session
                </Button>
              )}
              <Button
                variant="danger-ghost"
                loading={busy === 'end'}
                disabled={busy !== null}
                onClick={() => void handleEnd()}
              >
                End session
              </Button>
            </div>
          </section>
        ) : isBreakCard ? (
          <section
            className="relative overflow-hidden rounded-2xl border border-amber-300/60 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-3.5 shadow-sm dark:border-amber-400/20 dark:from-amber-400/[0.12] dark:via-slate-900/85 dark:to-orange-400/[0.05]"
            aria-label="Break timer"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="eyebrow text-amber-700 dark:text-amber-300">BREAK</p>
                <p
                  className="mono mt-2 text-[46px] font-bold leading-none tracking-tight text-slate-900 dark:text-white"
                  role="timer"
                  aria-live="off"
                >
                  {breakCountdown}
                </p>
                <p className="mt-1.5 text-sm font-semibold text-amber-900 dark:text-amber-100">
                  Enjoy your break.
                </p>
                <p className="sr-only">{breakCountdown} remaining break time</p>
              </div>
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              >
                <Icon name="coffee" size={20} />
              </span>
            </div>

            <div
              className="mt-3 h-2 w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-white/[0.08]"
              role="progressbar"
              aria-label="Break progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(breakProgress * 100)}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500 transition-[width] duration-1000 ease-linear"
                style={{ width: `${Math.round(breakProgress * 100)}%` }}
              />
            </div>
            <p className="mt-2.5 text-[10.5px] leading-relaxed text-slate-600 dark:text-slate-300">
              {breakRemainingMs > 0 ? 'Remaining break time' : 'Break finished — re-evaluating your schedule…'}
            </p>
            {policy.isHoliday ? (
              <p className="mt-2 rounded-lg border border-sky-200/80 bg-sky-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/[0.07] dark:text-sky-100">
                Holiday rules still override schedules and breaks today.
              </p>
            ) : null}
          </section>
        ) : (
          <section className="surface p-3.5" aria-label="Start a focus session">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1 className="text-[13px] font-bold tracking-tight text-slate-900 dark:text-white">
                  Start Focus Session
                </h1>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {idleSupportCopy(policy, snapshot.websites.length)}
                </p>
              </div>
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                aria-hidden="true"
              >
                <Icon name="timer" size={16} />
              </span>
            </div>

            <div className="mt-3 space-y-2.5">
              <DurationPicker
                label="Focus"
                value={focusChoice}
                customValue={focusCustom}
                presets={POMODORO_FOCUS_PRESETS}
                min={MIN_POMODORO_FOCUS_MINUTES}
                max={MAX_POMODORO_FOCUS_MINUTES}
                unitLabel="focus"
                disabled={busy !== null}
                onSelect={(next) => {
                  setFocusChoice(next);
                  setFormError(null);
                }}
                onCustomChange={(next) => {
                  setFocusCustom(next);
                  setFormError(null);
                }}
              />
              <DurationPicker
                label="Break"
                value={breakChoice}
                customValue={breakCustom}
                presets={POMODORO_BREAK_PRESETS}
                min={MIN_POMODORO_BREAK_MINUTES}
                max={MAX_POMODORO_BREAK_MINUTES}
                unitLabel="break"
                disabled={busy !== null}
                onSelect={(next) => {
                  setBreakChoice(next);
                  setFormError(null);
                }}
                onCustomChange={(next) => {
                  setBreakCustom(next);
                  setFormError(null);
                }}
              />
            </div>

            {formError ? (
              <p className="mt-2 text-[11px] font-medium text-rose-600 dark:text-rose-300" role="alert">
                {formError}
              </p>
            ) : null}

            <Button
              variant="primary"
              fullWidth
              className="mt-3"
              loading={busy === 'start'}
              disabled={busy !== null}
              onClick={() => void handleStart()}
              icon={<Icon name="timer" size={16} />}
            >
              Start Focus Session
            </Button>
            <p className="mt-2 text-center text-[10px] text-slate-500 dark:text-slate-400">
              No administrator password needed. Breaks use your chosen length.
            </p>
          </section>
        )}

        <section className="surface px-3 py-2.5" aria-label="Today’s summary">
          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.08em] text-slate-500 dark:text-slate-400">
                Blocked attempts today
              </p>
              <p className="mt-1 text-base font-bold leading-none text-rose-600 dark:text-rose-300">
                {todayReport ? todayReport.totals.blockedAttempts : '—'}
              </p>
            </div>
            <div>
              <p className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.08em] text-slate-500 dark:text-slate-400">
                Learning time today
              </p>
              <p className="mt-1 text-base font-bold leading-none text-emerald-600 dark:text-emerald-300">
                {todayReport ? formatDurationMinutes(todayReport.totals.learningMinutes) : '—'}
              </p>
            </div>
            <div>
              <p className="text-[9.5px] font-bold uppercase leading-tight tracking-[0.08em] text-slate-500 dark:text-slate-400">
                Break time today
              </p>
              <p className="mt-1 text-base font-bold leading-none text-amber-600 dark:text-amber-300">
                {todayReport ? formatDurationMinutes(todayReport.totals.breakMinutes) : '—'}
              </p>
            </div>
          </div>
        </section>

        <section
          className="surface flex items-center gap-2.5 px-3 py-2.5"
          aria-label="What’s next"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300"
            aria-hidden="true"
          >
            <Icon name="calendar" size={15} />
          </span>
          <p className="text-[11.5px] font-semibold leading-snug text-slate-800 dark:text-slate-100">
            {describeNextActivity(snapshot, now)}
          </p>
        </section>

        <button
          type="button"
          onClick={() => openExtensionTab('plan-tasks')}
          className="w-full rounded-xl border border-slate-200/80 px-3 py-2 text-left text-[11px] font-semibold text-slate-600 hover:border-emerald-400/40 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 dark:border-white/[0.08] dark:text-slate-300 dark:hover:text-emerald-300"
        >
          {active ? 'Add or review session tasks →' : 'Plan tasks for a focus session →'}
        </button>

        <button
          type="button"
          onClick={() => openExtensionTab('dashboard')}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-bold text-emerald-700 transition hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 dark:text-emerald-300 dark:hover:bg-emerald-400/10"
        >
          Open Full Dashboard →
        </button>
      </main>
    </div>
  );
}
