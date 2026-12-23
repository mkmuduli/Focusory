import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { Modal } from '../../components/ui/Modal';
import type { DistractionTask, Schedule } from '../../types';
import {
  formatDateTimeLocal,
  fromDateTimeLocalInputValue,
  toDateTimeLocalInputValue,
} from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { buildReminderPresets } from './reminderPresets';

export interface TaskPostponeModalProps {
  open: boolean;
  task: DistractionTask | null;
  schedules: readonly Schedule[];
  onClose: () => void;
  onPostpone: (id: string, reminderAtIso: string) => Promise<void>;
}

export function TaskPostponeModal({ open, task, schedules, onClose, onPostpone }: TaskPostponeModalProps) {
  const formId = useId();
  const inputId = useId();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const presets = useMemo(() => buildReminderPresets(new Date(), schedules), [schedules, open]);

  useEffect(() => {
    if (!open || !task) return;
    const existing = task.reminderAt ? new Date(task.reminderAt) : null;
    const future = existing && existing.getTime() > Date.now() ? existing : null;
    setValue(future ? toDateTimeLocalInputValue(future) : '');
    setError(null);
    setSaving(false);
  }, [open, task]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!task) return;
    const parsed = value.trim() ? fromDateTimeLocalInputValue(value.trim()) : null;
    if (!parsed) {
      setError('Choose a date and time for the reminder.');
      return;
    }
    if (parsed.getTime() <= Date.now()) {
      setError('Choose a reminder time in the future.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onPostpone(task.id, parsed.toISOString());
    } catch (caught) {
      setError(errorMessage(caught));
      setSaving(false);
    }
  };

  const currentReminder = task?.reminderAt ? formatDateTimeLocal(task.reminderAt) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Postpone reminder"
      description="Pick a better moment to revisit this task. You will get one local notification."
      size="sm"
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={saving}
            icon={<span aria-hidden="true">⏰</span>}
          >
            Postpone
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {task ? (
          <div className="surface-subtle px-3 py-2">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{task.title}</p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {currentReminder ? `Current reminder: ${currentReminder}` : 'No reminder is set yet.'}
            </p>
          </div>
        ) : null}

        <FormField label="New reminder" htmlFor={inputId} error={error}>
          <input
            id={inputId}
            type="datetime-local"
            className="input"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            disabled={saving}
          />
        </FormField>

        <div>
          <span className="label">Quick choices</span>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="chip transition hover:border-emerald-400/60 hover:text-emerald-700 disabled:opacity-50 dark:hover:text-emerald-300"
                disabled={saving}
                onClick={() => {
                  setValue(toDateTimeLocalInputValue(preset.date));
                  setError(null);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}
