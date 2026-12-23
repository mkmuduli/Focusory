import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Icon } from '../../components/ui/Icon';
import { hostnameFromUrl, siteLabelForDomain, TASK_CATEGORY_LABELS } from '../../services/domain.service';
import { parseReminderTimestamp } from '../../services/task.service';
import type { DistractionTask, TaskCategory, TaskPriority } from '../../types';
import { formatDateTimeLocal, formatRelativeDay } from '../../utils/date';
import { cn } from '../../utils/cn';

const PRIORITY_TONES: Record<TaskPriority, BadgeTone> = {
  high: 'red',
  medium: 'amber',
  low: 'slate',
};

const CATEGORY_TONES: Record<TaskCategory, BadgeTone> = {
  'job-search': 'blue',
  email: 'violet',
  learning: 'green',
  personal: 'slate',
  entertainment: 'amber',
  other: 'slate',
};

export interface TaskItemProps {
  task: DistractionTask;
  now: Date;
  busy?: boolean;
  onToggleComplete: (task: DistractionTask) => void;
  onEdit: (task: DistractionTask) => void;
  onPostpone: (task: DistractionTask) => void;
  onDelete: (task: DistractionTask) => void;
}

export function TaskItem({
  task,
  now,
  busy = false,
  onToggleComplete,
  onEdit,
  onPostpone,
  onDelete,
}: TaskItemProps) {
  const completed = task.status === 'completed';
  const reminderMs = parseReminderTimestamp(task.reminderAt);
  const reminderDue = !completed && reminderMs !== null && reminderMs <= now.getTime() && !task.remindedAt;
  const reminderLabel =
    reminderMs === null
      ? null
      : task.remindedAt
        ? `Reminder sent · ${formatDateTimeLocal(task.remindedAt)}`
        : reminderDue
          ? 'Reminder due'
          : `Reminder · ${formatRelativeDay(reminderMs, now)}`;
  const linkHost = task.originalUrl ? hostnameFromUrl(task.originalUrl) : null;
  let linkPath = '';
  if (task.originalUrl && linkHost) {
    try {
      const path = new URL(task.originalUrl).pathname.replace(/\/$/, '');
      linkPath = path.length <= 24 ? path : '';
    } catch {
      linkPath = '';
    }
  }
  const linkLabel = linkHost ? `${siteLabelForDomain(linkHost)}${linkPath}` : '';

  return (
    <li className={cn('surface p-3 transition', completed && 'opacity-75')}>
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          onClick={() => onToggleComplete(task)}
          disabled={busy}
          aria-label={completed ? `Reopen “${task.title}”` : `Complete “${task.title}”`}
          aria-pressed={completed}
          title={completed ? 'Reopen task' : 'Mark as complete'}
          className={cn(
            'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-50',
            completed
              ? 'border-emerald-500 bg-emerald-500 text-white dark:border-emerald-400 dark:bg-emerald-400 dark:text-emerald-950'
              : 'border-slate-300 bg-transparent text-transparent hover:border-emerald-500 hover:text-emerald-600 dark:border-slate-600 dark:hover:border-emerald-400 dark:hover:text-emerald-300',
          )}
        >
          <Icon name="check" size={12} strokeWidth={3} />
        </button>

        <div className="min-w-0 flex-1">
          <p
            className={cn(
              'break-words text-sm font-bold leading-snug text-slate-900 dark:text-white',
              completed && 'text-slate-500 line-through decoration-slate-400/70 dark:text-slate-400',
            )}
          >
            {task.title}
          </p>

          {task.description ? (
            <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {task.description}
            </p>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge tone={CATEGORY_TONES[task.category]}>{TASK_CATEGORY_LABELS[task.category]}</Badge>
            {task.priority !== 'medium' ? (
              <Badge tone={PRIORITY_TONES[task.priority]}>{task.priority === 'high' ? 'High priority' : 'Low priority'}</Badge>
            ) : null}
            {task.website ? (
              <span className="chip mono max-w-full truncate !py-0.5 !text-[10.5px]">
                <Icon name="globe" size={11} />
                {task.website}
              </span>
            ) : null}
          </div>

          {reminderLabel ? (
            <p
              className={cn(
                'mt-2 flex items-center gap-1.5 text-[11px] font-medium',
                reminderDue
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-slate-500 dark:text-slate-400',
              )}
            >
              <Icon name={reminderDue ? 'alert' : 'clock'} size={12} />
              {reminderDue && reminderMs !== null
                ? `Reminder due · was set for ${formatDateTimeLocal(reminderMs)}`
                : reminderLabel}
            </p>
          ) : null}

          <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            {completed && task.completedAt
              ? `Completed ${formatRelativeDay(task.completedAt, now)} · captured ${formatRelativeDay(task.createdAt, now)}`
              : `Captured ${formatRelativeDay(task.createdAt, now)}`}
          </p>

          <div className="mt-2.5 flex flex-wrap items-center gap-1">
            {!completed ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm !px-2 !text-[11px]"
                onClick={() => onPostpone(task)}
                disabled={busy}
              >
                <Icon name="clock" size={13} />
                Postpone
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-sm !px-2 !text-[11px]"
              onClick={() => onEdit(task)}
              disabled={busy}
            >
              <Icon name="edit" size={13} />
              Edit
            </button>
            {task.originalUrl && linkHost ? (
              <a
                href={task.originalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm max-w-full !px-2 !text-[11px]"
                title="Opens the original link in a new tab. If it is restricted right now, FocusGuard will block it again."
              >
                <Icon name="external" size={13} className="shrink-0" />
                <span className="truncate">Open {linkLabel || linkHost}</span>
              </a>
            ) : null}
            <button
              type="button"
              className="btn btn-danger-ghost btn-sm !px-2 !text-[11px]"
              onClick={() => onDelete(task)}
              disabled={busy}
            >
              <Icon name="trash" size={13} />
              Delete
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}
