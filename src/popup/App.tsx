import { lazy, Suspense } from 'react';
import { BrandMark, Icon } from '../components/ui/Icon';
import { Button } from '../components/ui/Button';
import { ModeBadge } from '../components/ModeBadge';
import { Spinner } from '../components/ui/Spinner';
import { useExtension } from '../hooks/ExtensionProvider';
import { NAV_SECTIONS, useHashRoute, type SectionId } from '../navigation';
import { cn } from '../utils/cn';
import { AuthControl, RefreshButton, ThemeToggleButton } from './AuthControl';
import { Onboarding } from './Onboarding';
import { BreaksPage } from './pages/BreaksPage';
import { DashboardPage } from './pages/DashboardPage';
import { HolidaysPage } from './pages/HolidaysPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import { WebsitesPage } from './pages/WebsitesPage';

export type ViewMode = 'popup' | 'tab';

/**
 * Charts pull in Recharts, which is by far the largest dependency. Loading the
 * analytics screen on demand keeps the popup's initial bundle small.
 */
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })),
);

function AnalyticsLoading() {
  return (
    <div
      className="surface flex items-center justify-center gap-2 px-4 py-12 text-xs text-slate-500 dark:text-slate-400"
      role="status"
      aria-live="polite"
    >
      <Spinner size={16} />
      <span>Loading analytics…</span>
    </div>
  );
}

function renderSection(section: SectionId, navigate: (next: SectionId) => void) {
  switch (section) {
    case 'dashboard':
      return <DashboardPage onNavigate={navigate} />;
    case 'websites':
      return <WebsitesPage />;
    case 'schedules':
      return <SchedulesPage />;
    case 'tasks':
      return <TasksPage />;
    case 'breaks':
      return <BreaksPage />;
    case 'holidays':
      return <HolidaysPage />;
    case 'analytics':
      return (
        <Suspense fallback={<AnalyticsLoading />}>
          <AnalyticsPage />
        </Suspense>
      );
    case 'settings':
      return <SettingsPage />;
    default:
      return <DashboardPage onNavigate={navigate} />;
  }
}

function Splash({ mode }: { mode: ViewMode }) {
  return (
    <div
      className={cn(
        'ambient-grid flex flex-col items-center justify-center gap-3',
        mode === 'popup' ? 'popup-root' : 'min-h-screen',
      )}
      role="status"
      aria-live="polite"
    >
      <BrandMark size={44} />
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
        <Spinner size={14} />
        Loading FocusGuard…
      </div>
    </div>
  );
}

function FatalError({ mode, message, onRetry }: { mode: ViewMode; message: string | null; onRetry: () => void }) {
  return (
    <div
      className={cn(
        'ambient-grid flex flex-col items-center justify-center px-6 text-center',
        mode === 'popup' ? 'popup-root' : 'min-h-screen',
      )}
      role="alert"
    >
      <BrandMark size={44} />
      <h1 className="mt-4 text-base font-bold text-slate-900 dark:text-white">FocusGuard could not start</h1>
      <p className="mt-2 max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {message ?? 'The background service did not respond. Try reloading the extension view.'}
      </p>
      <Button className="mt-4" variant="primary" icon={<Icon name="refresh" size={15} />} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function PopupShell({ section, navigate }: { section: SectionId; navigate: (next: SectionId) => void }) {
  const { snapshot } = useExtension();
  if (!snapshot) return null;
  return (
    <div className="popup-root ambient-grid flex flex-col bg-[#f4f7f5] dark:bg-[#070b0f]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/70 px-3 py-2.5 backdrop-blur dark:border-white/[0.06] dark:bg-slate-950/50">
        <div className="flex min-w-0 items-center gap-2">
          <BrandMark size={28} />
          <div className="min-w-0">
            <p className="text-[13px] font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
              FocusGuard
            </p>
            <ModeBadge policy={snapshot.policy} className="mt-1 !px-1.5 !py-0 !text-[9.5px]" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <AuthControl compact />
          <ThemeToggleButton />
          <RefreshButton />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-5 pt-3.5">
        <div key={section} className="animate-fade-up">
          {renderSection(section, navigate)}
        </div>
      </main>

      <nav
        aria-label="Primary"
        className="shrink-0 border-t border-slate-200/80 bg-white/85 px-1.5 pb-1.5 pt-1 backdrop-blur dark:border-white/[0.06] dark:bg-slate-950/70"
      >
        <ul className="grid grid-cols-4 gap-0.5">
          {NAV_SECTIONS.map((item) => {
            const active = item.id === section;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => navigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={item.label}
                  data-section={item.id}
                  className={cn(
                    'flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold leading-none transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                    active
                      ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-100',
                  )}
                >
                  <Icon name={item.icon} size={16} strokeWidth={active ? 2.1 : 1.8} />
                  {item.shortLabel}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

function TabShell({ section, navigate }: { section: SectionId; navigate: (next: SectionId) => void }) {
  const { snapshot } = useExtension();
  if (!snapshot) return null;
  return (
    <div className="ambient-grid min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-[#f4f7f5]/85 backdrop-blur-xl dark:border-white/[0.06] dark:bg-[#070b0f]/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark size={32} />
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
                FocusGuard
              </p>
              <div className="mt-1">
                <ModeBadge policy={snapshot.policy} />
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <AuthControl />
            <ThemeToggleButton />
            <RefreshButton />
          </div>
        </div>
        <nav aria-label="Primary" className="no-scrollbar overflow-x-auto md:hidden">
          <ul className="flex gap-1 px-3 pb-2.5">
            {NAV_SECTIONS.map((item) => {
              const active = item.id === section;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => navigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    data-section={item.id}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                      active
                        ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-100',
                    )}
                  >
                    <Icon name={item.icon} size={14} />
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      <div className="mx-auto flex max-w-6xl gap-6 px-4 py-5 sm:px-6">
        <aside className="hidden w-52 shrink-0 md:block">
          <nav aria-label="Primary" className="sticky top-24">
            <ul className="space-y-1">
              {NAV_SECTIONS.map((item) => {
                const active = item.id === section;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      data-section={item.id}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                        active
                          ? 'bg-white text-emerald-700 shadow-sm ring-1 ring-emerald-500/15 dark:bg-white/[0.07] dark:text-emerald-300 dark:ring-emerald-400/15'
                          : 'text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-slate-100',
                      )}
                    >
                      <Icon name={item.icon} size={17} />
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-5 px-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-500">
              Local-first. Your rules, tasks, and analytics stay in this browser profile.
            </p>
          </nav>
        </aside>

        <main className="min-w-0 max-w-3xl flex-1">
          <div key={section} className="animate-fade-up">
            {renderSection(section, navigate)}
          </div>
        </main>
      </div>

      <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-[11px] text-slate-500 sm:px-6 dark:text-slate-500">
        FocusGuard 1.0.0 · No account, no server, no tracking
      </footer>
    </div>
  );
}

export function App({ mode }: { mode: ViewMode }) {
  const { snapshot, loading, error, refresh } = useExtension();
  const [section, navigate] = useHashRoute();

  if (loading && !snapshot) return <Splash mode={mode} />;
  if (!snapshot) return <FatalError mode={mode} message={error} onRetry={() => void refresh()} />;

  if (!snapshot.hasPassword || !snapshot.onboardingComplete) {
    return <Onboarding mode={mode} onFinished={() => navigate('dashboard')} />;
  }

  const activeSection: SectionId = NAV_SECTIONS.some((item) => item.id === section) ? section : 'dashboard';
  return mode === 'popup' ? (
    <PopupShell section={activeSection} navigate={navigate} />
  ) : (
    <TabShell section={activeSection} navigate={navigate} />
  );
}
