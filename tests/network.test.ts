import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustedOrigins } from '../server/network';

test('home network origins require opting in to network listening', () => {
  const address = '192.168.12.52';
  const local = trustedOrigins(false, {}, [address]);
  assert.equal(local.has(`http://${address}:4000`), false);
  const lan = trustedOrigins(false, { HOST: '0.0.0.0' }, [address]);
  for (const host of ['127.0.0.1', 'localhost', address]) {
    for (const port of [4000, 5173]) assert.ok(lan.has(`http://${host}:${port}`));
  }
  for (const origin of [
    'http://192.168.12.53:4000',
    'http://192.168.12.52:9999',
    'http://192.168.12.52.evil.example:4000',
    'https://evil.example',
    'null',
  ])
    assert.equal(lan.has(origin), false);
});

test('binding to one address only trusts that interface and the configured API port', () => {
  const origins = trustedOrigins(false, { HOST: '192.168.12.52', PORT: '4100' }, [
    '192.168.12.52',
    '10.0.0.2',
  ]);
  assert.ok(origins.has('http://192.168.12.52:4100'));
  assert.ok(origins.has('http://192.168.12.52:5173'));
  assert.equal(origins.has('http://10.0.0.2:4100'), false);
  assert.equal(origins.has('http://192.168.12.52:4000'), false);
});

test('production trusts only the configured origin even when listening on all interfaces', () => {
  assert.deepEqual(
    [
      ...trustedOrigins(true, { HOST: '0.0.0.0', APP_ORIGIN: 'https://workspace.example.com' }, [
        '192.168.12.52',
      ]),
    ],
    ['https://workspace.example.com'],
  );
});
