import { useMemo, useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import { TASK_CATEGORIES, TASK_CATEGORY_LABELS } from '../../services/domain.service';
import { api } from '../../services/messaging.service';
import type { DistractionTask, TaskCategory, TaskStatus } from '../../types';
import { toLocalDateKey } from '../../utils/date';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'Pending', 'in-progress': 'In progress', completed: 'Completed', skipped: 'Skipped', postponed: 'Postponed',
};

export function PlanTasksPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const toast = useToast();
  const today = toLocalDateKey(new Date(snapshot.now));
  const [date, setDate] = useState(today);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [category, setCategory] = useState<TaskCategory>('learning');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [estimatedMinutes, setEstimatedMinutes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const tasks = useMemo(() => snapshot.tasks.filter((task) => task.plannedDate === date), [snapshot.tasks, date]);
  const groups = useMemo(() => {
    const map = new Map<string, DistractionTask[]>();
    for (const task of tasks) {
      const key = task.sessionId ?? 'standalone';
      map.set(key, [...(map.get(key) ?? []), task]);
    }
    return [...map.entries()];
  }, [tasks]);
  const taskSummary = useMemo(() => ({
    planned: tasks.length,
    completed: tasks.filter((task) => task.status === 'completed').length,
    pending: tasks.filter((task) => task.status === 'pending' || task.status === 'in-progress' || task.status === 'postponed').length,
    skipped: tasks.filter((task) => task.status === 'skipped').length,
    estimatedMinutes: tasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0),
  }), [tasks]);
  const actualFocusMinutes = snapshot.pomodoro.history
    .filter((session) => toLocalDateKey(new Date(session.startedAt)) === date)
    .reduce((sum, session) => sum + session.focusElapsedMs, 0) / 60_000;
  const breakMinutes = snapshot.breaks
    .filter((session) => toLocalDateKey(new Date(session.startedAt)) === date)
    .reduce((sum, session) => sum + Math.min(session.durationMinutes, Math.max(0, ((session.endedAt ? new Date(session.endedAt).getTime() : new Date(session.expiresAt).getTime()) - new Date(session.startedAt).getTime()) / 60_000)), 0);

  const addTask = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await api.createTask({
        title: title.trim(), description, category, priority, plannedDate: date,
        sessionId: sessionId || null,
        sessionLabel: sessionId ? (() => {
          const scheduleId = sessionId.slice(date.length + 2);
          const schedule = snapshot.schedules.find((item) => item.id === scheduleId);
          return schedule ? `${schedule.name}: ${schedule.startTime} – ${schedule.endTime}` : 'Scheduled session';
        })() : null,
        estimatedMinutes: estimatedMinutes ? Number(estimatedMinutes) : null,
      });
      setTitle(''); setDescription(''); setEstimatedMinutes('');
      await refresh();
      toast.success('Task added to your plan.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setSaving(false); }
  };

  const setTaskStatus = async (task: DistractionTask, status: TaskStatus) => {
    try {
      await api.updateTask(task.id, {
        title: task.title, description: task.description, website: task.website, originalUrl: task.originalUrl,
        category: task.category, priority: task.priority, reminderAt: task.reminderAt,
        plannedDate: task.plannedDate, sessionId: task.sessionId, sessionLabel: task.sessionLabel, estimatedMinutes: task.estimatedMinutes, status,
      });
      await refresh();
    } catch (error) { toast.error(errorMessage(error)); }
  };

  const deleteTask = async (task: DistractionTask) => {
    try { await api.deleteTask(task.id); await refresh(); }
    catch (error) { toast.error(errorMessage(error)); }
  };

  const saveTitle = async (task: DistractionTask) => {
    try {
      await api.updateTask(task.id, {
        title: editingTitle.trim(), description: task.description, website: task.website, originalUrl: task.originalUrl,
        category: task.category, priority: task.priority, reminderAt: task.reminderAt,
        plannedDate: task.plannedDate, sessionId: task.sessionId, sessionLabel: task.sessionLabel,
        estimatedMinutes: task.estimatedMinutes, status: task.status,
      });
      setEditingId(null);
      await refresh();
      toast.success('Task updated.');
    } catch (error) { toast.error(errorMessage(error)); }
  };

  const carryForward = async (task: DistractionTask) => {
    const nextDate = new Date(`${date}T12:00:00`);
    nextDate.setDate(nextDate.getDate() + 1);
    const nextDateKey = toLocalDateKey(nextDate);
    try {
      await api.updateTask(task.id, {
        title: task.title, description: task.description, website: task.website, originalUrl: task.originalUrl,
        category: task.category, priority: task.priority, reminderAt: task.reminderAt,
        plannedDate: nextDateKey, sessionId: null, sessionLabel: null, estimatedMinutes: task.estimatedMinutes,
        status: 'pending',
      });
      await refresh();
      toast.success(`Task moved to ${nextDateKey}.`);
    } catch (error) { toast.error(errorMessage(error)); }
  };

  return <div className="space-y-4">
    <PageHeader title="Plan Tasks" subtitle="Plan what you want to accomplish by date and focus session. Planning is optional." />
    <section className="surface space-y-3 p-4">
      <label className="label" htmlFor="plan-date">Plan date</label>
      <input id="plan-date" type="date" min={today} className="input max-w-xs" value={date} onChange={(event) => { setDate(event.target.value); setSessionId(''); }} />
      <form className="grid gap-3 border-t border-slate-200 pt-3 dark:border-white/10 sm:grid-cols-2" onSubmit={(event) => void addTask(event)}>
        <label className="label sm:col-span-2">Task title<input required className="input mt-1" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What would you like to accomplish?" /></label>
        <label className="label sm:col-span-2">Description <span className="font-normal text-slate-400">(optional)</span><textarea className="input mt-1 min-h-16" value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label className="label">Session <span className="font-normal text-slate-400">(optional)</span><select className="input mt-1" value={sessionId} onChange={(event) => setSessionId(event.target.value)}><option value="">Standalone daily task</option>{snapshot.schedules.filter((schedule) => schedule.enabled && schedule.daysOfWeek.includes(new Date(`${date}T12:00:00`).getDay())).map((schedule) => { const occurrenceId = `${date}::${schedule.id}`; return <option key={occurrenceId} value={occurrenceId}>{schedule.name} · {schedule.startTime}–{schedule.endTime}</option>; })}</select></label>
        <label className="label">Category<select className="input mt-1" value={category} onChange={(event) => setCategory(event.target.value as TaskCategory)}>{TASK_CATEGORIES.map((item) => <option key={item} value={item}>{TASK_CATEGORY_LABELS[item]}</option>)}</select></label>
        <label className="label">Priority<select className="input mt-1" value={priority} onChange={(event) => setPriority(event.target.value as typeof priority)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
        <label className="label">Estimated minutes <span className="font-normal text-slate-400">(optional)</span><input type="number" min="1" max="1440" className="input mt-1" value={estimatedMinutes} onChange={(event) => setEstimatedMinutes(event.target.value)} /></label>
        <div className="sm:col-span-2"><Button type="submit" variant="primary" loading={saving}>Add to plan</Button></div>
      </form>
    </section>
    {groups.length === 0 ? <div className="surface p-5 text-sm text-slate-500">No tasks planned for this date. You can add tasks above or start a focus session without tasks.</div> : groups.map(([key, group]) => {
      const label = group[0]?.sessionLabel;
      return <section className="surface space-y-2 p-4" key={key}>
        <h2 className="section-title">{label ?? 'Standalone tasks'}</h2>
        {group.map((task) => <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 py-2 first:border-0 dark:border-white/[0.06]" key={task.id}>
          {editingId === task.id ? <input aria-label={`Edit ${task.title}`} className="input input-sm min-w-0 flex-1" value={editingTitle} onChange={(event) => setEditingTitle(event.target.value)} /> : <span className="min-w-0 flex-1 text-sm font-semibold">{task.title}</span>}
          <Badge tone={task.priority === 'high' ? 'red' : task.priority === 'medium' ? 'amber' : 'slate'}>{task.priority}</Badge>
          {task.estimatedMinutes ? <span className="text-xs text-slate-500">{task.estimatedMinutes} min</span> : null}
          <select aria-label={`Status for ${task.title}`} className="input input-sm w-auto" value={task.status} onChange={(event) => void setTaskStatus(task, event.target.value as TaskStatus)}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          {editingId === task.id ? <><Button variant="secondary" onClick={() => void saveTitle(task)} disabled={!editingTitle.trim()}>Save</Button><Button variant="ghost" onClick={() => setEditingId(null)}>Cancel</Button></> : <Button variant="secondary" onClick={() => { setEditingId(task.id); setEditingTitle(task.title); }}>Edit</Button>}
          <Button variant="danger-ghost" onClick={() => void deleteTask(task)}>Delete</Button>
        </div>)}
      </section>;
    })}
    {tasks.length > 0 ? <section className="surface space-y-1 p-4" aria-label="Daily task summary">
      <h2 className="section-title">Day summary</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">{taskSummary.planned} planned · {taskSummary.completed} completed · {taskSummary.pending} pending · {taskSummary.skipped} skipped · {taskSummary.estimatedMinutes} estimated minutes</p>
      <p className="text-xs text-slate-500">{Math.round((taskSummary.completed / taskSummary.planned) * 100)}% task completion · {Math.round(actualFocusMinutes)} focus minutes · {Math.round(breakMinutes)} break minutes. Completion is a status count, not a measure of work quality.</p>
      {tasks.some((task) => task.status !== 'completed' && task.status !== 'skipped') ? <div className="pt-2"><p className="eyebrow mb-1">Carry unfinished task forward</p>{tasks.filter((task) => task.status !== 'completed' && task.status !== 'skipped').map((task) => <Button key={task.id} variant="secondary" className="mr-2 mt-1" onClick={() => void carryForward(task)}>Move “{task.title}” to tomorrow</Button>)}</div> : null}
    </section> : null}
  </div>;
}
