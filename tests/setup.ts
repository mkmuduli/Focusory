import '@testing-library/jest-dom/vitest';
import { webcrypto } from 'node:crypto';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

/**
 * jsdom's crypto object has no SubtleCrypto, and Node's Web Crypto rejects
 * typed arrays created in jsdom's realm. This adapter copies binary inputs into
 * Node Buffers so PBKDF2 hashing works exactly as it does in a browser.
 */
function copyToNodeBytes(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value as Uint8Array);
  }
  const tag = Object.prototype.toString.call(value);
  if (tag === '[object ArrayBuffer]') {
    return Buffer.from(new Uint8Array(value as ArrayBuffer));
  }
  return value;
}

const nodeCrypto = webcrypto;
const nodeSubtle = nodeCrypto.subtle;

const cryptoAdapter = {
  subtle: {
    importKey: (
      format: string,
      keyData: unknown,
      algorithm: unknown,
      extractable: boolean,
      keyUsages: string[],
    ) =>
      nodeSubtle.importKey(
        format as 'raw',
        copyToNodeBytes(keyData) as BufferSource,
        algorithm as AlgorithmIdentifier,
        extractable,
        keyUsages as KeyUsage[],
      ),
    deriveBits: (algorithm: unknown, key: CryptoKey, length: number | null) => {
      let params = algorithm;
      if (algorithm && typeof algorithm === 'object' && 'salt' in algorithm) {
        const record = algorithm as { salt?: unknown };
        params = { ...record, salt: copyToNodeBytes(record.salt) };
      }
      // PBKDF2 always needs a derived-bit length; FocusGuard requests 256 bits.
      return nodeSubtle.deriveBits(params as Pbkdf2Params, key, length ?? 256);
    },
    digest: (algorithm: unknown, data: unknown) =>
      nodeSubtle.digest(algorithm as AlgorithmIdentifier, copyToNodeBytes(data) as BufferSource),
  },
  getRandomValues: <T extends ArrayBufferView>(array: T): T =>
    nodeCrypto.getRandomValues(array as unknown as Uint8Array) as unknown as T,
  randomUUID: () => nodeCrypto.randomUUID(),
} as unknown as Crypto;

Object.defineProperty(globalThis, 'crypto', { value: cryptoAdapter, configurable: true });
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'crypto', { value: cryptoAdapter, configurable: true });
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

afterEach(() => {
  cleanup();
  document.documentElement.className = '';
  window.history.replaceState({}, '', '/');
});
