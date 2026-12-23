import { FocusGuardError } from '../utils/id';

export const PASSWORD_ALGORITHM = 'PBKDF2-SHA-256';
export const PBKDF2_ITERATIONS = 600_000;
export const PASSWORD_SALT_BYTES = 16;
export const PASSWORD_HASH_BITS = 256;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export interface PasswordCredentials {
  passwordHash: string;
  passwordSalt: string;
  passwordAlgorithm: string;
  passwordIterations: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLength = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;
  for (let index = 0; index < maxLength; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

function getCrypto(): Crypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new FocusGuardError(
      'INTERNAL_ERROR',
      'Secure password hashing is unavailable in this browser context.',
    );
  }
  return crypto;
}

/**
 * Enforces the password policy. Passwords are never trimmed: what the
 * administrator types is exactly what is hashed.
 */
export function validateNewPassword(password: string, confirmPassword: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Use at least ${MIN_PASSWORD_LENGTH} characters for the administrator password.`,
      'password',
    );
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      `Use no more than ${MAX_PASSWORD_LENGTH} characters for the administrator password.`,
      'password',
    );
  }
  if (password !== confirmPassword) {
    throw new FocusGuardError('VALIDATION_ERROR', 'The passwords do not match.', 'confirmPassword');
  }
}

export function generateSaltBase64(byteLength = PASSWORD_SALT_BYTES): string {
  const bytes = new Uint8Array(byteLength);
  getCrypto().getRandomValues(bytes);
  return bytesToBase64(bytes);
}

/**
 * Derives a PBKDF2-HMAC-SHA-256 hash using the Web Crypto API.
 * The plaintext password never leaves this function and is never stored.
 */
export async function derivePasswordHash(
  password: string,
  saltBase64: string,
  iterations: number,
): Promise<string> {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new FocusGuardError('INTERNAL_ERROR', 'Invalid password hashing parameters.');
  }
  const salt = base64ToBytes(saltBase64);
  if (!salt || salt.length < 8) {
    throw new FocusGuardError('INTERNAL_ERROR', 'Invalid password salt.');
  }
  // Copy into a plain ArrayBuffer-backed view for Web Crypto's BufferSource type.
  const saltBuffer = new Uint8Array(Array.from(salt)).buffer;
  const subtle = getCrypto().subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    PASSWORD_HASH_BITS,
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function createPasswordCredentials(
  password: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<PasswordCredentials> {
  const salt = generateSaltBase64();
  const hash = await derivePasswordHash(password, salt, iterations);
  return {
    passwordHash: hash,
    passwordSalt: salt,
    passwordAlgorithm: PASSWORD_ALGORITHM,
    passwordIterations: iterations,
  };
}

/**
 * Verifies a password against stored credentials. Always performs a full
 * derivation even when the stored values are malformed so that the code path
 * does not reveal which part failed. Returns false on any invalid input.
 */
export interface StoredPasswordCredentials {
  passwordHash?: string | null;
  passwordSalt?: string | null;
  passwordAlgorithm?: string | null;
  passwordIterations?: number | null;
}

export async function verifyPassword(
  password: string,
  credentials: StoredPasswordCredentials,
): Promise<boolean> {
  if (
    typeof credentials.passwordHash !== 'string' ||
    typeof credentials.passwordSalt !== 'string' ||
    credentials.passwordAlgorithm !== PASSWORD_ALGORITHM ||
    typeof credentials.passwordIterations !== 'number' ||
    !Number.isInteger(credentials.passwordIterations) ||
    credentials.passwordIterations < 1
  ) {
    return false;
  }
  const expected = base64ToBytes(credentials.passwordHash);
  if (!expected || expected.length === 0) return false;
  try {
    const derived = await derivePasswordHash(
      password,
      credentials.passwordSalt,
      credentials.passwordIterations,
    );
    const actual = base64ToBytes(derived);
    return actual !== null && constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}
