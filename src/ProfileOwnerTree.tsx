import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Avatar } from './components';
import './profiles.css';

interface OwnedProfile {
  id: string;
  ownerId: string;
  ownerName: string;
}

export function ProfileOwnerTree<T extends OwnedProfile>({
  profiles,
  label = 'Profiles by owner',
  renderProfile,
  ownerDetail,
  ownerCount,
  summary,
  footer,
}: {
  profiles: T[];
  label?: string;
  renderProfile: (profile: T) => ReactNode;
  ownerDetail?: (profiles: T[]) => ReactNode;
  ownerCount?: (profiles: T[]) => ReactNode;
  summary?: ReactNode;
  footer?: ReactNode;
}) {
  const treeId = useId();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const byOwner = new Map<string, T[]>();
  for (const profile of profiles) {
    // An older API may omit ownerId. Keep those profiles separate rather than
    // combining unrelated owners under the first profile's owner name.
    const ownerKey = profile.ownerId || `profile:${profile.id}`;
    const owned = byOwner.get(ownerKey) || [];
    owned.push(profile);
    byOwner.set(ownerKey, owned);
  }
  const owners = [...byOwner.entries()].sort(
    ([idA, a], [idB, b]) => a[0].ownerName.localeCompare(b[0].ownerName) || idA.localeCompare(idB),
  );
  const toggle = (ownerId: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      next.has(ownerId) ? next.delete(ownerId) : next.add(ownerId);
      return next;
    });
  return (
    <div className="profile-tree">
      <div className="profile-tree-summary">
        <p>
          {summary ?? (
            <>
              {profiles.length} {profiles.length === 1 ? 'profile' : 'profiles'} across{' '}
              {owners.length} {owners.length === 1 ? 'owner' : 'owners'}
            </>
          )}
        </p>
        <div>
          <button
            type="button"
            className="text-button"
            disabled={!collapsed.size}
            onClick={() => setCollapsed(new Set())}
          >
            Expand all
          </button>
          <button
            type="button"
            className="text-button"
            disabled={owners.every(([id]) => collapsed.has(id))}
            onClick={() => setCollapsed(new Set(byOwner.keys()))}
          >
            Collapse all
          </button>
        </div>
      </div>
      <ul className="profile-owner-list" aria-label={label}>
        {owners.map(([ownerId, owned]) => {
          const expanded = !collapsed.has(ownerId);
          const groupId = `${treeId}-profiles-for-${ownerId}`;
          return (
            <li className="profile-owner" key={ownerId} data-owner-id={ownerId}>
              <h3 className="profile-owner-heading">
                <button
                  type="button"
                  className="profile-owner-toggle"
                  aria-expanded={expanded}
                  aria-controls={groupId}
                  onClick={() => toggle(ownerId)}
                >
                  <ChevronRight className="profile-owner-chevron" size={17} aria-hidden="true" />
                  <Avatar name={owned[0].ownerName} size="small" />
                  <span className="profile-owner-identity">
                    <strong>{owned[0].ownerName}</strong>
                    {ownerDetail && (
                      <small className="profile-owner-detail">{ownerDetail(owned)}</small>
                    )}
                  </span>
                  <span className="profile-owner-count">
                    {ownerCount ? (
                      ownerCount(owned)
                    ) : (
                      <>
                        {owned.length} {owned.length === 1 ? 'profile' : 'profiles'}
                      </>
                    )}
                  </span>
                </button>
              </h3>
              <ul
                className="profile-branches"
                id={groupId}
                hidden={!expanded}
                aria-label={`${owned[0].ownerName}'s profiles`}
              >
                {owned.map((profile) => (
                  <li className="profile-branch" key={profile.id} data-profile-id={profile.id}>
                    {renderProfile(profile)}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {footer}
    </div>
  );
}
