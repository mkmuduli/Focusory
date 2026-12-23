import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Icon, BrandMark } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { PasswordInput } from '../features/common/PasswordInput';
import { formatClockTime, ScheduleForm } from '../features/schedules/ScheduleForm';
import { requestAccessAndAddWebsites } from '../features/websites/siteActions';
import {
  WEBSITE_CATEGORY_TONES,
  WEBSITE_CATEGORY_ICONS,
} from '../features/websites/websiteMeta';
import { useAdminGuard } from '../hooks/AdminGuardProvider';
import { useExtension } from '../hooks/ExtensionProvider';
import { useToast } from '../hooks/ToastProvider';
import {
  DEFAULT_WEBSITE_SUGGESTIONS,
  WEBSITE_CATEGORY_LABELS,
  siteLabelForDomain,
  type WebsiteSuggestion,
} from '../services/domain.service';
import { api } from '../services/messaging.service';
import { formatScheduleDays, SCHEDULE_TYPE_LABELS } from '../services/schedule.service';
import type { Schedule, ScheduleInput } from '../types';
import { errorField, errorMessage } from '../utils/errors';
import { ThemeToggleButton } from './AuthControl';
import type { ViewMode } from './App';

function scheduleTimeRange(schedule: Pick<Schedule, 'startTime' | 'endTime'>): string {
  return `${formatClockTime(schedule.startTime)} – ${formatClockTime(schedule.endTime)}`;
}

type PasswordErrors = Partial<Record<'password' | 'confirmPassword' | 'form', string>>;

function PasswordSetupStep({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next: PasswordErrors = {};
    if (password.length < 8) next.password = 'Use at least 8 characters.';
    else if (password.length > 128) next.password = 'Use no more than 128 characters.';
    if (!confirmPassword) next.confirmPassword = 'Re-enter the password to confirm it.';
    else if (password !== confirmPassword) next.confirmPassword = 'The passwords do not match.';
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }
    setSubmitting(true);
    setErrors({});
    try {
      await api.setupPassword(password, confirmPassword);
      setPassword('');
      setConfirmPassword('');
      toast.success('Administrator password set. You are unlocked briefly to finish setup.');
      onDone();
    } catch (error) {
      const field = errorField(error);
      const message = errorMessage(error);
      if (field === 'password') setErrors({ password: message });
      else if (field === 'confirmPassword') setErrors({ confirmPassword: message });
      else setErrors({ form: message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-400/15 dark:bg-emerald-400/[0.06]">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          <Icon name="key" size={16} />
        </span>
        <div className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-100">
          <p className="font-semibold">Have a trusted person choose this password.</p>
          <p className="mt-1">
            It protects removing websites, editing schedules, changing break limits, declaring holidays, and
            turning off strict mode. It is stored only as a salted PBKDF2 hash on this device.
          </p>
        </div>
      </div>

      {errors.form ? (
        <p
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"
          role="alert"
        >
          {errors.form}
        </p>
      ) : null}

      <PasswordInput
        label="Administrator password"
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
          setErrors((current) => ({ ...current, password: undefined, form: undefined }));
        }}
        error={errors.password}
        hint="At least 8 characters. Passwords are never trimmed, logged, or stored in plain text."
        autoComplete="new-password"
        autoFocus
        disabled={submitting}
        placeholder="Create a strong password"
        maxLength={128}
      />
      <PasswordInput
        label="Confirm password"
        value={confirmPassword}
        onChange={(event) => {
          setConfirmPassword(event.target.value);
          setErrors((current) => ({ ...current, confirmPassword: undefined, form: undefined }));
        }}
        error={errors.confirmPassword}
        autoComplete="new-password"
        disabled={submitting}
        placeholder="Type it again"
        maxLength={128}
      />

      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-[11px] leading-relaxed text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/[0.07] dark:text-amber-100">
        <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
        <span>
          <strong className="font-semibold">There is no password recovery.</strong> Focusory is local-first and
          has no account or server. If this password is lost, protected settings cannot be changed without
          removing the extension and its local data.
        </span>
      </div>

      <Button
        type="submit"
        variant="primary"
        fullWidth
        size="lg"
        loading={submitting}
        icon={<Icon name="shieldCheck" size={17} />}
      >
        Set password &amp; continue
      </Button>
    </form>
  );
}

function SetupStep({ onFinished }: { onFinished: () => void }) {
  const { snapshot, refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();
  const [suggestions, setSuggestions] = useState<WebsiteSuggestion[]>([]);
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [addingSites, setAddingSites] = useState(false);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [scheduleFormOpen, setScheduleFormOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);

  const websites = snapshot?.websites ?? [];
  const schedules = snapshot?.schedules ?? [];
  const unlocked = Boolean(snapshot?.auth.unlocked && snapshot.auth.unlockedUntil && snapshot.auth.unlockedUntil > Date.now());

  useEffect(() => {
    if (suggestions.length > 0) return;
    const existing = new Set(websites.map((website) => website.domain));
    const available = DEFAULT_WEBSITE_SUGGESTIONS.filter((suggestion) => !existing.has(suggestion.domain));
    if (available.length > 0) setSuggestions([...available]);
  }, [websites, suggestions.length]);

  const existingDomains = useMemo(() => new Set(websites.map((website) => website.domain)), [websites]);
  const selectable = suggestions.filter((suggestion) => !existingDomains.has(suggestion.domain));
  const selected = selectable.filter((suggestion) => !deselected.has(suggestion.domain));

  const toggleSuggestion = (domain: string) => {
    setDeselected((current) => {
      const next = new Set(current);
      if (next.has(domain)) next.delete(domain);
      else next.add(domain);
      return next;
    });
  };

  const handleAddSelected = () => {
    if (selected.length === 0 || addingSites) return;
    setAddingSites(true);
    setSiteError(null);
    void (async () => {
      try {
        const outcome = await requestAccessAndAddWebsites(
          selected.map((suggestion) => ({ domain: suggestion.domain, category: suggestion.category })),
        );
        if (outcome.status === 'permission-denied') {
          setSiteError(
            'Browser access was not granted. Focusory needs your permission for each site before it can block it. Nothing was added.',
          );
          return;
        }
        await refresh();
        if (outcome.added.length > 0) {
          toast.success(
            outcome.added.length === 1
              ? 'Website added and ready to block.'
              : `${outcome.added.length} websites added and ready to block.`,
          );
        }
      } catch (error) {
        setSiteError(errorMessage(error));
      } finally {
        setAddingSites(false);
      }
    })();
  };

  const handleSaveSchedule = async (input: ScheduleInput) => {
    const result = await runProtected(() => api.createSchedule(input));
    if (result.status === 'success') {
      await refresh();
      setScheduleFormOpen(false);
      toast.success('Session added.');
      return;
    }
    if (result.status === 'cancelled') {
      throw new Error('Administrator unlock was cancelled. Your session was not saved.');
    }
    throw result.error;
  };

  const handleFinish = async () => {
    setFinishing(true);
    try {
      await api.completeOnboarding();
      await refresh();
      onFinished();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div className="space-y-4">
      {!unlocked ? (
        <Notice tone="warning" icon="lock">
          Administrator settings are locked. Adding a session will ask for the administrator password. Adding
          websites never needs it.
        </Notice>
      ) : (
        <Notice tone="success" icon="unlock">
          You are unlocked briefly as the administrator so you can configure Focusory now.
        </Notice>
      )}

      <section className="surface p-3.5" aria-label="Suggested websites">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">1 · Choose websites to restrict</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Pick common distractions or skip this step and add your own later.
            </p>
          </div>
          {selectable.length > 0 ? (
            <button
              type="button"
              className="shrink-0 text-[11px] font-bold text-emerald-700 transition hover:underline dark:text-emerald-300"
              onClick={() =>
                setDeselected(
                  selected.length === selectable.length
                    ? new Set(selectable.map((suggestion) => suggestion.domain))
                    : new Set(),
                )
              }
            >
              {selected.length === selectable.length ? 'Clear all' : 'Select all'}
            </button>
          ) : null}
        </div>

        {selectable.length === 0 ? (
          <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-400/15 dark:bg-emerald-400/[0.06] dark:text-emerald-100">
            All suggested websites are on your blocklist. You can add more later under Websites.
          </p>
        ) : (
          <>
            <ul className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {selectable.map((suggestion) => {
                const checked = !deselected.has(suggestion.domain);
                return (
                  <li key={suggestion.domain}>
                    <button
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleSuggestion(suggestion.domain)}
                      disabled={addingSites}
                      className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 ${
                        checked
                          ? 'border-emerald-400/50 bg-emerald-50 text-emerald-950 dark:border-emerald-400/30 dark:bg-emerald-400/[0.08] dark:text-emerald-50'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-slate-300 dark:hover:border-white/15'
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                          checked
                            ? 'border-emerald-500 bg-emerald-500 text-white dark:border-emerald-400 dark:bg-emerald-400 dark:text-emerald-950'
                            : 'border-slate-300 bg-white text-transparent dark:border-white/20 dark:bg-transparent'
                        }`}
                        aria-hidden="true"
                      >
                        <Icon name="check" size={12} strokeWidth={3} />
                      </span>
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-300">
                        <Icon name={WEBSITE_CATEGORY_ICONS[suggestion.category]} size={13} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold">{suggestion.label}</span>
                        <span className="mono block truncate text-[10px] text-slate-500 dark:text-slate-400">
                          {suggestion.domain}
                        </span>
                      </span>
                      <Badge tone={WEBSITE_CATEGORY_TONES[suggestion.category]} className="shrink-0">
                        {WEBSITE_CATEGORY_LABELS[suggestion.category].split(' ')[0]}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
            {siteError ? (
              <p className="field-error" role="alert">
                {siteError}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                loading={addingSites}
                disabled={selected.length === 0}
                icon={<Icon name="plus" size={14} />}
                onClick={handleAddSelected}
              >
                Add selected ({selected.length})
              </Button>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Brave asks you to allow access to {selected.length === 1 ? 'this site' : 'these sites'}.
              </span>
            </div>
          </>
        )}

        {websites.length > 0 ? (
          <div className="mt-3 border-t border-slate-200/80 pt-3 dark:border-white/[0.07]">
            <p className="eyebrow">On your blocklist · {websites.length}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[...websites]
                .sort((a, b) => a.domain.localeCompare(b.domain))
                .map((website) => (
                  <span key={website.id} className="chip">
                    <Icon name="check" size={11} className="text-emerald-600 dark:text-emerald-300" />
                    {siteLabelForDomain(website.domain)}
                  </span>
                ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="surface p-3.5" aria-label="Schedules">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="section-title">2 · Add focus sessions</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Focus Mode blocks every enabled site. Other schedule types use their configured allowances.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={<Icon name="plus" size={14} />}
            onClick={() => setScheduleFormOpen(true)}
          >
            Add
          </Button>
        </div>

        {schedules.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-slate-300 px-3 py-3 text-center text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
            No sessions yet. Without one, Focusory stays in free time until you add a schedule.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {schedules.map((schedule) => (
              <li
                key={schedule.id}
                className="surface-subtle flex items-center gap-2.5 px-3 py-2.5"
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    schedule.type === 'focus' || schedule.type === 'learning'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
                      : 'bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300'
                  }`}
                >
                  <Icon name={schedule.type === 'focus' || schedule.type === 'learning' ? 'book' : schedule.type === 'job-search' ? 'briefcase' : 'settings'} size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{schedule.name}</p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {formatScheduleDays(schedule.daysOfWeek)} · <span className="mono">{scheduleTimeRange(schedule)}</span>{' '}
                    · {snapshot?.sessionTypes.find((type) => type.id === schedule.type)?.name ?? SCHEDULE_TYPE_LABELS[schedule.type] ?? schedule.type}
                  </p>
                </div>
                {!schedule.enabled ? <Badge tone="slate">Paused</Badge> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="space-y-2">
        <Button
          variant="primary"
          fullWidth
          size="lg"
          loading={finishing}
          icon={<Icon name="shieldCheck" size={17} />}
          onClick={() => void handleFinish()}
        >
          Finish setup
        </Button>
        <p className="px-1 text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          You can add more websites, schedules, and holidays any time. Protected changes will ask for the
          administrator password.
        </p>
      </div>

      <ScheduleForm
        open={scheduleFormOpen}
        schedule={null}
        sessionTypes={snapshot?.sessionTypes ?? []}
        onClose={() => setScheduleFormOpen(false)}
        onSave={handleSaveSchedule}
      />
    </div>
  );
}

export function Onboarding({ mode, onFinished }: { mode: ViewMode; onFinished: () => void }) {
  const { snapshot, refresh } = useExtension();
  const [step, setStep] = useState<'password' | 'configure'>(() =>
    snapshot?.hasPassword ? 'configure' : 'password',
  );

  useEffect(() => {
    if (snapshot?.hasPassword && step === 'password') setStep('configure');
  }, [snapshot?.hasPassword, step]);

  const content = (
    <div className={mode === 'tab' ? 'mx-auto w-full max-w-xl px-4 py-8 sm:py-12' : 'flex h-full flex-col'}>
      <header className="flex items-center justify-between gap-2 px-1 pb-4">
        <div className="flex items-center gap-2.5">
          <BrandMark size={34} />
          <div>
            <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">Focusory</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Local-first focus enforcement</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <ThemeToggleButton />
          <button
            type="button"
            className="btn-icon h-8 w-8"
            onClick={() => void refresh()}
            aria-label="Refresh Focusory"
            title="Refresh"
          >
            <Icon name="refresh" size={15} />
          </button>
        </div>
      </header>

      <div className={mode === 'tab' ? '' : 'min-h-0 flex-1 overflow-y-auto px-1 pb-6'}>
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex items-center gap-2">
            <Badge tone={step === 'password' ? 'green' : 'blue'}>
              Step {step === 'password' ? '1' : '2'} of 2
            </Badge>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {step === 'password' ? 'Administrator password' : 'Initial configuration'}
            </span>
          </div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
            {step === 'password' ? 'Protect your focus rules' : 'Set up your first restrictions'}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400 sm:text-sm">
            {step === 'password'
              ? 'Focusory is enforced in this browser profile. Protected settings stay behind an administrator password so they cannot be changed on impulse.'
              : 'Choose the websites that distract you and add recurring focus sessions. You can refine everything later.'}
          </p>
          <div className="mt-5">
            {step === 'password' ? (
              <PasswordSetupStep onDone={() => setStep('configure')} />
            ) : (
              <SetupStep onFinished={onFinished} />
            )}
          </div>
        </div>
        <p className="mt-4 px-2 text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          All data stays on this device. No account, no server, no tracking.
        </p>
      </div>
    </div>
  );

  if (mode === 'tab') {
    return <div className="ambient-grid min-h-screen">{content}</div>;
  }
  return <div className="popup-root ambient-grid flex flex-col">{content}</div>;
}
