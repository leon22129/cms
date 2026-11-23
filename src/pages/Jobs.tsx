import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BriefcaseBusiness,
  CalendarClock,
  CircleAlert,
  Download,
  Landmark,
  MapPin,
  MoreHorizontal,
  Plus,
} from 'lucide-react';
import type { Job, Options } from '../../shared/types';
import { labels } from '../../shared/types';
import { nextUnconfirmedPayDate, paymentReminders, primaryPaymentReminder } from '../../shared/pay';
import { dateInZone, formatDate } from '../../shared/time';
import { useAuth, useCurrentTime, useData, useTimeZone } from '../hooks';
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
import { PaymentReminders } from '../PaymentReminders';
import { ProfileScope } from '../ProfilePicker';

export function JobsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const timeZone = useTimeZone();
  const now = useCurrentTime();
  const today = dateInZone(now, timeZone);
  const [tab, setTab] = useState('ACTIVE');
  const [editor, setEditor] = useState<Job | 'new' | null>(null);
  const search = params.get('q') || '';
  const { data, loading, error, retry } = useData<Job[]>(
    `/jobs${queryString({ adminId: params.get('adminId') || undefined, ownerId: params.get('ownerId') || undefined, profileId: params.get('profileId') || undefined })}`,
  );
  const { data: options } = useData<Options>('/options');
  const jobs = useMemo(
    () =>
      (data || []).map((job) => {
        const dated = { ...job, nextPayDate: nextUnconfirmedPayDate(job, today) };
        return {
          ...dated,
          paydayAlert: primaryPaymentReminder(paymentReminders(dated, today), today),
        };
      }),
    [data, today],
  );
  const rows = jobs.filter(
    (j) =>
      (!tab || j.status === tab) &&
      `${j.company} ${j.companyDomain || ''} ${j.headquartersAddress || ''} ${j.role} ${j.profileName} ${j.employmentType ? labels[j.employmentType] : ''} ${j.candidateName || ''} ${j.ownerName} ${j.bankName || ''}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const payDate = (date: string) =>
    formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });
  const exportRows = () =>
    exportCsv(
      'jobs.csv',
      [
        'Company',
        'Company domain',
        'Headquarters address',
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
        j.companyDomain || '',
        j.headquartersAddress || '',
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
        <ProfileScope options={options} />
      </div>
      {data && !error && <PaymentReminders jobs={rows} today={today} timeZone={timeZone} />}
      <section className="panel">
        <div className="tabs-row">
          <div className="tabs">
            {[
              ...['ACTIVE', 'ON_HOLD', 'ENDED'].map((value) => ({ value, label: labels[value] })),
              { value: '', label: 'All jobs' },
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
            placeholder="Search jobs, profiles, domains, addresses…"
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
                    <th>Company domain</th>
                    <th>Headquarters address</th>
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
                          <span className="company-monogram">
                            {j.photo ? <img src={j.photo} alt="" /> : j.company[0]}
                          </span>
                          <span>
                            <strong>{j.company}</strong>
                            <small>{j.role}</small>
                          </span>
                        </button>
                      </td>
                      <td>
                        <span className="job-company-domain">
                          {j.companyDomain || <span className="muted">Not added</span>}
                        </span>
                      </td>
                      <td>
                        <span className="job-headquarters-address">
                          {j.headquartersAddress || <span className="muted">Not added</span>}
                        </span>
                      </td>
                      <td>
                        {j.profileId ? (
                          <Link className="text-link" to={`/profiles/${j.profileId}`}>
                            {j.profileName}
                          </Link>
                        ) : (
                          <span className="muted">No profile selected</span>
                        )}
                      </td>
                      <td>
                        {j.employmentType ? (
                          labels[j.employmentType]
                        ) : (
                          <span className="muted">Not specified</span>
                        )}
                      </td>
                      <td>
                        <Link
                          to={
                            j.ownerId === user!.id
                              ? '/settings'
                              : `/users?memberId=${encodeURIComponent(j.ownerId)}`
                          }
                          className="person-cell person-button"
                          title={`View ${j.ownerName}'s member details`}
                        >
                          <Avatar name={j.ownerName} photo={j.ownerAvatar} size="small" />
                          <div>
                            <strong>{j.ownerName}</strong>
                            <small>{j.adminName}</small>
                          </div>
                        </Link>
                      </td>
                      <td>
                        {j.candidateId && j.candidateName ? (
                          <Link
                            to={`/candidates?candidateId=${encodeURIComponent(j.candidateId)}`}
                            className="text-link"
                            title={`View ${j.candidateName}'s candidate details`}
                          >
                            {j.candidateName}
                          </Link>
                        ) : (
                          <span className="muted">No candidate</span>
                        )}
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
                        <span
                          className={`job-bank${j.bankName?.trim() ? '' : ' bank-missing'}`}
                          title={j.bankName?.trim() || 'Bank Not Added'}
                        >
                          {j.bankName?.trim() ? (
                            <Landmark size={13} aria-hidden="true" />
                          ) : (
                            <CircleAlert size={13} aria-hidden="true" />
                          )}
                          <span>{j.bankName?.trim() || 'Bank Not Added'}</span>
                        </span>
                        <small className="next-pay">
                          {j.nextPayDate ? `Next: ${payDate(j.nextPayDate)}` : 'Set pay dates'}
                        </small>
                        {j.paydayAlert && (
                          <>
                            <small className="next-pay">
                              Unconfirmed:{' '}
                              <time dateTime={j.paydayAlert.payDate}>
                                {payDate(j.paydayAlert.payDate)}
                              </time>
                            </small>
                            <span className={`payday-badge ${j.paydayAlert.tone}`}>
                              {j.paydayAlert.label}
                            </span>
                          </>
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
