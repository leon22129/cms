import { useId, useState } from 'react';
import { CalendarDays, Phone, UserRound } from 'lucide-react';
import type { Interview, Role } from '../shared/types';
import {
  calendarReport,
  calendarReportRange,
  type CalendarReportCounts,
  type CalendarReportStageCounts,
} from '../shared/calendar-report';
import { addDays, formatDate, validDateKey, weekStart } from '../shared/time';
import { queryString } from './api';
import { useData } from './hooks';
import { Empty, ErrorState, Field, Loading, Modal } from './components';
import './calendar-report.css';

const stages = [
  { key: 'phoneCall', label: 'Phone call' },
  { key: 'intro', label: 'Intro' },
  { key: 'tech', label: 'Tech' },
  { key: 'final', label: 'Final' },
] as const;

const handlers = [
  { key: 'byCaller', label: 'By caller', description: 'Candidate attends', icon: Phone },
  { key: 'byUser', label: 'By user', description: 'Member attends themselves', icon: UserRound },
] as const;

type StageColumn = { key: Exclude<keyof CalendarReportStageCounts, 'total'>; label: string };

function ReportCountCells({
  counts,
  stageColumns,
}: {
  counts: CalendarReportCounts;
  stageColumns: StageColumn[];
}) {
  return (
    <>
      <td className="calendar-report-total-cell">{counts.total}</td>
      {handlers.flatMap(({ key: handler }) =>
        stageColumns.map(({ key }, index) => (
          <td
            key={`${handler}-${key}`}
            className={index === 0 ? 'calendar-report-group-start' : ''}
          >
            {counts[handler][key]}
          </td>
        )),
      )}
    </>
  );
}

export function CalendarReport({
  today,
  filters,
  timeZone,
  scopeDescription,
  role,
  onClose,
}: {
  today: string;
  filters: { adminId?: string; ownerId?: string; candidateId?: string; handler?: string };
  timeZone: string;
  scopeDescription: string;
  role: Role;
  onClose: () => void;
}) {
  const currentWeek = () => {
    const startDate = weekStart(today);
    return { startDate, endDate: addDays(startDate, 6) };
  };
  const [{ startDate, endDate }, setDates] = useState(currentWeek);
  const rangeErrorId = useId();
  const [groupBy, setGroupBy] = useState<'admin' | 'user'>(
    role === 'SUPER_ADMIN' ? 'admin' : 'user',
  );
  const range = calendarReportRange(startDate, endDate, timeZone);
  const path = `/interviews${queryString({ ...filters, from: range.from, to: range.to })}`;
  const dateLabel = (date: string) =>
    formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });
  const period =
    validDateKey(startDate) && validDateKey(endDate)
      ? `${dateLabel(startDate)} – ${dateLabel(endDate)}`
      : 'Choose a date range';
  return (
    <Modal
      title="Detailed report"
      subtitle={`${period} · ${timeZone}`}
      className="calendar-report-dialog"
      onClose={onClose}
    >
      <div className="modal-body calendar-report">
        <div className="calendar-report-dates" role="group" aria-label="Report dates">
          <Field label="Start date">
            <input
              type="date"
              value={startDate}
              required
              aria-invalid={!!range.error}
              aria-describedby={range.error ? rangeErrorId : undefined}
              onChange={(event) =>
                setDates((dates) => ({ ...dates, startDate: event.target.value }))
              }
            />
          </Field>
          <Field label="End date">
            <input
              type="date"
              value={endDate}
              min={validDateKey(startDate) ? startDate : undefined}
              required
              aria-invalid={!!range.error}
              aria-describedby={range.error ? rangeErrorId : undefined}
              onChange={(event) => setDates((dates) => ({ ...dates, endDate: event.target.value }))}
            />
          </Field>
          <button className="btn btn-secondary" onClick={() => setDates(currentWeek())}>
            This week
          </button>
        </div>
        <p className="calendar-report-note calendar-report-date-note">
          Start and end dates are included. The report updates automatically.
        </p>
        {range.error ? (
          <p className="form-error" id={rangeErrorId} role="alert">
            {range.error}
          </p>
        ) : (
          <CalendarReportResults
            key={path}
            path={path}
            scopeDescription={scopeDescription}
            groupBy={groupBy}
            onGroupChange={setGroupBy}
          />
        )}
      </div>
      <div className="form-footer">
        <div className="footer-spacer" />
        <button className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

function CalendarReportResults({
  path,
  scopeDescription,
  groupBy,
  onGroupChange,
}: {
  path: string;
  scopeDescription: string;
  groupBy: 'admin' | 'user';
  onGroupChange: (group: 'admin' | 'user') => void;
}) {
  const { data: interviews, loading, error, retry } = useData<Interview[]>(path);
  if (loading) return <Loading />;
  if (error) return <ErrorState message={error} retry={retry} />;
  if (!interviews) return null;
  const report = calendarReport(interviews);
  const groups = groupBy === 'admin' ? report.byAdmin : report.byUser;
  const hasOther = report.totals.byCaller.other + report.totals.byUser.other > 0;
  const stageColumns: StageColumn[] = [
    ...stages,
    ...(hasOther ? [{ key: 'other' as const, label: 'Other' }] : []),
  ];
  return (
    <>
      <p className="calendar-report-scope">
        {scopeDescription
          ? `Interviews ${scopeDescription}.`
          : 'Interviews matching the current calendar filters.'}{' '}
        All statuses included. Each interview is counted once in this period.
      </p>
      <dl className="calendar-report-total" aria-label="Interview total">
        <dt>
          <CalendarDays size={18} aria-hidden="true" />
          Total interviews
        </dt>
        <dd>{report.totals.total}</dd>
      </dl>
      <div className="calendar-report-handlers">
        {handlers.map(({ key: handler, label, description, icon: Icon }) => (
          <section className="calendar-report-handler" aria-label={label} key={handler}>
            <div className="calendar-report-handler-heading">
              <h3>
                <Icon size={16} aria-hidden="true" />
                {label}
              </h3>
              <span>{report.totals[handler].total} interviews</span>
            </div>
            <p className="calendar-report-note">{description}</p>
            <dl className="calendar-report-stages" aria-label={`${label} step counts`}>
              {stageColumns.map(({ key, label: stage }) => (
                <div key={key}>
                  <dt>{stage}</dt>
                  <dd>{report.totals[handler][key]}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <div className="calendar-report-toolbar">
        <h3>Interview breakdown</h3>
        <div className="segmented" role="group" aria-label="Report grouping">
          {(['admin', 'user'] as const).map((group) => (
            <button
              key={group}
              className={groupBy === group ? 'active' : ''}
              aria-pressed={groupBy === group}
              onClick={() => onGroupChange(group)}
            >
              By {group}
            </button>
          ))}
        </div>
      </div>
      {groups.length ? (
        <div
          className="table-scroll calendar-report-scroll"
          role="region"
          aria-label={`Interview report by ${groupBy}`}
          tabIndex={0}
        >
          <table className="calendar-report-table" aria-label={`Interviews by ${groupBy}`}>
            <colgroup span={2} />
            {handlers.map(({ key }) => (
              <colgroup key={key} span={stageColumns.length} />
            ))}
            <thead>
              <tr>
                <th scope="col" rowSpan={2} className="calendar-report-person">
                  {groupBy === 'admin' ? 'Admin' : 'User (scheduler)'}
                </th>
                <th scope="col" rowSpan={2}>
                  Total
                </th>
                {handlers.map(({ key, label }) => (
                  <th
                    scope="colgroup"
                    colSpan={stageColumns.length}
                    key={key}
                    className="calendar-report-handler-header"
                  >
                    {label}
                  </th>
                ))}
              </tr>
              <tr>
                {handlers.flatMap(({ key: handler }) =>
                  stageColumns.map(({ key, label }, index) => (
                    <th
                      scope="col"
                      key={`${handler}-${key}`}
                      className={index === 0 ? 'calendar-report-group-start' : ''}
                    >
                      {label}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id}>
                  <th scope="row">
                    <strong>{group.name}</strong>
                    {group.adminName && <small>Admin: {group.adminName}</small>}
                  </th>
                  <ReportCountCells counts={group.counts} stageColumns={stageColumns} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <ReportCountCells counts={report.totals} stageColumns={stageColumns} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <Empty
          title="No interviews in this period"
          description="Choose another date range or adjust the calendar filters to see a report."
        />
      )}
      {hasOther && (
        <p className="calendar-report-note">
          Other includes custom steps with names other than Phone call, Intro, Tech, or Final.
        </p>
      )}
    </>
  );
}
