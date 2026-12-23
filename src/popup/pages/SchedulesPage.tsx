import { useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Toggle } from '../../components/ui/Toggle';
import { ConfirmDialog } from '../../features/common/ConfirmDialog';
import { SessionTypeDefinitionsPanel } from '../../features/schedules/SessionTypeDefinitionsPanel';
import { formatClockTime, ScheduleForm } from '../../features/schedules/ScheduleForm';
import { useAdminGuard } from '../../hooks/AdminGuardProvider';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import { api } from '../../services/messaging.service';
import { formatScheduleDays, isOvernightSchedule, SCHEDULE_TYPE_LABELS } from '../../services/schedule.service';
import type { SessionTypeDefinition, SessionTypeInput, Schedule, ScheduleInput } from '../../types';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

function sortSchedules(schedules: readonly Schedule[]): Schedule[] {
  return [...schedules].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name);
  });
}

export function SchedulesPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const schedules = useMemo(() => sortSchedules(snapshot.schedules), [snapshot.schedules]);
  const activeIds = useMemo(
    () => new Set(snapshot.policy.isHoliday ? [] : snapshot.policy.activeSchedules.map((s) => s.id)),
    [snapshot.policy],
  );

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (schedule: Schedule) => {
    setEditing(schedule);
    setFormOpen(true);
  };

  const handleSave = async (input: ScheduleInput) => {
    const target = editing;
    const result = await runProtected(() =>
      target ? api.updateSchedule(target.id, input) : api.createSchedule(input),
    );
    if (result.status === 'success') {
      await refresh();
      setFormOpen(false);
      setEditing(null);
      toast.success(target ? 'Session updated.' : 'Session added.');
      return;
    }
    if (result.status === 'cancelled') {
      throw new Error('Administrator unlock was cancelled. Your changes were not saved.');
    }
    throw result.error;
  };

  const handleSaveMode = async (id: string | undefined, input: SessionTypeInput) => {
    const result = await runProtected(() => api.saveSessionTypeDefinition(input, id));
    if (result.status === 'success') { await refresh(); toast.success(id ? 'Schedule type updated.' : 'Schedule type created.'); return; }
    if (result.status === 'cancelled') throw new Error('Administrator unlock was cancelled.');
    throw result.error;
  };

  const handleDeleteMode = async (mode: SessionTypeDefinition) => {
    const result = await runProtected(() => api.deleteSessionTypeDefinition(mode.id));
    if (result.status === 'success') { await refresh(); toast.success('Schedule type deleted.'); }
    else if (result.status === 'error') toast.error(errorMessage(result.error));
  };

  const handleToggle = async (schedule: Schedule, next: boolean) => {
    setBusyId(schedule.id);
    const result = await runProtected(() => api.setScheduleEnabled(schedule.id, next));
    setBusyId(null);
    if (result.status === 'success') {
      await refresh();
      toast.success(next ? `“${schedule.name}” enabled.` : `“${schedule.name}” disabled.`);
    } else if (result.status === 'error') {
      toast.error(errorMessage(result.error));
    }
  };

  const handleDelete = async () => {
    const target = deleting;
    if (!target) return;
    setBusyId(target.id);
    const result = await runProtected(() => api.deleteSchedule(target.id));
    setBusyId(null);
    if (result.status === 'success') {
      setDeleting(null);
      await refresh();
      toast.success(`“${target.name}” deleted.`);
    } else if (result.status === 'error') {
      setDeleting(null);
      toast.error(errorMessage(result.error));
    } else {
      setDeleting(null);
    }
  };

  const freeTimeCopy =
    snapshot.settings.freeTimePolicy === 'strict'
      ? 'Outside scheduled windows, your free-time policy stays strict and keeps all enabled sites blocked.'
      : 'Outside scheduled windows, free time is relaxed and nothing is blocked.';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Schedules"
        subtitle="Recurring windows use reusable schedule types. Sessions never overlap."
        actions={
          <Button variant="primary" size="sm" icon={<Icon name="plus" size={15} />} onClick={openCreate}>
            New session
          </Button>
        }
      />

      <Notice tone="info" icon="info">
        <span>
          Focus Mode blocks every enabled website. Other schedule types keep their selected categories and sites open.
          {` ${freeTimeCopy}`}
        </span>
      </Notice>

      <SessionTypeDefinitionsPanel modes={snapshot.sessionTypes} websites={snapshot.websites} onSave={handleSaveMode} onDelete={handleDeleteMode} />

      {snapshot.policy.isHoliday ? (
        <Notice tone="warning" icon="sun">
          Today is a holiday, so active sessions are suspended until tomorrow.
        </Notice>
      ) : null}

      {schedules.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon="calendar"
            title="No sessions yet"
            description="Without a recurring session, Focusory stays in free time. Add a schedule using Focus Mode, Job Search, or one of your own types."
            action={
              <Button variant="primary" size="sm" icon={<Icon name="plus" size={15} />} onClick={openCreate}>
                Add your first session
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="space-y-2.5">
          {schedules.map((schedule) => {
            const active = activeIds.has(schedule.id);
            const learning = schedule.type === 'focus' || schedule.type === 'learning';
            const overnight = isOvernightSchedule(schedule);
            return (
              <li
                key={schedule.id}
                className={`surface p-3.5 transition ${active ? 'ring-1 ring-emerald-400/50 dark:ring-emerald-400/30' : ''} ${
                  schedule.enabled ? '' : 'opacity-70'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      learning
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300'
                        : 'bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300'
                    }`}
                  >
                    <Icon name={learning ? 'book' : schedule.type === 'job-search' ? 'briefcase' : 'settings'} size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">{schedule.name}</h3>
                      {active ? <Badge tone={learning ? 'green' : 'blue'}>Active now</Badge> : null}
                      {!schedule.enabled ? <Badge tone="slate">Paused</Badge> : null}
                      {overnight ? <Badge tone="violet">Overnight</Badge> : null}
                    </div>
                    <p className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <span className="mono">{formatClockTime(schedule.startTime)}</span>
                      <span className="mx-1.5 text-slate-400">→</span>
                      <span className="mono">{formatClockTime(schedule.endTime)}</span>
                      <span className="ml-2 text-slate-400 dark:text-slate-500">·</span>{' '}
                      <span className={learning ? 'text-emerald-700 dark:text-emerald-300' : 'text-sky-700 dark:text-sky-300'}>
                        {snapshot.sessionTypes.find((type) => type.id === schedule.type)?.name ?? SCHEDULE_TYPE_LABELS[schedule.type] ?? schedule.type}
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {formatScheduleDays(schedule.daysOfWeek)}
                    </p>
                    <div className="mt-3 flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Icon name="edit" size={13} />}
                        onClick={() => openEdit(schedule)}
                        disabled={busyId === schedule.id}
                        aria-label={`Edit ${schedule.name}`}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="danger-ghost"
                        icon={<Icon name="trash" size={13} />}
                        onClick={() => setDeleting(schedule)}
                        disabled={busyId === schedule.id}
                        aria-label={`Delete ${schedule.name}`}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  <Toggle
                    checked={schedule.enabled}
                    onChange={(next) => void handleToggle(schedule, next)}
                    disabled={busyId === schedule.id}
                    label={`${schedule.enabled ? 'Disable' : 'Enable'} ${schedule.name}`}
                    size="sm"
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="px-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Creating, editing, pausing, or deleting a session requires the administrator password. Schedules use
        your device’s local time zone ({snapshot.settings.timezone}).
      </p>

      <ScheduleForm
        open={formOpen}
        schedule={editing}
        sessionTypes={snapshot.sessionTypes}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSave={handleSave}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete “${deleting.name}”?` : 'Delete session?'}
        description="This cannot be undone. You will be asked for the administrator password."
        confirmLabel="Delete session"
        busy={Boolean(deleting && busyId === deleting.id)}
        onClose={() => setDeleting(null)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
