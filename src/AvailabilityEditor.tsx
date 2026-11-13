import { useId, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  availabilityClock,
  parseAvailability,
  serializeAvailability,
  type AvailabilityWindow,
} from '../shared/availability';
import { useTimeZone } from './hooks';
import './availability-editor.css';

const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const zoneLabels: Record<string, string> = {
  'America/Chicago': 'Central Time (US/Canada) · America/Chicago',
  'America/New_York': 'Eastern Time (US/Canada) · America/New York',
  'America/Denver': 'Mountain Time (US/Canada) · America/Denver',
  'America/Los_Angeles': 'Pacific Time (US/Canada) · America/Los Angeles',
  'Asia/Shanghai': 'China Standard Time · Asia/Shanghai',
};
const timeLabel = (minute: number) =>
  minute === 1440
    ? '12:00 AM (end of day)'
    : `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute < 720 ? 'AM' : 'PM'}`;
type Row = AvailabilityWindow & { id: number };

export function AvailabilityEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const zone = useTimeZone();
  const id = useId();
  const [rows, setRows] = useState<Row[]>(() =>
    (parseAvailability(value)?.windows || []).map((row, index) => ({ ...row, id: index })),
  );
  const [legacy, setLegacy] = useState(() => Boolean(value && !parseAvailability(value)));
  const nextId = useRef(rows.length);
  const zones = useMemo(() => {
    const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf;
    return [
      ...new Set([
        'UTC',
        zone,
        ...rows.map((row) => row.timeZone),
        ...Object.keys(zoneLabels),
        ...(supported
          ? supported('timeZone')
          : ['Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Asia/Kolkata', 'Australia/Sydney']),
      ]),
    ].sort();
  }, [zone, rows]);
  const update = (next: Row[]) => {
    setRows(next);
    onChange(serializeAvailability(next));
  };
  const change = (index: number, values: Partial<AvailabilityWindow>) =>
    update(rows.map((row, i) => (i === index ? { ...row, ...values } : row)));
  const add = () => {
    setLegacy(false);
    update([
      ...rows,
      {
        id: nextId.current++,
        days: [0, 1, 2, 3, 4, 5, 6],
        from: 540,
        to: 1020,
        timeZone: rows.at(-1)?.timeZone || zone,
      },
    ]);
  };
  return (
    <div className="availability-editor span-2" role="group" aria-labelledby={`${id}-title`}>
      <div className="availability-editor-heading">
        <strong id={`${id}-title`}>Availability</strong>
        <span>Local times follow the selected timezone, including daylight saving.</span>
      </div>
      {legacy ? (
        <div className="availability-legacy">
          <p>
            Previously saved hours: <strong>{value}</strong>
          </p>
          <p>These hours will be kept until you replace them with time ranges.</p>
        </div>
      ) : (
        !rows.length && (
          <p className="availability-empty">
            No availability set. Add one or more time ranges, such as 10 AM–12 PM and 2 PM–5 PM.
          </p>
        )
      )}
      {rows.map((row, index) => (
        <fieldset className="availability-row" key={row.id}>
          <legend>Availability {index + 1}</legend>
          <div
            className="availability-days"
            role="group"
            aria-label={`Days for availability ${index + 1}`}
          >
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <label key={day}>
                <input
                  type="checkbox"
                  checked={row.days.includes(day)}
                  disabled={row.days.length === 1 && row.days.includes(day)}
                  onChange={(event) =>
                    change(index, {
                      days: event.target.checked
                        ? [...row.days, day]
                        : row.days.filter((value) => value !== day),
                    })
                  }
                />
                {dayLabels[day]}
              </label>
            ))}
          </div>
          <div className="availability-times">
            <label className="field">
              <span>Start time</span>
              <select
                aria-label={`Start time ${index + 1}`}
                value={row.from}
                onChange={(event) => change(index, { from: Number(event.target.value) })}
              >
                {[...new Set([...Array.from({ length: 96 }, (_, i) => i * 15), row.from])]
                  .sort((a, b) => a - b)
                  .map((minute) => (
                    <option key={minute} value={minute}>
                      {timeLabel(minute)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              <span>End time</span>
              <select
                aria-label={`End time ${index + 1}`}
                value={row.to}
                ref={(element) => {
                  element?.setCustomValidity(
                    row.from === row.to
                      ? 'Choose different start and end times. For a full day, use 12:00 AM to 12:00 AM (end of day).'
                      : '',
                  );
                }}
                onChange={(event) => change(index, { to: Number(event.target.value) })}
              >
                {[...new Set([...Array.from({ length: 97 }, (_, i) => i * 15), row.to])]
                  .sort((a, b) => a - b)
                  .map((minute) => (
                    <option key={minute} value={minute}>
                      {timeLabel(minute)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field availability-zone">
              <span>Timezone</span>
              <select
                aria-label={`Timezone ${index + 1}`}
                value={row.timeZone}
                onChange={(event) => change(index, { timeZone: event.target.value })}
              >
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zoneLabels[zone] || zone.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="availability-row-footer">
            <span>
              {row.from === row.to
                ? 'Choose different start and end times.'
                : row.to < row.from
                  ? `Ends at ${availabilityClock(row.to)} the following day.`
                  : ''}
            </span>
            <button
              type="button"
              className="text-button"
              aria-label={`Remove availability ${index + 1}`}
              onClick={() => update(rows.filter((_, i) => i !== index))}
            >
              <Trash2 size={14} /> Remove
            </button>
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn btn-secondary btn-small"
        onClick={add}
        disabled={rows.length >= 20}
      >
        <Plus size={14} />
        {legacy ? 'Replace with time ranges' : 'Add availability'}
      </button>
      {rows.length >= 20 && (
        <p className="availability-empty">Up to 20 availability ranges per candidate.</p>
      )}
    </div>
  );
}
