import { useEffect, useRef } from 'react';
import { Icon } from '../components/ui/Icon';
import { Spinner } from '../components/ui/Spinner';
import { useAdminGuard } from '../hooks/AdminGuardProvider';
import { useExtension } from '../hooks/ExtensionProvider';
import { useNow } from '../hooks/useNow';
import { useToast } from '../hooks/ToastProvider';
import { api } from '../services/messaging.service';
import { cn } from '../utils/cn';

export function AuthControl({ compact = false }: { compact?: boolean }) {
  const { snapshot, refresh } = useExtension();
  const { ensureUnlocked } = useAdminGuard();
  const toast = useToast();
  const unlocked = Boolean(snapshot?.auth.unlocked && snapshot.auth.unlockedUntil);
  const now = useNow(1000, unlocked);
  const expiredRefreshFor = useRef<number | null>(null);

  const unlockedUntil = snapshot?.auth.unlockedUntil ?? null;
  const remainingSeconds =
    unlocked && unlockedUntil !== null ? Math.max(0, Math.ceil((unlockedUntil - now) / 1000)) : 0;
  const activelyUnlocked = unlocked && remainingSeconds > 0;

  useEffect(() => {
    if (!unlocked || unlockedUntil === null) return;
    if (now < unlockedUntil) return;
    if (expiredRefreshFor.current === unlockedUntil) return;
    expiredRefreshFor.current = unlockedUntil;
    void refresh();
  }, [unlocked, unlockedUntil, now, refresh]);

  const handleUnlockClick = async () => {
    try {
      await ensureUnlocked();
    } catch {
      toast.error('Could not open the unlock prompt.');
    }
  };

  const handleLock = async () => {
    try {
      await api.lock();
      await refresh();
      toast.info('Settings locked.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not lock settings.');
    }
  };

  if (activelyUnlocked) {
    if (compact) {
      return (
        <button
          type="button"
          onClick={handleLock}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-emerald-300/60 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300 dark:hover:bg-emerald-400/15"
          title={`Settings unlocked for ${remainingSeconds}s — click to lock`}
          aria-label={`Settings unlocked for ${remainingSeconds} seconds. Lock settings.`}
        >
          <Icon name="unlock" size={13} />
          <span className="mono">{remainingSeconds}s</span>
        </button>
      );
    }
    return (
      <div className="flex items-center gap-1.5 rounded-xl border border-emerald-300/60 bg-emerald-50 py-1 pl-2.5 pr-1 text-xs font-semibold text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300">
        <Icon name="unlock" size={14} />
        <span>Unlocked</span>
        <span className="mono rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px]">{remainingSeconds}s</span>
        <button
          type="button"
          onClick={handleLock}
          className="ml-1 inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-emerald-800 transition hover:bg-emerald-500/15 dark:text-emerald-200"
          aria-label="Lock settings now"
        >
          <Icon name="lock" size={12} />
          Lock
        </button>
      </div>
    );
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={handleUnlockClick}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-white"
        title="Unlock administrator settings"
        aria-label="Unlock administrator settings"
      >
        <Icon name="lock" size={16} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleUnlockClick}
      className="btn btn-secondary btn-sm"
      title="Unlock administrator settings"
    >
      <Icon name="lock" size={13} />
      Unlock settings
    </button>
  );
}

export function ThemeToggleButton() {
  const { snapshot, refresh } = useExtension();
  const toast = useToast();
  const theme = snapshot?.theme ?? 'dark';
  const handleToggle = async () => {
    try {
      await api.setTheme(theme === 'dark' ? 'light' : 'dark');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not change the theme.');
    }
  };
  return (
    <button
      type="button"
      className="btn-icon h-8 w-8"
      onClick={handleToggle}
      aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
    </button>
  );
}

export function RefreshButton() {
  const { refresh, refreshing } = useExtension();
  return (
    <button
      type="button"
      className="btn-icon h-8 w-8"
      onClick={() => void refresh()}
      aria-label="Refresh FocusGuard"
      title="Refresh"
      disabled={refreshing}
    >
      {refreshing ? <Spinner size={14} /> : <Icon name="refresh" size={15} className={cn(refreshing && 'animate-spin')} />}
    </button>
  );
}
