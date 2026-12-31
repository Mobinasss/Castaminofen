import type { Page, Worker } from '@playwright/test';

export type CacheFailure = 'open' | 'match' | 'put' | 'delete' | 'keys';

export async function installWorkerCacheFailure(
  worker: Worker,
  failure: CacheFailure,
  options: { failures?: number; delayMs?: number } = {}
) {
  await worker.evaluate(({ failure, failures, delayMs }) => {
    const state = (globalThis as typeof globalThis & {
      __castaminofenHarness?: { originalOpen: CacheStorage['open']; remaining: number };
    }).__castaminofenHarness;
    const originalOpen = state?.originalOpen ?? caches.open.bind(caches);
    const remaining = failures ?? 1;
    (globalThis as typeof globalThis & {
      __castaminofenHarness: { originalOpen: CacheStorage['open']; remaining: number };
    }).__castaminofenHarness = { originalOpen, remaining };
    const delayed = async () => delayMs ? new Promise((resolve) => setTimeout(resolve, delayMs)) : undefined;
    caches.open = (async (name: string) => {
      if (failure === 'open' && remaining > 0) {
        (globalThis as typeof globalThis & { __castaminofenHarness: { remaining: number } }).__castaminofenHarness.remaining -= 1;
        throw new DOMException('Controlled cache open failure', 'QuotaExceededError');
      }
      const cache = await originalOpen(name);
      const originalMatch = cache.match.bind(cache);
      const originalPut = cache.put.bind(cache);
      const originalDelete = cache.delete.bind(cache);
      const originalKeys = cache.keys.bind(cache);
      const fail = async () => {
        await delayed();
        const harness = (globalThis as typeof globalThis & { __castaminofenHarness: { remaining: number } }).__castaminofenHarness;
        if (harness.remaining > 0) {
          harness.remaining -= 1;
          throw new DOMException(`Controlled cache ${failure} failure`, 'QuotaExceededError');
        }
      };
      cache.match = (async (...args: Parameters<Cache['match']>) => {
        if (failure === 'match') await fail();
        return originalMatch(...args);
      }) as Cache['match'];
      cache.put = (async (...args: Parameters<Cache['put']>) => {
        if (failure === 'put') await fail();
        return originalPut(...args);
      }) as Cache['put'];
      cache.delete = (async (...args: Parameters<Cache['delete']>) => {
        if (failure === 'delete') await fail();
        return originalDelete(...args);
      }) as Cache['delete'];
      cache.keys = (async (...args: Parameters<Cache['keys']>) => {
        if (failure === 'keys') await fail();
        return originalKeys(...args);
      }) as Cache['keys'];
      return cache;
    }) as CacheStorage['open'];
  }, { failure, failures: options.failures ?? 1, delayMs: options.delayMs ?? 0 });
}

export async function restoreWorkerCacheFailure(worker: Worker) {
  await worker.evaluate(() => {
    const harness = (globalThis as typeof globalThis & {
      __castaminofenHarness?: { originalOpen: CacheStorage['open'] };
    }).__castaminofenHarness;
    if (harness) caches.open = harness.originalOpen;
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
    const state = { remaining: failures ?? 1, original };
    (globalThis as typeof globalThis & Record<string, unknown>)[key] = state;
    Object.defineProperty(proto, operation, {
      configurable: true,
      writable: true,
      value: function (this: Storage, ...args: string[]) {
      const harness = (globalThis as typeof globalThis & Record<string, { remaining: number; original: (...args: string[]) => unknown }>)[key];
      if (!harness || harness.remaining <= 0) return original.apply(this, args);
      harness.remaining -= 1;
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
