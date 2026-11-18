import type { Job, User } from './types';

/** An admin leads their own team; a user belongs to their assigned admin's team. */
export function adminTeamId(member: Pick<User, 'id' | 'role' | 'adminId'> | undefined) {
  return member?.role === 'ADMIN' ? member.id : member?.adminId;
}

export function paymentReminderJobs<T extends Pick<Job, 'ownerId'>>(
  jobs: T[],
  viewer: Pick<User, 'id' | 'role'>,
) {
  return viewer.role === 'SUPER_ADMIN' ? jobs : jobs.filter((job) => job.ownerId === viewer.id);
}
