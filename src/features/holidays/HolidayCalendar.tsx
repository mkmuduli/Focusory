import { useMemo } from 'react';
import { Icon } from '../../components/ui/Icon';
import type { Holiday } from '../../types';
import {
  addDaysToKey,
  formatDateKeyLong,
  localWeekdayFromKey,
  toLocalDateKey,
} from '../../utils/date';
import { cn } from '../../utils/cn';

const WEEKDAY_HEADERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export interface HolidayCalendarProps {
  year: number;
  month: number;
  todayKey: string;
  holidaysByDate: ReadonlyMap<string, Holiday>;
  selectedDate: string | null;
  onSelectDate: (dateKey: string) => void;
  onShiftMonth: (delta: number) => void;
  canGoPrevious: boolean;
  canGoNext: boolean;
}

interface CalendarCell {
  dateKey: string | null;
  day: number | null;
}

function buildCells(year: number, month: number): CalendarCell[] {
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let index = 0; index < firstWeekday; index += 1) {
    cells.push({ dateKey: null, day: null });
  }
  const firstKey = toLocalDateKey(new Date(year, month, 1, 12));
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ dateKey: addDaysToKey(firstKey, day - 1), day });
  }
  while (cells.length % 7 !== 0) cells.push({ dateKey: null, day: null });
  return cells;
}

export function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(year, month, 1, 12));
}

export function firstWeekdayOfMonth(year: number, month: number): number {
  return localWeekdayFromKey(toLocalDateKey(new Date(year, month, 1, 12)));
}

export function HolidayCalendar({
  year,
  month,
  todayKey,
  holidaysByDate,
  selectedDate,
  onSelectDate,
  onShiftMonth,
  canGoPrevious,
  canGoNext,
}: HolidayCalendarProps) {
  const cells = useMemo(() => buildCells(year, month), [year, month]);

  return (
    <div className="surface p-3.5" aria-label="Holiday calendar">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="btn-icon h-8 w-8"
          onClick={() => onShiftMonth(-1)}
          disabled={!canGoPrevious}
          aria-label="Previous month"
        >
          <Icon name="chevronLeft" size={16} />
        </button>
        <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white" aria-live="polite">
          {monthLabel(year, month)}
        </h2>
        <button
          type="button"
          className="btn-icon h-8 w-8"
          onClick={() => onShiftMonth(1)}
          disabled={!canGoNext}
          aria-label="Next month"
        >
          <Icon name="chevronRight" size={16} />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1 text-center">
        {WEEKDAY_HEADERS.map((label) => (
          <div key={label} className="pb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500">
            {label}
          </div>
        ))}
        {cells.map((cell, index) => {
          if (!cell.dateKey || cell.day === null) {
            return <div key={`empty-${index}`} aria-hidden="true" className="h-9" />;
          }
          const dateKey = cell.dateKey;
          const holiday = holidaysByDate.get(dateKey);
          const isToday = dateKey === todayKey;
          const isPast = dateKey < todayKey;
          const isSelected = selectedDate === dateKey;
          return (
            <button
              key={dateKey}
              type="button"
              disabled={isPast}
              aria-pressed={isSelected}
              aria-label={`${formatDateKeyLong(dateKey)}${isToday ? ', today' : ''}${holiday ? ', holiday' : ''}`}
              title={
                isPast
                  ? 'Past dates cannot be declared as holidays'
                  : holiday
                    ? `Holiday${holiday.reason ? `: ${holiday.reason}` : ''}`
                    : isToday
                      ? 'Today'
                      : undefined
              }
              onClick={() => onSelectDate(dateKey)}
              className={cn(
                'relative flex h-9 items-center justify-center rounded-lg text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                isPast && 'cursor-not-allowed text-slate-300 dark:text-slate-600',
                !isPast &&
                  !holiday &&
                  !isSelected &&
                  'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.07]',
                holiday &&
                  !isSelected &&
                  'bg-amber-100 text-amber-800 hover:bg-amber-200/80 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25',
                isSelected &&
                  'bg-emerald-600 text-white shadow-sm hover:bg-emerald-600 dark:bg-emerald-400 dark:text-emerald-950 dark:hover:bg-emerald-400',
                isToday && !isSelected && 'ring-1 ring-inset ring-emerald-500/70 dark:ring-emerald-400/60',
              )}
            >
              {cell.day}
              {holiday ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute bottom-1 h-1 w-1 rounded-full',
                    isSelected ? 'bg-white dark:bg-emerald-950' : 'bg-amber-500 dark:bg-amber-300',
                  )}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200/80 pt-2.5 text-[10.5px] text-slate-500 dark:border-white/[0.07] dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded bg-amber-300 dark:bg-amber-400/60" aria-hidden="true" />
          Holiday
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded ring-1 ring-emerald-500/80 dark:ring-emerald-400/70" aria-hidden="true" />
          Today
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
          Selected
        </span>
      </div>
    </div>
  );
}
