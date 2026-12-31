import type { Page, Worker } from '@playwright/test';

export type CacheFailure = 'open' | 'match' | 'put' | 'delete' | 'keys';

export async function installWorkerCacheFailure(
  worker: Worker,
  failure: CacheFailure,
  options: { failures?: number; delayMs?: number } = {}
) {
  await worker.evaluate(({ failure, failures, delayMs }) => {
    const state = (globalThis as typeof globalThis & {
      __castaminofenHarness?: {
        originalOpen: CacheStorage['open'];
        originalMethods: {
          match: Cache['match'];
          put: Cache['put'];
          delete: Cache['delete'];
          keys: Cache['keys'];
        };
      };
    }).__castaminofenHarness;
    const originalOpen = state?.originalOpen ?? caches.open.bind(caches);
    const originalMethods = state?.originalMethods ?? {
      match: Cache.prototype.match,
      put: Cache.prototype.put,
      delete: Cache.prototype.delete,
      keys: Cache.prototype.keys
    };
    let remaining = failures ?? 1;
    (globalThis as typeof globalThis & {
      __castaminofenHarness: {
        originalOpen: CacheStorage['open'];
        originalMethods: {
          match: Cache['match'];
          put: Cache['put'];
          delete: Cache['delete'];
          keys: Cache['keys'];
        };
      };
    }).__castaminofenHarness = { originalOpen, originalMethods };
    const delayed = async () => delayMs ? new Promise((resolve) => setTimeout(resolve, delayMs)) : undefined;
    caches.open = (async (name: string) => {
      if (failure === 'open' && remaining > 0) {
        remaining -= 1;
        throw new DOMException('Controlled cache open failure', 'QuotaExceededError');
      }
      return originalOpen(name);
    }) as CacheStorage['open'];
    const fail = async () => {
      await delayed();
      if (remaining > 0) {
        remaining -= 1;
        throw new DOMException(`Controlled cache ${failure} failure`, 'QuotaExceededError');
      }
    };
    Cache.prototype.match = (async function (this: Cache, ...args: Parameters<Cache['match']>) {
      if (failure === 'match') await fail();
      return originalMethods.match.apply(this, args);
    }) as Cache['match'];
    Cache.prototype.put = (async function (this: Cache, ...args: Parameters<Cache['put']>) {
      if (failure === 'put') await fail();
      return originalMethods.put.apply(this, args);
    }) as Cache['put'];
    Cache.prototype.delete = (async function (this: Cache, ...args: Parameters<Cache['delete']>) {
      if (failure === 'delete') await fail();
      return originalMethods.delete.apply(this, args);
    }) as Cache['delete'];
    Cache.prototype.keys = (async function (this: Cache, ...args: Parameters<Cache['keys']>) {
      if (failure === 'keys') await fail();
      return originalMethods.keys.apply(this, args);
    }) as Cache['keys'];
  }, { failure, failures: options.failures ?? 1, delayMs: options.delayMs ?? 0 });
}

export async function restoreWorkerCacheFailure(worker: Worker) {
  await worker.evaluate(() => {
    const harness = (globalThis as typeof globalThis & {
      __castaminofenHarness?: {
        originalOpen: CacheStorage['open'];
        originalMethods: {
          match: Cache['match'];
          put: Cache['put'];
          delete: Cache['delete'];
          keys: Cache['keys'];
        };
      };
    }).__castaminofenHarness;
    if (!harness) return;
    caches.open = harness.originalOpen;
    Cache.prototype.match = harness.originalMethods.match;
    Cache.prototype.put = harness.originalMethods.put;
    Cache.prototype.delete = harness.originalMethods.delete;
    Cache.prototype.keys = harness.originalMethods.keys;
    delete (globalThis as typeof globalThis & { __castaminofenHarness?: unknown }).__castaminofenHarness;
  });
}

export async function installPageStorageFailure(
  page: Page,
  operation: 'getItem' | 'setItem' | 'removeItem',
  options: { failures?: number; delayMs?: number; quota?: boolean } = {}
) {
  await page.evaluate(({ operation, failures, delayMs, quota }) => {
    const proto = Storage.prototype;
    const key = `__castaminofen_${operation}`;
    const original = proto[operation] as (...args: string[]) => unknown;
    const state = { original };
    let remaining = failures ?? 1;
    (globalThis as typeof globalThis & Record<string, unknown>)[key] = state;
    Object.defineProperty(proto, operation, {
      configurable: true,
      writable: true,
      value: function (this: Storage, ...args: string[]) {
      if (remaining <= 0) return original.apply(this, args);
      remaining -= 1;
      if (delayMs) {
        const start = Date.now();
        while (Date.now() - start < delayMs) {}
      }
      if (quota) throw new DOMException('Controlled quota failure', 'QuotaExceededError');
      throw new DOMException(`Controlled ${operation} failure`, 'SecurityError');
      }
    });
  }, { operation, failures: options.failures ?? 1, delayMs: options.delayMs ?? 0, quota: options.quota ?? false });
}

export async function restorePageStorageFailure(page: Page, operation: 'getItem' | 'setItem' | 'removeItem') {
  await page.evaluate((operation) => {
    const key = `__castaminofen_${operation}`;
    const state = (globalThis as typeof globalThis & Record<string, { original: (...args: string[]) => unknown }>)[key];
    if (state) Storage.prototype[operation] = state.original as Storage['getItem'];
  }, operation);
}
