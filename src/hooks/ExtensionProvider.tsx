import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../services/messaging.service';
import { STATE_DIRTY_MESSAGE, type StateDirtyMessage } from '../types/messages';
import type { AppSnapshot } from '../types';

interface ExtensionContextValue {
  snapshot: AppSnapshot | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  refresh: () => Promise<AppSnapshot | null>;
}

const ExtensionContext = createContext<ExtensionContextValue | null>(null);

function applyTheme(theme: 'dark' | 'light' | undefined) {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme !== 'light');
}

export function ExtensionProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<AppSnapshot | null> | null>(null);
  const pendingRefresh = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async (): Promise<AppSnapshot | null> => {
    if (inFlight.current) {
      pendingRefresh.current = true;
      return inFlight.current;
    }
    const run = (async (): Promise<AppSnapshot | null> => {
      setRefreshing(true);
      let result: AppSnapshot | null = null;
      try {
        const next = await api.getState();
        result = next;
        if (mounted.current) {
          setSnapshot(next);
          setError(null);
          applyTheme(next.theme);
        }
      } catch (caught) {
        if (mounted.current) {
          setError(caught instanceof Error ? caught.message : 'FocusGuard could not load its data.');
        }
      } finally {
        if (mounted.current) {
          setRefreshing(false);
          setLoading(false);
        }
        inFlight.current = null;
        if (pendingRefresh.current && mounted.current) {
          pendingRefresh.current = false;
          void refresh();
        }
      }
      return result;
    })();
    inFlight.current = run;
    return run;
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();

    const onMessage = (message: unknown) => {
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as StateDirtyMessage).type === STATE_DIRTY_MESSAGE
      ) {
        void refresh();
      }
      return false;
    };
    const onFocus = () => void refresh();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };

    // Keep an open view in sync with time-based policy transitions even if a
    // broadcast is missed while the service worker wakes up.
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 30_000);

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(onMessage);
    }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      mounted.current = false;
      window.clearInterval(poll);
      if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(onMessage);
      }
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const value = useMemo<ExtensionContextValue>(
    () => ({ snapshot, loading, error, refreshing, refresh }),
    [snapshot, loading, error, refreshing, refresh],
  );

  return <ExtensionContext.Provider value={value}>{children}</ExtensionContext.Provider>;
}

export function useExtension(): ExtensionContextValue {
  const context = useContext(ExtensionContext);
  if (!context) throw new Error('useExtension must be used inside ExtensionProvider');
  return context;
}

/** Convenience hook for screens that only render once a snapshot exists. */
export function useAppSnapshot(): AppSnapshot {
  const { snapshot } = useExtension();
  if (!snapshot) throw new Error('App snapshot is not available yet');
  return snapshot;
}
