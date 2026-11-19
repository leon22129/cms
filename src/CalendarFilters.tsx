import { useSearchParams } from 'react-router-dom';
import type { Options } from '../shared/types';
import { adminTeamId } from '../shared/ownership';
import { useAuth } from './hooks';
import './calendar-filters.css';

export function CalendarFilters({ options }: { options: Options | null }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const canChooseAdmin = user!.role === 'SUPER_ADMIN';
  const canChooseUser = user!.role !== 'USER';
  const adminId =
    params.get('adminId') ||
    (canChooseAdmin ? '' : user!.role === 'ADMIN' ? user!.id : user!.adminId || '');
  const ownerId = params.get('ownerId') || (canChooseUser ? '' : user!.id);
  const candidateId = params.get('candidateId') || '';
  const profileId = params.get('profileId') || '';
  const handler = params.get('handler') || (candidateId ? 'CANDIDATE' : '');
  const members = [...(options?.admins || []), ...(options?.users || [])];
  const selectedUser = members.find((member) => member.id === ownerId);
  const candidateAdminId = adminId || adminTeamId(selectedUser);
  const admins = (options?.admins || []).filter((admin) => canChooseAdmin || admin.id === adminId);
  const users = members.filter(
    (member) =>
      (!adminId || adminTeamId(member) === adminId) && (canChooseUser || member.id === user!.id),
  );
  // Candidates are shared within a team, regardless of which member owns their profile.
  const candidates = (options?.candidates || []).filter(
    (candidate) => !candidateAdminId || candidate.adminId === candidateAdminId,
  );
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key === 'adminId' || key === 'ownerId') {
      const profile = options?.profiles.find((p) => p.id === profileId);
      const profileOwner = members.find((member) => member.id === profile?.ownerId);
      if (
        (key === 'ownerId' && value && profile?.ownerId !== value) ||
        (key === 'adminId' && value && adminTeamId(profileOwner) !== value)
      )
        next.delete('profileId');
      if (key === 'adminId') next.delete('ownerId');
      const nextAdminId =
        key === 'adminId'
          ? value
          : adminId || adminTeamId(members.find((member) => member.id === value));
      const candidate = options?.candidates.find((item) => item.id === candidateId);
      if (nextAdminId && candidate?.adminId !== nextAdminId) next.delete('candidateId');
    }
    if (key === 'handler' && value !== 'CANDIDATE') next.delete('candidateId');
    if (key === 'candidateId' && value) {
      next.set('handler', 'CANDIDATE');
      // Start candidate calendars with every scheduler visible to this admin.
      if (canChooseUser) next.delete('ownerId');
    }
    setParams(next);
  };
  return (
    <div className="calendar-filters" role="group" aria-label="Calendar filters">
      <label>
        <span>Admin</span>
        <select
          aria-label="Filter by admin"
          value={adminId}
          disabled={!canChooseAdmin || !options}
          onChange={(event) => change('adminId', event.target.value)}
        >
          {canChooseAdmin && <option value="">All admins</option>}
          {adminId && !admins.some((admin) => admin.id === adminId) && (
            <option value={adminId}>
              {user!.role === 'ADMIN' ? user!.name : user!.adminName || 'Selected admin'}
            </option>
          )}
          {admins.map((admin) => (
            <option key={admin.id} value={admin.id}>
              {admin.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Member (scheduler)</span>
        <select
          aria-label="Filter by member"
          value={ownerId}
          disabled={!canChooseUser || !options}
          onChange={(event) => change('ownerId', event.target.value)}
        >
          {canChooseUser && <option value="">All members</option>}
          {ownerId && !users.some((member) => member.id === ownerId) && (
            <option value={ownerId}>{ownerId === user!.id ? user!.name : 'Selected member'}</option>
          )}
          {users.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
              {member.role === 'ADMIN' && ' · Admin'}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Interview handler</span>
        <select
          aria-label="Filter by interview handler"
          value={handler}
          onChange={(event) => change('handler', event.target.value)}
        >
          <option value="">All</option>
          <option value="CANDIDATE">Candidate</option>
          <option value="MEMBER">Himself</option>
        </select>
      </label>
      <label>
        <span>Candidate</span>
        <select
          aria-label="Filter by candidate"
          value={handler === 'MEMBER' ? '' : candidateId}
          disabled={handler === 'MEMBER' || !options}
          onChange={(event) => change('candidateId', event.target.value)}
        >
          <option value="">
            {handler === 'MEMBER' ? 'No candidate — member attends' : 'All candidates'}
          </option>
          {candidateId && !candidates.some((candidate) => candidate.id === candidateId) && (
            <option value={candidateId}>Selected candidate</option>
          )}
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name} · {candidate.position}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Profile</span>
        <select
          aria-label="Filter by profile"
          value={profileId}
          disabled={!options}
          onChange={(event) => change('profileId', event.target.value)}
        >
          <option value="">All profiles</option>
          {profileId && !options?.profiles.some((p) => p.id === profileId) && (
            <option value={profileId}>Selected profile</option>
          )}
          {(options?.profiles || [])
            .filter(
              (p) =>
                (!ownerId || p.ownerId === ownerId) &&
                (!adminId ||
                  adminTeamId(members.find((member) => member.id === p.ownerId)) === adminId),
            )
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {members.find((member) => member.id === p.ownerId)?.name}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}
