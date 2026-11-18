import { useEffect, useRef, useState } from 'react';
import type { User } from '../shared/types';
import { api } from './api';
import { Field, FormFooter, Modal, submitHandler } from './components';
import { useToast } from './hooks';

export function MemberPasswordForm({ member, onClose }: { member: User; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const passwordInput = useRef<HTMLInputElement>(null);
  const toast = useToast();
  useEffect(() => {
    passwordInput.current?.focus();
  }, []);
  const close = () => {
    if (!saving) onClose();
  };
  const save = async () => {
    if (saving) return;
    setError('');
    if (password !== confirmation) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await api(`/users/${member.id}/password`, {
        method: 'PUT',
        body: JSON.stringify({ password }),
      });
      toast(`Password reset for ${member.name}.`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Reset password" subtitle={`${member.name} · ${member.email}`} onClose={close}>
      <form onSubmit={submitHandler(save)}>
        <div className="modal-body form-grid">
          <Field
            label="New password"
            hint="At least 8 characters. Share it securely with the member."
            className="span-2"
          >
            <input
              ref={passwordInput}
              required
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              disabled={saving}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          <Field label="Confirm new password" className="span-2">
            <input
              required
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              disabled={saving}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </Field>
          <p className="muted span-2">This will sign the member out of all existing sessions.</p>
          {error && (
            <p className="form-error span-2" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter onClose={close} saving={saving} label="Reset password" />
      </form>
    </Modal>
  );
}
