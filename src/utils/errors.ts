import { FocusGuardApiError } from '../services/messaging.service';

/** Returns a user-safe message for any thrown value. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof FocusGuardApiError) return error.message;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

/** Returns the field name attached to a validation error, when present. */
export function errorField(error: unknown): string | undefined {
  return error instanceof FocusGuardApiError ? error.field : undefined;
}

/** True when the error asks for an administrator unlock. */
export function isAuthRequired(error: unknown): boolean {
  return error instanceof FocusGuardApiError && error.code === 'AUTH_REQUIRED';
}
