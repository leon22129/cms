import test from 'node:test';
import assert from 'node:assert/strict';
import { laptopPaymentReminder, latestLaptopPaymentDate } from '../shared/asset-payments';
import { dateInZone } from '../shared/time';

test('laptop payments appear two days before each monthly due date through the due day', () => {
  const setup = '2025-08-25';
  assert.equal(laptopPaymentReminder(setup, '2026-11-22'), null);
  assert.deepEqual(laptopPaymentReminder(setup, '2026-11-23'), {
    payDate: '2026-11-25',
    label: 'Due in 2 days',
    dueToday: false,
  });
  assert.deepEqual(laptopPaymentReminder(setup, '2026-11-24'), {
    payDate: '2026-11-25',
    label: 'Due tomorrow',
    dueToday: false,
  });
  assert.deepEqual(laptopPaymentReminder(setup, '2026-11-25'), {
    payDate: '2026-11-25',
    label: 'Due today',
    dueToday: true,
  });
  assert.equal(laptopPaymentReminder(setup, '2026-11-26'), null);
  assert.equal(laptopPaymentReminder(setup, '2026-12-22'), null);
  assert.equal(laptopPaymentReminder(setup, '2026-12-23')?.payDate, '2026-12-25');
});

test('laptop reminders begin with the setup date and never generate earlier payments', () => {
  assert.equal(laptopPaymentReminder('2027-11-25', '2026-11-23'), null);
  assert.equal(laptopPaymentReminder('2026-12-25', '2026-11-23'), null);
  assert.equal(laptopPaymentReminder('2026-11-25', '2026-11-23')?.payDate, '2026-11-25');
  assert.equal(laptopPaymentReminder('2026-11-25', '2026-11-25')?.dueToday, true);
  assert.equal(laptopPaymentReminder('2026-11-22', '2026-11-23'), null);
});

test('laptop reminders cross month and year boundaries and keep the original setup day', () => {
  assert.equal(laptopPaymentReminder('2020-01-01', '2026-11-29')?.payDate, '2026-12-01');
  assert.equal(laptopPaymentReminder('2020-01-01', '2026-12-30')?.payDate, '2027-01-01');
  assert.equal(laptopPaymentReminder('2020-01-31', '2027-02-26')?.payDate, '2027-02-28');
  assert.equal(laptopPaymentReminder('2020-01-31', '2028-02-26'), null);
  assert.equal(laptopPaymentReminder('2020-01-31', '2028-02-27')?.payDate, '2028-02-29');
  assert.equal(laptopPaymentReminder('2020-01-31', '2028-03-28'), null);
  assert.equal(laptopPaymentReminder('2020-01-31', '2028-03-29')?.payDate, '2028-03-31');
  assert.equal(laptopPaymentReminder('2020-01-31', '2028-04-28')?.payDate, '2028-04-30');
  assert.equal(laptopPaymentReminder('2024-02-29', '2027-02-26')?.payDate, '2027-02-28');
  assert.equal(laptopPaymentReminder('2024-02-29', '2027-03-27')?.payDate, '2027-03-29');
});

test('laptop reminder windows use the account calendar day across midnight and daylight saving', () => {
  const instant = '2026-11-24T04:59:59Z';
  assert.equal(
    laptopPaymentReminder('2025-01-23', dateInZone(instant, 'America/New_York'))?.dueToday,
    true,
  );
  assert.equal(laptopPaymentReminder('2025-01-23', dateInZone(instant, 'UTC')), null);
  assert.equal(
    laptopPaymentReminder('2025-01-03', dateInZone('2026-11-01T04:00:00Z', 'America/New_York'))
      ?.label,
    'Due in 2 days',
  );
  assert.equal(
    laptopPaymentReminder('2025-01-10', dateInZone('2026-03-08T05:00:00Z', 'America/New_York'))
      ?.label,
    'Due in 2 days',
  );
});

test('missing or invalid setup dates never produce reminders', () => {
  for (const setup of [null, '', '2026-02-30', '2026-11-31', 'invalid']) {
    assert.equal(laptopPaymentReminder(setup, '2026-11-23'), null);
  }
  assert.equal(laptopPaymentReminder('2026-11-25', 'invalid'), null);
  assert.equal(laptopPaymentReminder('0001-01-31', '0001-02-26')?.payDate, '0001-02-28');
  assert.equal(laptopPaymentReminder('2026-11-01', '9999-12-31'), null);
});

test('a confirmation clears only its monthly payment and preserves the next reminder', () => {
  const confirmed = ['2026-11-25'];
  for (const today of ['2026-11-23', '2026-11-24', '2026-11-25'])
    assert.equal(laptopPaymentReminder('2025-06-25', today, confirmed), null);
  assert.equal(laptopPaymentReminder('2025-06-25', '2026-12-23', confirmed)?.payDate, '2026-12-25');
  assert.equal(
    laptopPaymentReminder('2025-06-25', '2026-11-23', ['2026-10-25'])?.payDate,
    '2026-11-25',
  );
  assert.equal(laptopPaymentReminder('2025-01-31', '2027-02-28', ['2027-02-28']), null);
  assert.equal(
    laptopPaymentReminder('2025-01-31', '2027-03-29', ['2027-02-28'])?.payDate,
    '2027-03-31',
  );
  assert.equal(laptopPaymentReminder('2025-06-25', '2026-11-23', ['2026-12-25']), null);
});

test('manual confirmation defaults to the latest scheduled date, including shorter months', () => {
  assert.equal(latestLaptopPaymentDate('2026-11-22', '2026-11-23'), '2026-11-22');
  assert.equal(latestLaptopPaymentDate('2025-06-23', '2026-11-27'), '2026-11-23');
  assert.equal(latestLaptopPaymentDate('2025-06-25', '2026-11-23'), '2026-10-25');
  assert.equal(latestLaptopPaymentDate('2025-06-31', '2026-11-23'), null);
  assert.equal(latestLaptopPaymentDate('2025-01-31', '2027-03-01'), '2027-02-28');
  assert.equal(latestLaptopPaymentDate('2025-01-31', '2028-03-01'), '2028-02-29');
  assert.equal(latestLaptopPaymentDate('2025-01-31', '2028-03-31'), '2028-03-31');
  assert.equal(latestLaptopPaymentDate('2025-01-31', '2027-01-01'), '2026-12-31');
  assert.equal(latestLaptopPaymentDate('2027-01-31', '2026-11-23'), '2027-01-31');
  assert.equal(latestLaptopPaymentDate(null, '2026-11-23'), null);
  assert.equal(latestLaptopPaymentDate('2025-01-31', 'invalid'), null);
});
