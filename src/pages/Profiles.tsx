import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { profileStatuses, type Options, type Profile } from '../../shared/types';
import { dateInZone, formatDate } from '../../shared/time';
import { useAuth, useData, useTimeZone } from '../hooks';
import { queryString } from '../api';
import {
  Badge,
  Empty,
  ErrorState,
  Field,
  FormFooter,
  Loading,
  Modal,
  PageHeader,
  ScopeFilters,
  SearchBox,
  submitHandler,
} from '../components';
import { FormError, OwnerField, useSave } from '../forms';
import { ProfileAnalyticsPanel } from '../ProfileAnalytics';
import { BidderBadge } from '../BidderStatus';
import '../profiles.css';

function ProfileForm({ profile, onClose }: { profile?: Profile; onClose: () => void }) {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const { data: options, loading, error } = useData<Options>('/options');
  const op = useSave('profiles', onClose, profile?.id);
  const [form, setForm] = useState({
    name: profile?.name || '',
    ownerId: profile?.ownerId || (user!.role === 'SUPER_ADMIN' ? '' : user!.id),
    address: profile?.address || '',
    dob: profile?.dob || '',
    originDl: profile?.originDl || false,
    note: profile?.note || '',
    status: profile
      ? profileStatuses.find((s) => s.toLowerCase() === profile.status.trim().toLowerCase()) || ''
      : 'Active',
    hired: profile?.hired || false,
    usesBidder: profile?.usesBidder || false,
  });
  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm((f) => ({ ...f, [key]: value }));
  return (
    <Modal
      title={profile ? 'Edit profile' : 'Add profile'}
      subtitle="Keep each profile's details and activity together."
      onClose={onClose}
      wide
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} />
      ) : (
        <form onSubmit={submitHandler(() => op.save({ ...form, dob: form.dob || null }))}>
          <div className="modal-body">
            <div className="form-grid">
              <Field label="Profile name *">
                <input
                  autoFocus
                  required
                  maxLength={160}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                />
              </Field>
              {profile ? (
                <Field label="Owner">
                  <input value={profile.ownerName} disabled />
                </Field>
              ) : (
                <OwnerField
                  options={options!}
                  value={form.ownerId}
                  onChange={(value) => set('ownerId', value)}
                />
              )}
              <Field label="Address" className="span-2">
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={form.address}
                  onChange={(e) => set('address', e.target.value)}
                />
              </Field>
              <Field label="Date of birth">
                <input
                  type="date"
                  max={dateInZone(new Date(), timeZone)}
                  value={form.dob}
                  onChange={(e) => set('dob', e.target.value)}
                />
              </Field>
              <Field label="Origin DL">
                <select
                  aria-label="Origin DL"
                  value={String(form.originDl)}
                  onChange={(e) => set('originDl', e.target.value === 'true')}
                >
                  <option value="false">No</option>
                  <option value="true">Yes</option>
                </select>
              </Field>
              <Field
                label="Status *"
                hint={
                  profile && !form.status
                    ? `Previous status: ${profile.status}. Choose a status. Only Active profiles accept bids.`
                    : 'Only Active profiles accept bids.'
                }
              >
                <select
                  required
                  aria-label="Status"
                  value={form.status}
                  onChange={(e) => set('status', e.target.value)}
                >
                  {!form.status && (
                    <option value="" disabled>
                      Select status
                    </option>
                  )}
                  {profileStatuses.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Hired">
                <select
                  aria-label="Hired"
                  value={String(form.hired)}
                  onChange={(e) => set('hired', e.target.value === 'true')}
                >
                  <option value="false">No</option>
                  <option value="true">Yes</option>
                </select>
              </Field>
              <Field label="Uses bidder">
                <select
                  aria-label="Uses bidder"
                  value={String(form.usesBidder)}
                  onChange={(e) => set('usesBidder', e.target.value === 'true')}
                >
                  <option value="false">No</option>
                  <option value="true">Yes</option>
                </select>
              </Field>
              <Field label="Note" className="span-2">
                <textarea
                  rows={4}
                  maxLength={5000}
                  value={form.note}
                  onChange={(e) => set('note', e.target.value)}
                />
              </Field>
            </div>
            <FormError error={op.error} />
          </div>
          <FormFooter
            saving={op.saving}
            onClose={onClose}
            label={profile ? 'Save changes' : 'Add profile'}
          />
        </form>
      )}
    </Modal>
  );
}

export function ProfilesPage() {
  const [params] = useSearchParams();
  const { data: options } = useData<Options>('/options');
  const { data, loading, error, retry } = useData<Profile[]>(
    `/profiles${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editor, setEditor] = useState<Profile | 'new' | null>(null);
  const rows = (data || []).filter(
    (p) =>
      (!status || p.status === status) &&
      `${p.name} ${p.ownerName} ${p.address}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Profiles"
        description="Manage the profiles you use for bids, interviews, and jobs."
        actions={
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} />
            Add profile
          </button>
        }
      />
      <section className="panel">
        <div className="table-toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Search profiles…" />
          <select
            aria-label="Filter by profile status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All statuses</option>
            {[...new Set((data || []).map((p) => p.status))].sort().map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <ScopeFilters options={options} />
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={data?.length ? 'No matching profiles' : 'No profiles yet'}
            description="Add a profile to start linking your jobs and interviews."
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table profiles-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Origin DL</th>
                  <th>Hired</th>
                  <th>Bidder use</th>
                  <th>Interviews</th>
                  <th>Jobs</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link className="text-link" to={`/profiles/${p.id}`}>
                        {p.name}
                      </Link>
                    </td>
                    <td>
                      {p.ownerName}
                      <small className="profile-subtext">{p.adminName}</small>
                    </td>
                    <td>
                      <ProfileStatus status={p.status} />
                    </td>
                    <td>{p.originDl ? 'Yes' : 'No'}</td>
                    <td>{p.hired ? 'Yes' : 'No'}</td>
                    <td>
                      <BidderBadge usesBidder={p.usesBidder} />
                    </td>
                    <td>{p.interviewCount}</td>
                    <td>{p.jobCount}</td>
                    <td>
                      <button
                        className="icon-button"
                        aria-label={`Edit ${p.name} profile`}
                        onClick={() => setEditor(p)}
                      >
                        <Pencil size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editor && (
        <ProfileForm
          profile={editor === 'new' ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}
export function ProfileStatus({ status }: { status: string }) {
  return status.toLowerCase() === 'active' ? (
    <Badge value="ACTIVE" />
  ) : (
    <span className="pill-muted">{status}</span>
  );
}
export function ProfileDetailPage() {
  const { id } = useParams();
  const { data: p, loading, error, retry } = useData<Profile>(`/profiles/${id}`);
  const [editing, setEditing] = useState(false);
  if (loading && !p) return <Loading />;
  if (error) return <ErrorState message={error} retry={retry} />;
  if (!p) return null;
  return (
    <>
      <Link className="text-link profile-back" to="/profiles">
        <ArrowLeft size={16} />
        All profiles
      </Link>
      <PageHeader
        title={p.name}
        description={`Owned by ${p.ownerName} · ${p.adminName}`}
        actions={
          <button className="btn btn-primary" onClick={() => setEditing(true)}>
            <Pencil size={16} />
            Edit profile
          </button>
        }
      />
      <section className="panel profile-details">
        <dl>
          <div>
            <dt>Status</dt>
            <dd>
              <ProfileStatus status={p.status} />
            </dd>
          </div>
          <div>
            <dt>Hired</dt>
            <dd>{p.hired ? 'Yes' : 'No'}</dd>
          </div>
          <div>
            <dt>Uses bidder</dt>
            <dd>
              <BidderBadge usesBidder={p.usesBidder} />
            </dd>
          </div>
          <div>
            <dt>Origin DL</dt>
            <dd>{p.originDl ? 'Yes' : 'No'}</dd>
          </div>
          <div>
            <dt>Date of birth</dt>
            <dd>
              {p.dob
                ? formatDate(p.dob, { month: 'long', day: 'numeric', year: 'numeric' })
                : 'Not added'}
            </dd>
          </div>
          <div>
            <dt>Address</dt>
            <dd>{p.address || 'Not added'}</dd>
          </div>
          <div>
            <dt>Interviews</dt>
            <dd>
              <Link className="text-link" to={`/interviews?profileId=${p.id}&status=all`}>
                {p.interviewCount} interviews
              </Link>
              {' · '}
              <Link className="text-link" to={`/calendar?profileId=${p.id}`}>
                View calendar
              </Link>
            </dd>
          </div>
          <div>
            <dt>Jobs</dt>
            <dd>
              <Link className="text-link" to={`/jobs?profileId=${p.id}`}>
                {p.jobCount} jobs
              </Link>
            </dd>
          </div>
          <div className="span-2">
            <dt>Note</dt>
            <dd>{p.note || 'No notes yet.'}</dd>
          </div>
        </dl>
      </section>
      <ProfileAnalyticsPanel profileId={p.id} />
      {editing && <ProfileForm profile={p} onClose={() => setEditing(false)} />}
    </>
  );
}
