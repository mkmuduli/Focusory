import { useId, useMemo, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { FormField } from '../components/ui/FormField';
import { Icon } from '../components/ui/Icon';
import { Segmented } from '../components/ui/Segmented';
import { buildReminderPresets } from '../features/tasks/reminderPresets';
import {
  defaultTaskCategoryForWebsiteCategory,
  TASK_CATEGORIES,
  TASK_CATEGORY_LABELS,
  TASK_PRIORITY_LABELS,
} from '../services/domain.service';
import { api } from '../services/messaging.service';
import {
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_TITLE_LENGTH,
} from '../services/task.service';
import type {
  BlockedContext,
  DistractionTask,
  Schedule,
  TaskCategory,
  TaskPriority,
} from '../types';
import {
  formatDateTimeLocal,
  fromDateTimeLocalInputValue,
  toDateTimeLocalInputValue,
} from '../utils/date';
import { errorField, errorMessage } from '../utils/errors';
import { cn } from '../utils/cn';
import { openExtensionTab } from './openTab';

export interface TaskCaptureFormProps {
  context: BlockedContext;
  attemptedUrl: string | null;
  schedules: readonly Schedule[];
}

type FieldErrors = Partial<
  Record<'title' | 'description' | 'website' | 'originalUrl' | 'category' | 'priority' | 'reminderAt' | 'form', string>
>;

const TASK_FIELDS = ['title', 'description', 'website', 'originalUrl', 'category', 'priority', 'reminderAt'] as const;

function mapError(error: unknown): FieldErrors {
  const message = errorMessage(error);
  const field = errorField(error);
  if (field && (TASK_FIELDS as readonly string[]).includes(field)) {
    return { [field]: message };
  }
  return { form: message };
}

export function TaskCaptureForm({ context, attemptedUrl, schedules }: TaskCaptureFormProps) {
  const formId = useId();
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [website, setWebsite] = useState(context.domain ?? '');
  const [originalUrl, setOriginalUrl] = useState(attemptedUrl ?? '');
  const [category, setCategory] = useState<TaskCategory>(
    context.category ? defaultTaskCategoryForWebsiteCategory(context.category) : 'other',
  );
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [reminderInput, setReminderInput] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<DistractionTask | null>(null);
  const [closeAttempted, setCloseAttempted] = useState(false);
  const presets = useMemo(() => buildReminderPresets(new Date(), schedules), [schedules]);

  const siteName = context.websiteName || context.domain || 'this website';

  const clearError = (field: keyof FieldErrors) => {
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || saved) return;
    const next: FieldErrors = {};
    if (!title.trim()) next.title = 'Write a few words about what you wanted to do.';
    else if (title.trim().length > MAX_TASK_TITLE_LENGTH) {
      next.title = `Keep it under ${MAX_TASK_TITLE_LENGTH} characters.`;
    }
    let reminderAt: string | null = null;
    if (reminderInput.trim()) {
      const parsed = fromDateTimeLocalInputValue(reminderInput.trim());
      if (!parsed) next.reminderAt = 'Choose a valid reminder date and time.';
      else reminderAt = parsed.toISOString();
    }
    if (Object.keys(next).length > 0) {
      setErrors(next);
      if (next.title) document.getElementById(titleId)?.focus();
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      const task = await api.createTask({
        title: title.trim(),
        description: description.trim(),
        website: website.trim() || null,
        originalUrl: originalUrl.trim() || null,
        category,
        priority,
        reminderAt,
      });
      setSaved(task);
    } catch (error) {
      const mapped = mapError(error);
      setErrors(mapped);
      if (mapped.title) {
        window.setTimeout(() => document.getElementById(titleId)?.focus(), 0);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    setCloseAttempted(true);
    // Works when the blocked page replaced a script-opened tab; ignored otherwise.
    window.close();
  };

  if (saved) {
    return (
      <section
        className="surface p-5 text-center sm:p-6"
        role="status"
        aria-live="polite"
        aria-label="Task saved"
      >
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
          <Icon name="check" size={24} strokeWidth={2.4} />
        </span>
        <h2 className="mt-3 text-lg font-bold tracking-tight text-slate-900 dark:text-white">
          Saved to your distraction inbox
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          “{saved.title}” is waiting for you. Handle it after your session — not now.
        </p>

        <div className="mx-auto mt-4 max-w-md rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-left text-xs leading-relaxed text-emerald-900 dark:border-emerald-400/15 dark:bg-emerald-400/[0.06] dark:text-emerald-100">
          <p className="flex items-start gap-2">
            <Icon name="shieldCheck" size={14} className="mt-0.5 shrink-0" />
            <span>
              {siteName} stays blocked — nothing on this page opens it for you. This tab is now a dead end, not a
              detour.
            </span>
          </p>
        </div>

        {saved.reminderAt ? (
          <p className="mx-auto mt-3 flex max-w-md items-start justify-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            <Icon name="bell" size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
            <span>
              Reminder set for {formatDateTimeLocal(saved.reminderAt)}. You’ll get a local notification — FocusGuard
              never opens the site for you.
            </span>
          </p>
        ) : null}

        <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
          <Button
            variant="primary"
            onClick={() => openExtensionTab('tasks')}
            icon={<Icon name="tasks" size={15} />}
          >
            Open task inbox
          </Button>
          <Button variant="secondary" onClick={handleClose} icon={<Icon name="check" size={15} />}>
            Return to focus
          </Button>
        </div>
        {closeAttempted ? (
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            If this tab didn’t close on its own, close it now. Your restrictions stay active until your session or
            break ends.
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section className="surface p-4 text-left sm:p-5" aria-label="Capture the distraction">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          <Icon name="flag" size={17} />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
            Write it down instead
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Capture what you wanted to do on {siteName}. Saving keeps the site blocked — the note waits for you in
            your task inbox.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
        <div>
          <label htmlFor={titleId} className="label">
            What did you want to do?
          </label>
          <input
            id={titleId}
            className={cn(
              'input !py-3 !text-[15px] font-medium',
              errors.title && '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500/20',
            )}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              clearError('title');
            }}
            maxLength={MAX_TASK_TITLE_LENGTH}
            placeholder={`e.g., Check the new video on ${siteName}`}
            autoComplete="off"
            autoFocus
            disabled={saving}
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? `${formId}-title-error` : undefined}
          />
          {errors.title ? (
            <p id={`${formId}-title-error`} className="field-error" role="alert">
              {errors.title}
            </p>
          ) : (
            <p className="field-hint">One line is enough. Press Enter to save it for later.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            icon={<Icon name="check" size={16} />}
            className="min-w-[168px] flex-1"
          >
            Save to inbox
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-expanded={showDetails}
            aria-controls={`${formId}-details`}
            onClick={() => setShowDetails((value) => !value)}
            icon={<Icon name={showDetails ? 'chevronDown' : 'chevronRight'} size={14} />}
          >
            {showDetails ? 'Hide details' : 'Add details'}
          </Button>
        </div>

        {errors.form ? (
          <p
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"
            role="alert"
          >
            {errors.form}
          </p>
        ) : null}

        {showDetails ? (
          <div
            id={`${formId}-details`}
            className="animate-fade-up space-y-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-white/[0.07] dark:bg-white/[0.025]"
          >
            <FormField
              label="Details"
              htmlFor={`${formId}-description`}
              optional
              error={errors.description}
            >
              <textarea
                id={`${formId}-description`}
                className="input min-h-[72px] resize-y"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value);
                  clearError('description');
                }}
                maxLength={MAX_TASK_DESCRIPTION_LENGTH}
                rows={3}
                placeholder="Any context you’ll want later: which page, what for, why it matters…"
                disabled={saving}
              />
            </FormField>

            <div className="grid gap-3 sm:grid-cols-2">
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
              </div>
            </div>

            <FormField
              label="Remind me later"
              htmlFor={`${formId}-reminder`}
              optional
              error={errors.reminderAt}
              hint="A local notification only — it will not open this site."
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
                    disabled={saving}
                    onClick={() => {
                      setReminderInput(toDateTimeLocalInputValue(preset.date));
                      clearError('reminderAt');
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
                {reminderInput ? (
                  <button
                    type="button"
                    className="chip transition hover:border-rose-400/60 hover:text-rose-700 disabled:opacity-50 dark:hover:text-rose-300"
                    disabled={saving}
                    onClick={() => {
                      setReminderInput('');
                      clearError('reminderAt');
                    }}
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
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={saving}
                />
              </FormField>
            </div>
          </div>
        ) : null}

        <p className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          <Icon name="info" size={13} className="mt-0.5 shrink-0" />
          Capturing a task never unlocks {siteName}. Reminders notify you in FocusGuard; they never open distracting
          websites automatically.
        </p>
      </form>
    </section>
  );
}
