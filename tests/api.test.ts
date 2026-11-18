import test from 'node:test';
import assert from 'node:assert/strict';
import { api, dataCache } from '../src/api';

test('cancelling a response body rejects instead of returning an error object as list data', async (t) => {
  const controller = new AbortController();
  const response = new Response('[]', { status: 200 });
  const cancelled = new DOMException('The request was aborted.', 'AbortError');
  t.mock.method(response, 'json', async () => {
    controller.abort();
    throw cancelled;
  });
  t.mock.method(globalThis, 'fetch', async () => response);
  await assert.rejects(
    api('/interviews', { signal: controller.signal }),
    (error) => error === cancelled,
  );
});

test('writes and session reloads clear page data; ordinary reads retain it', async (t) => {
  t.after(() => dataCache.clear());
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 200 }));
  await dataCache.load('/interviews', async () => ['old']);
  await api('/jobs');
  assert.deepEqual(dataCache.peek('/interviews'), { data: ['old'] });
  await api('/interviews/one', { method: 'PUT', body: '{}' });
  assert.equal(dataCache.peek('/interviews'), undefined);
  await dataCache.load('/options', async () => ['old account']);
  await api('/auth/session');
  assert.equal(dataCache.peek('/options'), undefined);
});
