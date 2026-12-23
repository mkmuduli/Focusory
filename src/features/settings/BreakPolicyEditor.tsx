import { useEffect, useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { useAdminGuard } from '../../hooks/AdminGuardProvider';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import {
  MAX_BREAK_DURATION_MINUTES,
  MAX_DAILY_BREAKS,
} from '../../services/break.service';
import { api } from '../../services/messaging.service';
import { errorField, errorMessage } from '../../utils/errors';
import { cn } from '../../utils/cn';

const STANDARD_DURATIONS = [5, 10, 15, 30] as const;

type Errors = Partial<Record<'durations' | 'dailyLimit' | 'form', string>>;

export function BreakPolicyEditor() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();
  const saved = snapshot.settings.breakPolicy;
  const savedKey = `${saved.durations.join(',')}|${saved.dailyLimit}`;

  const [durations, setDurations] = useState<number[]>([...saved.durations]);
  const [dailyLimit, setDailyLimit] = useState(String(saved.dailyLimit));
  const [customDuration, setCustomDuration] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDurations([...saved.durations]);
    setDailyLimit(String(saved.dailyLimit));
    setErrors({});
    // savedKey captures the persisted values without depending on object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const options = useMemo(
    () => [...new Set<number>([...STANDARD_DURATIONS, ...saved.durations, ...durations])].sort((a, b) => a - b),
    [saved.durations, durations],
  );

  const dirty =
    [...durations].sort((a, b) => a - b).join(',') !== saved.durations.join(',') ||
    Number(dailyLimit) !== saved.dailyLimit;

  const toggleDuration = (duration: number) => {
    setErrors((current) => ({ ...current, durations: undefined, form: undefined }));
    if (durations.includes(duration)) {
      if (durations.length === 1) {
        setErrors((current) => ({ ...current, durations: 'Keep at least one break duration.' }));
        return;
      }
      setDurations(durations.filter((value) => value !== duration));
      return;
    }
    if (durations.length >= 8) {
      setErrors((current) => ({ ...current, durations: 'Choose no more than eight break durations.' }));
      return;
    }
    setDurations([...durations, duration].sort((a, b) => a - b));
  };

  const addCustomDuration = () => {
    setCustomError(null);
    const raw = customDuration.trim();
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > MAX_BREAK_DURATION_MINUTES) {
      setCustomError(`Enter whole minutes between 1 and ${MAX_BREAK_DURATION_MINUTES}.`);
      return;
    }
    if (durations.includes(value)) {
      setCustomError('That duration is already selected.');
      return;
    }
    if (durations.length >= 8) {
      setCustomError('Choose no more than eight break durations.');
      return;
    }
    setDurations([...durations, value].sort((a, b) => a - b));
    setCustomDuration('');
    setErrors((current) => ({ ...current, durations: undefined, form: undefined }));
  };

  const handleSave = async () => {
    const nextErrors: Errors = {};
    const limit = Number(dailyLimit);
    if (durations.length === 0) nextErrors.durations = 'Choose at least one break duration.';
    if (dailyLimit.trim() === '' || !Number.isInteger(limit) || limit < 0 || limit > MAX_DAILY_BREAKS) {
      nextErrors.dailyLimit = `Daily break limit must be a whole number between 0 and ${MAX_DAILY_BREAKS}.`;
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    const breakPolicy = { durations: [...durations].sort((a, b) => a - b), dailyLimit: limit };
    const result = await runProtected(() => api.updateBreakPolicy(breakPolicy));
    setSaving(false);
    if (result.status === 'success') {
      await refresh();
      toast.success('Break policy updated.');
    } else if (result.status === 'error') {
      const message = errorMessage(result.error);
      const field = errorField(result.error);
      if (field === 'durations') setErrors({ durations: message });
      else if (field === 'dailyLimit') setErrors({ dailyLimit: message });
      else setErrors({ form: message });
    }
  };

  return (
    <div className="surface p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="section-title">Break policy</h2>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Choose which break lengths are offered and how many breaks are allowed per day.
          </p>
        </div>
        <Badge tone="amber">
          <Icon name="lock" size={10} />
          Protected
        </Badge>
      </div>

      <div className="mt-3.5 space-y-3.5">
        {errors.form ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200" role="alert">
            {errors.form}
          </p>
        ) : null}

        <div>
          <span className="label">Offered break durations</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Break durations">
            {options.map((duration) => {
              const selected = durations.includes(duration);
              return (
                <button
                  key={duration}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleDuration(duration)}
                  disabled={saving}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-50',
                    selected
                      ? 'border-amber-400/60 bg-amber-100 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400 dark:hover:border-white/20',
                  )}
                >
                  <Icon name={selected ? 'check' : 'plus'} size={12} strokeWidth={2.4} />
                  {duration} min
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <label htmlFor="custom-break-duration" className="sr-only">
              Custom duration in minutes
            </label>
            <input
              id="custom-break-duration"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_BREAK_DURATION_MINUTES}
              className="input input-sm w-24"
              placeholder="Minutes"
              value={customDuration}
              onChange={(event) => {
                setCustomDuration(event.target.value);
                setCustomError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addCustomDuration();
                }
              }}
              disabled={saving}
            />
            <Button size="sm" variant="secondary" onClick={addCustomDuration} disabled={saving || customDuration.trim() === ''}>
              Add duration
            </Button>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">1–{MAX_BREAK_DURATION_MINUTES} min</span>
          </div>
          {customError ? (
            <p className="field-error" role="alert">
              {customError}
            </p>
          ) : null}
          {errors.durations ? (
            <p className="field-error" role="alert">
              {errors.durations}
            </p>
          ) : (
            <p className="field-hint">Up to 8 durations. Selected: {durations.length === 0 ? 'none' : durations.map((d) => `${d}m`).join(', ')}.</p>
          )}
        </div>

        <div>
          <label htmlFor="daily-break-limit" className="label">
            Daily break limit
          </label>
          <div className="flex items-center gap-3">
            <input
              id="daily-break-limit"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_DAILY_BREAKS}
              className="input input-sm w-24"
              value={dailyLimit}
              onChange={(event) => {
                setDailyLimit(event.target.value);
                setErrors((current) => ({ ...current, dailyLimit: undefined, form: undefined }));
              }}
              disabled={saving}
            />
            <span className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Whole number from 0 (breaks disabled) to {MAX_DAILY_BREAKS}. Resets at local midnight.
            </span>
          </div>
          {errors.dailyLimit ? (
            <p className="field-error" role="alert">
              {errors.dailyLimit}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {dirty ? 'You have unsaved break policy changes.' : `Saved: ${saved.durations.map((d) => `${d}m`).join(', ')} · ${saved.dailyLimit} per day.`}
          </span>
          <Button
            size="sm"
            variant="primary"
            loading={saving}
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            icon={<Icon name="lock" size={13} />}
          >
            Save break policy
          </Button>
        </div>
      </div>
    </div>
  );
}
