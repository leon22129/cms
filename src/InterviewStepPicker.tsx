import { Link } from 'react-router-dom';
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
  return (
    <div className="interview-step-picker">
      <Field label="Interview step *">
        <select required value={value} onChange={(e) => onChange(e.target.value)}>
          {!value && <option value="">No interview steps available</option>}
          {value && !steps.includes(value) && <option value={value}>{value} (removed)</option>}
          {steps.map((step) => (
            <option key={step} value={step}>
              {step}
            </option>
          ))}
        </select>
      </Field>
      {user?.isDefaultSuperAdmin && (
        <Link to="/interview-steps" className="text-link">
          Manage interview steps
        </Link>
      )}
      {!steps.length && !user?.isDefaultSuperAdmin && (
        <small>Ask the default super admin to add an interview step.</small>
      )}
    </div>
  );
}
