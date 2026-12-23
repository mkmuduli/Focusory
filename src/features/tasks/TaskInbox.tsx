import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormField } from '../../components/ui/FormField';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Segmented } from '../../components/ui/Segmented';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useNow } from '../../hooks/useNow';
import { useToast } from '../../hooks/ToastProvider';
import {
  TASK_CATEGORIES,
  TASK_CATEGORY_LABELS,
} from '../../services/domain.service';
import { api } from '../../services/messaging.service';
import {
  DEFAULT_TASK_FILTERS,
  filterAndSortTasks,
  getNextReminderAt,
  getTaskWebsites,
  summarizePendingByCategory,
  type TaskFilters,
  type TaskSortOption,
  type TaskStatusFilter,
} from '../../services/task.service';
import type { DistractionTask, TaskCategory, TaskInput } from '../../types';
import { formatDateTimeLocal, formatRelativeDay } from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { TaskFormModal } from './TaskFormModal';
import { TaskItem } from './TaskItem';
import { TaskPostponeModal } from './TaskPostponeModal';

export function TaskInbox() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const toast = useToast();
  const nowMs = useNow(30_000);
  const now = useMemo(() => new Date(nowMs), [nowMs]);

  const [filters, setFilters] = useState<TaskFilters>({ ...DEFAULT_TASK_FILTERS });
  const [showFilters, setShowFilters] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<DistractionTask | null>(null);
  const [postponing, setPostponing] = useState<DistractionTask | null>(null);
  const [deleting, setDeleting] = useState<DistractionTask | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const pendingCount = useMemo(
    () => snapshot.tasks.filter((task) => task.status === 'pending').length,
    [snapshot.tasks],
  );
  const completedCount = snapshot.tasks.length - pendingCount;
  const summary = useMemo(() => summarizePendingByCategory(snapshot.tasks), [snapshot.tasks]);
  const websites = useMemo(() => getTaskWebsites(snapshot.tasks), [snapshot.tasks]);
  const visible = useMemo(() => filterAndSortTasks(snapshot.tasks, filters), [snapshot.tasks, filters]);
  const nextReminder = useMemo(() => getNextReminderAt(snapshot.tasks, now), [snapshot.tasks, now]);

  const activeFilterCount =
    Number(filters.category !== 'all') +
    Number(filters.website !== 'all') +
    Number(filters.createdFrom !== '') +
    Number(filters.createdTo !== '') +
    Number(filters.sort !== 'priority');

  const updateFilter = <K extends keyof TaskFilters>(key: K, value: TaskFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const resetFilters = () => {
    setFilters({ ...DEFAULT_TASK_FILTERS, status: filters.status });
  };

  const handleToggleComplete = async (task: DistractionTask) => {
    setBusyId(task.id);
    try {
      if (task.status === 'completed') {
        await api.reopenTask(task.id);
        toast.success('Task reopened.');
      } else {
        await api.completeTask(task.id);
        toast.success('Task completed. Nice work.');
      }
      await refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const handleEditSave = async (id: string, input: TaskInput) => {
    await api.updateTask(id, input);
    await refresh();
    setEditing(null);
    toast.success('Task updated.');
  };

  const handlePostpone = async (id: string, reminderAt: string) => {
    await api.postponeTask(id, reminderAt);
    await refresh();
    setPostponing(null);
    toast.success(`Reminder moved to ${formatDateTimeLocal(reminderAt)}.`);
  };

  const handleDelete = async () => {
    const target = deleting;
    if (!target) return;
    setDeletingBusy(true);
    try {
      await api.deleteTask(target.id);
      await refresh();
      setDeleting(null);
      toast.success('Task deleted.');
    } catch (error) {
      setDeleting(null);
      toast.error(errorMessage(error));
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="surface p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Pending</p>
            <p className="mt-0.5 text-2xl font-bold leading-none tracking-tight text-slate-900 dark:text-white">
              {pendingCount}
            </p>
          </div>
          <div className="text-right">
            <p className="eyebrow">Completed</p>
            <p className="mt-0.5 text-2xl font-bold leading-none tracking-tight text-emerald-600 dark:text-emerald-300">
              {completedCount}
            </p>
          </div>
        </div>
        {summary.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-3 dark:border-white/[0.07]">
            {summary.map((group) => (
              <span key={group.category} className="chip">
                {group.label}
                <span className="mono ml-0.5 rounded-md bg-slate-100 px-1.5 text-[10px] font-bold text-slate-700 dark:bg-white/[0.08] dark:text-slate-200">
                  {group.count}
                </span>
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Nothing pending. Captured distractions will show up here.
          </p>
        )}
        {nextReminder ? (
          <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Icon name="clock" size={12} />
            Next reminder: {formatRelativeDay(nextReminder, now)}
          </p>
        ) : null}
      </div>

      <Notice tone="info" icon="info">
        Capturing a task never unlocks the site you were trying to visit. Reminders notify you here and never
        open distracting websites automatically.
      </Notice>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented<TaskStatusFilter>
            ariaLabel="Filter tasks by status"
            size="sm"
            value={filters.status}
            onChange={(next) => updateFilter('status', next)}
            options={[
              { value: 'pending', label: `Pending (${pendingCount})` },
              { value: 'completed', label: `Completed (${completedCount})` },
              { value: 'all', label: 'All' },
            ]}
          />
        </div>

        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Icon
              name="search"
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              className="input pl-9"
              placeholder="Search titles, notes, websites…"
              aria-label="Search tasks"
              value={filters.search}
              onChange={(event) => updateFilter('search', event.target.value)}
            />
          </div>
          <Button
            variant={showFilters || activeFilterCount > 0 ? 'secondary' : 'ghost'}
            size="sm"
            aria-expanded={showFilters}
            aria-controls="task-filter-panel"
            onClick={() => setShowFilters((value) => !value)}
            icon={<Icon name="settings" size={14} />}
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
        </div>

        {showFilters ? (
          <div id="task-filter-panel" className="surface space-y-3 p-3.5">
            <div className="grid grid-cols-2 gap-2.5">
              <FormField label="Category" htmlFor="task-filter-category">
                <select
                  id="task-filter-category"
                  className="input input-sm"
                  value={filters.category}
                  onChange={(event) => updateFilter('category', event.target.value as TaskCategory | 'all')}
                >
                  <option value="all">All categories</option>
                  {TASK_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {TASK_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Website" htmlFor="task-filter-website">
                <select
                  id="task-filter-website"
                  className="input input-sm"
                  value={filters.website}
                  onChange={(event) => updateFilter('website', event.target.value)}
                >
                  <option value="all">All websites</option>
                  {websites.map((website) => (
                    <option key={website} value={website}>
                      {website}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Created from" htmlFor="task-filter-from">
                <input
                  id="task-filter-from"
                  type="date"
                  className="input input-sm"
                  value={filters.createdFrom}
                  max={filters.createdTo || undefined}
                  onChange={(event) => updateFilter('createdFrom', event.target.value)}
                />
              </FormField>
              <FormField label="Created to" htmlFor="task-filter-to">
                <input
                  id="task-filter-to"
                  type="date"
                  className="input input-sm"
                  value={filters.createdTo}
                  min={filters.createdFrom || undefined}
                  onChange={(event) => updateFilter('createdTo', event.target.value)}
                />
              </FormField>
              <FormField label="Sort by" htmlFor="task-filter-sort" className="col-span-2">
                <select
                  id="task-filter-sort"
                  className="input input-sm"
                  value={filters.sort}
                  onChange={(event) => updateFilter('sort', event.target.value as TaskSortOption)}
                >
                  <option value="priority">Priority, then reminder, then newest</option>
                  <option value="reminder">Reminder time (soonest first)</option>
                  <option value="newest">Newest first</option>
                </select>
              </FormField>
            </div>
            {filters.createdFrom && filters.createdTo && filters.createdFrom > filters.createdTo ? (
              <p className="field-error">The “from” date is after the “to” date, so no tasks can match.</p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Showing {visible.length} of {snapshot.tasks.length} tasks
              </span>
              <Button size="sm" variant="ghost" onClick={resetFilters} disabled={activeFilterCount === 0}>
                Clear filters
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {snapshot.tasks.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon="tasks"
            title="Your inbox is empty"
            description="When a restricted site stops you, write down what you wanted to do there. It lands here so you can handle it after focus time — without going back to the distracting site."
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon="search"
            title="No tasks match"
            description="Try a different search, status, or filter."
            action={
              <Button size="sm" variant="secondary" onClick={() => setFilters({ ...DEFAULT_TASK_FILTERS, status: filters.status })}>
                Reset search &amp; filters
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              now={now}
              busy={busyId === task.id}
              onToggleComplete={(target) => void handleToggleComplete(target)}
              onEdit={setEditing}
              onPostpone={setPostponing}
              onDelete={setDeleting}
            />
          ))}
        </ul>
      )}

      <TaskFormModal
        open={editing !== null}
        task={editing}
        schedules={snapshot.schedules}
        onClose={() => setEditing(null)}
        onSave={handleEditSave}
      />
      <TaskPostponeModal
        open={postponing !== null}
        task={postponing}
        schedules={snapshot.schedules}
        onClose={() => setPostponing(null)}
        onPostpone={handlePostpone}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete task?"
        description="This permanently removes the task and its reminder. No administrator password is needed."
        confirmLabel="Delete task"
        busy={deletingBusy}
        onClose={() => setDeleting(null)}
        onConfirm={() => void handleDelete()}
      >
        {deleting ? (
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-200">
            {deleting.title}
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
