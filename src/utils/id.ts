import type { ErrorCode } from '../types/messages';

export class FocusGuardError extends Error {
  readonly code: ErrorCode;
  readonly field?: string;

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'FocusGuardError';
    this.code = code;
    this.field = field;
  }
}

export function toFocusGuardError(error: unknown): FocusGuardError {
  if (error instanceof FocusGuardError) return error;
  if (error instanceof Error) {
    return new FocusGuardError('INTERNAL_ERROR', error.message || 'Something went wrong.');
  }
  return new FocusGuardError('INTERNAL_ERROR', 'Something went wrong.');
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID (not used for secrets).
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}
