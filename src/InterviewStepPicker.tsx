import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api, refreshData } from './api';
import { useAuth } from './hooks';
import { Field } from './components';

export function InterviewStepPicker({
  steps,
  value,
  onChange,
}: {
  steps: string[];
  value: string;
  onChange: (step: string) => void;
}) {
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const add = async () => {
    if (saving) return;
    if (!name.trim()) {
      setError('Enter a step name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const step = await api<{ name: string }>('/interview-steps', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      onChange(step.name);
      setName('');
      setAdding(false);
      refreshData();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="interview-step-picker">
      <Field label="Interview step *">
        <select required value={value} onChange={(e) => onChange(e.target.value)}>
          {!steps.includes(value) && <option value={value}>{value}</option>}
          {steps.map((step) => (
            <option key={step} value={step}>
              {step}
            </option>
          ))}
        </select>
      </Field>
      {user?.role === 'SUPER_ADMIN' &&
        (adding ? (
          <div className="interview-step-add">
            <Field label="New interview step" hint="Adds an option for all members.">
              <input
                autoFocus
                maxLength={100}
                value={name}
                disabled={saving}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    void add();
                  }
                }}
              />
            </Field>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={saving}
              onClick={() => void add()}
            >
              {saving ? 'Adding…' : 'Add step'}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={saving}
              onClick={() => {
                setAdding(false);
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="text-button" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add interview step
          </button>
        ))}
    </div>
  );
}
