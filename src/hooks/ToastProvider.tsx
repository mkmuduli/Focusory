import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/ui/Icon';
import { cn } from '../utils/cn';
import { newId } from '../utils/id';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (tone: ToastTone, message: string) => {
      const id = newId();
      setToasts((current) => [...current.slice(-2), { id, tone, message }]);
      const timer = window.setTimeout(() => dismiss(id), tone === 'error' ? 5200 : 3600);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push('success', message),
      error: (message) => push('error', message),
      info: (message) => push('info', message),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-none fixed inset-x-0 bottom-4 z-[120] flex flex-col items-center gap-2 px-4"
              aria-live="polite"
              aria-atomic="false"
            >
              {toasts.map((toast) => (
                <div
                  key={toast.id}
                  role={toast.tone === 'error' ? 'alert' : 'status'}
                  className={cn(
                    'animate-fade-up pointer-events-auto flex max-w-[380px] items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-md',
                    toast.tone === 'success' &&
                      'border-emerald-400/25 bg-emerald-950/95 text-emerald-100',
                    toast.tone === 'error' && 'border-rose-400/30 bg-rose-950/95 text-rose-100',
                    toast.tone === 'info' && 'border-sky-400/25 bg-slate-900/95 text-slate-100',
                  )}
                >
                  <Icon
                    name={toast.tone === 'success' ? 'check' : toast.tone === 'error' ? 'alert' : 'info'}
                    size={15}
                    className="mt-0.5 shrink-0"
                  />
                  <span className="min-w-0 flex-1 leading-relaxed">{toast.message}</span>
                  <button
                    type="button"
                    className="-mr-1 rounded p-0.5 opacity-60 transition hover:opacity-100"
                    onClick={() => dismiss(toast.id)}
                    aria-label="Dismiss notification"
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
