import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Segmented } from '../../components/ui/Segmented';
import { StatCard } from '../../components/ui/StatCard';
import { Spinner } from '../../components/ui/Spinner';
import { WEBSITE_CATEGORY_TONES } from '../../features/websites/websiteMeta';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useNow } from '../../hooks/useNow';
import { MAX_ANALYTICS_DAYS } from '../../services/analytics.service';
import { WEBSITE_CATEGORY_LABELS } from '../../services/domain.service';
import { api } from '../../services/messaging.service';
import type { AnalyticsReport } from '../../types';
import {
  addDaysToKey,
  daysBetweenInclusive,
  formatDateKeyShort,
  formatDurationMinutes,
  isValidDateKey,
  toLocalDateKey,
} from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

type RangeMode = 'today' | '7d' | '30d' | 'custom';

const RANGE_OPTIONS: { value: RangeMode; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'custom', label: 'Custom' },
];

interface TooltipEntry {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white/95 px-2.5 py-2 text-[11px] shadow-lg dark:border-white/10 dark:bg-slate-900/95">
      {label !== undefined ? (
        <p className="mb-1 font-bold text-slate-900 dark:text-white">{String(label)}</p>
      ) : null}
      <ul className="space-y-0.5">
        {payload.map((entry, index) => (
          <li key={`${String(entry.dataKey ?? entry.name ?? index)}`} className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-sm"
              style={{ backgroundColor: entry.color ?? '#10b981' }}
            />
            <span>{String(entry.name ?? '')}:</span>
            <span className="mono font-bold text-slate-900 dark:text-white">{String(entry.value ?? 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const AXIS_TICK = { fontSize: 10, fill: 'currentColor' } as const;
const CHART_WRAPPER = 'h-44 w-full text-slate-500 dark:text-slate-400';

function ChartCard({
  title,
  subtitle,
  children,
  empty,
  emptyLabel,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  empty: boolean;
  emptyLabel: string;
}) {
  return (
    <section className="surface p-3.5">
      <h2 className="section-title">{title}</h2>
      {subtitle ? <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</p> : null}
      {empty ? (
        <div className="mt-2">
          <EmptyState icon="chart" title="Nothing to chart yet" description={emptyLabel} />
        </div>
      ) : (
        <div className={`mt-3 ${CHART_WRAPPER}`}>{children}</div>
      )}
    </section>
  );
}

function validateCustomRange(from: string, to: string, todayKey: string): string | null {
  if (!isValidDateKey(from) || !isValidDateKey(to)) return 'Choose both a start and an end date.';
  if (from > to) return 'The start date must be on or before the end date.';
  if (from > todayKey) return 'Reports cannot start in the future.';
  const effectiveTo = to > todayKey ? todayKey : to;
  if (daysBetweenInclusive(from, effectiveTo) > MAX_ANALYTICS_DAYS) {
    return `Choose a range of ${MAX_ANALYTICS_DAYS} days or fewer.`;
  }
  return null;
}

export function AnalyticsPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const nowMs = useNow(60_000);
  const todayKey = toLocalDateKey(new Date(nowMs));

  const [mode, setMode] = useState<RangeMode>('7d');
  const [customFrom, setCustomFrom] = useState(() => addDaysToKey(todayKey, -13));
  const [customTo, setCustomTo] = useState(todayKey);
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestSeq = useRef(0);

  const range = useMemo(() => {
    switch (mode) {
      case 'today':
        return { from: todayKey, to: todayKey };
      case '7d':
        return { from: addDaysToKey(todayKey, -6), to: todayKey };
      case '30d':
        return { from: addDaysToKey(todayKey, -29), to: todayKey };
      default: {
        const effectiveTo = customTo > todayKey ? todayKey : customTo;
        return { from: customFrom, to: effectiveTo };
      }
    }
  }, [mode, todayKey, customFrom, customTo]);

  const customError = mode === 'custom' ? validateCustomRange(customFrom, customTo, todayKey) : null;

  useEffect(() => {
    if (customError) {
      setLoading(false);
      return;
    }
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setLoading(true);
    setError(null);
    api
      .getAnalytics(range)
      .then((next) => {
        if (requestSeq.current !== seq) return;
        setReport(next);
        setLoading(false);
      })
      .catch((caught) => {
        if (requestSeq.current !== seq) return;
        setError(errorMessage(caught, 'Focusory could not build this report.'));
        setLoading(false);
      });
  }, [range.from, range.to, customError, refreshNonce, snapshot.now]);

  const totals = report?.totals;
  const plannedTasks = report ? snapshot.tasks.filter((task) => task.plannedDate !== null && task.plannedDate >= report.range.from && task.plannedDate <= report.range.to) : [];
  const plannedCompleted = plannedTasks.filter((task) => task.status === 'completed').length;
  const plannedPending = plannedTasks.filter((task) => task.status === 'pending' || task.status === 'in-progress' || task.status === 'postponed').length;
  const plannedSkipped = plannedTasks.filter((task) => task.status === 'skipped').length;
  const rangeDays = report ? daysBetweenInclusive(report.range.from, report.range.to) : 0;
  const maxWebsiteAttempts = report?.byWebsite[0]?.attempts ?? 1;
  const maxCategoryAttempts = report ? Math.max(1, ...report.byCategory.map((row) => row.attempts)) : 1;
  const visibleWebsites = report ? report.byWebsite.slice(0, 10) : [];
  const hasDailyBlocked = Boolean(report && report.daily.some((point) => point.blockedAttempts > 0));
  const hasDailyTime = Boolean(
    report && report.daily.some((point) => point.learningMinutes > 0 || point.breakMinutes > 0),
  );
  const hasWeeklyAttempts = Boolean(report && report.weeklyAttempts.some((point) => point.attempts > 0));
  const hasWeeklyProductivity = Boolean(
    report &&
      report.weeklyProductivity.some(
        (point) => point.learningMinutes > 0 || point.breakMinutes > 0 || point.completedTasks > 0,
      ),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Analytics"
        subtitle="How restrictions, protected time, breaks, and captured tasks add up on this device."
        actions={
          <Button
            size="sm"
            variant="ghost"
            icon={<Icon name="refresh" size={14} />}
            loading={loading}
            onClick={() => {
              setRefreshNonce((value) => value + 1);
              void refresh();
            }}
          >
            Refresh
          </Button>
        }
      />

      <div className="space-y-2.5">
        <Segmented<RangeMode> ariaLabel="Analytics date range" value={mode} onChange={setMode} options={RANGE_OPTIONS} size="sm" />
        {mode === 'custom' ? (
          <div className="surface grid grid-cols-2 gap-2.5 p-3">
            <div>
              <label htmlFor="analytics-from" className="label">
                From
              </label>
              <input
                id="analytics-from"
                type="date"
                className="input input-sm"
                value={customFrom}
                max={customTo || todayKey}
                onChange={(event) => setCustomFrom(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="analytics-to" className="label">
                To
              </label>
              <input
                id="analytics-to"
                type="date"
                className="input input-sm"
                value={customTo}
                min={customFrom || undefined}
                max={todayKey}
                onChange={(event) => setCustomTo(event.target.value)}
              />
            </div>
            <p className="col-span-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Up to {MAX_ANALYTICS_DAYS} days, ending today or earlier. Weekly trend charts always show recent
              weeks ending with the current week.
            </p>
          </div>
        ) : null}
      </div>

      <Notice tone="info" icon="info">
        <strong className="font-semibold">How to read these numbers:</strong> blocked attempts are counts of visits
        prevented, not time wasted. Learning time is scheduled protected time that has elapsed — Focusory cannot
        measure attention, effort, or learning quality. Break time is counted separately.
      </Notice>

      {customError ? (
        <Notice tone="warning" icon="alert">
          {customError}
        </Notice>
      ) : error ? (
        <Notice tone="danger" icon="alert">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => setRefreshNonce((value) => value + 1)}>
              Try again
            </Button>
          </div>
        </Notice>
      ) : !report ? (
        <div className="surface flex items-center justify-center gap-2 py-10 text-sm text-slate-500 dark:text-slate-400">
          <Spinner size={16} />
          Building your report…
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              {formatDateKeyShort(report.range.from)} – {formatDateKeyShort(report.range.to)} · {rangeDays}{' '}
              {rangeDays === 1 ? 'day' : 'days'}
              {report.range.to !== range.to ? ' (ending today)' : ''}
            </span>
            {loading ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner size={12} /> Updating…
              </span>
            ) : null}
          </div>

          {totals ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <StatCard
                label="Blocked"
                value={totals.blockedAttempts}
                hint="visits prevented"
                tone="red"
                icon={<Icon name="shieldOff" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Learning time"
                value={formatDurationMinutes(totals.learningMinutes)}
                hint="scheduled protected time"
                tone="green"
                icon={<Icon name="book" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Break time"
                value={formatDurationMinutes(totals.breakMinutes)}
                hint="time on breaks"
                tone="amber"
                icon={<Icon name="coffee" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Focus sessions"
                value={totals.focusSessions}
                hint="learning sessions that began"
                tone="green"
                icon={<Icon name="clock" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Tasks completed"
                value={totals.completedTasks}
                hint="marked complete in range"
                tone="blue"
                icon={<Icon name="check" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Tasks captured"
                value={totals.tasksCaptured}
                hint="distractions written down"
                tone="slate"
                icon={<Icon name="flag" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Pending tasks"
                value={totals.pendingTasks}
                hint="still in your inbox"
                tone="amber"
                icon={<Icon name="tasks" size={15} />}
                className="!p-2.5"
              />
              <StatCard
                label="Holidays"
                value={totals.holidayCount}
                hint="schedule-free days in range"
                tone="blue"
                icon={<Icon name="sun" size={15} />}
                className="!p-2.5"
              />
            </div>
          ) : null}

          <section className="surface p-3.5" aria-label="Planned task analytics">
            <h2 className="section-title">Planned task progress</h2>
            {plannedTasks.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No tasks planned for this date range.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span>Planned <strong>{plannedTasks.length}</strong></span>
                <span>Completed <strong>{plannedCompleted}</strong></span>
                <span>Pending <strong>{plannedPending}</strong></span>
                <span>Skipped <strong>{plannedSkipped}</strong></span>
                <span>Completion <strong>{Math.round((plannedCompleted / plannedTasks.length) * 100)}%</strong></span>
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-500">Task completion is a count of statuses, not a measure of work quality.</p>
          </section>

          <ChartCard
            title="Daily blocked attempts"
            subtitle="Each bar counts prevented visits to restricted websites."
            empty={!hasDailyBlocked}
            emptyLabel="No blocked attempts were recorded in this date range."
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.daily} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.15} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={14} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={34} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
                <Bar dataKey="blockedAttempts" name="Blocked attempts" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <section className="surface p-3.5">
            <h2 className="section-title">Website-wise blocked attempts</h2>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Which restricted sites pulled at you most during this range.
            </p>
            {visibleWebsites.length === 0 ? (
              <div className="mt-2">
                <EmptyState
                  icon="globe"
                  title="No blocked visits yet"
                  description="Once a restricted site is blocked during a session, it appears here with a count of prevented visits."
                />
              </div>
            ) : (
              <>
                <ul className="mt-3 space-y-2.5">
                  {visibleWebsites.map((row) => (
                    <li key={row.domain}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{row.label}</span>
                          {row.label !== row.domain ? (
                            <span className="mono ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">{row.domain}</span>
                          ) : null}
                          <Badge tone={WEBSITE_CATEGORY_TONES[row.category]} className="ml-1.5 !py-0 !text-[10px]">
                            {WEBSITE_CATEGORY_LABELS[row.category]}
                          </Badge>
                        </div>
                        <span className="mono shrink-0 text-xs font-bold text-slate-900 dark:text-white">
                          {row.attempts}
                          <span className="ml-1 font-medium text-slate-400">
                            {totals && totals.blockedAttempts > 0
                              ? `${Math.round((row.attempts / totals.blockedAttempts) * 100)}%`
                              : ''}
                          </span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-rose-400 to-rose-500"
                          style={{ width: `${Math.max(4, Math.round((row.attempts / maxWebsiteAttempts) * 100))}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                {report.byWebsite.length > visibleWebsites.length ? (
                  <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Showing the top {visibleWebsites.length} of {report.byWebsite.length} websites.
                  </p>
                ) : null}
              </>
            )}

            <div className="mt-4 border-t border-slate-200/80 pt-3 dark:border-white/[0.07]">
              <h3 className="eyebrow">Category-wise blocked attempts</h3>
              {report.byCategory.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No blocked visits in this range.
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2.5">
                  {report.byCategory.map((row) => (
                    <li key={row.category}>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <Badge tone={WEBSITE_CATEGORY_TONES[row.category]}>{WEBSITE_CATEGORY_LABELS[row.category]}</Badge>
                        <span className="mono font-bold text-slate-900 dark:text-white">
                          {row.attempts}
                          <span className="ml-1 font-medium text-slate-400">
                            {totals && totals.blockedAttempts > 0
                              ? `${Math.round((row.attempts / totals.blockedAttempts) * 100)}%`
                              : ''}
                          </span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-400 to-rose-500"
                          style={{ width: `${Math.max(4, Math.round((row.attempts / maxCategoryAttempts) * 100))}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <ChartCard
            title="Learning vs break minutes"
            subtitle="Protected learning time compared with break minutes per day."
            empty={!hasDailyTime}
            emptyLabel="No scheduled learning time or breaks fall in this date range."
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.daily} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.15} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={14} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={34} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
                <Legend wrapperStyle={{ fontSize: 10, paddingTop: 4 }} iconSize={8} />
                <Bar dataKey="learningMinutes" name="Learning minutes" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={20} />
                <Bar dataKey="breakMinutes" name="Break minutes" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title="Weekly blocked attempts"
            subtitle="Last 8 weeks (Monday–Sunday), ending with the current week."
            empty={!hasWeeklyAttempts}
            emptyLabel="No blocked attempts have been recorded in the last eight weeks."
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.weeklyAttempts} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.15} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} interval={0} />
                <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={34} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
                <Bar dataKey="attempts" name="Blocked attempts" fill="#fb7185" radius={[4, 4, 0, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title="Weekly productivity trend"
            subtitle="Last 6 weeks: scheduled learning minutes, break minutes, and completed tasks."
            empty={!hasWeeklyProductivity}
            emptyLabel="Add a schedule or complete a task to start building a trend."
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={report.weeklyProductivity} margin={{ top: 6, right: -14, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.15} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} interval={0} />
                <YAxis yAxisId="minutes" allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={34} />
                <YAxis
                  yAxisId="tasks"
                  orientation="right"
                  allowDecimals={false}
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  width={26}
                />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
                <Legend wrapperStyle={{ fontSize: 10, paddingTop: 4 }} iconSize={8} />
                <Bar yAxisId="minutes" dataKey="learningMinutes" name="Learning minutes" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={18} />
                <Bar yAxisId="minutes" dataKey="breakMinutes" name="Break minutes" fill="#f59e0b" radius={[3, 3, 0, 0]} maxBarSize={18} />
                <Line
                  yAxisId="tasks"
                  type="monotone"
                  dataKey="completedTasks"
                  name="Completed tasks"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={{ r: 2.5, strokeWidth: 0, fill: '#38bdf8' }}
                  activeDot={{ r: 4 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartCard>

          <p className="px-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Weekly charts always cover the recent weeks leading up to today. Focus sessions count scheduled learning
            sessions whose start time elapsed — this reflects protected time, not verified study. Your data never
            leaves this browser.
          </p>
        </>
      )}
    </div>
  );
}
