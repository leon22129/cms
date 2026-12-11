import { useState, type ReactNode } from 'react';
import { InterviewStepPicker } from './InterviewStepPicker';
import { ProfilePicker } from './ProfilePicker';
import { Link } from 'react-router-dom';
import { Camera, CalendarClock, Info, Upload } from 'lucide-react';
import type { Candidate, Interview, Job, Options, User } from '../shared/types';
import { candidateStatuses } from '../shared/types';
import { formatBrokerAddress } from '../shared/assets';
import type { CalendarSlot } from '../shared/calendar-selection';
import { nextPayDate } from '../shared/pay';
import { adminTeamId } from '../shared/ownership';
import { api, ApiError, refreshData } from './api';
import type { AvailabilityWarning as AvailabilityWarningData } from '../shared/availability';
import { AvailabilityWarning } from './AvailabilityWarning';
import { AvailabilityEditor } from './AvailabilityEditor';
import { AvatarUpload } from './MemberAvatar';
import { CandidateCommunicationFields } from './CandidateCommunication';
import { readImage } from './images';
import { useAuth, useCurrentTime, useData, useToast, useTimeZone } from './hooks';
import { dateInZone, formatDate, formatInZone, possibleInstants, zonedInput } from '../shared/time';
import {
  Avatar,
  ErrorState,
  Field,
  FormFooter,
  Loading,
  Modal,
  SelectOptions,
  submitHandler,
} from './components';

export function useSave(resource: string, onClose: () => void, id?: string) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const save = async (data: unknown, handleError?: (error: unknown) => boolean) => {
    setSaving(true);
    setError('');
    try {
      await api(`/${resource}${id ? `/${id}` : ''}`, {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(data),
      });
      refreshData();
      toast(id ? 'Changes saved.' : 'Record created.');
      onClose();
    } catch (e) {
      if (!handleError?.(e)) setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Delete this record? This action cannot be undone.')) return;
    setSaving(true);
    setError('');
    try {
      await api(`/${resource}/${id}`, { method: 'DELETE' });
      refreshData();
      toast('Record deleted.');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, setError, save, remove };
}
export function FormError({ error }: { error: string }) {
  return error ? (
    <div className="form-error" role="alert">
      {error}
    </div>
  ) : null;
}
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="form-section">
      <h3>{title}</h3>
      <div className="form-grid">{children}</div>
    </section>
  );
}
export function OwnerField({
  options,
  value,
  onChange,
  adminId,
  label = 'Owner',
}: {
  options: Options;
  value: string;
  onChange: (id: string) => void;
  adminId?: string;
  label?: string;
}) {
  const { user } = useAuth();
  const users = [...options.admins, ...options.users].filter(
    (u) => (user!.role !== 'USER' || u.id === user!.id) && (!adminId || adminTeamId(u) === adminId),
  );
  return (
    <Field label={`${label} *`}>
      <select
        required
        aria-label={label}
        value={value}
        disabled={user!.role === 'USER'}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Select {label === 'Scheduler' ? 'a scheduler' : 'an owner'}</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
            {u.role === 'ADMIN'
              ? ' · Admin'
              : user!.role === 'SUPER_ADMIN'
                ? ` · ${u.adminName}`
                : ''}
          </option>
        ))}
      </select>
      {!users.length && (
        <small>
          {user!.role === 'USER' ? (
            'Contact your admin if your owner account is unavailable.'
          ) : (
            <>
              Add an admin or user in the <Link to="/users">Members page</Link> first.
            </>
          )}
        </small>
      )}
    </Field>
  );
}
export function CandidateForm({
  candidate,
  onClose,
}: {
  candidate?: Candidate;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { data: options, loading, error: loadError } = useData<Options>('/options');
  const op = useSave('candidates', onClose, candidate?.id);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [form, setForm] = useState({
    name: candidate?.name || '',
    location: candidate?.location || '',
    whatsappNumber: candidate?.whatsappNumber || '',
    whatsappNumber2: candidate?.whatsappNumber2 || '',
    telegramId: candidate?.telegramId || '',
    position: candidate?.position || '',
    stacks: candidate?.stacks.join(', ') || '',
    ownerId: candidate?.ownerId || (user!.role !== 'SUPER_ADMIN' ? user!.id : ''),
    status: candidate?.status || 'TESTING',
    jobStatus: candidate?.jobStatus || 'IN_INTERVIEW',
    workingHours: candidate?.workingHours || '',
    photo: candidate?.photo || '',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const readPhoto = async (file?: File) => {
    if (!file) return;
    op.setError('');
    setPhotoProcessing(true);
    try {
      set('photo', await readImage(file));
    } catch {
      op.setError('Could not read this image. Please try another file.');
    } finally {
      setPhotoProcessing(false);
    }
  };
  return (
    <Modal
      title={candidate ? 'Edit candidate' : 'A new connection'}
      subtitle={
        candidate
          ? 'Keep their profile and progress up to date.'
          : 'Add someone great to your talent network.'
      }
      onClose={onClose}
      wide
    >
      {loading ? (
        <Loading />
      ) : loadError ? (
        <ErrorState message={loadError} />
      ) : (
        <form
          onSubmit={submitHandler(async () => {
            if (photoProcessing || op.saving) return;
            await op.save({
              ...form,
              stacks: [
                ...new Set(
                  form.stacks
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                ),
              ],
            });
          })}
        >
          <div className="modal-body">
            <div className="photo-upload">
              <Avatar name={form.name || 'New Candidate'} photo={form.photo} size="large" />
              <div>
                <label className="btn btn-secondary btn-small">
                  <Upload size={14} />
                  {photoProcessing ? 'Preparing…' : 'Upload photo'}
                  <input
                    type="file"
                    aria-label="Upload photo"
                    className="visually-hidden"
                    disabled={op.saving || photoProcessing}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      void readPhoto(file);
                    }}
                  />
                </label>
                <small>Choose an image to preview.</small>
              </div>
              {form.photo && (
                <button
                  type="button"
                  className="text-button"
                  disabled={op.saving || photoProcessing}
                  onClick={() => set('photo', '')}
                >
                  Remove
                </button>
              )}
              <Camera className="photo-decor" size={23} />
            </div>
            <FormSection title="The essentials">
              <Field label="Full name *">
                <input
                  autoFocus
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="e.g. Jordan Lee"
                />
              </Field>
              <Field label="Position *">
                <input
                  required
                  maxLength={160}
                  value={form.position}
                  onChange={(e) => set('position', e.target.value)}
                  placeholder="e.g. Senior frontend engineer"
                />
              </Field>
              <Field label="Location">
                <input
                  maxLength={200}
                  value={form.location}
                  onChange={(e) => set('location', e.target.value)}
                  placeholder="City, country"
                />
              </Field>
              <OwnerField
                options={options!}
                value={form.ownerId}
                onChange={(v) => set('ownerId', v)}
                adminId={candidate?.adminId}
              />
              <Field label="Tech stacks" hint="Separate skills with commas." className="span-2">
                <input
                  value={form.stacks}
                  onChange={(e) => set('stacks', e.target.value)}
                  placeholder="React, TypeScript, Node.js"
                />
              </Field>
            </FormSection>
            <FormSection title="Contact & availability">
              <CandidateCommunicationFields value={form} onChange={set} disabled={op.saving} />
              <AvailabilityEditor
                value={form.workingHours}
                onChange={(value) => set('workingHours', value)}
              />
            </FormSection>
            <FormSection title="Progress">
              <Field label="Verification status">
                <select value={form.status} onChange={(e) => set('status', e.target.value)}>
                  <SelectOptions values={candidateStatuses} />
                </select>
              </Field>
              <Field label="Job status">
                <select value={form.jobStatus} onChange={(e) => set('jobStatus', e.target.value)}>
                  <SelectOptions values={['IN_INTERVIEW', 'HIRED']} />
                </select>
              </Field>
            </FormSection>
            <FormError error={op.error} />
          </div>
          <FormFooter
            onClose={onClose}
            saving={op.saving || photoProcessing}
            label={candidate ? 'Save changes' : 'Add candidate'}
            onDelete={candidate ? () => void op.remove() : undefined}
          />
        </form>
      )}
    </Modal>
  );
}
export function InterviewForm({
  interview,
  date,
  slot,
  defaultOwnerId,
  defaultProfileId,
  onClose,
}: {
  interview?: Interview;
  date?: string;
  slot?: CalendarSlot;
  defaultOwnerId?: string;
  defaultProfileId?: string;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { data: options, loading, error } = useData<Options>('/options');
  const op = useSave('interviews', onClose, interview?.id);
  const [availabilityWarning, setAvailabilityWarning] = useState<{
    payload: Record<string, unknown>;
    warning: AvailabilityWarningData;
  } | null>(null);
  const saveInterview = (payload: Record<string, unknown>) =>
    op.save(payload, (error) => {
      if (
        error instanceof ApiError &&
        error.body.code === 'AVAILABILITY_WARNING' &&
        error.body.warning
      ) {
        setAvailabilityWarning({ payload, warning: error.body.warning as AvailabilityWarningData });
        return true;
      }
      return false;
    });
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const [timeError, setTimeError] = useState('');
  const [occurrence, setOccurrence] = useState(
    interview ? new Date(interview.startsAt).toISOString() : '',
  );
  const [form, setForm] = useState({
    name: interview?.name || '',
    profileId: interview ? interview.profileId || '' : defaultProfileId || '',
    company: interview?.company || '',
    role: interview?.role || '',
    handler: interview?.handler || 'CANDIDATE',
    candidateId: interview?.candidateId || '',
    ownerId:
      interview?.ownerId ||
      (user!.role === 'USER'
        ? user!.id
        : defaultOwnerId || (user!.role === 'ADMIN' ? user!.id : '')),
    step: interview?.step || '',
    datetime: interview
      ? zonedInput(interview.startsAt, timeZone)
      : slot?.datetime || `${date || dateInZone(now, timeZone)}T10:00`,
    scheduledDate: interview?.scheduledDate || dateInZone(now, timeZone),
    durationMinutes: interview?.durationMinutes || slot?.durationMinutes || 60,
    meetingUrl: interview?.meetingUrl || '',
    note: interview?.note || '',
    status: interview?.status || 'SCHEDULED',
  });
  const set = (key: keyof typeof form, value: string | number) =>
    setForm((f) => ({ ...f, [key]: value }));
  const instants = possibleInstants(form.datetime, timeZone);
  const startsAt = instants.includes(occurrence) ? occurrence : instants[0];
  const selectedStep = form.step || options?.interviewSteps[0] || '';
  const owners = [...(options?.admins || []), ...(options?.users || [])];
  const owner = owners.find((u) => u.id === form.ownerId);
  const available =
    options?.candidates.filter((c) => c.active && owner && c.adminId === adminTeamId(owner)) || [];
  const retainedInactiveCandidate = options?.candidates.find(
    (c) =>
      !c.active &&
      c.id === interview?.candidateId &&
      c.id === form.candidateId &&
      c.adminId === adminTeamId(owner),
  );
  const selectedCandidateId =
    retainedInactiveCandidate || available.some((c) => c.id === form.candidateId)
      ? form.candidateId
      : '';
  const changeOwner = (id: string) => {
    const next = owners.find((u) => u.id === id);
    setForm((f) => ({
      ...f,
      ownerId: id,
      profileId: '',
      candidateId:
        available.find((c) => c.id === f.candidateId)?.adminId === adminTeamId(next)
          ? f.candidateId
          : '',
    }));
  };
  return (
    <>
      <Modal
        title={interview ? 'Edit interview' : 'Make the next connection'}
        subtitle={
          interview
            ? 'Review the interview and update its progress.'
            : 'Bring the right people together at the right time.'
        }
        onClose={onClose}
        wide
      >
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} />
        ) : (
          <form
            onSubmit={submitHandler(async () => {
              if (!startsAt) {
                setTimeError(
                  'This local time does not exist because the clocks change. Choose another time.',
                );
                return;
              }
              setTimeError('');
              return saveInterview({
                name: form.name,
                company: form.company,
                role: form.role,
                handler: form.handler,
                candidateId: form.handler === 'CANDIDATE' ? selectedCandidateId : null,
                ownerId: form.ownerId,
                profileId: form.profileId || null,
                step: selectedStep,
                startsAt,
                scheduledDate: form.scheduledDate,
                durationMinutes: Number(form.durationMinutes),
                meetingUrl: form.meetingUrl,
                note: form.note,
                status: form.status,
              });
            })}
          >
            <div className="modal-body">
              <FormSection title="Interview details">
                <Field label="Interview name *" className="span-2">
                  <input
                    autoFocus
                    required
                    maxLength={180}
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                    placeholder="e.g. Acme · Frontend technical interview"
                  />
                </Field>
                <Field label="Company name *">
                  <input
                    required
                    maxLength={160}
                    value={form.company}
                    onChange={(e) => set('company', e.target.value)}
                    placeholder="e.g. Acme"
                  />
                </Field>
                <Field label="Role *">
                  <input
                    required
                    maxLength={160}
                    value={form.role}
                    onChange={(e) => set('role', e.target.value)}
                    placeholder="e.g. Frontend engineer"
                  />
                </Field>
                <OwnerField
                  options={options!}
                  value={form.ownerId}
                  onChange={changeOwner}
                  label="Scheduler"
                />
                <ProfilePicker
                  options={options!}
                  ownerId={form.ownerId}
                  value={form.profileId}
                  onChange={(value) => set('profileId', value)}
                />
                <Field label="Interview handler *" hint="Who will attend the interview?">
                  <select
                    aria-label="Interview handler"
                    value={form.handler}
                    onChange={(e) => {
                      setForm((f) => ({
                        ...f,
                        handler: e.target.value as Interview['handler'],
                        candidateId: '',
                      }));
                    }}
                  >
                    <option value="CANDIDATE">Candidate</option>
                    <option value="MEMBER">
                      {owner?.id === user!.id
                        ? 'Myself'
                        : owner
                          ? `Scheduler (${owner.name})`
                          : 'Scheduler'}
                    </option>
                  </select>
                </Field>
                {form.handler === 'CANDIDATE' && (
                  <Field
                    label="Candidate *"
                    hint={
                      !form.ownerId
                        ? 'Choose a scheduler first.'
                        : retainedInactiveCandidate
                          ? 'This candidate is inactive. Choose an active candidate to reschedule, or keep the current candidate to update this interview’s notes or status.'
                          : available.length
                            ? 'Active candidates from the scheduler’s admin team only.'
                            : 'No active candidates are available for this scheduler.'
                    }
                  >
                    <select
                      required
                      aria-label="Candidate"
                      value={selectedCandidateId}
                      onChange={(e) => set('candidateId', e.target.value)}
                      disabled={!form.ownerId}
                    >
                      <option value="">Select a candidate</option>
                      {retainedInactiveCandidate && (
                        <option value={retainedInactiveCandidate.id} disabled>
                          {retainedInactiveCandidate.name} · Inactive (existing interview)
                        </option>
                      )}
                      {available.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.ownerName} · {c.position}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <InterviewStepPicker
                  steps={options!.interviewSteps}
                  value={selectedStep}
                  onChange={(step) => set('step', step)}
                />
                <Field label="Status">
                  <select
                    aria-label="Status"
                    value={form.status}
                    onChange={(e) => set('status', e.target.value)}
                  >
                    <SelectOptions values={['SCHEDULED', 'COMPLETED', 'CANCELLED', 'FAILED']} />
                  </select>
                </Field>
              </FormSection>
              <FormSection title="When & where">
                {form.handler === 'CANDIDATE' && selectedCandidateId && (
                  <div className="candidate-availability-note span-2">
                    <strong>Candidate availability</strong>
                    <p>
                      {options?.candidates.find((candidate) => candidate.id === selectedCandidateId)
                        ?.workingHours ||
                        'No working hours recorded. You will be asked to confirm before scheduling.'}
                    </p>
                  </div>
                )}
                <Field label="Scheduled date *">
                  <input
                    required
                    type="date"
                    value={form.scheduledDate}
                    onChange={(e) => set('scheduledDate', e.target.value)}
                  />
                </Field>
                <Field label="Date & time *" hint={timeZone}>
                  <input
                    required
                    type="datetime-local"
                    value={form.datetime}
                    onChange={(e) => {
                      set('datetime', e.target.value);
                      setTimeError('');
                    }}
                  />
                </Field>
                {instants.length > 1 && (
                  <Field
                    label="Clock change"
                    hint="This time occurs twice. Choose which occurrence to schedule."
                  >
                    <select value={startsAt} onChange={(e) => setOccurrence(e.target.value)}>
                      {instants.map((instant, index) => (
                        <option key={instant} value={instant}>
                          {index === 0 ? 'First' : 'Second'} occurrence (
                          {formatInZone(instant, timeZone, {
                            hour: 'numeric',
                            minute: '2-digit',
                            timeZoneName: 'short',
                          })}
                          )
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Duration">
                  <select
                    value={form.durationMinutes}
                    onChange={(e) => set('durationMinutes', Number(e.target.value))}
                  >
                    {[...new Set([15, 30, 45, 60, 90, 120, 180, 240, 480, form.durationMinutes])]
                      .sort((a, b) => a - b)
                      .map((v) => (
                        <option key={v} value={v}>
                          {v} minutes
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Meeting URL" className="span-2">
                  <input
                    type="url"
                    maxLength={2000}
                    value={form.meetingUrl}
                    onChange={(e) => set('meetingUrl', e.target.value)}
                    placeholder="https://meet.google.com/…"
                  />
                </Field>
                <Field label="Notes" className="span-2">
                  <textarea
                    maxLength={5000}
                    rows={3}
                    value={form.note}
                    onChange={(e) => set('note', e.target.value)}
                    placeholder="Preparation, topics to cover, or anything helpful…"
                  />
                </Field>
              </FormSection>
              <FormError error={timeError || op.error} />
            </div>
            <FormFooter
              onClose={onClose}
              saving={op.saving}
              label={interview ? 'Save changes' : 'Schedule interview'}
              onDelete={interview ? () => void op.remove() : undefined}
            />
          </form>
        )}
      </Modal>
      {availabilityWarning && (
        <AvailabilityWarning
          warning={availabilityWarning.warning}
          timeZone={timeZone}
          onCancel={() => setAvailabilityWarning(null)}
          onContinue={() => {
            const payload = availabilityWarning.payload;
            setAvailabilityWarning(null);
            void op.save({ ...payload, confirmAvailability: true });
          }}
        />
      )}
    </>
  );
}
export function JobForm({ job, onClose }: { job?: Job; onClose: () => void }) {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const today = dateInZone(now, timeZone);
  const { data: options, loading, error } = useData<Options>('/options');
  const op = useSave('jobs', onClose, job?.id);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [form, setForm] = useState({
    company: job?.company || '',
    companyDomain: job?.companyDomain || '',
    headquartersAddress: job?.headquartersAddress || '',
    photo: job?.photo || '',
    role: job?.role || '',
    profileId: job?.profileId || '',
    employmentType: job?.employmentType || '',
    candidateId: job?.candidateId || '',
    ownerId: job?.ownerId || (user!.role !== 'SUPER_ADMIN' ? user!.id : ''),
    status: job?.status || 'ACTIVE',
    backgroundCheck: job?.backgroundCheck || 'PENDING',
    laptopStatus: job?.laptopStatus || 'NOT_REQUESTED',
    laptopBrokerId: job?.laptopBrokerId || '',
    laptopAddress: job?.laptopAddress || '',
    bankName: job?.bankName || '',
    payFrequency: job?.payFrequency || 'SEMI_MONTHLY',
    payDay1: String(job?.payDay1 || 15),
    payDay2: String(job?.payDay2 || 31),
    payAnchor: job?.payAnchor || '',
    startDate: job?.startDate || today,
    note: job?.note || '',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const owner = [...(options?.admins || []), ...(options?.users || [])].find(
    (u) => u.id === form.ownerId,
  );
  const available =
    options?.candidates.filter((c) => owner && c.adminId === adminTeamId(owner)) || [];
  const brokers = (options?.brokers || []).map((broker) => ({
    ...broker,
    address: formatBrokerAddress(broker),
  }));
  const usesReferenceDate = form.payFrequency === 'WEEKLY' || form.payFrequency === 'BI_WEEKLY';
  const payload = {
    ...form,
    laptopBrokerId: form.laptopBrokerId || null,
    profileId: form.profileId || null,
    candidateId: form.candidateId || null,
    employmentType: form.employmentType || null,
    payDay1: usesReferenceDate ? null : Number(form.payDay1),
    payDay2: form.payFrequency === 'SEMI_MONTHLY' ? Number(form.payDay2) : null,
    payAnchor: usesReferenceDate ? form.payAnchor : null,
  };
  const nextPay = nextPayDate(payload, today);
  return (
    <Modal
      title={job ? 'Job details' : 'Add job'}
      subtitle="Assign a user to manage the job, equipment, and pay schedule."
      onClose={onClose}
      wide
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} />
      ) : (
        <form
          onSubmit={submitHandler(async () => {
            if (photoProcessing || op.saving) return;
            await op.save(payload);
          })}
        >
          <div className="modal-body">
            <AvatarUpload
              name={form.company || 'Job'}
              value={form.photo}
              onChange={(value) => set('photo', value)}
              disabled={op.saving}
              onBusyChange={setPhotoProcessing}
              uploadLabel="Upload job image"
              removeLabel="Remove image"
            />
            <FormSection title="Job information">
              <Field label="Company *">
                <input
                  autoFocus
                  required
                  maxLength={160}
                  value={form.company}
                  onChange={(e) => set('company', e.target.value)}
                  placeholder="Company name"
                />
              </Field>
              <Field label="Role *">
                <input
                  required
                  maxLength={160}
                  value={form.role}
                  onChange={(e) => set('role', e.target.value)}
                  placeholder="Job title"
                />
              </Field>
              <Field label="Company domain">
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={253}
                  value={form.companyDomain}
                  onChange={(e) => set('companyDomain', e.target.value)}
                  placeholder="company industry like Healthcare, Aerospace, Fintech, manufacturer, consulting, B2B"
                />
              </Field>
              <Field label="Headquarters address">
                <textarea
                  aria-label="Headquarters address"
                  rows={2}
                  maxLength={1000}
                  value={form.headquartersAddress}
                  onChange={(e) => set('headquartersAddress', e.target.value)}
                  placeholder="Street, city, state or region, postal code, country"
                />
              </Field>
              <ProfilePicker
                options={options!}
                ownerId={form.ownerId}
                value={form.profileId}
                onChange={(value) => set('profileId', value)}
              />
              <Field label="Employment type">
                <select
                  aria-label="Employment type"
                  value={form.employmentType}
                  onChange={(e) => set('employmentType', e.target.value)}
                >
                  <option value="">Not specified</option>
                  <SelectOptions values={['CONTRACT', 'EMPLOYEE']} />
                </select>
              </Field>
              <OwnerField
                options={options!}
                value={form.ownerId}
                onChange={(id) => {
                  set('ownerId', id);
                  set('profileId', '');
                  set('candidateId', '');
                }}
              />
              <Field
                label="Candidate (optional)"
                hint="Link a candidate only when relevant to this job."
              >
                <select
                  aria-label="Candidate"
                  disabled={!form.ownerId}
                  value={form.candidateId}
                  onChange={(e) => set('candidateId', e.target.value)}
                >
                  <option value="">No candidate</option>
                  {available.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.ownerName} · {c.position}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Start date *">
                <input
                  required
                  type="date"
                  value={form.startDate}
                  onChange={(e) => set('startDate', e.target.value)}
                />
              </Field>
              <Field label="Job status">
                <select value={form.status} onChange={(e) => set('status', e.target.value)}>
                  <SelectOptions values={['ACTIVE', 'ON_HOLD', 'ENDED']} />
                </select>
              </Field>
            </FormSection>
            <FormSection title="Onboarding & equipment">
              <Field label="Background check">
                <select
                  value={form.backgroundCheck}
                  onChange={(e) => set('backgroundCheck', e.target.value)}
                >
                  <SelectOptions values={['PENDING', 'IN_PROGRESS', 'CLEARED', 'FAILED']} />
                </select>
              </Field>
              <Field label="Laptop status">
                <select
                  value={form.laptopStatus}
                  onChange={(e) => set('laptopStatus', e.target.value)}
                >
                  <SelectOptions
                    values={[
                      'NOT_REQUESTED',
                      'REQUESTED',
                      'ORDERED',
                      'SHIPPED',
                      'DELIVERED',
                      'RETURNED',
                    ]}
                  />
                </select>
              </Field>
              <Field label="Current laptop address" className="span-2">
                <select
                  aria-label="Current laptop address"
                  value={form.laptopBrokerId || (form.laptopAddress ? 'legacy-address' : '')}
                  onChange={(e) => {
                    const broker = brokers.find((item) => item.id === e.target.value);
                    setForm((current) => ({
                      ...current,
                      laptopBrokerId: broker?.id || '',
                      laptopAddress: broker?.address || '',
                    }));
                  }}
                >
                  <option value="">Select a broker</option>
                  {form.laptopAddress &&
                    !brokers.some((broker) => broker.id === form.laptopBrokerId) && (
                      <option value={form.laptopBrokerId || 'legacy-address'}>
                        Current: {form.laptopAddress}
                      </option>
                    )}
                  {brokers.map((broker) => (
                    <option key={broker.id} value={broker.id}>
                      {broker.address}
                    </option>
                  ))}
                </select>
                {!brokers.length && <small>No brokers available.</small>}
              </Field>
            </FormSection>
            <FormSection title="Pay schedule">
              <Field label="Pay frequency">
                <select
                  value={form.payFrequency}
                  onChange={(e) => set('payFrequency', e.target.value)}
                >
                  <SelectOptions values={['WEEKLY', 'BI_WEEKLY', 'SEMI_MONTHLY', 'MONTHLY']} />
                </select>
              </Field>
              <Field label="Bank" hint="Enter a bank name; any name is accepted.">
                <input
                  type="text"
                  maxLength={160}
                  value={form.bankName}
                  onChange={(e) => set('bankName', e.target.value)}
                  placeholder="e.g. Citi Bank or Cross Bank"
                />
              </Field>
              {usesReferenceDate ? (
                <Field
                  label="First / reference pay date *"
                  hint={`Every ${form.payFrequency === 'WEEKLY' ? 7 : 14} days from this date.`}
                >
                  <input
                    required
                    type="date"
                    value={form.payAnchor}
                    onChange={(e) => set('payAnchor', e.target.value)}
                  />
                </Field>
              ) : (
                <Field
                  label={
                    form.payFrequency === 'SEMI_MONTHLY' ? 'First pay day *' : 'Pay day of month *'
                  }
                >
                  <input
                    required
                    type="number"
                    min={1}
                    max={31}
                    value={form.payDay1}
                    onChange={(e) => set('payDay1', e.target.value)}
                  />
                </Field>
              )}
              {form.payFrequency === 'SEMI_MONTHLY' && (
                <Field label="Second pay day *">
                  <input
                    required
                    type="number"
                    min={Number(form.payDay1) + 1}
                    max={31}
                    value={form.payDay2}
                    onChange={(e) => set('payDay2', e.target.value)}
                  />
                </Field>
              )}
              <div className="pay-preview span-2">
                <CalendarClock size={20} />
                <div>
                  <strong>
                    {nextPay
                      ? `Next pay date: ${formatDate(nextPay, { month: 'long', day: 'numeric', year: 'numeric' })}`
                      : 'Choose a pay schedule'}
                  </strong>
                  <small>
                    {usesReferenceDate
                      ? `A consistent ${form.payFrequency === 'WEEKLY' ? 7 : 14}-day cycle, including across months. Calendar dates do not adjust for bank holidays.`
                      : 'Day 31 means the last day in shorter months. Calendar dates do not adjust for bank holidays.'}
                  </small>
                </div>
              </div>
              <Field label="Notes" className="span-2">
                <textarea
                  rows={2}
                  maxLength={5000}
                  value={form.note}
                  onChange={(e) => set('note', e.target.value)}
                  placeholder="Job notes…"
                />
              </Field>
            </FormSection>
            <FormError error={op.error} />
          </div>
          <FormFooter
            onClose={onClose}
            saving={op.saving || photoProcessing}
            label={job ? 'Save changes' : 'Add job'}
            onDelete={job ? () => void op.remove() : undefined}
          />
        </form>
      )}
    </Modal>
  );
}
export function UserForm({
  member,
  financeMember,
  onClose,
}: {
  member?: User;
  financeMember?: User;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { data: options, loading, error } = useData<Options>('/options');
  const op = useSave('users', onClose, member?.id);
  const [avatarProcessing, setAvatarProcessing] = useState(false);
  const [isFinancial, setFinancial] = useState(member?.isFinancial === true);
  const [isAssetManager, setAssetManager] = useState(member?.isAssetManager === true);
  const [form, setForm] = useState({
    name: member?.name || '',
    avatar: member?.avatar || '',
    email: member?.email || '',
    password: '',
    role: member?.role || (user!.role === 'SUPER_ADMIN' ? 'ADMIN' : 'USER'),
    adminId: member?.adminId || (user!.role === 'ADMIN' ? user!.id : ''),
    replacementOwnerId: '',
  });
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const promoting = member?.role === 'USER' && form.role === 'ADMIN';
  const demoting = member?.role === 'ADMIN' && form.role === 'USER';
  const roleChanged = !!member && member.role !== form.role;
  const ownedRecords =
    (member?.candidateCount || 0) +
    (member?.interviewCount || 0) +
    (member?.jobCount || 0) +
    (member?.profileCount || 0);
  const countLabel = (count: number, label: string) => `${count} ${label}${count === 1 ? '' : 's'}`;
  const ownedSummary = `${countLabel(member?.candidateCount || 0, 'candidate')}, ${countLabel(member?.interviewCount || 0, 'interview')}, ${countLabel(member?.jobCount || 0, 'job')}, and ${countLabel(member?.profileCount || 0, 'profile')}`;
  const replacementOwners = (options?.users || []).filter(
    (owner) => owner.id !== member?.id && owner.adminId === member?.adminId,
  );
  const changeRole = (role: User['role']) =>
    setForm((current) => ({
      ...current,
      role,
      adminId: member ? (member.role === 'USER' ? member.adminId || '' : '') : current.adminId,
      replacementOwnerId: '',
    }));
  return (
    <Modal
      title={member ? 'Edit team member' : 'Grow your team'}
      subtitle={
        member
          ? user!.role === 'SUPER_ADMIN'
            ? 'Update account details, role, or password.'
            : 'Update account details or set a new password.'
          : 'Accounts you create are active immediately.'
      }
      onClose={onClose}
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} />
      ) : (
        <form
          onSubmit={submitHandler(async () => {
            if (avatarProcessing) return;
            if (
              member &&
              (isFinancial !== !!member.isFinancial || isAssetManager !== !!member.isAssetManager) &&
              typeof member.isAssetManager !== 'boolean'
            ) {
              op.setError('The server needs to be restarted before manager access can be changed.');
              return;
            }
            await op.save({
              ...form,
              adminId: form.role === 'USER' ? form.adminId : null,
              expectedRole: member?.role,
              replacementOwnerId: promoting ? form.replacementOwnerId || undefined : undefined,
              ...(member && user!.role === 'SUPER_ADMIN' && isFinancial !== !!member.isFinancial
                ? { isFinancial, expectedFinanceMemberId: financeMember?.id || null }
                : {}),
              ...(member &&
              user!.role === 'SUPER_ADMIN' &&
              isAssetManager !== !!member.isAssetManager
                ? { isAssetManager, expectedAssetManager: !!member.isAssetManager }
                : {}),
            });
          })}
        >
          <div className="modal-body">
            <AvatarUpload
              name={form.name}
              value={form.avatar}
              onChange={(value) => set('avatar', value)}
              disabled={op.saving}
              onBusyChange={setAvatarProcessing}
            />
            <div className="form-grid">
              <Field label="Full name *" className="span-2">
                <input
                  autoFocus
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="Full name"
                />
              </Field>
              <Field label="Email address *" className="span-2">
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={form.email}
                  onChange={(e) => set('email', e.target.value)}
                  autoComplete="off"
                  placeholder="name@company.com"
                />
              </Field>
              <Field
                label={member ? 'New password' : 'Password *'}
                hint={
                  member
                    ? 'Leave empty to keep the current password. At least 8 characters.'
                    : 'At least 8 characters. Share it securely with the team member.'
                }
                className="span-2"
              >
                <input
                  type="password"
                  required={!member}
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => set('password', e.target.value)}
                />
              </Field>
              <Field label="Role">
                <select
                  aria-label="Role"
                  disabled={user!.role !== 'SUPER_ADMIN'}
                  value={form.role}
                  onChange={(e) => changeRole(e.target.value as User['role'])}
                >
                  <SelectOptions
                    values={
                      user!.role === 'ADMIN'
                        ? ['USER']
                        : member
                          ? ['USER', 'ADMIN']
                          : ['USER', 'ADMIN', 'SUPER_ADMIN']
                    }
                  />
                </select>
              </Field>
              {form.role === 'USER' && (
                <Field
                  label="Admin *"
                  hint={
                    demoting
                      ? 'This account and all its existing team members will be assigned to this admin.'
                      : undefined
                  }
                >
                  <select
                    required
                    aria-label="Admin"
                    disabled={user!.role === 'ADMIN' || (!!member && !demoting)}
                    value={form.adminId}
                    onChange={(e) => set('adminId', e.target.value)}
                  >
                    <option value="">Select an admin</option>
                    {options!.admins
                      .filter((a) => a.id !== member?.id)
                      .map((a) => (
                        <option value={a.id} key={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
              {promoting && (
                <Field
                  label={`Replacement owner${ownedRecords ? ' *' : ''}`}
                  className="span-2"
                  hint={`Choose a user in ${member?.adminName || 'the current admin team'} to receive any existing candidates, interviews, and jobs.`}
                >
                  <select
                    aria-label="Replacement owner"
                    required={ownedRecords > 0}
                    value={form.replacementOwnerId}
                    onChange={(event) => set('replacementOwnerId', event.target.value)}
                  >
                    <option value="">
                      {ownedRecords ? 'Select a replacement owner' : 'No records to transfer'}
                    </option>
                    {replacementOwners.map((owner) => (
                      <option key={owner.id} value={owner.id}>
                        {owner.name}
                      </option>
                    ))}
                  </select>
                  {ownedRecords > 0 && !replacementOwners.length && (
                    <small>
                      Create another user in this admin team before promoting this account.
                    </small>
                  )}
                </Field>
              )}
            </div>
            {member && user!.role === 'SUPER_ADMIN' && (
              <fieldset className="manager-permissions">
                <legend>Manager access</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={isFinancial}
                    onChange={(event) => setFinancial(event.target.checked)}
                  />
                  Finance manager
                </label>
                <small>
                  {financeMember && financeMember.id !== member.id && isFinancial
                    ? `Saving will replace ${financeMember.name} as finance manager.`
                    : 'One finance manager can review and decide payment requests.'}
                </small>
                <label>
                  <input
                    type="checkbox"
                    checked={isAssetManager}
                    onChange={(event) => setAssetManager(event.target.checked)}
                  />
                  Asset manager
                </label>
                <small>
                  Asset managers can view and edit assets. Multiple members can be assigned.
                </small>
              </fieldset>
            )}
            {roleChanged && (
              <div className="info-note" role="status">
                <Info size={17} />
                <p>
                  {promoting
                    ? `${ownedSummary} will transfer to the selected owner. ${member!.name} will become an admin with a new team.`
                    : `${countLabel(member!.teamMemberCount || 0, 'team member')} will move to the selected admin, keeping their candidates, interviews, and jobs. ${member!.name} will become a user under that admin.`}{' '}
                  Affected accounts will need to sign in again. Account approval status stays the
                  same.
                </p>
              </div>
            )}
            <div className="info-note">
              <Info size={17} />
              <p>
                {form.role === 'SUPER_ADMIN'
                  ? 'Super admins have full access to every admin, user, candidate, interview, and job. They can create other super admins and approve admin and user registrations.'
                  : form.role === 'ADMIN'
                    ? 'Admins can own candidates and jobs, schedule interviews, and manage their users and team records. Every super admin can manage this admin account.'
                    : 'Users can view all candidates in their admin team, manage their own records, and schedule interviews with any candidate in the team.'}
              </p>
            </div>
            <FormError error={op.error} />
          </div>
          <FormFooter
            onClose={onClose}
            saving={op.saving || avatarProcessing}
            label={member ? 'Save changes' : 'Create account'}
            onDelete={member ? () => void op.remove() : undefined}
          />
        </form>
      )}
    </Modal>
  );
}
