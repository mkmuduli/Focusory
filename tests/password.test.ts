import { describe, expect, it } from 'vitest';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PBKDF2_ITERATIONS,
  PASSWORD_ALGORITHM,
  createPasswordCredentials,
  derivePasswordHash,
  generateSaltBase64,
  validateNewPassword,
  verifyPassword,
} from '../src/services/password.service';
import { FocusGuardError } from '../src/utils/id';

describe('password policy', () => {
  it('uses strong PBKDF2 defaults', () => {
    expect(PASSWORD_ALGORITHM).toBe('PBKDF2-SHA-256');
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    expect(MIN_PASSWORD_LENGTH).toBe(8);
  });

  it('accepts matching passwords within the length bounds', () => {
    expect(() => validateNewPassword('12345678', '12345678')).not.toThrow();
    expect(() => validateNewPassword('a'.repeat(MAX_PASSWORD_LENGTH), 'a'.repeat(MAX_PASSWORD_LENGTH))).not.toThrow();
  });

  it('rejects short, long, and mismatched passwords with field errors', () => {
    expect(() => validateNewPassword('short', 'short')).toThrowError(/at least 8/i);
    try {
      validateNewPassword('short', 'short');
    } catch (error) {
      expect((error as FocusGuardError).field).toBe('password');
    }

    expect(() => validateNewPassword('a'.repeat(MAX_PASSWORD_LENGTH + 1), 'a'.repeat(MAX_PASSWORD_LENGTH + 1))).toThrowError(
      /no more than 128/i,
    );

    try {
      validateNewPassword('password-one', 'password-two');
    } catch (error) {
      expect((error as FocusGuardError).field).toBe('confirmPassword');
      expect((error as FocusGuardError).message).toMatch(/do not match/i);
    }
  });

  it('does not trim passwords: leading and trailing spaces are significant', async () => {
    const credentials = await createPasswordCredentials('  spaced password  ', 1000);
    await expect(verifyPassword('  spaced password  ', credentials)).resolves.toBe(true);
    await expect(verifyPassword('spaced password', credentials)).resolves.toBe(false);
  });
});

describe('PBKDF2 password hashing', () => {
  it('creates a unique 16-byte salt and a 256-bit hash that never contains the password', async () => {
    const first = await createPasswordCredentials('correct horse battery', 1000);
    const second = await createPasswordCredentials('correct horse battery', 1000);

    expect(first.passwordAlgorithm).toBe('PBKDF2-SHA-256');
    expect(first.passwordIterations).toBe(1000);
    expect(Buffer.from(first.passwordSalt, 'base64')).toHaveLength(16);
    expect(Buffer.from(first.passwordHash, 'base64')).toHaveLength(32);
    expect(first.passwordSalt).not.toBe(second.passwordSalt);
    expect(first.passwordHash).not.toBe(second.passwordHash);
    expect(JSON.stringify(first)).not.toContain('correct horse battery');
  });

  it('is deterministic for the same password, salt, and iterations', async () => {
    const salt = generateSaltBase64();
    const a = await derivePasswordHash('deterministic secret', salt, 500);
    const b = await derivePasswordHash('deterministic secret', salt, 500);
    const c = await derivePasswordHash('deterministic secret!', salt, 500);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('verifies the right password and rejects wrong ones', async () => {
    const credentials = await createPasswordCredentials('my very long pass phrase', 1000);
    await expect(verifyPassword('my very long pass phrase', credentials)).resolves.toBe(true);
    await expect(verifyPassword('my very long pass phrasE', credentials)).resolves.toBe(false);
    await expect(verifyPassword('', credentials)).resolves.toBe(false);
  });

  it('rejects malformed or incomplete stored credentials without throwing', async () => {
    const valid = await createPasswordCredentials('another good password', 1000);
    await expect(verifyPassword('another good password', { ...valid, passwordAlgorithm: 'MD5' })).resolves.toBe(false);
    await expect(verifyPassword('another good password', { ...valid, passwordHash: null })).resolves.toBe(false);
    await expect(verifyPassword('another good password', { ...valid, passwordIterations: 0 })).resolves.toBe(false);
    await expect(verifyPassword('another good password', { ...valid, passwordSalt: 'not base64!' })).resolves.toBe(false);
    await expect(
      verifyPassword('another good password', { ...valid, passwordHash: btoa('too short') }),
    ).resolves.toBe(false);
  });
});
