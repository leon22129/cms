import { useState } from 'react';
import { Laptop, Link2, MapPin, Pencil, Plus, UserRound } from 'lucide-react';
import type { AssetBroker, AssetOptions, CompanyLaptop, PersonalLaptop } from '../../shared/assets';
import { personalJobConnections } from '../../shared/assets';
import { labels, type Role } from '../../shared/types';
import { useAuth, useData } from '../hooks';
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
import '../assets.css';

type Editor =
  | { kind: 'broker'; broker?: AssetBroker }
  | { kind: 'personal'; broker: AssetBroker; laptop?: PersonalLaptop }
  | { kind: 'company'; broker: AssetBroker; laptop?: CompanyLaptop };

function assignee(laptop: PersonalLaptop) {
  if (laptop.memberId) return `${laptop.memberName || 'Member unavailable'} · Member`;
  if (laptop.candidateId) return `${laptop.candidateName || 'Candidate unavailable'} · Candidate`;
  return 'Unassigned';
}

function AssetAssignee({
  laptop,
  jobs,
}: {
  laptop?: PersonalLaptop;
  jobs: Pick<CompanyLaptop, 'jobOwnerName' | 'jobOwnerRole'>[];
}) {
  const kind = laptop?.memberId ? 'Member' : laptop?.candidateId ? 'Candidate' : null;
  const name =
    kind === 'Member'
      ? laptop!.memberName || 'Member unavailable'
      : laptop?.candidateName || 'Candidate unavailable';
  const photo = kind === 'Member' ? laptop?.memberAvatar : laptop?.candidatePhoto;
  const owners = [
    ...new Map(
      jobs.map((job) => [jobOwnerLabel(job.jobOwnerName, job.jobOwnerRole), job]),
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

function BrokerForm({
  broker,
  options,
  onClose,
}: {
  broker?: AssetBroker;
  options: AssetOptions;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const op = useSave('assets/brokers', onClose, broker?.id);
  const [name, setName] = useState(broker?.name || '');
  const [location, setLocation] = useState(broker?.location || '');
  const [adminId, setAdminId] = useState(
    broker?.adminId ||
      (user!.role === 'ADMIN' ? user!.id : options.admins.length === 1 ? options.admins[0].id : ''),
  );
  return (
    <Modal
      title={broker ? 'Edit broker' : 'Add broker'}
      subtitle="Group laptops by the broker who holds them."
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (!op.saving) await op.save({ name, location, ...(!broker ? { adminId } : {}) });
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
          {!broker && user!.role === 'SUPER_ADMIN' && (
            <Field label="Team *">
              <select
                aria-label="Team"
                required
                value={adminId}
                onChange={(e) => setAdminId(e.target.value)}
              >
                <option value="">Select a team</option>
                {options.admins.map((admin) => (
                  <option key={admin.id} value={admin.id}>
                    {admin.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {broker && <p className="muted">Team: {broker.adminName}</p>}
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
  const personal = editor.kind === 'personal' ? editor.laptop : undefined;
  const company = editor.kind === 'company' ? editor.laptop : undefined;
  const [name, setName] = useState(laptop?.name || '');
  const [assigneeType, setAssigneeType] = useState(
    personal?.memberId ? 'member' : personal?.candidateId ? 'candidate' : 'none',
  );
  const [assigneeId, setAssigneeId] = useState(personal?.memberId || personal?.candidateId || '');
  const [jobId, setJobId] = useState(laptop?.jobId || '');
  const [personalLaptopId, setPersonalLaptopId] = useState(company?.personalLaptopId || '');
  const choices = (assigneeType === 'member' ? options.members : options.candidates).filter(
    (choice) => choice.adminId === broker.adminId,
  );
  const jobs = options.jobs.filter((job) => job.adminId === broker.adminId);
  const selectedJob = jobs.find((job) => job.id === jobId);
  const label = `${kind} laptop`;
  return (
    <Modal
      title={`${laptop ? 'Edit' : 'Add'} ${label}`}
      subtitle={`${broker.name} · ${broker.location || broker.adminName}`}
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (op.saving) return;
          await op.save({
            name,
            ...(kind === 'personal'
              ? {
                  memberId: assigneeType === 'member' ? assigneeId : null,
                  candidateId: assigneeType === 'candidate' ? assigneeId : null,
                  jobId: jobId || null,
                }
              : { jobId, personalLaptopId: personalLaptopId || null }),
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
          {kind === 'personal' && (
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
          <Field label={kind === 'personal' ? 'Job (using personal laptop)' : 'Job *'}>
            <select
              aria-label="Job"
              required={kind === 'company'}
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
            >
              <option value="">{kind === 'personal' ? 'No direct job' : 'Select a job'}</option>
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
              <Field label="Connected personal laptop">
                <select
                  aria-label="Connected personal laptop"
                  value={personalLaptopId}
                  onChange={(e) => setPersonalLaptopId(e.target.value)}
                >
                  <option value="">Not connected</option>
                  {broker.personalLaptops.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {assignee(item)}
                    </option>
                  ))}
                </select>
              </Field>
              {!broker.personalLaptops.length && (
                <p className="muted">Add a personal laptop to this broker to connect it.</p>
              )}
            </>
          )}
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
  const { user } = useAuth();
  const { data: brokers, loading, error, retry } = useData<AssetBroker[]>('/assets');
  const {
    data: options,
    loading: optionsLoading,
    error: optionsError,
    retry: retryOptions,
  } = useData<AssetOptions>('/assets/options');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [search, setSearch] = useState('');
  const [adminId, setAdminId] = useState('');
  const visible = (brokers || []).filter(
    (broker) =>
      (!adminId || broker.adminId === adminId) &&
      `${broker.name} ${broker.location} ${broker.adminName} ${broker.personalLaptops.map((l) => `${l.name} ${assignee(l)} ${l.jobCompany || ''} ${l.jobRole || ''} ${l.jobOwnerName || ''}`).join(' ')} ${broker.companyLaptops.map((l) => `${l.name} ${l.company} ${l.jobOwnerName || ''}`).join(' ')}`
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
      <div className="asset-toolbar">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search brokers, locations, laptops or people…"
        />
        {user!.role === 'SUPER_ADMIN' && options && (
          <select
            aria-label="Filter assets by team"
            value={adminId}
            onChange={(e) => setAdminId(e.target.value)}
          >
            <option value="">All teams</option>
            {options.admins.map((admin) => (
              <option key={admin.id} value={admin.id}>
                {admin.name}
              </option>
            ))}
          </select>
        )}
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
              ? 'Try another team or search.'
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
                    <h2>{broker.name}</h2>
                    <p>
                      <MapPin size={14} aria-hidden="true" />
                      {broker.location || 'Location not added'}
                    </p>
                    {user!.role === 'SUPER_ADMIN' && <small>{broker.adminName}</small>}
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
                      const directJob = jobLinks.find((personal) => personal.id === laptop.id);
                      return (
                        <div
                          className={`asset-laptop${connected.length || directJob ? ' is-connected' : ''}`}
                          key={laptop.id}
                          data-personal-id={laptop.id}
                        >
                          <div className="asset-laptop-heading">
                            <h4>{laptop.name}</h4>
                            <button
                              className="icon-button"
                              aria-label={`Edit personal laptop ${laptop.name}`}
                              onClick={() => setEditor({ kind: 'personal', broker, laptop })}
                            >
                              <Pencil size={14} />
                            </button>
                          </div>
                          <div className="asset-laptop-details">
                            <AssetAssignee
                              laptop={laptop}
                              jobs={directJob ? [...connected, directJob] : connected}
                            />
                            <div className="asset-connections">
                              <span className="asset-detail-label">
                                <Link2 size={14} />
                                Connected to
                              </span>
                              {!connected.length && !directJob && (
                                <span className="asset-disconnected">Not connected</span>
                              )}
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
                        </div>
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
                      return (
                        <div
                          className={`asset-laptop${personal ? ' is-connected' : ''}`}
                          key={laptop.id}
                          data-company-id={laptop.id}
                        >
                          <div className="asset-laptop-heading">
                            <h4>{laptop.name}</h4>
                            <button
                              className="icon-button"
                              aria-label={`Edit company laptop ${laptop.name}`}
                              onClick={() => setEditor({ kind: 'company', broker, laptop })}
                            >
                              <Pencil size={14} />
                            </button>
                          </div>
                          <p className="asset-company">
                            <AssetJob
                              company={laptop.company}
                              role={laptop.role}
                              photo={laptop.jobPhoto}
                            />
                          </p>
                          <div className="asset-laptop-details">
                            <AssetAssignee laptop={personal} jobs={[laptop]} />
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
                        </div>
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
          <BrokerForm broker={editor.broker} options={options} onClose={() => setEditor(null)} />
        ) : (
          <LaptopForm editor={editor} options={options} onClose={() => setEditor(null)} />
        ))}
    </>
  );
}
