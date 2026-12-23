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
import { UnlockModal } from '../components/UnlockModal';
import { FocusGuardApiError } from '../services/messaging.service';
import { useExtension } from './ExtensionProvider';

export type ProtectedResult<T> =
  | { status: 'success'; data: T }
  | { status: 'cancelled' }
  | { status: 'error'; error: Error };

interface AdminGuardApi {
  /** Ensures an active admin unlock session, prompting for the password when needed. */
  ensureUnlocked: () => Promise<boolean>;
  /** Runs a protected mutation and re-prompts once if the unlock session expires mid-action. */
  runProtected: <T>(action: () => Promise<T>) => Promise<ProtectedResult<T>>;
}

const AdminGuardContext = createContext<AdminGuardApi | null>(null);

function isActivelyUnlocked(
  snapshot: ReturnType<typeof useExtension>['snapshot'],
): boolean {
  return Boolean(
    snapshot?.auth.unlocked &&
      snapshot.auth.unlockedUntil !== null &&
      snapshot.auth.unlockedUntil > Date.now(),
  );
}

export function AdminGuardProvider({ children }: { children: ReactNode }) {
  const { snapshot, refresh } = useExtension();
  const snapshotRef = useRef(snapshot);
  const pendingRef = useRef<((ok: boolean) => void) | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const promptForUnlock = useCallback((): Promise<boolean> => {
    if (pendingRef.current) pendingRef.current(false);
    return new Promise<boolean>((resolve) => {
      pendingRef.current = resolve;
      setModalOpen(true);
    });
  }, []);

  const finishPrompt = useCallback((ok: boolean) => {
    const resolve = pendingRef.current;
    pendingRef.current = null;
    setModalOpen(false);
    resolve?.(ok);
  }, []);

  const ensureUnlocked = useCallback(async (): Promise<boolean> => {
    if (isActivelyUnlocked(snapshotRef.current)) return true;
    const latest = await refresh();
    if (isActivelyUnlocked(latest)) return true;
    return promptForUnlock();
  }, [promptForUnlock, refresh]);

  const handleUnlocked = useCallback(async () => {
    await refresh();
    finishPrompt(true);
  }, [finishPrompt, refresh]);

  const runProtected = useCallback(
    async <T,>(action: () => Promise<T>): Promise<ProtectedResult<T>> => {
      const unlocked = await ensureUnlocked();
      if (!unlocked) return { status: 'cancelled' };
      try {
        return { status: 'success', data: await action() };
      } catch (firstError) {
        if (!(firstError instanceof FocusGuardApiError) || firstError.code !== 'AUTH_REQUIRED') {
          return { status: 'error', error: firstError instanceof Error ? firstError : new Error('Action failed.') };
        }
        // The unlock session expired between opening the prompt and saving.
        await refresh();
        const reUnlocked = await promptForUnlock();
        if (!reUnlocked) return { status: 'cancelled' };
        try {
          return { status: 'success', data: await action() };
        } catch (secondError) {
          return {
            status: 'error',
            error: secondError instanceof Error ? secondError : new Error('Action failed.'),
          };
        }
      }
    },
    [ensureUnlocked, promptForUnlock, refresh],
  );

  const value = useMemo<AdminGuardApi>(
    () => ({ ensureUnlocked, runProtected }),
    [ensureUnlocked, runProtected],
  );

  return (
    <AdminGuardContext.Provider value={value}>
      {children}
      <UnlockModal
        open={modalOpen}
        onClose={() => finishPrompt(false)}
        onUnlocked={handleUnlocked}
      />
    </AdminGuardContext.Provider>
  );
}

export function useAdminGuard(): AdminGuardApi {
  const context = useContext(AdminGuardContext);
  if (!context) throw new Error('useAdminGuard must be used inside AdminGuardProvider');
  return context;
}

export function describeProtectedError(error: unknown): string {
  if (error instanceof FocusGuardApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}
