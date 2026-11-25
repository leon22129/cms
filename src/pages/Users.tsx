import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  Camera,
  ChevronRight,
  KeyRound,
  MoreHorizontal,
  Plus,
  Shield,
} from 'lucide-react';
import type { User } from '../../shared/types';
import { canReviewRegistration } from '../../shared/registration';
import { useAuth, useData, useToast, useTimeZone } from '../hooks';
import { TimeZonePicker } from '../TimeZonePicker';
import { AppearanceSetting } from '../Theme';
import { api, refreshData } from '../api';
import {
  Avatar,
  Badge,
  Empty,
  ErrorState,
  Field,
  Loading,
  PageHeader,
  SearchBox,
  submitHandler,
} from '../components';
import { UserForm } from '../forms';
import { MemberAvatarForm } from '../MemberAvatar';
import { MemberPasswordForm } from '../MemberPassword';

export function UsersPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const { data, loading, error, retry } = useData<User[]>('/users');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [admin, setAdmin] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [reviewing, setReviewing] = useState<string | null>(null);
  const toast = useToast();
  const [editor, setEditor] = useState<User | 'new' | null>(null);
  const [avatarEditor, setAvatarEditor] = useState<User | null>(null);
  const [passwordEditor, setPasswordEditor] = useState<User | null>(null);
  const rows = (data || []).filter(
    (u) =>
      (!role || u.role === role) &&
      (!accountStatus || u.accountStatus === accountStatus) &&
      (!admin || u.adminId === admin || u.id === admin) &&
      `${u.name} ${u.email} ${u.adminName || ''}`.toLowerCase().includes(search.toLowerCase()),
  );
  const canEdit = (u: User) =>
    user!.role !== 'USER' &&
    u.role !== 'SUPER_ADMIN' &&
    (user!.role === 'SUPER_ADMIN' ||
      (!u.isFinancial && !u.isAssetManager && u.adminId === user!.id));
  const memberId = params.get('memberId');
  const linkedMember = data?.find((member) => member.id === memberId);
  const accessibleMember = linkedMember && canEdit(linkedMember) ? linkedMember : undefined;
  const activeEditor = editor ?? (!error ? accessibleMember : undefined);
  const closeEditor = () => {
    setEditor(null);
    if (memberId) {
      const next = new URLSearchParams(params);
      next.delete('memberId');
      setParams(next, { replace: true });
    }
  };
  const canChangeAvatar = (u: User) =>
    u.id === user!.id ||
    user!.role === 'SUPER_ADMIN' ||
    (user!.role === 'ADMIN' && u.role === 'USER' && u.adminId === user!.id);
  const requests = (data || []).filter(
    (u) => u.accountStatus === 'PENDING' && canReviewRegistration(user!, u),
  );
  const review = async (id: string, decision: 'APPROVE' | 'REJECT') => {
    if (decision === 'REJECT' && !window.confirm('Reject this account registration?')) return;
    setReviewing(id);
    try {
      await api(`/users/${id}/approval`, { method: 'POST', body: JSON.stringify({ decision }) });
      refreshData();
      toast(
        decision === 'APPROVE'
          ? 'Account approved. They can now sign in.'
          : 'Registration rejected.',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setReviewing(null);
    }
  };
  const reviewActions = (request: User) => (
    <div className="approval-actions">
      <button
        className="btn btn-secondary btn-small"
        disabled={reviewing !== null}
        onClick={() => void review(request.id, 'REJECT')}
      >
        Reject
      </button>
      <button
        className="btn btn-primary btn-small"
        disabled={reviewing !== null}
        onClick={() => void review(request.id, 'APPROVE')}
      >
        {reviewing === request.id ? 'Saving…' : 'Approve'}
      </button>
    </div>
  );
  const calendarUrl = (u: User) =>
    u.role === 'ADMIN'
      ? `/calendar?adminId=${u.id}`
      : u.role === 'USER'
        ? `/calendar?ownerId=${u.id}`
        : '/calendar';
  return (
    <>
      <PageHeader
        eyebrow="BETTER, TOGETHER"
        title="The people behind the people."
        description="Manage accounts and review registration requests."
        actions={
          user!.role !== 'USER' && (
            <button className="btn btn-primary" onClick={() => setEditor('new')}>
              <Plus size={17} />
              Add team member
            </button>
          )
        }
      />
      {memberId && !loading && !error && !accessibleMember && (
        <ErrorState message="This member is no longer available or you do not have access to edit it." />
      )}
      {requests.length > 0 && (
        <section className="panel approval-panel" aria-label="Pending registrations">
          <div className="panel-heading">
            <div>
              <h2>
                Pending approval <span className="count-bubble">{requests.length}</span>
              </h2>
              <p>
                {user!.role === 'SUPER_ADMIN'
                  ? 'Review admin and user registrations across all teams.'
                  : 'Review users who selected you as their admin.'}
              </p>
            </div>
          </div>
          {requests.map((request) => (
            <article className="approval-request" key={request.id}>
              <div className="person-cell">
                <Avatar name={request.name} photo={request.avatar} />
                <div>
                  <strong>{request.name}</strong>
                  <small>{request.email}</small>
                </div>
              </div>
              <Badge value={request.role} />
              {reviewActions(request)}
            </article>
          ))}
        </section>
      )}
      <div className="access-summary">
        <Shield size={22} />
        <div>
          <strong>Super admins have access to the whole system.</strong>
          <p>
            Every super admin can see and manage all admins. Users belong to an admin. Both admins
            and users can own candidates and jobs.
          </p>
        </div>
      </div>
      <section className="panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              { value: '', label: 'Everyone' },
              ...(user!.role === 'SUPER_ADMIN'
                ? ['SUPER_ADMIN', 'ADMIN', 'USER']
                : ['ADMIN', 'USER']
              ).map((value) => ({
                value,
                label:
                  value === 'SUPER_ADMIN' ? 'Super admins' : value === 'ADMIN' ? 'Admins' : 'Users',
              })),
            ].map(({ value, label }) => (
              <button
                className={role === value ? 'active' : ''}
                key={value}
                onClick={() => setRole(value)}
              >
                {label}
                <span>{(data || []).filter((u) => !value || u.role === value).length}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="table-toolbar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search name, email, or team…"
          />
          <select
            aria-label="Filter account status"
            value={accountStatus}
            onChange={(e) => setAccountStatus(e.target.value)}
          >
            <option value="">All account statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="PENDING">Pending approval</option>
            <option value="REJECTED">Rejected</option>
          </select>
          {user!.role === 'SUPER_ADMIN' && (
            <select
              aria-label="Filter team by admin"
              value={admin}
              onChange={(e) => setAdmin(e.target.value)}
            >
              <option value="">All admins</option>
              {data
                ?.filter((u) => u.role === 'ADMIN' && u.accountStatus === 'ACTIVE')
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          )}
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title="No team members found"
            description="Add a team member or adjust your search."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table users-table">
                <thead>
                  <tr>
                    <th>Team member</th>
                    <th>Role</th>
                    <th>Account</th>
                    <th>Assigned admin</th>
                    <th>Password</th>
                    <th>Calendar</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="person-cell">
                          {canChangeAvatar(u) ? (
                            <button
                              className="avatar-edit-button"
                              aria-label={`Change avatar for ${u.name}`}
                              title="Change avatar"
                              onClick={() => setAvatarEditor(u)}
                            >
                              <Avatar name={u.name} photo={u.avatar} />
                              <span className="avatar-edit-mark">
                                <Camera size={10} aria-hidden="true" />
                              </span>
                            </button>
                          ) : (
                            <Avatar name={u.name} photo={u.avatar} />
                          )}
                          <div>
                            <strong>
                              {u.name}
                              {u.id === user!.id && <span className="you-label">You</span>}
                            </strong>
                            <small>{u.email}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Badge value={u.role} />
                        {u.isFinancial && (
                          <span className="badge badge-active">Finance manager</span>
                        )}
                        {u.isAssetManager && (
                          <span className="badge badge-active">Asset manager</span>
                        )}
                      </td>
                      <td>
                        <Badge value={u.accountStatus} />
                      </td>
                      <td>
                        <span className="muted">{u.role === 'USER' ? u.adminName : '—'}</span>
                      </td>
                      <td>
                        {canEdit(u) ? (
                          <button
                            className="btn btn-secondary btn-small"
                            aria-label={`Reset password for ${u.name}`}
                            onClick={() => setPasswordEditor(u)}
                          >
                            <KeyRound size={14} aria-hidden="true" />
                            Reset password
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {u.accountStatus !== 'ACTIVE' ? (
                          <span className="muted">Approval required</span>
                        ) : user!.role !== 'USER' || u.id === user!.id ? (
                          <Link to={calendarUrl(u)} className="calendar-link">
                            <CalendarDays size={15} />
                            View calendar
                            <ChevronRight size={13} />
                          </Link>
                        ) : (
                          <span className="muted">Private to their team</span>
                        )}
                      </td>
                      <td>
                        <div className="member-actions">
                          {u.accountStatus === 'PENDING' &&
                            canReviewRegistration(user!, u) &&
                            reviewActions(u)}
                          {canEdit(u) && (
                            <button
                              className="icon-button"
                              aria-label={`Edit ${u.name}`}
                              onClick={() => setEditor(u)}
                            >
                              <MoreHorizontal size={20} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>
                {rows.length} team member{rows.length === 1 ? '' : 's'}
              </span>
              <span>Every person has a part to play.</span>
            </div>
          </>
        )}
      </section>
      {activeEditor && (
        <UserForm
          key={activeEditor === 'new' ? 'new' : activeEditor.id}
          member={activeEditor === 'new' ? undefined : activeEditor}
          financeMember={data?.find((member) => member.isFinancial)}
          onClose={closeEditor}
        />
      )}
      {avatarEditor && (
        <MemberAvatarForm member={avatarEditor} onClose={() => setAvatarEditor(null)} />
      )}
      {passwordEditor && (
        <MemberPasswordForm member={passwordEditor} onClose={() => setPasswordEditor(null)} />
      )}
    </>
  );
}
export function SettingsPage() {
  const { user, reload } = useAuth();
  const timeZone = useTimeZone();
  const toast = useToast();
  const [name, setName] = useState(user!.name);
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [avatarEditor, setAvatarEditor] = useState(false);
  const save = async () => {
    setError('');
    if (newPassword !== confirm) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await api('/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ name, currentPassword, newPassword }),
      });
      await reload();
      refreshData();
      setCurrent('');
      setNew('');
      setConfirm('');
      toast('Your account has been updated.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="YOUR CORNER OF THE WORKSPACE"
        title="A few personal details."
        description="Make yourself at home. Manage your appearance, account, and password."
      />
      {avatarEditor && <MemberAvatarForm member={user!} onClose={() => setAvatarEditor(false)} />}
      <div className="settings-layout">
        <section className="panel account-card">
          <Avatar name={user!.name} photo={user!.avatar} size="large" />
          <h2>{user!.name}</h2>
          <p>{user!.email}</p>
          <Badge value={user!.role} />
          <dl>
            <div>
              <dt>Admin team</dt>
              <dd>
                {user!.adminName || (user!.role === 'SUPER_ADMIN' ? 'All teams' : 'Your own team')}
              </dd>
            </div>
            <div>
              <dt>Calendar timezone</dt>
              <dd>{timeZone}</dd>
            </div>
          </dl>
          <div className="info-note">
            <Shield size={17} />
            <p>
              {user!.role === 'SUPER_ADMIN'
                ? 'You can manage every admin, user, candidate, interview, and job.'
                : user!.role === 'ADMIN'
                  ? 'You can manage users and all records within your admin team.'
                  : 'You manage your own candidates, interviews, and jobs. Interviews can use any candidate in your admin team.'}
            </p>
          </div>
        </section>
        <section className="panel settings-form">
          <div className="panel-heading">
            <div>
              <h2>Account & security</h2>
              <p>A little upkeep keeps your workspace secure.</p>
            </div>
            <KeyRound size={20} />
          </div>
          <div className="settings-avatar">
            <Avatar name={user!.name} photo={user!.avatar} size="large" />
            <div>
              <strong>Profile photo</strong>
              <button
                className="btn btn-secondary btn-small account-avatar-button"
                onClick={() => setAvatarEditor(true)}
              >
                Change avatar
              </button>
            </div>
          </div>
          <AppearanceSetting />
          <div className="timezone-preference">
            <TimeZonePicker />
            <p>Applies to your calendars and interview times. Changes save automatically.</p>
          </div>
          <form onSubmit={submitHandler(save)}>
            <div className="modal-body">
              <Field label="Full name">
                <input
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field label="Email address" hint="Contact your admin to change your email address.">
                <input disabled value={user!.email} />
              </Field>
              <Field
                label="Current password *"
                hint="Confirm your password to save account changes."
              >
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </Field>
              <div className="form-grid">
                <Field label="New password" hint="Optional. At least 8 characters.">
                  <input
                    type="password"
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNew(e.target.value)}
                  />
                </Field>
                <Field label="Confirm new password">
                  <input
                    type="password"
                    required={!!newPassword}
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </Field>
              </div>
              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}
            </div>
            <div className="form-footer">
              <span className="muted">
                {newPassword ? 'Other sessions will be signed out.' : ''}
              </span>
              <div className="footer-spacer" />
              <button className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
