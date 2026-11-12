import { useEffect, useId, useMemo, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { resolveTimeZone } from '../shared/time';
import { api } from './api';
import { useAuth, useToast } from './hooks';

export function TimeZonePicker() {
  const { user, reload } = useAuth();
  const toast = useToast();
  const id = useId();
  const [value, setValue] = useState(user?.timeZone || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(user?.timeZone || ''), [user?.timeZone]);
  const zones = useMemo(() => {
    const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf;
    const list = supported
      ? supported('timeZone')
      : [
          'America/New_York',
          'America/Chicago',
          'America/Denver',
          'America/Los_Angeles',
          'Europe/London',
          'Europe/Paris',
          'Europe/Kyiv',
          'Asia/Kolkata',
          'Asia/Tokyo',
          'Australia/Sydney',
        ];
    return [
      ...new Set(['UTC', resolveTimeZone(), ...(user?.timeZone ? [user.timeZone] : []), ...list]),
    ].sort();
  }, [user?.timeZone]);
  async function change(next: string) {
    setValue(next);
    setSaving(true);
    try {
      await api('/auth/preferences', {
        method: 'PUT',
        body: JSON.stringify({ timeZone: next || null }),
      });
      await reload();
      toast('Timezone saved. Interview times have been updated.');
    } catch (error) {
      setValue(user?.timeZone || '');
      toast((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="timezone-picker">
      <label htmlFor={id}>
        <Globe2 size={15} /> Timezone
      </label>
      <select
        id={id}
        value={value}
        disabled={saving}
        onChange={(event) => void change(event.target.value)}
      >
        <option value="">Use device timezone ({resolveTimeZone()})</option>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replace(/_/g, ' ')}
          </option>
        ))}
      </select>
      {saving && <span role="status">Saving…</span>}
    </div>
  );
}
