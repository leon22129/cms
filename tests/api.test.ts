import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/api';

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
