import type { User } from './types';

export function canViewFinancial(user: User | null) {
  return (
    user?.accountStatus === 'ACTIVE' && (user.role === 'SUPER_ADMIN' || user.isFinancial === true)
  );
}

// Preserve decimal precision for wallet payments instead of converting to a JS number.
export function paymentAmount(amount: string, currency: string) {
  return `${amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount} ${currency}`;
}
