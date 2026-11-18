import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  candidateContacts,
  communicationApps,
  type CandidateCommunication,
  type CommunicationApp,
} from '../shared/candidate-communication';
import { Field } from './components';

export function CandidateCommunicationFields({
  value,
  onChange,
  disabled = false,
}: {
  value: CandidateCommunication;
  onChange: (app: CommunicationApp, value: string) => void;
  disabled?: boolean;
}) {
  const [rows, setRows] = useState<(CommunicationApp | '')[]>(() => {
    const saved = candidateContacts(value).map((contact) => contact.key);
    return saved.length ? saved : [''];
  });
  const changeApp = (index: number, next: CommunicationApp | '') => {
    const previous = rows[index];
    if (previous === next) return;
    if (previous) onChange(previous, '');
    setRows((current) => current.map((app, position) => (position === index ? next : app)));
  };
  const remove = (index: number) => {
    const app = rows[index];
    if (app) onChange(app, '');
    setRows((current) =>
      current.length === 1 ? [''] : current.filter((_, position) => position !== index),
    );
  };
  return (
    <fieldset className="candidate-communication span-2" disabled={disabled}>
      <legend>Communication</legend>
      {rows.map((selected, index) => {
        const app = communicationApps.find((option) => option.key === selected);
        return (
          <div className="candidate-communication-row" key={index}>
            <Field label="Communication app">
              <select
                aria-label={`Communication app ${index + 1}`}
                value={selected}
                onChange={(event) => changeApp(index, event.target.value as CommunicationApp | '')}
              >
                <option value="">Select an app</option>
                {communicationApps.map((option) => (
                  <option
                    key={option.key}
                    value={option.key}
                    disabled={option.key !== selected && rows.includes(option.key)}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={app?.inputLabel || 'Contact details'}>
              <input
                type={app?.type || 'text'}
                required={!!app}
                disabled={!app}
                maxLength={app?.maxLength || 100}
                placeholder={app?.placeholder || 'Choose an app first'}
                value={selected ? value[selected] : ''}
                onChange={(event) => {
                  if (selected) onChange(selected, event.target.value);
                }}
              />
            </Field>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${app?.label || 'empty'} contact`}
              title="Remove contact"
              onClick={() => remove(index)}
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {rows.length < communicationApps.length && (
        <button
          type="button"
          className="btn btn-secondary btn-small"
          disabled={rows.some((app) => !app || !value[app].trim())}
          onClick={() => setRows((current) => [...current, ''])}
        >
          <Plus size={14} aria-hidden="true" />
          Add another contact
        </button>
      )}
    </fieldset>
  );
}
