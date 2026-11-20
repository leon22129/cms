import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ContactRound, Pencil, Plus } from 'lucide-react';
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
import { ProfileValueBadge } from '../ProfileValueBadge';
import { ProfileOwnerTree } from '../ProfileOwnerTree';
import { BidderBadge } from '../BidderStatus';
import '../profiles.css';

const currentProfileStatuses = new Set(['active', 'linkedin issue', 'phone issue']);

function ProfileTree({
  profiles,
  onEdit,
}: {
  profiles: Profile[];
  onEdit: (profile: Profile) => void;
}) {
  return (
    <ProfileOwnerTree
      profiles={profiles}
      ownerDetail={(owned) => `Team: ${owned[0].adminName}`}
      renderProfile={(profile) => (
        <div className="profile-tree-row">
          <div className="profile-tree-name">
            <ContactRound size={18} aria-hidden="true" />
            <div>
              <Link className="text-link" to={`/profiles/${profile.id}`}>
                {profile.name}
              </Link>
              <ProfileStatus status={profile.status} />
            </div>
          </div>
          <dl className="profile-tree-facts">
            <div>
              <dt>Origin DL</dt>
              <dd>
                <ProfileValueBadge value={profile.originDl} />
              </dd>
            </div>
            <div>
              <dt>Hired</dt>
              <dd>
                <ProfileValueBadge value={profile.hired} />
              </dd>
            </div>
            <div>
              <dt>Bidder use</dt>
              <dd>
                <BidderBadge usesBidder={profile.usesBidder} />
              </dd>
            </div>
            <div>
              <dt>Jobs</dt>
              <dd>
                <Link
                  className="text-link"
                  to={`/jobs?profileId=${profile.id}`}
                  aria-label={`${profile.jobCount} jobs for ${profile.name}`}
                >
                  <ProfileValueBadge value={profile.jobCount} />
                </Link>
              </dd>
            </div>
          </dl>
          <button
            className="icon-button profile-tree-edit"
            aria-label={`Edit ${profile.name} profile`}
            onClick={() => onEdit(profile)}
          >
            <Pencil size={16} />
          </button>
        </div>
      )}
    />
  );
}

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
  const [params, setParams] = useSearchParams();
  const { data: options } = useData<Options>('/options');
  const { data, loading, error, retry } = useData<Profile[]>(
    `/profiles${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editor, setEditor] = useState<Profile | 'new' | null>(null);
  const showOther = ['other', 'deprecated'].includes(params.get('tab') || '');
  const currentProfiles: Profile[] = [];
  const otherProfiles: Profile[] = [];
  for (const profile of data || []) {
    const list = currentProfileStatuses.has(profile.status.trim().toLowerCase())
      ? currentProfiles
      : otherProfiles;
    list.push(profile);
  }
  const tabProfiles = showOther ? otherProfiles : currentProfiles;
  const rows = tabProfiles.filter(
    (p) =>
      (showOther || !status || p.status === status) &&
      `${p.name} ${p.ownerName} ${p.address}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Profiles"
        description="Browse each user's profiles for bids, interviews, and jobs."
        actions={
          <button className="btn btn-primary" onClick={() => setEditor('new')}>
            <Plus size={17} />
            Add profile
          </button>
        }
      />
      <section className="panel">
        <div className="tabs-row">
          <div className="tabs" role="group" aria-label="Profile lists">
            {[
              { other: false, label: 'Current profiles', count: currentProfiles.length },
              { other: true, label: 'Other', count: otherProfiles.length },
            ].map((tab) => (
              <button
                key={tab.label}
                className={showOther === tab.other ? 'active' : ''}
                aria-pressed={showOther === tab.other}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  tab.other ? next.set('tab', 'other') : next.delete('tab');
                  setStatus('');
                  setParams(next);
                }}
              >
                {tab.label}
                <span>{tab.count}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="table-toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Search profiles…" />
          {!showOther && (
            <select
              aria-label="Filter by profile status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {[...new Set(currentProfiles.map((p) => p.status))].sort().map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
          <ScopeFilters options={options} />
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={
              tabProfiles.length
                ? 'No matching profiles'
                : showOther
                  ? 'No other profiles'
                  : data?.length
                    ? 'No current profiles'
                    : 'No profiles yet'
            }
            description={
              tabProfiles.length
                ? 'Try another search or filter.'
                : showOther
                  ? 'Profiles with Deprecated, Hired, or other statuses appear here.'
                  : data?.length
                    ? 'Profiles with Active, Linkedin issue, or Phone issue status appear here.'
                    : 'Add a profile to start linking your jobs and interviews.'
            }
          />
        ) : (
          <ProfileTree
            key={JSON.stringify([search, status, params.toString()])}
            profiles={rows}
            onEdit={setEditor}
          />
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
  const normalizedStatus = status.trim().toLowerCase();
  if (normalizedStatus === 'active') return <Badge value="ACTIVE" />;
  if (normalizedStatus === 'linkedin issue' || normalizedStatus === 'phone issue') {
    return (
      <span className={`badge profile-status-${normalizedStatus.replaceAll(' ', '-')}`}>
        <i aria-hidden="true" />
        {status}
      </span>
    );
  }
  return <span className="pill-muted">{status}</span>;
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
            <dd>
              <ProfileValueBadge value={p.hired} />
            </dd>
          </div>
          <div>
            <dt>Uses bidder</dt>
            <dd>
              <BidderBadge usesBidder={p.usesBidder} />
            </dd>
          </div>
          <div>
            <dt>Origin DL</dt>
            <dd>
              <ProfileValueBadge value={p.originDl} />
            </dd>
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
                View interviews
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
                <ProfileValueBadge value={p.jobCount} /> jobs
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
