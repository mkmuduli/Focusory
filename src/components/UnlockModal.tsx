import { useEffect, useId, useState, type FormEvent } from 'react';
import { api, FocusGuardApiError } from '../services/messaging.service';
import { Button } from './ui/Button';
import { FormField } from './ui/FormField';
import { Icon } from './ui/Icon';
import { Modal } from './ui/Modal';

export function UnlockModal({
  open,
  onClose,
  onUnlocked,
}: {
  open: boolean;
  onClose: () => void;
  onUnlocked: () => void | Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputId = useId();

  useEffect(() => {
    if (!open) {
      setPassword('');
      setShowPassword(false);
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Enter the administrator password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.unlock(password);
      setPassword('');
      await onUnlocked();
    } catch (caught) {
      setPassword('');
      setError(
        caught instanceof FocusGuardApiError ? caught.message : 'Could not unlock settings. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Administrator access"
      description="Protected settings stay locked so focus rules cannot be changed on impulse."
      size="sm"
      dismissible={!submitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-400/15 dark:bg-emerald-400/[0.06]">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            <Icon name="key" size={16} />
          </span>
          <p className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-100">
            Ask the trusted person who set up FocusGuard for the administrator password. There is no
            password recovery.
          </p>
        </div>

        <FormField label="Administrator password" htmlFor={inputId} error={error}>
          <div className="relative">
            <input
              id={inputId}
              type={showPassword ? 'text' : 'password'}
              className="input pr-11"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              autoFocus
              disabled={submitting}
              placeholder="Enter password"
            />
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </FormField>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={submitting} icon={<Icon name="unlock" size={15} />}>
            Unlock settings
          </Button>
        </div>
      </form>
    </Modal>
  );
}
