import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  ChevronRight,
  Download,
  Eye,
  MapPin,
  MoreHorizontal,
  Plus,
  Power,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import type { Candidate, CandidateWithInterviewCounts, Options } from '../../shared/types';
import { candidateStatuses, labels } from '../../shared/types';
import { candidateContacts } from '../../shared/candidate-communication';
import { dateInZone } from '../../shared/time';
import { useAuth, useCurrentTime, useData, useTimeZone, useToast } from '../hooks';
import { api, queryString, refreshData } from '../api';
import {
  Avatar,
  Badge,
  Empty,
  ErrorState,
  Loading,
  PageHeader,
  ScopeFilters,
  SearchBox,
  SelectOptions,
  exportCsv,
} from '../components';
import { CandidateForm } from '../forms';
import { CandidateDetails } from '../CandidateDetails';

function matchesCandidateTab(candidate: Candidate, tab: string) {
  return tab === 'DEACTIVATED'
    ? !candidate.active
    : candidate.active && (!tab || candidate.jobStatus === tab);
}

export function CandidatesPage() {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [updating, setUpdating] = useState<string | null>(null);
  const toast = useToast();
  const [tab, setTab] = useState('');
  const [editor, setEditor] = useState<Candidate | 'new' | null>(null);
  const canEdit = (candidate: Candidate) => user!.role !== 'USER' || candidate.ownerId === user!.id;
  const { data, loading, error, retry } = useData<CandidateWithInterviewCounts[]>(
    `/candidates${queryString({
      adminId: params.get('adminId') || undefined,
      ownerId: params.get('ownerId') || undefined,
      countDate: today,
      timeZone,
    })}`,
  );
  const { data: options } = useData<Options>('/options');
  const candidateId = params.get('candidateId');
  const linkedCandidate = data?.find((candidate) => candidate.id === candidateId);
  const activeEditor = editor ?? (!error ? linkedCandidate : undefined);
  const closeEditor = () => {
    setEditor(null);
    if (candidateId) {
      const next = new URLSearchParams(params);
      next.delete('candidateId');
      setParams(next, { replace: true });
    }
  };
  const search = params.get('q') || '';
  const tabRows = (data || []).filter((c) => matchesCandidateTab(c, tab));
  const rows = tabRows
    .filter(
      (c) =>
        (!status || c.status === status) &&
        `${c.name} ${c.position} ${c.location} ${c.stacks.join(' ')} ${c.ownerName} ${candidateContacts(
          c,
        )
          .map((contact) => `${contact.label} ${contact.value}`)
          .join(' ')}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort(
      (a, b) =>
        b.interviewCounts.month - a.interviewCounts.month ||
        b.interviewCounts.week - a.interviewCounts.week ||
        b.interviewCounts.day - a.interviewCounts.day ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  const toggleActive = async (candidate: Candidate) => {
    setUpdating(candidate.id);
    try {
      await api(`/candidates/${candidate.id}/active`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !candidate.active }),
      });
      refreshData();
      toast(
        candidate.active
          ? 'Candidate deactivated. They are no longer available for new interviews.'
          : 'Candidate reactivated. They are available for scheduling.',
      );
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setUpdating(null);
    }
  };
  const exportRows = () =>
    exportCsv(
      'candidates.csv',
      [
        'Name',
        'Location',
        'WhatsApp 1',
        'WhatsApp 2',
        'Telegram',
        'Position',
        'Stacks',
        'Owner',
        'Admin',
        'Verification',
        'Job status',
        'Activity',
        'Working hours',
        'Interviews (month/week/day)',
      ],
      rows.map((c) => [
        c.name,
        c.location,
        c.whatsappNumber,
        c.whatsappNumber2,
        c.telegramId,
        c.position,
        c.stacks.join(', '),
        c.ownerName,
        c.adminName,
        labels[c.status],
        labels[c.jobStatus],
        c.active ? 'Active' : 'Inactive',
        c.workingHours,
        `M-${c.interviewCounts.month}/W-${c.interviewCounts.week}/D-${c.interviewCounts.day}`,
      ]),
    );
  return (
    <>
      <PageHeader
        eyebrow="PEOPLE & POTENTIAL"
        title="Your next great connection."
        description="A home for every candidate and the possibilities they bring."
        actions={
          <>
            <button className="btn btn-secondary" onClick={exportRows} disabled={!rows.length}>
              <Download size={16} />
              Export
            </button>
            <button className="btn btn-primary" onClick={() => setEditor('new')}>
              <Plus size={17} />
              Add candidate
            </button>
          </>
        }
      />
      <div className="page-summary">
        <div>
          <span className="summary-icon">
            <UsersRound size={19} />
          </span>
          <strong>{data?.length || 0}</strong>
          <span>candidates in your network</span>
        </div>
        <div>
          <ShieldCheck size={17} />
          <strong>{data?.filter((c) => c.active && c.status !== 'TESTING').length || 0}</strong>
          <span>verified and ready</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      {candidateId && !loading && !error && !linkedCandidate && (
        <ErrorState message="This candidate is no longer available or you do not have access to it." />
      )}
      <section className="panel candidates-panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              { value: '', label: 'All candidates' },
              ...['IN_INTERVIEW', 'HIRED'].map((value) => ({
                value,
                label: labels[value],
              })),
              { value: 'DEACTIVATED', label: 'Deactivated' },
            ].map(({ value, label }) => (
              <button
                key={value}
                className={tab === value ? 'active' : ''}
                onClick={() => setTab(value)}
              >
                {label}
                <span>{(data || []).filter((c) => matchesCandidateTab(c, value)).length}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="table-toolbar">
          <SearchBox
            value={search}
            onChange={(q) => {
              const next = new URLSearchParams(params);
              q ? next.set('q', q) : next.delete('q');
              setParams(next, { replace: true });
            }}
            placeholder="Search name, role, tech stack, or contact…"
          />
          <div className="toolbar-controls">
            <select
              aria-label="Filter by verification"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All verification statuses</option>
              <SelectOptions values={candidateStatuses} />
            </select>
          </div>
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={data?.length ? 'No candidates match' : 'Every connection starts somewhere'}
            description={
              data?.length
                ? 'Try another search or adjust your filters.'
                : 'Add your first candidate to start building your talent network.'
            }
            action={
              !data?.length ? (
                <button className="btn btn-primary" onClick={() => setEditor('new')}>
                  <Plus size={16} />
                  Add candidate
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table candidate-table">
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th>Position & skills</th>
                    <th>Verification</th>
                    <th>Job status</th>
                    <th>Activity</th>
                    <th>Owner</th>
                    <th
                      aria-sort="descending"
                      title={`M: this month / W: this week (Monday–Sunday) / D: today (${timeZone}). Highest month count first, then week, then day.`}
                    >
                      Interview count
                    </th>
                    <th>Calendar</th>
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button className="person-cell person-button" onClick={() => setEditor(c)}>
                          <Avatar name={c.name} photo={c.photo} />
                          <span>
                            <strong>{c.name}</strong>
                            <small>
                              <MapPin size={11} />
                              {c.location || 'Location not added'}
                            </small>
                          </span>
                        </button>
                        <dl className="candidate-contacts">
                          {candidateContacts(c).length ? (
                            candidateContacts(c).map((contact) => (
                              <div key={contact.key}>
                                <dt>{contact.label}</dt>
                                <dd>{contact.value}</dd>
                              </div>
                            ))
                          ) : (
                            <div>
                              <dt>Contact</dt>
                              <dd>Not added</dd>
                            </div>
                          )}
                        </dl>
                      </td>
                      <td>
                        <span className="position-title">{c.position}</span>
                        <div className="stack-list">
                          {c.stacks.slice(0, 3).map((s) => (
                            <span key={s}>{s}</span>
                          ))}
                          {c.stacks.length > 3 && (
                            <span title={c.stacks.slice(3).join(', ')}>+{c.stacks.length - 3}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <Badge value={c.status} />
                      </td>
                      <td>
                        <Badge value={c.jobStatus} />
                      </td>
                      <td>
                        <Badge value={c.active ? 'ACTIVE' : 'INACTIVE'} />
                      </td>
                      <td>
                        <div className="owner-cell">
                          <Avatar name={c.ownerName} photo={c.ownerAvatar} size="small" />
                          <div>
                            <span>{c.ownerName}</span>
                            <small>{c.adminName}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span
                          className="candidate-interview-count"
                          title={`This month: ${c.interviewCounts.month}; this week (Monday–Sunday): ${c.interviewCounts.week}; today: ${c.interviewCounts.day} (${timeZone}). All statuses, by interview start date.`}
                          aria-label={`${c.interviewCounts.month} interviews this month, ${c.interviewCounts.week} this week, ${c.interviewCounts.day} today`}
                        >
                          <span
                            className={`candidate-interview-badge ${c.interviewCounts.month > 0 ? 'is-positive' : 'is-zero'}`}
                          >
                            M-<strong>{c.interviewCounts.month}</strong>
                          </span>
                          <span className="candidate-interview-separator">/</span>
                          <span
                            className={`candidate-interview-badge ${c.interviewCounts.week > 0 ? 'is-positive' : 'is-zero'}`}
                          >
                            W-<strong>{c.interviewCounts.week}</strong>
                          </span>
                          <span className="candidate-interview-separator">/</span>
                          <span
                            className={`candidate-interview-badge ${c.interviewCounts.day > 0 ? 'is-positive' : 'is-zero'}`}
                          >
                            D-<strong>{c.interviewCounts.day}</strong>
                          </span>
                        </span>
                      </td>
                      <td>
                        <Link to={`/calendar?candidateId=${c.id}`} className="calendar-link">
                          <CalendarDays size={15} />
                          View calendar
                          <ChevronRight size={13} />
                        </Link>
                      </td>
                      <td>
                        <div className="candidate-actions">
                          {canEdit(c) && (
                            <button
                              className="btn btn-secondary btn-small"
                              aria-label={`${c.active ? 'Deactivate' : 'Reactivate'} ${c.name}`}
                              disabled={updating !== null}
                              onClick={() => void toggleActive(c)}
                            >
                              <Power size={14} aria-hidden="true" />
                              {updating === c.id
                                ? 'Saving…'
                                : c.active
                                  ? 'Deactivate'
                                  : 'Reactivate'}
                            </button>
                          )}
                          <button
                            className="icon-button"
                            aria-label={`${canEdit(c) ? 'Edit' : 'View'} ${c.name}`}
                            onClick={() => setEditor(c)}
                          >
                            {canEdit(c) ? <MoreHorizontal size={20} /> : <Eye size={20} />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>
                Showing {rows.length} of {tabRows.length} candidates
              </span>
              <span>Good people. All in one place.</span>
            </div>
          </>
        )}
      </section>
      {activeEditor &&
        (activeEditor !== 'new' && !canEdit(activeEditor) ? (
          <CandidateDetails key={activeEditor.id} candidate={activeEditor} onClose={closeEditor} />
        ) : (
          <CandidateForm
            key={activeEditor === 'new' ? 'new' : activeEditor.id}
            candidate={activeEditor === 'new' ? undefined : activeEditor}
            onClose={closeEditor}
          />
        ))}
    </>
  );
}
