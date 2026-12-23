import { useEffect, useMemo, useRef, useState } from 'react';
import { getModeVisual, ModeBadge } from '../../components/ModeBadge';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon, type IconName } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useNow } from '../../hooks/useNow';
import { useToast } from '../../hooks/ToastProvider';
import type { SectionId } from '../../navigation';
import { getBreakAllowance } from '../../services/break.service';
import { api } from '../../services/messaging.service';
import { requestHostAccessForDomains } from '../../services/permissions.service';
import { getNextWindowStart } from '../../services/schedule.service';
import { getNextReminderAt, summarizePendingByCategory } from '../../services/task.service';
import type { AnalyticsReport, NextWindow, PolicyResult } from '../../types';
import {
  formatCountdown,
  formatDateTimeLocal,
  formatDurationMinutes,
  formatRelativeDay,
  formatTimeLocal,
  toLocalDateKey,
} from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

function modeCardClass(policy: PolicyResult): string {
  if (policy.isHoliday) {
    return 'border-sky-300/60 bg-gradient-to-br from-sky-50 via-white to-indigo-50 dark:border-sky-400/20 dark:from-sky-400/[0.12] dark:via-slate-900/80 dark:to-indigo-400/[0.06]';
  }
  switch (policy.mode) {
    case 'focus':
    case 'learning':
      return 'border-emerald-300/60 bg-gradient-to-br from-emerald-50 via-white to-teal-50 dark:border-emerald-400/20 dark:from-emerald-400/[0.14] dark:via-slate-900/80 dark:to-teal-400/[0.06]';
    case 'job-search':
      return 'border-sky-300/60 bg-gradient-to-br from-sky-50 via-white to-blue-50 dark:border-sky-400/20 dark:from-sky-400/[0.14] dark:via-slate-900/80 dark:to-blue-400/[0.06]';
    case 'custom':
      return 'border-violet-300/60 bg-gradient-to-br from-violet-50 via-white to-indigo-50 dark:border-violet-400/20 dark:from-violet-400/[0.14] dark:via-slate-900/80 dark:to-indigo-400/[0.06]';
    case 'break':
      return 'border-amber-300/60 bg-gradient-to-br from-amber-50 via-white to-orange-50 dark:border-amber-400/20 dark:from-amber-400/[0.14] dark:via-slate-900/80 dark:to-orange-400/[0.06]';
    default:
      return policy.reason === 'free-strict'
        ? 'border-emerald-300/50 bg-gradient-to-br from-emerald-50/70 via-white to-white dark:border-emerald-400/15 dark:from-emerald-400/[0.08] dark:via-slate-900/80 dark:to-slate-900/80'
        : 'border-slate-200 bg-gradient-to-br from-slate-50 via-white to-white dark:border-white/[0.08] dark:from-white/[0.06] dark:via-slate-900/80 dark:to-slate-900/80';
  }
}

function modeIconClass(policy: PolicyResult): string {
  if (policy.isHoliday || policy.mode === 'job-search') {
    return 'bg-sky-500/15 text-sky-700 dark:text-sky-300';
  }
  switch (policy.mode) {
    case 'custom':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300';
    case 'focus':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'learning':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'break':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
    default:
      return policy.reason === 'free-strict'
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : 'bg-slate-500/10 text-slate-600 dark:text-slate-300';
  }
}

function BreakCountdown({ expiresAt, onExpired }: { expiresAt: string; onExpired: () => void }) {
  const nowMs = useNow(1000, true);
  const remaining = Math.max(0, new Date(expiresAt).getTime() - nowMs);
  const fired = useRef(false);

  useEffect(() => {
    fired.current = false;
  }, [expiresAt]);

  useEffect(() => {
    if (remaining <= 0 && !fired.current) {
      fired.current = true;
      onExpired();
    }
  }, [remaining, onExpired]);

  return <span className="mono font-bold">{formatCountdown(remaining)}</span>;
}

function earliestWindow(a: NextWindow | null, b: NextWindow | null): NextWindow | null {
  if (!a) return b;
  if (!b) return a;
  return a.start.getTime() <= b.start.getTime() ? a : b;
}

export function DashboardPage({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const toast = useToast();
  const tickMs = useNow(1000, snapshot.policy.mode === 'break');
  const now = useMemo(() => new Date(tickMs), [tickMs]);
  const todayKey = toLocalDateKey(now);
  const policy = snapshot.policy;
  const visual = getModeVisual(policy);
  const modeIcon: IconName = visual.icon;

  const [todayReport, setTodayReport] = useState<AnalyticsReport | null>(null);
  const [restoring, setRestoring] = useState(false);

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

  const allowance = getBreakAllowance(snapshot.breaks, snapshot.settings.breakPolicy, now);
  const activeBreak = policy.mode === 'break' ? policy.activeBreak : null;

  const nextWindow = useMemo(() => {
    return snapshot.sessionTypes
      .map((type) => getNextWindowStart(snapshot.schedules, type.id, now))
      .filter((window): window is NextWindow => window !== null)
      .reduce<NextWindow | null>((best, candidate) => earliestWindow(best, candidate), null);
  }, [snapshot.schedules, snapshot.sessionTypes, now]);

  const pendingTasks = useMemo(
    () => snapshot.tasks.filter((task) => task.status === 'pending'),
    [snapshot.tasks],
  );
  const pendingSummary = useMemo(() => summarizePendingByCategory(snapshot.tasks), [snapshot.tasks]);
  const nextReminder = useMemo(() => getNextReminderAt(snapshot.tasks, now), [snapshot.tasks, now]);

  const missingAccess = useMemo(
    () => snapshot.websites.filter((website) => snapshot.hostPermissions[website.domain] === false),
    [snapshot.websites, snapshot.hostPermissions],
  );
  const missingDomains = missingAccess.map((website) => website.domain);

  const handleRestoreAccess = async () => {
    if (missingDomains.length === 0 || restoring) return;
    setRestoring(true);
    const granted = await requestHostAccessForDomains(missingDomains);
    if (granted) {
      try {
        await api.notifyHostPermissionsChanged();
        await refresh();
        toast.success('Browser access granted. Restrictions are enforced again.');
      } catch (error) {
        toast.error(errorMessage(error));
      }
    } else {
      toast.error('Browser access was not granted, so those sites still cannot be blocked.');
    }
    setRestoring(false);
  };

  const activeCount = policy.blockedDomains.length;
  const activeScheduleEnd =
    policy.activeSchedule && policy.mode !== 'break' && !policy.isHoliday
      ? (() => {
          try {
            const [hours, minutes] = policy.activeSchedule.endTime.split(':').map(Number);
            const end = new Date(now);
            end.setHours(hours ?? 0, minutes ?? 0, 0, 0);
            if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
            return formatTimeLocal(end);
          } catch {
            return null;
          }
        })()
      : null;

  return (
    <div className="space-y-4">
      <PageHeader title="Dashboard" subtitle={formatDateKeyHeading(now)} />

      {snapshot.storageRecoveredAt ? (
        <Notice tone="warning" icon="alert">
          Focusory found unreadable local data on {formatDateTimeLocal(snapshot.storageRecoveredAt)} and started
          with a clean state. A backup of the unreadable record was kept in extension storage.
        </Notice>
      ) : null}

      {missingAccess.length > 0 ? (
        <Notice tone="danger" icon="shieldOff">
          <div className="space-y-2">
            <p>
              <strong className="font-semibold">
                {missingAccess.length === 1
                  ? '1 website cannot be blocked'
                  : `${missingAccess.length} websites cannot be blocked`}
              </strong>{' '}
              because Brave has not granted Focusory browser access
              {policy.blockedDomains.some((entry) => missingDomains.includes(entry.domain)) &&
              policy.blockedDomains.length > 0
                ? ', including sites that should be restricted right now'
                : ''}
              :{' '}
              <span className="mono">
                {missingDomains.slice(0, 4).join(', ')}
                {missingDomains.length > 4 ? `, +${missingDomains.length - 4} more` : ''}
              </span>
              .
            </p>
            <Button
              size="sm"
              variant="secondary"
              loading={restoring}
              icon={<Icon name="shieldCheck" size={14} />}
              onClick={() => void handleRestoreAccess()}
            >
              Grant browser access
            </Button>
          </div>
        </Notice>
      ) : null}

      <section
        className={`relative overflow-hidden rounded-2xl border p-4 shadow-sm ${modeCardClass(policy)}`}
        aria-label="Current focus mode"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <ModeBadge policy={policy} />
              {activeScheduleEnd && policy.mode !== 'free' ? (
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  until {activeScheduleEnd}
                </span>
              ) : null}
              {policy.isHoliday ? <Badge tone="blue">Schedules paused</Badge> : null}
            </div>
            <h2 className="mt-2.5 text-xl font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
              {visual.headline}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{visual.support}</p>
          </div>
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${modeIconClass(policy)}`}
            aria-hidden="true"
          >
            <Icon name={modeIcon} size={22} />
          </span>
        </div>

        {activeBreak ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/60 bg-white/60 px-3 py-2.5 text-xs dark:border-amber-400/20 dark:bg-slate-950/30">
            <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <Icon name="coffee" size={14} className="text-amber-600 dark:text-amber-300" />
              Break ends in <BreakCountdown expiresAt={activeBreak.expiresAt} onExpired={() => void refresh()} />
            </span>
            <button
              type="button"
              className="text-[11px] font-bold text-amber-800 transition hover:underline dark:text-amber-200"
              onClick={() => onNavigate('breaks')}
            >
              Open breaks
            </button>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-900/[0.06] pt-3 text-[11px] text-slate-600 dark:border-white/[0.07] dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <Icon name="shield" size={13} />
            {activeCount === 0
              ? 'No sites restricted right now'
              : `${activeCount} ${activeCount === 1 ? 'site' : 'sites'} restricted right now`}
          </span>
          {policy.mode === 'job-search' ? (
            <span className="inline-flex items-center gap-1.5">
              <Icon name="briefcase" size={13} />
              Job-search sites allowed
            </span>
          ) : null}
        </div>
      </section>

      <section className="surface p-3.5" aria-label="Today at a glance">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">Today</h2>
          <button
            type="button"
            className="text-[11px] font-bold text-emerald-700 transition hover:underline dark:text-emerald-300"
            onClick={() => onNavigate('analytics')}
          >
            Open analytics
          </button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <MiniStat
            label="Blocked"
            value={todayReport ? String(todayReport.totals.blockedAttempts) : '—'}
            hint="visits prevented"
            tone="text-rose-600 dark:text-rose-300"
          />
          <MiniStat
            label="Learning"
            value={todayReport ? formatDurationMinutes(todayReport.totals.learningMinutes) : '—'}
            hint="scheduled time"
            tone="text-emerald-600 dark:text-emerald-300"
          />
          <MiniStat
            label="Breaks"
            value={todayReport ? formatDurationMinutes(todayReport.totals.breakMinutes) : '—'}
            hint="break time"
            tone="text-amber-600 dark:text-amber-300"
          />
        </div>
        <p className="mt-2.5 text-[10.5px] leading-relaxed text-slate-500 dark:text-slate-400">
          Blocked counts are prevented visits, not minutes lost. Learning time is protected time that was scheduled
          and elapsed — Focusory cannot measure attention or learning quality.
        </p>
      </section>

      <section className="surface p-3.5" aria-label="Next session and breaks">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="surface-subtle p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300">
                <Icon name="calendar" size={14} />
              </span>
              <p className="eyebrow">Next session</p>
            </div>
            {nextWindow ? (
              <>
                <p className="mt-2 text-xs font-bold text-slate-900 dark:text-white">{nextWindow.schedule.name}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {snapshot.sessionTypes.find((type) => type.id === nextWindow.schedule.type)?.name ?? nextWindow.schedule.type} ·{' '}
                  {formatRelativeDay(nextWindow.start, now)} – {formatTimeLocal(nextWindow.end)}
                </p>
              </>
            ) : (
              <>
                <p className="mt-2 text-xs font-bold text-slate-900 dark:text-white">No upcoming session</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Add a Focus Mode, Job Search, or custom schedule type so restrictions switch on automatically.
                </p>
              </>
            )}
            <button
              type="button"
              className="mt-2 text-[11px] font-bold text-emerald-700 transition hover:underline dark:text-emerald-300"
              onClick={() => onNavigate('schedules')}
            >
              Manage schedules
            </button>
          </div>

          <div className="surface-subtle p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
                <Icon name="coffee" size={14} />
              </span>
              <p className="eyebrow">Breaks today</p>
            </div>
            <p className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
              {allowance.remaining} of {allowance.limit} left
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {allowance.used} started · resets at midnight
            </p>
            <button
              type="button"
              className="mt-2 text-[11px] font-bold text-amber-700 transition hover:underline dark:text-amber-300"
              onClick={() => onNavigate('breaks')}
            >
              {activeBreak ? 'View active break' : 'Take a break'}
            </button>
          </div>
        </div>
      </section>

      <section className="surface p-3.5" aria-label="Task inbox summary">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">Distraction inbox</h2>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {pendingTasks.length === 0
                ? 'Nothing pending. Captured distractions will wait for you here.'
                : `${pendingTasks.length} pending ${pendingTasks.length === 1 ? 'task' : 'tasks'} captured during focus time.`}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => onNavigate('tasks')}>
            Open inbox
          </Button>
        </div>
        {pendingSummary.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {pendingSummary.map((group) => (
              <span key={group.category} className="chip">
                {group.label}
                <span className="mono ml-0.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  {group.count}
                </span>
              </span>
            ))}
          </div>
        ) : null}
        {nextReminder ? (
          <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Icon name="clock" size={12} />
            Next reminder: {formatRelativeDay(nextReminder, now)}
          </p>
        ) : null}
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="sm" icon={<Icon name="globe" size={14} />} onClick={() => onNavigate('websites')}>
          Websites
        </Button>
        <Button variant="secondary" size="sm" icon={<Icon name="calendar" size={14} />} onClick={() => onNavigate('schedules')}>
          Schedules
        </Button>
        <Button variant="secondary" size="sm" icon={<Icon name="sun" size={14} />} onClick={() => onNavigate('holidays')}>
          Holidays
        </Button>
        <Button variant="secondary" size="sm" icon={<Icon name="settings" size={14} />} onClick={() => onNavigate('settings')}>
          Settings
        </Button>
      </div>
    </div>
  );
}

function formatDateKeyHeading(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function MiniStat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone: string;
}) {
  return (
    <div className="surface-subtle px-2.5 py-2">
      <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-0.5 text-lg font-bold leading-tight tracking-tight ${tone}`}>{value}</p>
      <p className="mt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400">{hint}</p>
    </div>
  );
}
