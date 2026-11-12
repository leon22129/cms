import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import {
  BriefcaseBusiness,
  CalendarClock,
  Download,
  MapPin,
  MoreHorizontal,
  Plus,
} from 'lucide-react';
import type { Job, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { useData } from '../hooks';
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
  exportCsv,
} from '../components';
import { JobForm } from '../forms';

export function JobsPage() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('');
  const [editor, setEditor] = useState<Job | 'new' | null>(null);
  const search = params.get('q') || '';
  const { data, loading, error, retry } = useData<Job[]>(
    `/jobs${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const { data: options } = useData<Options>('/options');
  const rows = (data || []).filter(
    (j) =>
      (!tab || j.status === tab) &&
      `${j.company} ${j.role} ${j.candidateName} ${j.ownerName}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const exportRows = () =>
    exportCsv(
      'placements.csv',
      [
        'Company',
        'Role',
        'Candidate',
        'Owner',
        'Status',
        'Background check',
        'Laptop',
        'Current laptop address',
        'Pay frequency',
        'Pay day 1',
        'Pay day 2',
        'Reference pay date',
        'Next pay date',
        'Start date',
      ],
      rows.map((j) => [
        j.company,
        j.role,
        j.candidateName,
        j.ownerName,
        labels[j.status],
        labels[j.backgroundCheck],
        labels[j.laptopStatus],
        j.laptopAddress,
        labels[j.payFrequency],
        j.payDay1,
        j.payDay2,
        j.payAnchor,
        j.nextPayDate,
        j.startDate,
      ]),
    );
  return (
    <>
      <PageHeader
        eyebrow="FROM POTENTIAL TO PLACEMENT"
        title="Good people. Great work."
        description="Keep every placement, onboarding detail, and payday in view."
        actions={
          <>
            <button className="btn btn-secondary" disabled={!rows.length} onClick={exportRows}>
              <Download size={16} />
              Export
            </button>
            <button className="btn btn-primary" onClick={() => setEditor('new')}>
              <Plus size={17} />
              Add job
            </button>
          </>
        }
      />
      <div className="page-summary">
        <div>
          <span className="summary-icon">
            <BriefcaseBusiness size={19} />
          </span>
          <strong>{data?.filter((j) => j.status === 'ACTIVE').length || 0}</strong>
          <span>active placements</span>
        </div>
        <div>
          <CalendarClock size={18} />
          <span>Every payday, accounted for</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      <section className="panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              { value: '', label: 'All jobs' },
              ...['ACTIVE', 'ON_HOLD', 'ENDED'].map((value) => ({ value, label: labels[value] })),
            ].map(({ value, label }) => (
              <button
                className={tab === value ? 'active' : ''}
                key={value}
                onClick={() => setTab(value)}
              >
                {label}
                <span>{(data || []).filter((j) => !value || j.status === value).length}</span>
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
            placeholder="Search company, role, or candidate…"
          />
          <span className="toolbar-note">The details that keep things moving.</span>
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={data?.length ? 'No matching placements' : 'Their next chapter starts here'}
            description={
              data?.length
                ? 'Try a different search or status.'
                : 'Add a job to track onboarding, equipment, and pay schedules.'
            }
            action={
              !data?.length ? (
                <button className="btn btn-primary" onClick={() => setEditor('new')}>
                  <Plus size={16} />
                  Add job
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table jobs-table">
                <thead>
                  <tr>
                    <th>Company & role</th>
                    <th>Candidate & owner</th>
                    <th>Background check</th>
                    <th>Laptop</th>
                    <th>Pay schedule</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((j) => (
                    <tr key={j.id}>
                      <td>
                        <button className="person-cell person-button" onClick={() => setEditor(j)}>
                          <span className="company-monogram">{j.company[0]}</span>
                          <span>
                            <strong>{j.company}</strong>
                            <small>{j.role}</small>
                          </span>
                        </button>
                      </td>
                      <td>
                        <div className="person-cell">
                          <Avatar name={j.candidateName} size="small" />
                          <div>
                            <strong>{j.candidateName}</strong>
                            <small>{j.ownerName}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Badge value={j.backgroundCheck} />
                      </td>
                      <td>
                        <Badge value={j.laptopStatus} />
                        <span className="address-preview" title={j.laptopAddress}>
                          <MapPin size={11} />
                          {j.laptopAddress || 'No address added'}
                        </span>
                      </td>
                      <td>
                        <span className="pay-frequency">{labels[j.payFrequency]}</span>
                        <small className="next-pay">
                          {j.nextPayDate
                            ? `Next: ${format(new Date(`${j.nextPayDate}T12:00:00`), 'MMM d, yyyy')}`
                            : 'Set pay dates'}
                        </small>
                      </td>
                      <td>
                        <Badge value={j.status} />
                      </td>
                      <td>
                        <button
                          className="icon-button"
                          aria-label={`Edit ${j.company} job`}
                          onClick={() => setEditor(j)}
                        >
                          <MoreHorizontal size={20} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span>
                Showing {rows.length} of {data!.length} jobs
              </span>
              <span>Supporting every next chapter.</span>
            </div>
          </>
        )}
      </section>
      <div className="pay-schedule-guide">
        <CalendarClock size={20} />
        <div>
          <strong>A schedule that fits.</strong>
          <p>
            Semi-monthly: two set days each month. Bi-weekly: every 14 days. Monthly: one set day
            each month.
          </p>
        </div>
      </div>
      {editor && (
        <JobForm job={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />
      )}
    </>
  );
}
