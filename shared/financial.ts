import type { User } from './types';

export function canViewFinancial(user: User | null) {
  return (
    user?.accountStatus === 'ACTIVE' &&
    (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN' || user.isFinancial === true)
  );
}

// Preserve decimal precision for wallet payments instead of converting to a JS number.
export function paymentAmount(amount: string, currency: string) {
  return `${amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount} ${currency}`;
}

export const paymentAmountPattern = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/;

export const bidPaymentCurrencies = ['USDT', 'USDC', 'ETH', 'BTC', 'BNB', 'SOL'] as const;

export const bidPaymentNetworks = [
  'TRC20',
  'ERC20',
  'BEP20',
  'Bitcoin',
  'Solana',
  'Polygon',
  'Arbitrum',
  'Optimism',
  'Base',
] as const;

/** Sum decimal strings exactly, within the database's numeric(36,18) range. */
export function sumPaymentAmounts(amounts: readonly string[]): string | null {
  let units = 0n;
  for (const value of amounts) {
    if (!paymentAmountPattern.test(value) || !/[1-9]/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    units += BigInt(whole + fraction.padEnd(18, '0'));
  }
  if (!amounts.length || units >= 10n ** 36n) return null;
  const digits = units.toString().padStart(19, '0');
  return `${digits.slice(0, -18)}.${digits.slice(-18)}`.replace(/0+$/, '').replace(/\.$/, '');
}
