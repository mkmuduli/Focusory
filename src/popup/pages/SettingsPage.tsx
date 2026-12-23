import { useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Segmented } from '../../components/ui/Segmented';
import { Toggle } from '../../components/ui/Toggle';
import { ConfirmDialog } from '../../features/common/ConfirmDialog';
import { BreakPolicyEditor } from '../../features/settings/BreakPolicyEditor';
import { ChangePasswordForm } from '../../features/settings/ChangePasswordForm';
import { useAdminGuard } from '../../hooks/AdminGuardProvider';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import { api } from '../../services/messaging.service';
import { PASSWORD_ALGORITHM, PBKDF2_ITERATIONS } from '../../services/password.service';
import {
  MAX_UNLOCK_DURATION_SECONDS,
  MIN_UNLOCK_DURATION_SECONDS,
} from '../../services/storage.service';
import type { FreeTimePolicy, ThemePreference } from '../../types';
import { errorField, errorMessage } from '../../utils/errors';
import { AuthControl } from '../AuthControl';
import { PageHeader } from './PageHeader';

function ProtectedBadge() {
  return (
    <Badge tone="green" className="shrink-0">
      <Icon name="lock" size={10} />
      Protected
    </Badge>
  );
}

export function SettingsPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();

  const [changingPassword, setChangingPassword] = useState(false);
  const [strictBusy, setStrictBusy] = useState(false);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [unlockValue, setUnlockValue] = useState(String(snapshot.settings.unlockDurationSeconds));
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [themeBusy, setThemeBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  const savedUnlock = snapshot.settings.unlockDurationSeconds;
  useEffect(() => {
    setUnlockValue(String(savedUnlock));
    setUnlockError(null);
  }, [savedUnlock]);

  const handleStrictMode = async (next: boolean) => {
    setStrictBusy(true);
    const result = await runProtected(() => api.setStrictMode(next));
    setStrictBusy(false);
    if (result.status === 'success') {
      await refresh();
      toast.success(
        next
          ? 'Strict mode is on. Breaks now run until the timer ends.'
          : 'Strict mode is off. Breaks can be ended early again.',
      );
    } else if (result.status === 'error') {
      toast.error(errorMessage(result.error));
    }
  };

  const handleFreeTimePolicy = async (next: FreeTimePolicy) => {
    if (next === snapshot.settings.freeTimePolicy || policyBusy) return;
    setPolicyBusy(true);
    const result = await runProtected(() => api.setFreeTimePolicy(next));
    setPolicyBusy(false);
    if (result.status === 'success') {
      await refresh();
      toast.success(
        next === 'strict'
          ? 'Free time is now strict. Enabled websites stay blocked outside scheduled windows.'
          : 'Free time is now relaxed. Nothing is blocked outside scheduled windows.',
      );
    } else if (result.status === 'error') {
      toast.error(errorMessage(result.error));
    }
  };

  const handleUnlockDurationSave = async () => {
    const seconds = Number(unlockValue);
    if (
      unlockValue.trim() === '' ||
      !/^\d+$/.test(unlockValue.trim()) ||
      !Number.isInteger(seconds) ||
      seconds < MIN_UNLOCK_DURATION_SECONDS ||
      seconds > MAX_UNLOCK_DURATION_SECONDS
    ) {
      setUnlockError(
        `Enter a whole number of seconds between ${MIN_UNLOCK_DURATION_SECONDS} and ${MAX_UNLOCK_DURATION_SECONDS}.`,
      );
      return;
    }
    setUnlockError(null);
    setUnlockBusy(true);
    const result = await runProtected(() => api.updateUnlockDuration(seconds));
    setUnlockBusy(false);
    if (result.status === 'success') {
      await refresh();
      toast.success(`Unlock duration set to ${seconds} seconds.`);
    } else if (result.status === 'error') {
      const message = errorMessage(result.error);
      if (errorField(result.error) === 'seconds') setUnlockError(message);
      else toast.error(message);
    }
  };

  const handleThemeChange = async (next: ThemePreference) => {
    if (next === snapshot.theme || themeBusy) return;
    setThemeBusy(true);
    try {
      await api.setTheme(next);
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setThemeBusy(false);
    }
  };

  const handleReset = async () => {
    setResetBusy(true);
    const result = await runProtected(() => api.resetProtectedSettings());
    setResetBusy(false);
    setResetOpen(false);
    if (result.status === 'success') {
      await refresh();
      toast.success('Protected settings were reset to defaults.');
    } else if (result.status === 'error') {
      toast.error(errorMessage(result.error));
    }
  };

  const unlockDirty = Number(unlockValue) !== savedUnlock;
  const freeTime = snapshot.settings.freeTimePolicy;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        subtitle="Administrator access, policies, appearance, and how FocusGuard protects your data."
      />

      <section className="surface space-y-3 p-3.5" aria-label="Administrator access">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">Administrator access</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {snapshot.hasPassword
                ? 'A password protects every rule that could weaken your focus plan.'
                : 'No administrator password is set yet.'}
            </p>
          </div>
          <ProtectedBadge />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AuthControl />
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {PASSWORD_ALGORITHM} · {PBKDF2_ITERATIONS.toLocaleString('en-US')} iterations · unique salt
          </span>
        </div>

        {changingPassword ? (
          <div className="surface-subtle space-y-3 p-3">
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">Change administrator password</h3>
            <ChangePasswordForm onDone={() => setChangingPassword(false)} />
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            icon={<Icon name="key" size={14} />}
            onClick={() => setChangingPassword(true)}
          >
            Change password
          </Button>
        )}
      </section>

      <section className="surface space-y-4 p-3.5" aria-label="Protection policy">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">Protection policy</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              These rules decide how strictly FocusGuard holds the line. Changing them needs the admin password.
            </p>
          </div>
          <ProtectedBadge />
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">Strict mode</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              When on, a break cannot be ended early — it always runs until the timer finishes.
            </p>
          </div>
          <Toggle
            checked={snapshot.settings.strictMode}
            onChange={(next) => void handleStrictMode(next)}
            disabled={strictBusy}
            label="Strict mode"
          />
        </div>

        <div className="divider" />

        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">Free-time policy</p>
            <Segmented<FreeTimePolicy>
              ariaLabel="Free-time policy"
              size="sm"
              value={freeTime}
              onChange={(next) => void handleFreeTimePolicy(next)}
              options={[
                { value: 'relaxed', label: 'Relaxed' },
                { value: 'strict', label: 'Strict' },
              ]}
            />
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {freeTime === 'relaxed'
              ? 'Relaxed (default): outside scheduled windows nothing is blocked, even with websites on your blocklist.'
              : 'Strict: all enabled websites stay blocked outside scheduled windows too — only holidays and breaks pause restrictions.'}
          </p>
        </div>

        <div className="divider" />

        <div>
          <label htmlFor="unlock-duration" className="text-xs font-bold text-slate-800 dark:text-slate-100">
            Admin unlock duration
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              id="unlock-duration"
              type="number"
              inputMode="numeric"
              min={MIN_UNLOCK_DURATION_SECONDS}
              max={MAX_UNLOCK_DURATION_SECONDS}
              className="input input-sm w-24"
              value={unlockValue}
              onChange={(event) => {
                setUnlockValue(event.target.value);
                setUnlockError(null);
              }}
              disabled={unlockBusy}
              aria-invalid={unlockError ? true : undefined}
              aria-describedby={unlockError ? 'unlock-duration-error' : 'unlock-duration-hint'}
            />
            <span className="text-xs text-slate-500 dark:text-slate-400">seconds</span>
            <Button
              size="sm"
              variant="primary"
              loading={unlockBusy}
              disabled={!unlockDirty || unlockBusy}
              onClick={() => void handleUnlockDurationSave()}
              icon={<Icon name="lock" size={13} />}
            >
              Save duration
            </Button>
          </div>
          {unlockError ? (
            <p id="unlock-duration-error" className="field-error" role="alert">
              {unlockError}
            </p>
          ) : (
            <p id="unlock-duration-hint" className="field-hint">
              How long protected settings stay unlocked after you enter the admin password ({MIN_UNLOCK_DURATION_SECONDS}–
              {MAX_UNLOCK_DURATION_SECONDS} seconds). Default is 60 seconds.
            </p>
          )}
        </div>
      </section>

      <BreakPolicyEditor />

      <section className="surface space-y-3 p-3.5" aria-label="Appearance">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">Appearance</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Dark mode is the default. Switching themes never requires the admin password.
            </p>
          </div>
        </div>
        <Segmented<ThemePreference>
          ariaLabel="Theme"
          value={snapshot.theme}
          onChange={(next) => void handleThemeChange(next)}
          options={[
            { value: 'dark', label: 'Dark (default)' },
            { value: 'light', label: 'Light' },
          ]}
        />
      </section>

      <section className="surface space-y-3 p-3.5" aria-label="Reset protected settings">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title text-rose-700 dark:text-rose-300">Reset protected settings</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Removes all websites (and releases their browser access), deletes every schedule and holiday, and
              restores default strict mode, free-time policy, break policy, and unlock duration. Tasks, break
              history, analytics, theme, and your password are kept.
            </p>
          </div>
          <ProtectedBadge />
        </div>
        <Button
          size="sm"
          variant="danger"
          icon={<Icon name="trash" size={14} />}
          onClick={() => setResetOpen(true)}
        >
          Reset protected settings
        </Button>
      </section>

      <section className="surface space-y-3 p-3.5" aria-label="About FocusGuard">
        <div>
          <h2 className="section-title">About FocusGuard</h2>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Version 1.0.0 · Manifest V3 · Local time zone: {snapshot.settings.timezone}
          </p>
        </div>
        <Notice tone="warning" icon="alert">
          <p>
            <strong className="font-semibold">FocusGuard is a commitment device, not an operating-system security
            boundary.</strong>{' '}
            Anyone with access to this browser profile, its developer tools, or the extension’s files can disable
            or remove the extension, edit its local storage, or uninstall it. The admin password stops casual,
            impulsive changes; it does not stop a technically determined person.
          </p>
        </Notice>
        <ul className="space-y-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          <li className="flex items-start gap-2">
            <Icon name="lock" size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>All data is stored locally in this browser profile. There is no account, cloud sync, or password recovery — if the password is lost, protected settings can only be changed by removing the extension and clearing its data.</span>
          </li>
          <li className="flex items-start gap-2">
            <Icon name="shield" size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>Blocking uses declarativeNetRequest redirects to the extension’s blocking page, backed by per-site browser access you grant when adding a website. Sites without that access are reported as unprotected and cannot be blocked.</span>
          </li>
          <li className="flex items-start gap-2">
            <Icon name="chart" size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>Blocked attempts are counts of prevented visits, not time wasted. Learning time in analytics is scheduled protected time that has elapsed; FocusGuard cannot measure attention, effort, or learning quality.</span>
          </li>
          <li className="flex items-start gap-2">
            <Icon name="bell" size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>Reminders and job-search window alerts are local notifications. They never open distracting websites for you.</span>
          </li>
        </ul>
      </section>

      <ConfirmDialog
        open={resetOpen}
        title="Reset protected settings?"
        description="You will be asked for the administrator password. This cannot be undone."
        confirmLabel="Reset settings"
        busy={resetBusy}
        onClose={() => setResetOpen(false)}
        onConfirm={() => void handleReset()}
      >
        <ul className="list-inside list-disc space-y-1 text-xs">
          <li>All websites are removed and their browser access is released.</li>
          <li>All schedules and holidays are deleted.</li>
          <li>Strict mode, free-time policy, break policy, and unlock duration return to defaults.</li>
          <li>Tasks, break history, analytics, theme, and your password stay unchanged.</li>
        </ul>
      </ConfirmDialog>
    </div>
  );
}
