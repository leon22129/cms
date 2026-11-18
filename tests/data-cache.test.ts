import test from 'node:test';
import assert from 'node:assert/strict';
import { DataCache } from '../src/data-cache';

test('page and form share a pending request; returning to a fresh page avoids another fetch', async () => {
  const cache = new DataCache();
  let calls = 0;
  let finish!: (value: string[]) => void;
  const fetcher = () => {
    calls++;
    return new Promise<string[]>((resolve) => {
      finish = resolve;
    });
  };
  const first = cache.load('/options', fetcher);
  const second = cache.load('/options', fetcher);
  finish(['member']);
  assert.deepEqual(await first, ['member']);
  assert.deepEqual(await second, ['member']);
  assert.deepEqual(await cache.load('/options', fetcher), ['member']);
  assert.equal(calls, 1);
});

test('saves and logout invalidate data and prevent late responses from restoring it', async () => {
  const cache = new DataCache();
  let finish!: (value: string) => void;
  let signal!: AbortSignal;
  const old = cache.load('/interviews', (requestSignal) => {
    signal = requestSignal;
    return new Promise<string>((resolve) => {
      finish = resolve;
    });
  });
  cache.clear();
  assert.equal(signal.aborted, true);
  assert.equal(cache.peek('/interviews'), undefined);
  assert.equal(await cache.load('/interviews', async () => 'updated'), 'updated');
  finish('stale');
  await assert.rejects(old, { name: 'AbortError' });
  assert.deepEqual(cache.peek('/interviews'), { data: 'updated' });
});

test('cache expires, separates calendar scopes, bounds stored pages, and retries failures', async (t) => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const cache = new DataCache(15, 2);
  await cache.load('/interviews?ownerId=a', async () => ['a']);
  assert.equal(cache.peek('/interviews?ownerId=b'), undefined);
  now = 115;
  assert.equal(cache.peek('/interviews?ownerId=a'), undefined);
  assert.deepEqual(await cache.load('/interviews?ownerId=a', async () => ['updated']), ['updated']);
  await cache.load('/interviews?ownerId=b', async () => ['b']);
  await cache.load('/interviews?ownerId=c', async () => ['c']);
  assert.equal(cache.peek('/interviews?ownerId=a'), undefined);
  await assert.rejects(
    cache.load('/options', async () => {
      throw new Error('offline');
    }),
    /offline/,
  );
  assert.deepEqual(await cache.load('/options', async () => ['retried']), ['retried']);
});
