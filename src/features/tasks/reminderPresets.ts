import type { Schedule } from '../../types';
import { addDaysToKey, dateKeyToDate, toLocalDateKey } from '../../utils/date';
import { getNextWindowStart } from '../../services/schedule.service';

export interface ReminderPreset {
  id: string;
  label: string;
  date: Date;
}

/**
 * Quick reminder choices shared by the capture form, the postpone dialog, and
 * the task editor. All times are in the user's local timezone.
 */
export function buildReminderPresets(now: Date, schedules: readonly Schedule[]): ReminderPreset[] {
  const presets: ReminderPreset[] = [
    {
      id: 'in-1-hour',
      label: 'In 1 hour',
      date: new Date(now.getTime() + 60 * 60 * 1000),
    },
  ];

  const tomorrowKey = addDaysToKey(toLocalDateKey(now), 1);
  presets.push({
    id: 'tomorrow-morning',
    label: 'Tomorrow, 9:00 AM',
    date: dateKeyToDate(tomorrowKey, 9, 0),
  });

  const jobWindow = getNextWindowStart(schedules, 'job-search', now);
  if (jobWindow) {
    presets.push({
      id: 'next-job-window',
      label: 'Next job-search window',
      date: jobWindow.start,
    });
  }

  const thisEvening = dateKeyToDate(toLocalDateKey(now), 18, 0);
  if (thisEvening.getTime() > now.getTime() + 5 * 60 * 1000) {
    presets.push({ id: 'this-evening', label: 'Today, 6:00 PM', date: thisEvening });
  }

  return presets;
}
