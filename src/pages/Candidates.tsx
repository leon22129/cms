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
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import type { Candidate, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { useAuth, useData } from '../hooks';
import { queryString } from '../api';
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

export function CandidatesPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [tab, setTab] = useState('');
  const [editor, setEditor] = useState<Candidate | 'new' | null>(null);
  const canEdit = (candidate: Candidate) => user!.role !== 'USER' || candidate.ownerId === user!.id;
  const { data, loading, error, retry } = useData<Candidate[]>(
    `/candidates${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const { data: options } = useData<Options>('/options');
  const search = params.get('q') || '';
  const rows = (data || []).filter(
    (c) =>
      (!status || c.status === status) &&
      (!tab || c.jobStatus === tab) &&
      `${c.name} ${c.position} ${c.location} ${c.stacks.join(' ')} ${c.ownerName}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const exportRows = () =>
    exportCsv(
      'candidates.csv',
      [
        'Name',
        'Location',
        'WhatsApp',
        'Telegram',
        'Position',
        'Stacks',
        'Owner',
        'Admin',
        'Verification',
        'Job status',
        'Working hours',
      ],
      rows.map((c) => [
        c.name,
        c.location,
        c.whatsappNumber,
        c.telegramId,
        c.position,
        c.stacks.join(', '),
        c.ownerName,
        c.adminName,
        labels[c.status],
        labels[c.jobStatus],
        c.workingHours,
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
          <strong>{data?.filter((c) => c.status !== 'TESTING').length || 0}</strong>
          <span>verified and ready</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      <section className="panel candidates-panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              { value: '', label: 'All candidates' },
              ...['AVAILABLE', 'IN_INTERVIEW', 'HIRED'].map((value) => ({
                value,
                label: labels[value],
              })),
            ].map(({ value, label }) => (
              <button
                key={value}
                className={tab === value ? 'active' : ''}
                onClick={() => setTab(value)}
              >
                {label}
                <span>{(data || []).filter((c) => !value || c.jobStatus === value).length}</span>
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
            placeholder="Search name, role, or tech stack…"
          />
          <div className="toolbar-controls">
            <select
              aria-label="Filter by verification"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All verification statuses</option>
              <SelectOptions values={['TESTING', 'VERIFIED', 'SENIOR_VERIFIED']} />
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
                    <th>Owner</th>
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
                        <div className="owner-cell">
                          <Avatar name={c.ownerName} photo={c.ownerAvatar} size="small" />
                          <div>
                            <span>{c.ownerName}</span>
                            <small>{c.adminName}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Link to={`/calendar?candidateId=${c.id}`} className="calendar-link">
                          <CalendarDays size={15} />
                          View calendar
                          <ChevronRight size={13} />
                        </Link>
                      </td>
                      <td>
                        <button
                          className="icon-button"
                          aria-label={`${canEdit(c) ? 'Edit' : 'View'} ${c.name}`}
                          onClick={() => setEditor(c)}
                        >
                          {canEdit(c) ? <MoreHorizontal size={20} /> : <Eye size={20} />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>
                Showing {rows.length} of {data!.length} candidates
              </span>
              <span>Good people. All in one place.</span>
            </div>
          </>
        )}
      </section>
      {editor &&
        (editor !== 'new' && !canEdit(editor) ? (
          <CandidateDetails candidate={editor} onClose={() => setEditor(null)} />
        ) : (
          <CandidateForm
            candidate={editor === 'new' ? undefined : editor}
            onClose={() => setEditor(null)}
          />
        ))}
    </>
  );
}
