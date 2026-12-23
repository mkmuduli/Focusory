import { useEffect, useId, useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { Modal } from '../../components/ui/Modal';
import { Toggle } from '../../components/ui/Toggle';
import { isOvernightSchedule } from '../../services/schedule.service';
import type { SessionTypeDefinition, Schedule, ScheduleInput, ScheduleType } from '../../types';
import { dateKeyToDate, formatTimeLocal, parseTimeString, WEEKDAY_NAMES, WEEKDAY_SHORT } from '../../utils/date';
import { cn } from '../../utils/cn';
import { errorField, errorMessage } from '../../utils/errors';

/** Weekday pills are shown Monday-first; values stay JS day numbers (0 = Sunday). */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export interface ScheduleFormProps {
  open: boolean;
  schedule: Schedule | null;
  onClose: () => void;
  /** Performs the protected save. Rejections are mapped to field errors. */
  onSave: (input: ScheduleInput) => Promise<void>;
  sessionTypes?: readonly SessionTypeDefinition[];
}

type FieldErrors = Partial<Record<'name' | 'daysOfWeek' | 'startTime' | 'endTime' | 'time' | 'form', string>>;

export function formatClockTime(time: string): string {
  const minutes = parseTimeString(time);
  if (minutes === null) return time;
  return formatTimeLocal(dateKeyToDate('2000-01-01', Math.floor(minutes / 60), minutes % 60));
}

function fieldsFromError(error: unknown): FieldErrors {
  const message = errorMessage(error);
  const field = errorField(error);
  if (field === 'name' || field === 'daysOfWeek' || field === 'startTime' || field === 'endTime') {
    return { [field]: message };
  }
  if (field === 'time') return { time: message };
  return { form: message };
}

function weekdaySummary(days: readonly number[]): string {
  if (days.length === 7) return 'Every day';
  if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day))) return 'Weekdays';
  if (days.length === 2 && days.includes(0) && days.includes(6)) return 'Weekends';
  return '';
}

export function ScheduleForm({ open, schedule, onClose, onSave, sessionTypes = [] }: ScheduleFormProps) {
  const formId = useId();
  const nameId = useId();
  const [name, setName] = useState('');
  const [type, setType] = useState<ScheduleType>('focus');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState('06:00');
  const [endTime, setEndTime] = useState('08:00');
  const [enabled, setEnabled] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setSaving(false);
    if (schedule) {
      setName(schedule.name);
      setType(schedule.type);
      setDays([...schedule.daysOfWeek]);
      setStartTime(schedule.startTime);
      setEndTime(schedule.endTime);
      setEnabled(schedule.enabled);
    } else {
      setName('');
      setType('focus');
      setDays([1, 2, 3, 4, 5]);
      setStartTime('06:00');
      setEndTime('08:00');
      setEnabled(true);
    }
  }, [open, schedule]);

  const toggleDay = (day: number) => {
    setDays((current) =>
      current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort((a, b) => a - b),
    );
    setErrors((current) => ({ ...current, daysOfWeek: undefined, form: undefined, time: undefined }));
  };

  const applyPreset = (preset: 'every' | 'weekdays' | 'weekends') => {
    setDays(preset === 'every' ? [0, 1, 2, 3, 4, 5, 6] : preset === 'weekdays' ? [1, 2, 3, 4, 5] : [0, 6]);
    setErrors((current) => ({ ...current, daysOfWeek: undefined, form: undefined, time: undefined }));
  };

  const overnight =
    parseTimeString(startTime) !== null &&
    parseTimeString(endTime) !== null &&
    parseTimeString(startTime) !== parseTimeString(endTime) &&
    isOvernightSchedule({ startTime, endTime });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: FieldErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) nextErrors.name = 'Give this session a name.';
    if (days.length === 0) nextErrors.daysOfWeek = 'Choose at least one day of the week.';
    if (parseTimeString(startTime) === null) nextErrors.startTime = 'Choose a start time.';
    if (parseTimeString(endTime) === null) nextErrors.endTime = 'Choose an end time.';
    else if (startTime === endTime) {
      nextErrors.endTime = 'Start and end times cannot be equal. For a session ending at midnight, use 00:00.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      await onSave({
        name: trimmedName,
        type,
        daysOfWeek: [...days].sort((a, b) => a - b),
        startTime,
        endTime,
        enabled,
      });
    } catch (error) {
      setErrors(fieldsFromError(error));
    } finally {
      setSaving(false);
    }
  };

  const daysSummary = weekdaySummary(days);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={schedule ? 'Edit session' : 'New session'}
      description="Recurring local-time window. Protected by the administrator password."
      size="md"
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={saving}>
            {schedule ? 'Save changes' : 'Add session'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4" noValidate>
        {errors.form ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200" role="alert">
            {errors.form}
          </p>
        ) : null}

        <FormField label="Session name" htmlFor={nameId} error={errors.name}>
          <input
            id={nameId}
            className="input"
            value={name}
            maxLength={60}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined, form: undefined }));
            }}
            placeholder="e.g., Morning deep learning"
            autoComplete="off"
            disabled={saving}
          />
        </FormField>

        <div>
          <span className="label">Session type</span>
          <select aria-label="Session type" className="input mt-1" value={type} onChange={(event) => setType(event.target.value)}>
            {sessionTypes.map((sessionType) => <option key={sessionType.id} value={sessionType.id}>{sessionType.name}</option>)}
          </select>
          <p className="field-hint">
            {type === 'focus' || type === 'learning'
              ? 'Focus Mode blocks every enabled website.'
              : sessionTypes.find((item) => item.id === type)?.allowedCategories.length || sessionTypes.find((item) => item.id === type)?.allowedWebsiteIds.length
                ? 'The selected type keeps its allowed categories and sites open, and blocks the rest.'
                : 'Job Search keeps job-search sites open and blocks other enabled categories.'}
          </p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="label mb-0">Days</span>
            <div className="flex items-center gap-1">
              {(['every', 'weekdays', 'weekends'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
                  onClick={() => applyPreset(preset)}
                  disabled={saving}
                >
                  {preset === 'every' ? 'Every day' : preset === 'weekdays' ? 'Weekdays' : 'Weekends'}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="Days of the week">
            {WEEKDAY_ORDER.map((day) => {
              const selected = days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={selected}
                  aria-label={WEEKDAY_NAMES[day]}
                  disabled={saving}
                  onClick={() => toggleDay(day)}
                  className={cn(
                    'h-9 rounded-lg border text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                    selected
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400 dark:hover:border-white/20',
                  )}
                >
                  {WEEKDAY_SHORT[day]}
                </button>
              );
            })}
          </div>
          {errors.daysOfWeek ? (
            <p className="field-error" role="alert">
              {errors.daysOfWeek}
            </p>
          ) : (
            <p className="field-hint">
              {daysSummary
                ? `${daysSummary}. For overnight sessions, the day is when the session starts.`
                : 'Pick the weekdays this session starts on.'}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Start time" htmlFor={`${formId}-start`} error={errors.startTime}>
            <input
              id={`${formId}-start`}
              type="time"
              className="input"
              value={startTime}
              onChange={(event) => {
                setStartTime(event.target.value);
                setErrors((current) => ({ ...current, startTime: undefined, endTime: undefined, time: undefined, form: undefined }));
              }}
              disabled={saving}
              required
            />
          </FormField>
          <FormField label="End time" htmlFor={`${formId}-end`} error={errors.endTime}>
            <input
              id={`${formId}-end`}
              type="time"
              className="input"
              value={endTime}
              onChange={(event) => {
                setEndTime(event.target.value);
                setErrors((current) => ({ ...current, endTime: undefined, time: undefined, form: undefined }));
              }}
              disabled={saving}
              required
            />
          </FormField>
        </div>

        {overnight ? (
          <p className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/[0.07] dark:text-sky-100">
            <Badge tone="blue">Overnight</Badge>
            Runs from {formatClockTime(startTime)} until {formatClockTime(endTime)} the next day.
          </p>
        ) : null}

        {errors.time ? (
          <p
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100"
            role="alert"
          >
            {errors.time}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.03]">
          <div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">Session enabled</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Disabled sessions are kept but never activate or notify.
            </div>
          </div>
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            disabled={saving}
            label="Session enabled"
            size="sm"
          />
        </div>
      </form>
    </Modal>
  );
}
