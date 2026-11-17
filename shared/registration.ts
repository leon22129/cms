import type { User } from './types';

export function canReviewRegistration(
  reviewer: Pick<User, 'id' | 'role' | 'accountStatus'>,
  account: Pick<User, 'role' | 'adminId'>,
) {
  if (reviewer.accountStatus !== 'ACTIVE') return false;
  if (reviewer.role === 'SUPER_ADMIN') return account.role === 'ADMIN' || account.role === 'USER';
  return reviewer.role === 'ADMIN' && account.role === 'USER' && account.adminId === reviewer.id;
}
