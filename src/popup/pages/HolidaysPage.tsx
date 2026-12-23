import { useMemo, useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormField } from '../../components/ui/FormField';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { ConfirmDialog } from '../../features/common/ConfirmDialog';
import { HolidayCalendar, monthLabel } from '../../features/holidays/HolidayCalendar';
import { useAdminGuard } from '../../hooks/AdminGuardProvider';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useNow } from '../../hooks/useNow';
import { useToast } from '../../hooks/ToastProvider';
import { MAX_HOLIDAY_REASON_LENGTH } from '../../services/holiday.service';
import { api } from '../../services/messaging.service';
import type { Holiday } from '../../types';
import {
  formatDateKeyFull,
  formatDateKeyLong,
  formatRelativeDay,
  toLocalDateKey,
} from '../../utils/date';
import { errorField, errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

const MAX_MONTHS_AHEAD = 24;

function monthsBetween(a: { year: number; month: number }, b: { year: number; month: number }): number {
  return (b.year - a.year) * 12 + (b.month - a.month);
}

export function HolidaysPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();
  const nowMs = useNow(30_000);
  const today = useMemo(() => new Date(nowMs), [nowMs]);
  const todayKey = toLocalDateKey(today);

  const [view, setView] = useState<{ year: number; month: number }>(() => ({
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
  }));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [declaring, setDeclaring] = useState(false);
  const [cancelling, setCancelling] = useState<Holiday | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);

  const holidaysByDate = useMemo(
    () => new Map(snapshot.holidays.map((holiday) => [holiday.date, holiday])),
    [snapshot.holidays],
  );
  const upcoming = useMemo(
    () => snapshot.holidays.filter((holiday) => holiday.date >= todayKey).sort((a, b) => a.date.localeCompare(b.date)),
    [snapshot.holidays, todayKey],
  );
  const past = useMemo(
    () => snapshot.holidays.filter((holiday) => holiday.date < todayKey).sort((a, b) => b.date.localeCompare(a.date)),
    [snapshot.holidays, todayKey],
  );
  const visiblePast = showAllPast ? past : past.slice(0, 4);

  const currentMonth = { year: today.getFullYear(), month: today.getMonth() };
  const offsetFromToday = monthsBetween(currentMonth, view);
  const canGoPrevious = offsetFromToday > 0;
  const canGoNext = offsetFromToday < MAX_MONTHS_AHEAD;

  const shiftMonth = (delta: number) => {
    setView((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const selectedHoliday = selectedDate ? holidaysByDate.get(selectedDate) ?? null : null;
  const selectedIsPast = selectedDate !== null && selectedDate < todayKey;

  const selectDate = (dateKey: string) => {
    setSelectedDate(dateKey);
    setReason('');
    setDateError(null);
    setReasonError(null);
  };

  const handleDeclare = async (event: FormEvent) => {
    event.preventDefault();
    if (declaring) return;
    setDateError(null);
    setReasonError(null);
    if (!selectedDate) {
      setDateError('Select a date on the calendar first.');
      return;
    }
    if (selectedDate < todayKey) {
      setDateError('Holidays cannot be declared for past dates. Choose today or a future date.');
      return;
    }
    if (reason.trim().length > MAX_HOLIDAY_REASON_LENGTH) {
      setReasonError(`Keep the reason under ${MAX_HOLIDAY_REASON_LENGTH} characters.`);
      return;
    }
    setDeclaring(true);
    const targetDate = selectedDate;
    const result = await runProtected(() => api.createHoliday(targetDate, reason.trim()));
    setDeclaring(false);
    if (result.status === 'success') {
      await refresh();
      setReason('');
      toast.success(`Holiday declared for ${formatDateKeyLong(targetDate)}. Schedules are suspended that day.`);
    } else if (result.status === 'error') {
      const field = errorField(result.error);
      const message = errorMessage(result.error);
      if (field === 'reason') setReasonError(message);
      else if (field === 'date') setDateError(message);
      else toast.error(message);
      await refresh();
    }
  };

  const handleCancelHoliday = async () => {
    const target = cancelling;
    if (!target) return;
    setCancelBusy(true);
    const result = await runProtected(() => api.cancelHoliday(target.id));
    setCancelBusy(false);
    setCancelling(null);
    if (result.status === 'success') {
      await refresh();
      toast.success(`Holiday on ${formatDateKeyLong(target.date)} cancelled. Schedules run as usual that day.`);
    } else if (result.status === 'error') {
      await refresh();
      toast.error(errorMessage(result.error));
    }
  };

  const renderHolidayRow = (holiday: Holiday, allowCancel: boolean) => {
    const isToday = holiday.date === todayKey;
    return (
      <li key={holiday.id} className="surface-subtle flex items-start gap-2.5 px-3 py-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
          <Icon name="sun" size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-xs font-bold text-slate-900 dark:text-white">{formatDateKeyLong(holiday.date)}</p>
            {isToday ? <Badge tone="blue">Today</Badge> : null}
          </div>
          <p className="mt-0.5 break-words text-[11px] text-slate-500 dark:text-slate-400">
            {holiday.reason || 'No reason given'}
          </p>
        </div>
        {allowCancel ? (
          <Button
            size="sm"
            variant="danger-ghost"
            icon={<Icon name="x" size={13} />}
            onClick={() => setCancelling(holiday)}
            aria-label={`Cancel holiday on ${holiday.date}`}
          >
            Cancel
          </Button>
        ) : null}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Holidays"
        subtitle="Planned days off. Every schedule is suspended for that local calendar date."
      />

      {snapshot.policy.isHoliday ? (
        <Notice tone="info" icon="sun">
          <strong className="font-semibold">Today is a holiday.</strong>{' '}
          {snapshot.policy.holiday?.reason ? `${snapshot.policy.holiday.reason}. ` : ''}
          All schedules are suspended today and resume automatically tomorrow.
        </Notice>
      ) : null}

      <HolidayCalendar
        year={view.year}
        month={view.month}
        todayKey={todayKey}
        holidaysByDate={holidaysByDate}
        selectedDate={selectedDate}
        onSelectDate={selectDate}
        onShiftMonth={shiftMonth}
        canGoPrevious={canGoPrevious}
        canGoNext={canGoNext}
      />
      <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          Viewing {monthLabel(view.year, view.month)}
          {offsetFromToday === 0 ? ' · current month' : ''}
        </span>
      </div>

      <section className="surface p-3.5" aria-label="Declare a holiday">
        {selectedDate === null ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center dark:border-white/10">
            <Icon name="calendar" size={20} className="mx-auto text-slate-400" />
            <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Select a date to declare a holiday
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Tap today or any future date on the calendar. Past dates cannot be changed.
            </p>
          </div>
        ) : selectedHoliday ? (
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="eyebrow">Selected date</p>
                <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                  {formatDateKeyFull(selectedHoliday.date)}
                </p>
              </div>
              <Badge tone="amber">
                <Icon name="sun" size={11} />
                Holiday
              </Badge>
            </div>
            <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/[0.07] dark:text-amber-100">
              This date is already a holiday{selectedHoliday.reason ? `: ${selectedHoliday.reason}` : ''}. Pick another
              date to declare one, or cancel this holiday from the list below.
            </p>
            {!selectedIsPast ? (
              <div className="mt-3">
                <Button
                  size="sm"
                  variant="danger-ghost"
                  icon={<Icon name="x" size={13} />}
                  onClick={() => setCancelling(selectedHoliday)}
                >
                  Cancel this holiday
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handleDeclare} className="space-y-3" noValidate>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="eyebrow">Selected date</p>
                <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                  {formatDateKeyFull(selectedDate)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedIsPast ? 'This date is in the past.' : formatRelativeDay(`${selectedDate}T12:00:00`, today)}
                </p>
              </div>
            </div>

            <FormField
              label="Reason"
              htmlFor="holiday-reason"
              optional
              error={reasonError ?? dateError}
              hint={`${reason.trim().length}/${MAX_HOLIDAY_REASON_LENGTH} characters · requires the administrator password`}
            >
              <input
                id="holiday-reason"
                className="input"
                value={reason}
                maxLength={MAX_HOLIDAY_REASON_LENGTH}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError(null);
                  setDateError(null);
                }}
                placeholder="e.g., Family trip, public holiday"
                disabled={declaring}
                autoComplete="off"
              />
            </FormField>

            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={declaring}
              disabled={selectedIsPast}
              icon={<Icon name="sun" size={15} />}
            >
              Declare holiday
            </Button>
          </form>
        )}
      </section>

      <section className="space-y-2.5" aria-label="Upcoming holidays">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">
            Upcoming <span className="ml-1 text-xs font-semibold text-slate-400">{upcoming.length}</span>
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{snapshot.settings.timezone}</span>
        </div>
        {upcoming.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon="sun"
              title="No upcoming holidays"
              description="Declare a holiday when you want FocusGuard to stand down for a whole day without deleting or editing your schedules."
            />
          </div>
        ) : (
          <ul className="space-y-2">{upcoming.map((holiday) => renderHolidayRow(holiday, true))}</ul>
        )}
      </section>

      {past.length > 0 ? (
        <section className="space-y-2.5" aria-label="Past holidays">
          <div className="flex items-center justify-between gap-2">
            <h2 className="section-title">
              Past <span className="ml-1 text-xs font-semibold text-slate-400">{past.length}</span>
            </h2>
            {past.length > 4 ? (
              <button
                type="button"
                className="text-[11px] font-bold text-emerald-700 transition hover:underline dark:text-emerald-300"
                onClick={() => setShowAllPast((value) => !value)}
              >
                {showAllPast ? 'Show fewer' : `Show all (${past.length})`}
              </button>
            ) : null}
          </div>
          <ul className="space-y-2">{visiblePast.map((holiday) => renderHolidayRow(holiday, false))}</ul>
        </section>
      ) : null}

      <p className="px-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Holidays take priority over schedules and breaks: nothing is restricted on a holiday, active breaks are
        suspended, and schedules resume automatically the next day. Declaring or cancelling a holiday requires the
        administrator password.
      </p>

      <ConfirmDialog
        open={cancelling !== null}
        title={cancelling ? `Cancel holiday on ${formatDateKeyLong(cancelling.date)}?` : 'Cancel holiday?'}
        description="You will be asked for the administrator password. Schedules that fall on that date will run as usual."
        confirmLabel="Cancel holiday"
        cancelLabel="Keep holiday"
        busy={cancelBusy}
        onClose={() => setCancelling(null)}
        onConfirm={() => void handleCancelHoliday()}
      />
    </div>
  );
}
