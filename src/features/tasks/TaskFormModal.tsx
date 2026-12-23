import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/FormField';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Segmented';
import {
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_TITLE_LENGTH,
} from '../../services/task.service';
import {
  TASK_CATEGORIES,
  TASK_CATEGORY_LABELS,
  TASK_PRIORITY_LABELS,
} from '../../services/domain.service';
import type { DistractionTask, Schedule, TaskCategory, TaskInput, TaskPriority } from '../../types';
import {
  fromDateTimeLocalInputValue,
  toDateTimeLocalInputValue,
} from '../../utils/date';
import { errorField, errorMessage } from '../../utils/errors';
import { buildReminderPresets } from './reminderPresets';

export interface TaskFormModalProps {
  open: boolean;
  task: DistractionTask | null;
  schedules: readonly Schedule[];
  onClose: () => void;
  onSave: (id: string, input: TaskInput) => Promise<void>;
}

type FieldErrors = Partial<
  Record<'title' | 'description' | 'category' | 'priority' | 'reminderAt' | 'website' | 'originalUrl' | 'form', string>
>;

const TASK_FIELDS = ['title', 'description', 'category', 'priority', 'reminderAt', 'website', 'originalUrl'] as const;

function mapError(error: unknown): FieldErrors {
  const message = errorMessage(error);
  const field = errorField(error);
  if (field && (TASK_FIELDS as readonly string[]).includes(field)) {
    return { [field]: message };
  }
  return { form: message };
}

export function TaskFormModal({ open, task, schedules, onClose, onSave }: TaskFormModalProps) {
  const formId = useId();
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TaskCategory>('other');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [website, setWebsite] = useState('');
  const [originalUrl, setOriginalUrl] = useState('');
  const [reminderInput, setReminderInput] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const presets = useMemo(() => buildReminderPresets(new Date(), schedules), [schedules, open]);

  useEffect(() => {
    if (!open || !task) return;
    setTitle(task.title);
    setDescription(task.description);
    setCategory(task.category);
    setPriority(task.priority);
    setWebsite(task.website ?? '');
    setOriginalUrl(task.originalUrl ?? '');
    setReminderInput(task.reminderAt ? toDateTimeLocalInputValue(new Date(task.reminderAt)) : '');
    setErrors({});
    setSaving(false);
    // Re-initialize only when the dialog opens for a task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  useEffect(() => {
    if (open) setSaving(false);
  }, [open]);

  const clearError = (field: keyof FieldErrors) => {
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!task) return;
    const next: FieldErrors = {};
    if (!title.trim()) next.title = 'What did you want to do? Add a short title.';
    else if (title.trim().length > MAX_TASK_TITLE_LENGTH) {
      next.title = `Keep the title under ${MAX_TASK_TITLE_LENGTH} characters.`;
    }
    let reminderAt: string | null = null;
    if (reminderInput.trim()) {
      const parsed = fromDateTimeLocalInputValue(reminderInput.trim());
      if (!parsed) next.reminderAt = 'Choose a valid reminder date and time.';
      else reminderAt = parsed.toISOString();
    }
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      await onSave(task.id, {
        title: title.trim(),
        description: description.trim(),
        website: website.trim() || null,
        originalUrl: originalUrl.trim() || null,
        category,
        priority,
        reminderAt,
      });
    } catch (error) {
      setErrors(mapError(error));
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit task"
      description="Changes save immediately and need no administrator password."
      size="md"
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={saving}>
            Save changes
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {errors.form ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200" role="alert">
            {errors.form}
          </p>
        ) : null}

        <FormField label="What did you want to do?" htmlFor={titleId} error={errors.title}>
          <input
            id={titleId}
            className="input"
            value={title}
            maxLength={MAX_TASK_TITLE_LENGTH}
            onChange={(event) => {
              setTitle(event.target.value);
              clearError('title');
            }}
            disabled={saving}
            autoComplete="off"
          />
        </FormField>

        <FormField
          label="Details"
          htmlFor={`${formId}-description`}
          optional
          error={errors.description}
        >
          <textarea
            id={`${formId}-description`}
            className="input min-h-[76px] resize-y"
            value={description}
            maxLength={MAX_TASK_DESCRIPTION_LENGTH}
            onChange={(event) => {
              setDescription(event.target.value);
              clearError('description');
            }}
            disabled={saving}
            rows={3}
          />
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Category" htmlFor={`${formId}-category`} error={errors.category}>
            <select
              id={`${formId}-category`}
              className="input"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value as TaskCategory);
                clearError('category');
              }}
              disabled={saving}
            >
              {TASK_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {TASK_CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
          </FormField>
          <div>
            <span className="label">Priority</span>
            <Segmented<TaskPriority>
              ariaLabel="Priority"
              value={priority}
              onChange={(next) => {
                setPriority(next);
                clearError('priority');
              }}
              size="sm"
              options={[
                { value: 'low', label: TASK_PRIORITY_LABELS.low },
                { value: 'medium', label: TASK_PRIORITY_LABELS.medium },
                { value: 'high', label: TASK_PRIORITY_LABELS.high },
              ]}
            />
            {errors.priority ? <p className="field-error">{errors.priority}</p> : null}
          </div>
        </div>

        <FormField
          label="Remind me"
          htmlFor={`${formId}-reminder`}
          optional
          error={errors.reminderAt}
          hint="FocusGuard sends one local notification. It never opens the distracting site for you."
        >
          <input
            id={`${formId}-reminder`}
            type="datetime-local"
            className="input"
            value={reminderInput}
            onChange={(event) => {
              setReminderInput(event.target.value);
              clearError('reminderAt');
            }}
            disabled={saving}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="chip transition hover:border-emerald-400/60 hover:text-emerald-700 disabled:opacity-50 dark:hover:text-emerald-300"
                onClick={() => {
                  setReminderInput(toDateTimeLocalInputValue(preset.date));
                  clearError('reminderAt');
                }}
                disabled={saving}
              >
                {preset.label}
              </button>
            ))}
            {reminderInput ? (
              <button
                type="button"
                className="chip transition hover:border-rose-400/60 hover:text-rose-700 disabled:opacity-50 dark:hover:text-rose-300"
                onClick={() => {
                  setReminderInput('');
                  clearError('reminderAt');
                }}
                disabled={saving}
              >
                Clear reminder
              </button>
            ) : null}
          </div>
        </FormField>

        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Website" htmlFor={`${formId}-website`} optional error={errors.website}>
            <input
              id={`${formId}-website`}
              className="input"
              value={website}
              onChange={(event) => {
                setWebsite(event.target.value);
                clearError('website');
              }}
              placeholder="youtube.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={saving}
            />
          </FormField>
          <FormField label="Original link" htmlFor={`${formId}-url`} optional error={errors.originalUrl}>
            <input
              id={`${formId}-url`}
              className="input"
              value={originalUrl}
              onChange={(event) => {
                setOriginalUrl(event.target.value);
                clearError('originalUrl');
              }}
              placeholder="https://…"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={saving}
            />
          </FormField>
        </div>
      </form>
    </Modal>
  );
}
