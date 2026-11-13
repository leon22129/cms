import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BriefcaseBusiness,
  BellRing,
  CalendarClock,
  Download,
  Landmark,
  MapPin,
  MoreHorizontal,
  Plus,
} from 'lucide-react';
import type { Job, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { nextPayDate, paydayAlert, PAYDAY_ALERT_DAYS } from '../../shared/pay';
import { dateInZone, formatDate } from '../../shared/time';
import { useCurrentTime, useData, useTimeZone } from '../hooks';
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
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const today = dateInZone(now, timeZone);
  const [tab, setTab] = useState('');
  const [editor, setEditor] = useState<Job | 'new' | null>(null);
  const search = params.get('q') || '';
  const { data, loading, error, retry } = useData<Job[]>(
    `/jobs${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined })}`,
  );
  const { data: options } = useData<Options>('/options');
  const jobs = useMemo(
    () =>
      (data || []).map((job) => {
        const dated = { ...job, nextPayDate: nextPayDate(job, today) };
        return { ...dated, paydayAlert: paydayAlert(dated, today) };
      }),
    [data, today],
  );
  const rows = jobs.filter(
    (j) =>
      (!tab || j.status === tab) &&
      `${j.company} ${j.role} ${j.profileName} ${j.employmentType ? labels[j.employmentType] : ''} ${j.candidateName || ''} ${j.ownerName} ${j.bankName || ''}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const alerts = rows
    .filter((job) => job.paydayAlert)
    .sort(
      (a, b) =>
        a.paydayAlert!.daysUntil - b.paydayAlert!.daysUntil || a.company.localeCompare(b.company),
    );
  const payDate = (date: string) =>
    formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });
  const exportRows = () =>
    exportCsv(
      'jobs.csv',
      [
        'Company',
        'Role',
        'Profile name',
        'Employment type',
        'Owner',
        'Candidate (optional)',
        'Status',
        'Background check',
        'Laptop',
        'Current laptop address',
        'Bank',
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
        j.profileName,
        j.employmentType ? labels[j.employmentType] : '',
        j.ownerName,
        j.candidateName || '',
        labels[j.status],
        labels[j.backgroundCheck],
        labels[j.laptopStatus],
        j.laptopAddress,
        j.bankName,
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
        eyebrow="WORK, EQUIPMENT & PAYDAYS"
        title="Jobs and payments."
        description="Track jobs by owner, with equipment and pay schedules in one place."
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
          <span>active jobs</span>
        </div>
        <div>
          <CalendarClock size={18} />
          <span>Every payday, accounted for</span>
        </div>
        <ScopeFilters options={options} />
      </div>
      <div className="visually-hidden" role="status">
        {!loading && !error && alerts.length > 0
          ? `${alerts.length} upcoming ${alerts.length === 1 ? 'payday' : 'paydays'}. ${alerts.filter((job) => job.paydayAlert!.daysUntil === 0).length} today.`
          : ''}
      </div>
      {!loading && !error && alerts.length > 0 && (
        <section className="payday-alerts" aria-labelledby="payday-alert-title">
          <div className="payday-alert-heading">
            <BellRing size={21} aria-hidden="true" />
            <div>
              <h2 id="payday-alert-title">
                Payday reminders <span>{alerts.length}</span>
              </h2>
              <p>
                Active jobs due today or in the next {PAYDAY_ALERT_DAYS} days · {timeZone}
              </p>
            </div>
          </div>
          <ul className="payday-alert-list">
            {alerts.map((job) => (
              <li key={job.id} className={`payday-alert-item payday-${job.paydayAlert!.tone}`}>
                <span className="payday-alert-job">
                  <strong>{job.company}</strong>
                  <span>{job.role}</span>
                  {job.profileName && <small>Profile: {job.profileName}</small>}
                  {job.employmentType && <small>{labels[job.employmentType]}</small>}
                  <small>Owner: {job.ownerName}</small>
                  {job.candidateName && <small>Candidate: {job.candidateName}</small>}
                  {job.bankName && <small>Bank: {job.bankName}</small>}
                </span>
                <span className="payday-alert-date">
                  <span className={`payday-badge ${job.paydayAlert!.tone}`}>
                    {job.paydayAlert!.label}
                  </span>
                  <time dateTime={job.nextPayDate!}>{payDate(job.nextPayDate!)}</time>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              { value: '', label: 'All jobs' },
              ...['ACTIVE', 'ON_HOLD', 'ENDED'].map((value) => ({ value, label: labels[value] })),
            ].map(({ value, label }) => (
              <button
                className={tab === value ? 'active' : ''}
                aria-pressed={tab === value}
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
            placeholder="Search jobs, profiles, employment type…"
          />
          <span className="toolbar-note">The details that keep things moving.</span>
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows.length ? (
          <Empty
            title={data?.length ? 'No matching jobs' : 'No jobs yet'}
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
                    <th>Profile name</th>
                    <th>Employment type</th>
                    <th>Owner</th>
                    <th>Candidate</th>
                    <th>Background check</th>
                    <th>Laptop</th>
                    <th>Pay schedule</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((j) => (
                    <tr
                      key={j.id}
                      className={j.paydayAlert ? `payday-${j.paydayAlert.tone}` : undefined}
                    >
                      <td>
                        <button className="person-cell person-button" onClick={() => setEditor(j)}>
                          <span className="company-monogram">{j.company[0]}</span>
                          <span>
                            <strong>{j.company}</strong>
                            <small>{j.role}</small>
                          </span>
                        </button>
                      </td>
                      <td>{j.profileName || <span className="muted">Not added</span>}</td>
                      <td>
                        {j.employmentType ? (
                          labels[j.employmentType]
                        ) : (
                          <span className="muted">Not specified</span>
                        )}
                      </td>
                      <td>
                        <div className="person-cell">
                          <Avatar name={j.ownerName} size="small" />
                          <div>
                            <strong>{j.ownerName}</strong>
                            <small>{j.adminName}</small>
                          </div>
                        </div>
                      </td>
                      <td>{j.candidateName || <span className="muted">No candidate</span>}</td>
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
                        <span className="job-bank" title={j.bankName || 'Bank not added'}>
                          <Landmark size={13} aria-hidden="true" />
                          <span>{j.bankName || 'Bank not added'}</span>
                        </span>
                        <small className="next-pay">
                          {j.nextPayDate ? `Next: ${payDate(j.nextPayDate)}` : 'Set pay dates'}
                        </small>
                        {j.paydayAlert && (
                          <span className={`payday-badge ${j.paydayAlert.tone}`}>
                            {j.paydayAlert.label}
                          </span>
                        )}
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
            Weekly: every 7 days. Bi-weekly: every 14 days. Semi-monthly: two set days each month.
            Monthly: one set day each month.
          </p>
        </div>
      </div>
      {editor && (
        <JobForm job={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />
      )}
    </>
  );
}
