import { useState } from 'react';
import type { User } from '../shared/types';
import { api, refreshData } from './api';
import { useAuth, useToast } from './hooks';
import { Field, submitHandler } from './components';
import './financial.css';

export function FinancialMemberSetting({ members }: { members: User[] }) {
  const current = members.find((member) => member.isFinancial)?.id || '';
  return <FinancialMemberForm key={current} members={members} current={current} />;
}

function FinancialMemberForm({ members, current }: { members: User[]; current: string }) {
  const [memberId, setMemberId] = useState(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { reload } = useAuth();
  const toast = useToast();
  return (
    <section className="panel financial-member-setting" aria-labelledby="financial-member-title">
      <div className="panel-heading">
        <div>
          <h2 id="financial-member-title">Finance member</h2>
          <p>
            Select the member responsible for bid payments. They receive reminders on Bids and
            access to Financial.
          </p>
        </div>
      </div>
      <form
        className="financial-member-form"
        onSubmit={submitHandler(async () => {
          if (saving) return;
          setSaving(true);
          setError('');
          try {
            await api('/financial-member', {
              method: 'PUT',
              body: JSON.stringify({
                memberId: memberId || null,
                expectedMemberId: current || null,
              }),
            });
            refreshData();
            await reload();
            toast(memberId ? 'Finance member updated.' : 'Finance access removed.');
          } catch (e) {
            setError((e as Error).message);
            refreshData();
          } finally {
            setSaving(false);
          }
        })}
      >
        <Field label="Finance member">
          <select
            aria-label="Finance member"
            value={memberId}
            disabled={saving}
            onChange={(e) => setMemberId(e.target.value)}
          >
            <option value="">No finance member selected</option>
            {members
              .filter(
                (member) =>
                  member.id === current ||
                  (member.role !== 'SUPER_ADMIN' && member.accountStatus === 'ACTIVE'),
              )
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name} · {member.email}
                </option>
              ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-primary" disabled={saving || current === memberId}>
          {saving ? 'Saving…' : 'Save finance member'}
        </button>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
