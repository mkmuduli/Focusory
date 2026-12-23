import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ModeBadge } from '../components/ModeBadge';
import { Button } from '../components/ui/Button';
import { BrandMark, Icon } from '../components/ui/Icon';
import { Spinner } from '../components/ui/Spinner';
import { parseAttemptedUrlFromBlockedPageHref } from '../background/rule-manager';
import { hostnameFromUrl } from '../services/domain.service';
import { api } from '../services/messaging.service';
import type { BlockedContext, PolicyResult, Schedule } from '../types';
import { errorMessage } from '../utils/errors';
import { openExtensionTab } from './openTab';
import { TaskCaptureForm } from './TaskCaptureForm';
import { APP_NAME } from '../config/brand';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; context: BlockedContext; schedules: Schedule[] };

function describeBlockReason(context: BlockedContext): string {
  switch (context.reason) {
    case 'learning-schedule':
      return context.scheduleName
        ? `“${context.scheduleName}” is in progress. Sites you chose to restrict stay blocked until the session ends.`
        : 'A learning session is in progress. Sites you chose to restrict stay blocked until it ends.';
    case 'job-search-schedule':
      return context.scheduleName
        ? `“${context.scheduleName}” is a job-search window, so only job-search sites are open. This one is not on that list.`
        : 'A job-search window is open, so only job-search sites are available. This one is not on that list.';
    case 'custom-schedule':
      return `“${context.scheduleName ?? 'Schedule type'}” is active. This website is not included in its allowed categories or sites.`;
    case 'pomodoro-focus':
      return 'Your Pomodoro focus session is in progress. Sites you chose to restrict stay blocked until the focus timer ends and your break begins.';
    case 'free-strict':
      return 'Strict free-time mode is on, so your restricted sites stay blocked even outside scheduled sessions.';
    case 'break':
      return 'Restrictions are paused during a break. If this page does not clear on its own, try again in a moment.';
    case 'free-relaxed':
    case 'holiday':
    default:
      return 'Your current focus policy marks this site as restricted.';
  }
}

/**
 * The blocked page only receives the policy mode and reason, not a full policy
 * snapshot. Build the minimal PolicyResult the shared badge needs so its label
 * stays consistent with the rest of the extension.
 */
function badgePolicyForContext(context: BlockedContext): PolicyResult {
  const syntheticSchedule: Schedule | null = context.scheduleName
    ? {
        id: 'blocked-page-context',
        name: context.scheduleName,
        type: context.mode === 'job-search' ? 'job-search' : context.mode === 'focus' ? 'focus' : 'custom',
        daysOfWeek: [],
        startTime: '00:00',
        endTime: '00:00',
        enabled: true,
        createdAt: '',
      }
    : null;
  return {
    mode: context.mode,
    modeLabel: context.modeLabel,
    reason: context.reason,
    isHoliday: context.isHoliday,
    holiday: null,
    activeSchedule: syntheticSchedule,
    activeSchedules: [],
    activeBreak: context.activeBreak,
    activePomodoro: null,
    blockedDomains: [],
    allowedCategories: [],
  };
}

function BrandHeader() {
  return (
    <header className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <BrandMark size={32} />
        <div className="leading-tight">
          <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">{APP_NAME}</p>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            Focus protection
          </p>
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => openExtensionTab('settings')}
        icon={<Icon name="settings" size={14} />}
      >
        {APP_NAME}
      </Button>
    </header>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="blocked-canvas min-h-screen text-slate-900 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-5 sm:px-6 sm:py-8">
        <BrandHeader />
        <main className="flex flex-1 flex-col justify-center py-8">{children}</main>
        <footer className="border-t border-slate-200/70 pt-4 text-[11px] leading-relaxed text-slate-500 dark:border-white/[0.06] dark:text-slate-400">
          Focusory runs entirely in your browser. Blocked attempts are counted on this device, never uploaded.
        </footer>
      </div>
    </div>
  );
}

export function BlockedPage() {
  const attemptedUrl = useMemo(
    () => parseAttemptedUrlFromBlockedPageHref(window.location.href),
    [],
  );
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });

    const load = async () => {
      try {
        // The runtime deduplicates repeated loads (including React StrictMode
        // double-effects) so one visit is counted as one blocked attempt.
        const [context, snapshot] = await Promise.all([
          api.openBlockedPage(attemptedUrl),
          api.getState().catch(() => null),
        ]);
        if (cancelled) return;
        document.documentElement.classList.toggle('dark', context.theme !== 'light');
        setState({
          status: 'ready',
          context,
          schedules: snapshot?.schedules ?? [],
        });
      } catch (error) {
        if (cancelled) return;
        setState({ status: 'error', message: errorMessage(error) });
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [attemptedUrl, reloadNonce]);

  const retry = useCallback(() => setReloadNonce((value) => value + 1), []);

  if (state.status === 'loading') {
    return (
      <Frame>
        <div className="surface flex flex-col items-center px-6 py-10 text-center" role="status" aria-live="polite">
          <Spinner size={26} />
          <p className="mt-4 text-sm font-semibold text-slate-700 dark:text-slate-200">
            Checking your focus rules…
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            This page stays on Focusory while your policy is evaluated.
          </p>
        </div>
      </Frame>
    );
  }

  if (state.status === 'error') {
    return (
      <Frame>
        <div className="surface px-5 py-8 text-center sm:px-8" role="alert">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-300">
            <Icon name="alert" size={22} />
          </span>
          <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            We couldn’t load this page
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {state.message}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            This tab does not link back to the site you tried to open. Try again, or open Focusory settings if the
            problem continues.
          </p>
          <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
            <Button variant="primary" onClick={retry} icon={<Icon name="refresh" size={15} />}>
              Try again
            </Button>
            <Button
              variant="secondary"
              onClick={() => openExtensionTab('settings')}
              icon={<Icon name="settings" size={15} />}
            >
              Open Focusory
            </Button>
          </div>
        </div>
      </Frame>
    );
  }

  const { context, schedules } = state;

  if (!context.blocked) {
    return (
      <Frame>
        <div className="surface px-5 py-8 text-center sm:px-8">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
            <Icon name="globe" size={22} />
          </span>
          <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            This site isn’t restricted right now
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Your policy has changed since this tab was redirected — for example a session ended, a break started, or
            today is a holiday. You can continue to the site.
          </p>
          <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
            {attemptedUrl ? (
              <a className="btn btn-primary" href={attemptedUrl}>
                Continue to {hostnameFromUrl(attemptedUrl) ?? 'site'}
                <Icon name="arrowRight" size={15} />
              </a>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => openExtensionTab('dashboard')}
              icon={<Icon name="shield" size={15} />}
            >
              Open Focusory
            </Button>
          </div>
        </div>
      </Frame>
    );
  }

  const attemptedHost = attemptedUrl ? hostnameFromUrl(attemptedUrl) : null;
  const siteLabel = context.websiteName || context.domain || attemptedHost || 'this website';
  const badgePolicy = badgePolicyForContext(context);

  return (
    <Frame>
      <div className="animate-fade-up space-y-4">
        <section className="surface p-5 sm:p-6" aria-labelledby="blocked-heading">
          <div className="flex flex-wrap items-center gap-2">
            <ModeBadge policy={badgePolicy} />
            <span className="chip !border-rose-300/60 !bg-rose-500/10 !text-rose-700 dark:!border-rose-400/25 dark:!text-rose-200">
              <Icon name="shieldOff" size={12} />
              Site blocked
            </span>
          </div>

          <h1
            id="blocked-heading"
            className="mt-4 text-balance text-3xl font-extrabold leading-[1.08] tracking-tight text-slate-900 sm:text-[2.6rem] dark:text-white"
          >
            Not right now. It's time to learn.
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            You tried to open{' '}
            <strong className="font-semibold text-slate-900 dark:text-white">{attemptedHost ?? siteLabel}</strong>
            {context.websiteName && attemptedHost && context.websiteName !== attemptedHost ? (
              <>
                {' '}
                <span className="text-slate-500 dark:text-slate-400">({context.websiteName})</span>
              </>
            ) : null}
            .
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {describeBlockReason(context)}
          </p>
        </section>

        <TaskCaptureForm context={context} attemptedUrl={attemptedUrl} schedules={schedules} />

        <p className="px-1 text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Blocking is enforced by Focusory at the browser level. Opening Focusory settings requires your admin
          password for any change.
        </p>
      </div>
    </Frame>
  );
}
