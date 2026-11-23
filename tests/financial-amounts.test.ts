import test from 'node:test';
import assert from 'node:assert/strict';
import { sumPaymentAmounts } from '../shared/financial';

test('combined payments preserve decimal precision and reject invalid or overflowing totals', () => {
  assert.equal(sumPaymentAmounts(['0.1', '0.2']), '0.3');
  assert.equal(
    sumPaymentAmounts(['100.10', '200.20', '0.000000000000000001']),
    '300.300000000000000001',
  );
  assert.equal(
    sumPaymentAmounts(['999999999999999999.999999999999999998', '0.000000000000000001']),
    '999999999999999999.999999999999999999',
  );
  assert.equal(
    sumPaymentAmounts(['999999999999999999.999999999999999999', '0.000000000000000001']),
    null,
  );
  for (const amount of ['', '0', '-1', '1e3', 'NaN', '0.0000000000000000001'])
    assert.equal(sumPaymentAmounts(['1', amount]), null);
});
