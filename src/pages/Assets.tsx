import { useState } from 'react';
import { Laptop, Link2, MapPin, Pencil, Plus, UserRound } from 'lucide-react';
import type {
  AssetBroker,
  AssetOptions,
  CompanyLaptop,
  LaptopAssignee,
  PersonalLaptop,
} from '../../shared/assets';
import { personalJobConnections } from '../../shared/assets';
import { laptopPaymentReminder } from '../../shared/asset-payments';
import { labels, type Role } from '../../shared/types';
import { dateInZone, formatDate } from '../../shared/time';
import { useCurrentTime, useData, useTimeZone } from '../hooks';
import {
  Avatar,
  Empty,
  ErrorState,
  Field,
  FormFooter,
  Loading,
  Modal,
  PageHeader,
  SearchBox,
  submitHandler,
} from '../components';
import { FormError, useSave } from '../forms';
import { AssetConnections } from '../AssetConnections';
import { AssetLaptopTile } from '../AssetLaptopTile';
import { AssetPaymentReminders } from '../AssetPaymentReminders';
import '../assets.css';

type Editor =
  | { kind: 'broker'; broker?: AssetBroker }
  | { kind: 'personal'; broker: AssetBroker; laptop?: PersonalLaptop }
  | { kind: 'company'; broker: AssetBroker; laptop?: CompanyLaptop };

function assignee(laptop: LaptopAssignee) {
  if (laptop.memberId) return `${laptop.memberName || 'Member unavailable'} · Member`;
  if (laptop.candidateId) return `${laptop.candidateName || 'Candidate unavailable'} · Candidate`;
  return 'Unassigned';
}

function AssetAssignee({
  laptop,
  jobs,
}: {
  laptop?: LaptopAssignee;
  jobs: Pick<CompanyLaptop, 'jobId' | 'jobOwnerName' | 'jobOwnerRole'>[];
}) {
  const kind = laptop?.memberId ? 'Member' : laptop?.candidateId ? 'Candidate' : null;
  const name =
    kind === 'Member'
      ? laptop!.memberName || 'Member unavailable'
      : laptop?.candidateName || 'Candidate unavailable';
  const photo = kind === 'Member' ? laptop?.memberAvatar : laptop?.candidatePhoto;
  const owners = [
    ...new Map(
      jobs
        .filter((job) => job.jobId)
        .map((job) => [jobOwnerLabel(job.jobOwnerName, job.jobOwnerRole), job]),
    ).values(),
  ];
  return (
    <div className="asset-assignee">
      <span className="asset-detail-label">
        <UserRound size={14} aria-hidden="true" />
        Used by
      </span>
      {kind ? (
        <span className="asset-identity">
          <Avatar name={name} photo={photo || undefined} size="small" />
          <span className="asset-identity-info asset-identity-name">
            <strong>{name}</strong>
            <span className={`asset-kind-badge asset-kind-${kind.toLowerCase()}`}>{kind}</span>
          </span>
        </span>
      ) : (
        <span className="asset-disconnected">Unassigned</span>
      )}
      {kind === 'Candidate' &&
        owners.map((owner) => (
          <JobOwner
            key={jobOwnerLabel(owner.jobOwnerName, owner.jobOwnerRole)}
            name={owner.jobOwnerName}
            role={owner.jobOwnerRole}
          />
        ))}
    </div>
  );
}

function jobOwnerLabel(name: string | null, role: Role | null) {
  return name
    ? `Owner: ${name}${role ? ` (${role === 'USER' ? 'Member' : labels[role]})` : ''}`
    : 'Owner unavailable';
}

function JobOwner({ name, role }: { name: string | null; role: Role | null }) {
  return <small className="asset-job-owner">{jobOwnerLabel(name, role)}</small>;
}

function AssetJob({
  company,
  role,
  photo,
}: {
  company: string;
  role: string | null;
  photo: string | null;
}) {
  return (
    <span className="asset-job">
      <span className="asset-identity">
        <span className="company-monogram">
          {photo ? <img src={photo} alt={company} /> : company[0]}
        </span>
        <span className="asset-identity-info">
          <span className="asset-identity-name">
            <strong>{company}</strong>
            <span className="asset-kind-badge asset-kind-job">Job</span>
          </span>
          {role && <small>{role}</small>}
        </span>
      </span>
    </span>
  );
}

function resolvedPersonalLaptop(broker: AssetBroker, laptop: PersonalLaptop) {
  let current = laptop;
  const seen = new Set<string>();
  while (current.personalLaptopId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = broker.personalLaptops.find((item) => item.id === current.personalLaptopId);
    if (!parent) break;
    current = parent;
  }
  return current;
}

function BrokerForm({ broker, onClose }: { broker?: AssetBroker; onClose: () => void }) {
  const op = useSave('assets/brokers', onClose, broker?.id);
  const [name, setName] = useState(broker?.name || '');
  const [location, setLocation] = useState(broker?.location || '');
  return (
    <Modal
      title={broker ? 'Edit broker' : 'Add broker'}
      subtitle="Group laptops by the broker who holds them."
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (!op.saving) await op.save({ name, location });
        })}
      >
        <div className="modal-body asset-form">
          <Field label="Broker name *">
            <input
              autoFocus
              required
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Broker name"
            />
          </Field>
          <Field label="Location">
            <input
              maxLength={500}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="City, country or address"
            />
          </Field>
          <FormError error={op.error} />
        </div>
        <FormFooter
          onClose={onClose}
          saving={op.saving}
          label={broker ? 'Save changes' : 'Add broker'}
          onDelete={broker ? () => void op.remove() : undefined}
        />
      </form>
    </Modal>
  );
}

function LaptopForm({
  editor,
  options,
  onClose,
}: {
  editor: Exclude<Editor, { kind: 'broker' }>;
  options: AssetOptions;
  onClose: () => void;
}) {
  const { broker, kind, laptop } = editor;
  const op = useSave(`assets/brokers/${broker.id}/${kind}-laptops`, onClose, laptop?.id);
  const company = editor.kind === 'company' ? editor.laptop : undefined;
  const [name, setName] = useState(laptop?.name || '');
  const [note, setNote] = useState(laptop?.note || '');
  const [assigneeType, setAssigneeType] = useState(
    laptop?.memberId ? 'member' : laptop?.candidateId ? 'candidate' : 'none',
  );
  const [assigneeId, setAssigneeId] = useState(laptop?.memberId || laptop?.candidateId || '');
  const [jobId, setJobId] = useState(laptop?.jobId || '');
  const [personalLaptopId, setPersonalLaptopId] = useState(
    laptop && 'personalLaptopId' in laptop ? laptop.personalLaptopId || '' : '',
  );
  const [setupDate, setSetupDate] = useState(company?.setupDate || '');
  const assignDirectly = !personalLaptopId;
  const personalChoices = broker.personalLaptops.filter((item) => item.id !== laptop?.id);
  const connectedPersonal = broker.personalLaptops.find((item) => item.id === personalLaptopId);
  const choices = assigneeType === 'member' ? options.members : options.candidates;
  const jobs = options.jobs;
  const selectedJob = jobs.find((job) => job.id === jobId);
  const label = `${kind} laptop`;
  return (
    <Modal
      title={`${laptop ? 'Edit' : 'Add'} ${label}`}
      subtitle={broker.location ? `${broker.name} · ${broker.location}` : broker.name}
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (op.saving) return;
          await op.save({
            name,
            note,
            memberId: assignDirectly && assigneeType === 'member' ? assigneeId : null,
            candidateId: assignDirectly && assigneeType === 'candidate' ? assigneeId : null,
            ...(kind === 'personal'
              ? {
                  jobId: jobId || null,
                  personalLaptopId: personalLaptopId || null,
                }
              : {
                  jobId: jobId || null,
                  personalLaptopId: personalLaptopId || null,
                  setupDate: setupDate || null,
                }),
          });
        })}
      >
        <div className="modal-body asset-form">
          <Field label="Laptop name / model *">
            <input
              autoFocus
              required
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Lenovo ThinkPad T14"
            />
          </Field>
          <Field
            label="Connected personal laptop"
            hint={
              personalLaptopId
                ? 'The user comes from the connected personal laptop.'
                : kind === 'company'
                  ? 'Leave unconnected to assign a member or candidate directly.'
                  : 'Leave unconnected to assign a member or candidate directly.'
            }
          >
            <select
              aria-label="Connected personal laptop"
              value={personalLaptopId}
              onChange={(e) => setPersonalLaptopId(e.target.value)}
            >
              <option value="">Not connected</option>
              {personalLaptopId &&
                !personalChoices.some((item) => item.id === personalLaptopId) && (
                  <option value={personalLaptopId} disabled>
                    Previous connection unavailable
                  </option>
                )}
              {personalChoices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} Â· {assignee(resolvedPersonalLaptop(broker, item))}
                </option>
              ))}
            </select>
            {connectedPersonal && (
              <small>Used by: {assignee(resolvedPersonalLaptop(broker, connectedPersonal))}</small>
            )}
          </Field>
          {assignDirectly && (
            <>
              <Field label="Used by">
                <select
                  aria-label="Used by"
                  value={assigneeType}
                  onChange={(e) => {
                    setAssigneeType(e.target.value);
                    setAssigneeId('');
                  }}
                >
                  <option value="none">Unassigned</option>
                  <option value="member">Member</option>
                  <option value="candidate">Candidate</option>
                </select>
              </Field>
              {assigneeType !== 'none' && (
                <Field label={assigneeType === 'member' ? 'Member *' : 'Candidate *'}>
                  <select
                    aria-label={assigneeType === 'member' ? 'Member' : 'Candidate'}
                    required
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                  >
                    <option value="">Select a {assigneeType}</option>
                    {assigneeId && !choices.some((choice) => choice.id === assigneeId) && (
                      <option value={assigneeId} disabled>
                        Previous assignment unavailable — choose another
                      </option>
                    )}
                    {choices.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.name}
                        {'ownerName' in choice ? ` · ${choice.ownerName}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          )}
          <Field label={kind === 'personal' ? 'Job (using personal laptop)' : 'Job'}>
            <select aria-label="Job" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">{kind === 'personal' ? 'No direct job' : 'No job assigned'}</option>
              {jobId && !jobs.some((job) => job.id === jobId) && (
                <option value={jobId} disabled>
                  Previous job unavailable — choose another
                </option>
              )}
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.company} · {jobOwnerLabel(job.ownerName, job.ownerRole)} · {job.role}
                  {job.profileName ? ` · Profile: ${job.profileName}` : ''}
                  {job.status !== 'ACTIVE' ? ` · ${labels[job.status]}` : ''}
                </option>
              ))}
            </select>
            {selectedJob && <JobOwner name={selectedJob.ownerName} role={selectedJob.ownerRole} />}
          </Field>
          {kind === 'personal' && (
            <p className="muted">
              Choose a job when this laptop is used for work without a company laptop.
            </p>
          )}
          {kind === 'company' && (
            <>
              <Field
                label="Setup date"
                hint="Payment is due on this day each month, starting on the setup date. Shorter months use their last day."
              >
                <input
                  aria-label="Setup date"
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  value={setupDate}
                  onChange={(e) => setSetupDate(e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label="Notes">
            <textarea
              aria-label="Notes"
              rows={3}
              maxLength={5000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Add a note about this laptop"
            />
          </Field>
          <FormError error={op.error} />
        </div>
        <FormFooter
          onClose={onClose}
          saving={op.saving}
          label={laptop ? 'Save changes' : `Add ${label}`}
          onDelete={laptop ? () => void op.remove() : undefined}
        />
      </form>
    </Modal>
  );
}

export function AssetsPage() {
  const today = dateInZone(useCurrentTime(), useTimeZone());
  const { data: brokers, loading, error, retry } = useData<AssetBroker[]>('/assets');
  const {
    data: options,
    loading: optionsLoading,
    error: optionsError,
    retry: retryOptions,
  } = useData<AssetOptions>('/assets/options');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [search, setSearch] = useState('');
  const visible = (brokers || []).filter((broker) =>
    `${broker.name} ${broker.location} ${broker.personalLaptops.map((l) => `${l.name} ${assignee(l)} ${l.jobCompany || ''} ${l.jobRole || ''} ${l.jobOwnerName || ''}`).join(' ')} ${broker.companyLaptops.map((l) => `${l.name} ${assignee(l)} ${l.company} ${l.jobOwnerName || ''}`).join(' ')}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeader
        eyebrow="BROKERS, LAPTOPS & CONNECTIONS"
        title="Assets"
        description="See where each laptop is held, who uses it, and how it connects to a company job."
        actions={
          <button
            className="btn btn-primary"
            disabled={!options}
            onClick={() => setEditor({ kind: 'broker' })}
          >
            <Plus size={17} />
            Add broker
          </button>
        }
      />
      {brokers && !error && (
        <dl className="asset-total-grid" aria-label="Total laptops">
          <div className="stat-card">
            <dt>Personal laptops</dt>
            <dd>{brokers.reduce((total, broker) => total + broker.personalLaptops.length, 0)}</dd>
          </div>
          <div className="stat-card">
            <dt>Company laptops</dt>
            <dd>{brokers.reduce((total, broker) => total + broker.companyLaptops.length, 0)}</dd>
          </div>
        </dl>
      )}
      {brokers && !error && (
        <AssetPaymentReminders
          brokers={brokers}
          today={today}
          onOpen={(broker, laptop) => setEditor({ kind: 'company', broker, laptop })}
        />
      )}
      <div className="asset-toolbar">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search brokers, locations, laptops or people…"
        />
        <span className="muted">
          {visible.length} {visible.length === 1 ? 'broker' : 'brokers'}
        </span>
      </div>
      {loading || optionsLoading ? (
        <Loading />
      ) : error || optionsError ? (
        <ErrorState
          message={error || optionsError}
          retry={() => {
            retry();
            retryOptions();
          }}
        />
      ) : !visible.length ? (
        <Empty
          title={brokers?.length ? 'No matching brokers' : 'No brokers yet'}
          description={
            brokers?.length
              ? 'Try another search.'
              : 'Add a broker, then add their personal and company laptops.'
          }
        />
      ) : (
        <div className="asset-broker-grid">
          {visible.map((broker) => {
            const jobLinks = personalJobConnections(broker);
            return (
              <article className="panel asset-broker" key={broker.id} data-broker-id={broker.id}>
                <header className="asset-broker-heading">
                  <div>
                    <div className="asset-broker-title">
                      <h2>{broker.name}</h2>
                      <div className="asset-broker-counts">
                        <span>
                          Personal laptops: <strong>{broker.personalLaptops.length}</strong>
                        </span>
                        <span>
                          Company laptops: <strong>{broker.companyLaptops.length}</strong>
                        </span>
                      </div>
                    </div>
                    <p>
                      <MapPin size={14} aria-hidden="true" />
                      {broker.location || 'Location not added'}
                    </p>
                  </div>
                  <button
                    className="icon-button"
                    aria-label={`Edit broker ${broker.name}`}
                    onClick={() => setEditor({ kind: 'broker', broker })}
                  >
                    <Pencil size={16} />
                  </button>
                </header>
                <AssetConnections broker={broker}>
                  <section className="asset-column" aria-label={`${broker.name} personal laptops`}>
                    <div className="asset-column-heading">
                      <h3>
                        <Laptop size={16} />
                        Personal laptops <span>{broker.personalLaptops.length}</span>
                      </h3>
                      <button
                        className="icon-button"
                        aria-label={`Add personal laptop to ${broker.name}`}
                        onClick={() => setEditor({ kind: 'personal', broker })}
                      >
                        <Plus size={17} />
                      </button>
                    </div>
                    {!broker.personalLaptops.length && (
                      <p className="asset-empty">No personal laptops yet.</p>
                    )}
                    {broker.personalLaptops.map((laptop) => {
                      const connected = broker.companyLaptops.filter(
                        (company) => company.personalLaptopId === laptop.id,
                      );
                      const connectedPersonal = broker.personalLaptops.filter(
                        (personal) => personal.personalLaptopId === laptop.id,
                      );
                      const parentPersonal = laptop.personalLaptopId
                        ? broker.personalLaptops.find((personal) => personal.id === laptop.personalLaptopId)
                        : undefined;
                      const directJob = jobLinks.find((personal) => personal.id === laptop.id);
                      const jobConnections = [
                        ...connected,
                        ...connectedPersonal.filter((personal) => personal.jobId),
                      ];
                      return (
                        <AssetLaptopTile
                          className={`asset-laptop${connected.length || connectedPersonal.length || parentPersonal || directJob ? ' is-connected' : ''}`}
                          key={laptop.id}
                          data-personal-id={laptop.id}
                          name={laptop.name}
                          note={laptop.note}
                          editLabel={`Edit personal laptop ${laptop.name}`}
                          onEdit={() => setEditor({ kind: 'personal', broker, laptop })}
                        >
                          <div className="asset-laptop-details">
                            <AssetAssignee
                              laptop={parentPersonal ? resolvedPersonalLaptop(broker, parentPersonal) : laptop}
                              jobs={directJob ? [...jobConnections, directJob] : jobConnections}
                            />
                            <div className="asset-connections">
                              <span className="asset-detail-label">
                                <Link2 size={14} />
                                Connected to
                              </span>
                              {!connected.length &&
                                !connectedPersonal.length &&
                                !parentPersonal &&
                                !directJob && (
                                <span className="asset-disconnected">Not connected</span>
                              )}
                              {parentPersonal && (
                                <button
                                  className="asset-connection"
                                  onClick={() =>
                                    setEditor({ kind: 'personal', broker, laptop: parentPersonal })
                                  }
                                >
                                  {parentPersonal.name}
                                  <small>Personal laptop</small>
                                </button>
                              )}
                              {connectedPersonal.map((personal) => (
                                <button
                                  key={personal.id}
                                  className="asset-connection"
                                  onClick={() =>
                                    setEditor({ kind: 'personal', broker, laptop: personal })
                                  }
                                >
                                  {personal.name}
                                  <small>{personal.jobCompany || 'Personal laptop'}</small>
                                </button>
                              ))}
                              {connected.map((company) => (
                                <button
                                  key={company.id}
                                  className="asset-connection"
                                  onClick={() =>
                                    setEditor({ kind: 'company', broker, laptop: company })
                                  }
                                >
                                  {company.name}
                                  <small>{company.company}</small>
                                </button>
                              ))}
                              {directJob && (
                                <button
                                  className="asset-connection asset-direct-job"
                                  aria-label={`Edit job for ${laptop.name}`}
                                  onClick={() => setEditor({ kind: 'personal', broker, laptop })}
                                >
                                  <AssetJob
                                    company={directJob.jobCompany || 'Job unavailable'}
                                    role={directJob.jobRole}
                                    photo={directJob.jobPhoto}
                                  />
                                  <small>No company laptop</small>
                                </button>
                              )}
                            </div>
                          </div>
                        </AssetLaptopTile>
                      );
                    })}
                  </section>
                  <section className="asset-column" aria-label={`${broker.name} company laptops`}>
                    <div className="asset-column-heading">
                      <h3>
                        <Laptop size={16} />
                        Company laptops <span>{broker.companyLaptops.length}</span>
                      </h3>
                      <button
                        className="icon-button"
                        aria-label={`Add company laptop to ${broker.name}`}
                        onClick={() => setEditor({ kind: 'company', broker })}
                      >
                        <Plus size={17} />
                      </button>
                    </div>
                    {!broker.companyLaptops.length && (
                      <p className="asset-empty">No company laptops.</p>
                    )}
                    {broker.companyLaptops.map((laptop) => {
                      const personal = broker.personalLaptops.find(
                        (item) => item.id === laptop.personalLaptopId,
                      );
                      const payment = laptopPaymentReminder(
                        laptop.setupDate,
                        today,
                        laptop.confirmedPayDates,
                      );
                      return (
                        <AssetLaptopTile
                          className={`asset-laptop${personal ? ' is-connected' : ''}${payment ? ' is-payment-due' : ''}`}
                          key={laptop.id}
                          data-company-id={laptop.id}
                          name={laptop.name}
                          note={laptop.note}
                          editLabel={`Edit company laptop ${laptop.name}`}
                          onEdit={() => setEditor({ kind: 'company', broker, laptop })}
                        >
                          {payment && (
                            <p className="asset-laptop-payment">
                              Payment {payment.label.toLowerCase()}
                            </p>
                          )}
                          <p className="asset-company">
                            {laptop.jobId ? (
                              <AssetJob
                                company={laptop.company}
                                role={laptop.role}
                                photo={laptop.jobPhoto}
                              />
                            ) : (
                              <span className="asset-disconnected">No job assigned</span>
                            )}
                          </p>
                          {laptop.setupDate && (
                            <p className="asset-setup-date">
                              Setup:{' '}
                              <time dateTime={laptop.setupDate}>
                                {formatDate(laptop.setupDate, {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                })}
                              </time>
                            </p>
                          )}
                          <div className="asset-laptop-details">
                            <AssetAssignee
                              laptop={
                                personal ? resolvedPersonalLaptop(broker, personal) : laptop
                              }
                              jobs={[laptop]}
                            />
                            <div className="asset-connections">
                              <span className="asset-detail-label">
                                <Link2 size={14} />
                                Connected to
                              </span>
                              {!personal && (
                                <span className="asset-disconnected">Not connected</span>
                              )}
                              {personal && (
                                <button
                                  className="asset-connection"
                                  onClick={() =>
                                    setEditor({ kind: 'personal', broker, laptop: personal })
                                  }
                                >
                                  {personal.name}
                                </button>
                              )}
                            </div>
                          </div>
                        </AssetLaptopTile>
                      );
                    })}
                  </section>
                </AssetConnections>
              </article>
            );
          })}
        </div>
      )}
      {editor &&
        options &&
        (editor.kind === 'broker' ? (
          <BrokerForm broker={editor.broker} onClose={() => setEditor(null)} />
        ) : (
          <LaptopForm editor={editor} options={options} onClose={() => setEditor(null)} />
        ))}
    </>
  );
}
