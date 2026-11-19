import { Link, useSearchParams } from 'react-router-dom';
import type { Options } from '../shared/types';
import { Field } from './components';

export function ProfileScope({ options }: { options: Options | null }) {
  const [params, setParams] = useSearchParams();
  const id = params.get('profileId');
  if (!id) return null;
  return (
    <div>
      <Link className="text-link" to={`/profiles/${id}`}>
        {options?.profiles.find((p) => p.id === id)?.name || 'Selected profile'}
      </Link>
      <button
        className="text-button"
        onClick={() => {
          const next = new URLSearchParams(params);
          next.delete('profileId');
          setParams(next);
        }}
      >
        Clear profile filter
      </button>
    </div>
  );
}

export function ProfilePicker({
  options,
  ownerId,
  value,
  onChange,
}: {
  options: Options;
  ownerId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const profiles = options.profiles.filter((p) => p.ownerId === ownerId);
  return (
    <Field label="Profile name" hint="Select the profile used for this job or interview.">
      <select
        aria-label="Profile name"
        value={value}
        disabled={!ownerId}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">No profile selected</option>
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.status.toLowerCase() !== 'active' ? ` · ${p.status}` : ''}
          </option>
        ))}
      </select>
      {ownerId && !profiles.length && (
        <small>
          Create a profile in <Link to="/profiles">Profiles</Link> first.
        </small>
      )}
    </Field>
  );
}
