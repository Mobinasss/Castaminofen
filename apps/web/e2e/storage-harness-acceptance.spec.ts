import { expect, test, type Page, type Worker } from '@playwright/test';
import {
  installPageStorageFailure,
  installWorkerCacheFailure,
  restorePageStorageFailure,
  restoreWorkerCacheFailure,
  type CacheFailure
} from './storage-test-harness';

async function ready(page: Page) {
  await page.goto('/fa');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
}

async function workerFor(page: Page): Promise<Worker> {
  await ready(page);
  const worker = page.context().serviceWorkers()[0];
  if (!worker) throw new Error('No service worker');
  return worker;
}

async function exactWorkerOperation(worker: Worker, operation: CacheFailure) {
  return worker.evaluate(async (op) => {
    const cache = op === 'open' ? undefined : await caches.open('harness-exact');
    const request = new Request('https://example.test/harness.wav');
    const response = new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/wav' } });
    const outcomes: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      try {
        if (op === 'open') await caches.open('harness-exact');
        if (op === 'match') await cache?.match(request);
        if (op === 'put') await cache?.put(request, response.clone());
        if (op === 'delete') await cache?.delete(request);
        if (op === 'keys') await cache?.keys();
        outcomes.push('native');
      } catch (error) {
        outcomes.push(error instanceof DOMException ? error.name : 'error');
      }
    }
    return outcomes;
  }, operation);
}

test.describe('storage harness acceptance', () => {
  test('T01 worker exact count for every cache operation', async ({ page, context }) => {
    const worker = await workerFor(page);
    for (const operation of ['open', 'match', 'put', 'delete', 'keys'] as const) {
      await installWorkerCacheFailure(worker, operation, { failures: 2 });
      const outcomes = await exactWorkerOperation(worker, operation);
      expect(outcomes).toEqual(['QuotaExceededError', 'QuotaExceededError', 'native']);
      await restoreWorkerCacheFailure(worker);
    }
    expect(context.serviceWorkers()).toHaveLength(1);
  });

  test('T02 page exact count for storage operations', async ({ page }) => {
    await page.goto('/fa');
    for (const operation of ['getItem', 'setItem', 'removeItem'] as const) {
      await installPageStorageFailure(page, operation, { failures: 2 });
      const outcomes = await page.evaluate(async (op) => {
        const results: string[] = [];
        for (let index = 0; index < 3; index += 1) {
          try {
            if (op === 'getItem') localStorage.getItem('harness');
            if (op === 'setItem') localStorage.setItem('harness', String(index));
            if (op === 'removeItem') localStorage.removeItem('harness');
            results.push('native');
          } catch (error) {
            results.push(error instanceof DOMException ? error.name : 'error');
          }
        }
        return results;
      }, operation);
      expect(outcomes).toEqual(['SecurityError', 'SecurityError', 'native']);
      await restorePageStorageFailure(page, operation);
    }
  });

  test('T03 worker restore native behavior', async ({ page }) => {
    const worker = await workerFor(page);
    await installWorkerCacheFailure(worker, 'match', { failures: 1 });
    await restoreWorkerCacheFailure(worker);
    const native = await worker.evaluate(async () => Boolean(await (await caches.open('harness-restore')).match('https://example.test/native')));
    expect(native).toBe(false);
  });

  test('T04 page restore native behavior', async ({ page }) => {
    await page.goto('/fa');
    await installPageStorageFailure(page, 'setItem', { failures: 1 });
    await restorePageStorageFailure(page, 'setItem');
    const value = await page.evaluate(() => {
      localStorage.setItem('harness-restore', 'ok');
      return localStorage.getItem('harness-restore');
    });
    expect(value).toBe('ok');
  });

  test('T05 multiple cache objects independent state', async ({ page }) => {
    const worker = await workerFor(page);
    await installWorkerCacheFailure(worker, 'match', { failures: 2 });
    const state = await worker.evaluate(async () => {
      const a = await caches.open('harness-a');
      const b = await caches.open('harness-b');
      await a.put('https://example.test/a', new Response('a'));
      await b.put('https://example.test/b', new Response('b'));
      const outcomes: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        try { await a.match('https://example.test/a'); outcomes.push('native'); } catch { outcomes.push('failure'); }
      }
      for (let index = 0; index < 3; index += 1) {
        try { await b.match('https://example.test/b'); outcomes.push('native'); } catch { outcomes.push('failure'); }
      }
      return {
        outcomes,
        a: Boolean(await a.match('https://example.test/a')),
        b: Boolean(await b.match('https://example.test/b'))
      };
    });
    expect(state).toEqual({
      outcomes: ['failure', 'failure', 'native', 'native', 'native', 'native'],
      a: true,
      b: true
    });
    await restoreWorkerCacheFailure(worker);
  });

  test('T06 separate browser contexts no state leakage', async ({ browser }) => {
    const a = await browser.newContext();
    const b = await browser.newContext();
    const pageA = await a.newPage();
    const pageB = await b.newPage();
    await pageA.goto('/fa');
    await pageB.goto('/fa');
    await installPageStorageFailure(pageA, 'getItem', { failures: 1 });
    const outcomes = await Promise.all([
      pageA.evaluate(() => { try { localStorage.getItem('x'); return 'native'; } catch { return 'failure'; } }),
      pageB.evaluate(() => { try { localStorage.getItem('x'); return 'native'; } catch { return 'failure'; } })
    ]);
    expect(outcomes).toEqual(['failure', 'native']);
    await restorePageStorageFailure(pageA, 'getItem');
    await a.close();
    await b.close();
  });

  test('T07 parallel pages independent failure state', async ({ context }) => {
    const a = await context.newPage();
    const b = await context.newPage();
    await Promise.all([a.goto('/fa'), b.goto('/fa')]);
    await installPageStorageFailure(a, 'getItem', { failures: 2 });
    await installPageStorageFailure(b, 'getItem', { failures: 1 });
    const [aOutcomes, bOutcomes] = await Promise.all([
      a.evaluate(() => { const r: string[] = []; for (let i = 0; i < 3; i++) { try { localStorage.getItem('x'); r.push('native'); } catch { r.push('failure'); } } return r; }),
      b.evaluate(() => { const r: string[] = []; for (let i = 0; i < 3; i++) { try { localStorage.getItem('x'); r.push('native'); } catch { r.push('failure'); } } return r; })
    ]);
    expect(aOutcomes).toEqual(['failure', 'failure', 'native']);
    expect(bOutcomes).toEqual(['failure', 'native', 'native']);
    await restorePageStorageFailure(a, 'getItem');
    await restorePageStorageFailure(b, 'getItem');
  });

  test.describe.configure({ mode: 'parallel' });
  test('T08 parallel tests deterministic', async ({ page }) => {
    await page.goto('/fa');
    await installPageStorageFailure(page, 'getItem', { failures: 2 });
    const outcomes = await page.evaluate(() => { const r: string[] = []; for (let i = 0; i < 3; i++) { try { localStorage.getItem('x'); r.push('native'); } catch { r.push('failure'); } } return r; });
    expect(outcomes).toEqual(['failure', 'failure', 'native']);
    await restorePageStorageFailure(page, 'getItem');
  });

  test('T08 parallel tests deterministic second', async ({ page }) => {
    await page.goto('/fa');
    await installPageStorageFailure(page, 'getItem', { failures: 2 });
    const outcomes = await page.evaluate(() => { const r: string[] = []; for (let i = 0; i < 3; i++) { try { localStorage.getItem('x'); r.push('native'); } catch { r.push('failure'); } } return r; });
    expect(outcomes).toEqual(['failure', 'failure', 'native']);
    await restorePageStorageFailure(page, 'getItem');
  });

  test('T10 reload resets page harness realm', async ({ page }) => {
    await page.goto('/fa');
    await installPageStorageFailure(page, 'getItem', { failures: 2 });
    await page.reload();
    const native = await page.evaluate(() => { try { localStorage.getItem('x'); return 'native'; } catch { return 'failure'; } });
    expect(native).toBe('native');
  });

  test('T12 cleanup leaves no harness state', async ({ page }) => {
    await page.goto('/fa');
    await installPageStorageFailure(page, 'getItem', { failures: 1 });
    await restorePageStorageFailure(page, 'getItem');
    const state = await page.evaluate(() => Boolean((globalThis as typeof globalThis & { __castaminofenPageHarness?: unknown }).__castaminofenPageHarness));
    expect(state).toBe(false);
  });
});
