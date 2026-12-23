import { isValidDateKey } from '../utils/date';
import { FocusGuardError } from '../utils/id';

export const MAX_HOLIDAY_REASON_LENGTH = 160;

/** Validates a holiday date for declaration. Past dates cannot be declared. */
export function validateHolidayDate(date: string, todayKey: string): void {
  if (!isValidDateKey(date)) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Choose a valid calendar date.', 'date');
  }
  if (date < todayKey) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Past dates cannot be declared as holidays.', 'date');
  }
}

export function normalizeHolidayReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length > MAX_HOLIDAY_REASON_LENGTH) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Keep the reason under ${MAX_HOLIDAY_REASON_LENGTH} characters.`,
      'reason',
    );
  }
  return trimmed;
}
