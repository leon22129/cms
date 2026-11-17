import { useId, useState } from 'react';
import { CalendarDays, Phone, UserRound } from 'lucide-react';
import type { Interview, Role } from '../shared/types';
import {
  calendarReport,
  calendarReportRange,
  type CalendarReportCounts,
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
  const stageColumns: { key: keyof CalendarReportCounts; label: string }[] = [
    ...stages,
    ...(report.totals.other ? [{ key: 'other' as const, label: 'Other' }] : []),
  ];
  const columns: { key: keyof CalendarReportCounts; label: string }[] = [
    { key: 'total', label: 'Total' },
    { key: 'byCaller', label: 'By caller' },
    { key: 'byUser', label: 'By user' },
    ...stageColumns,
  ];
  return (
    <>
      <p className="calendar-report-scope">
        {scopeDescription
          ? `Interviews ${scopeDescription}.`
          : 'Interviews matching the current calendar filters.'}{' '}
        All statuses included. Each interview is counted once in this period.
      </p>
      <dl className="calendar-report-summary" aria-label="Interview totals">
        {[
          { label: 'Total interviews', value: report.totals.total, icon: CalendarDays },
          { label: 'Interview by caller', value: report.totals.byCaller, icon: Phone },
          { label: 'Interview by user', value: report.totals.byUser, icon: UserRound },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <dt>
              <Icon size={16} aria-hidden="true" />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="calendar-report-note">
        Caller = candidate attends. User = member attends themselves.
      </p>
      <dl className="calendar-report-stages" aria-label="Interview step counts">
        {stageColumns.map(({ key, label }) => (
          <div key={key}>
            <dt>{label} count</dt>
            <dd>{report.totals[key]}</dd>
          </div>
        ))}
      </dl>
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
            <thead>
              <tr>
                <th scope="col">{groupBy === 'admin' ? 'Admin' : 'User (scheduler)'}</th>
                {columns.map(({ key, label }) => (
                  <th scope="col" key={key}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id}>
                  <th scope="row">
                    <strong>{group.name}</strong>
                    {group.adminName && <small>Admin: {group.adminName}</small>}
                  </th>
                  {columns.map(({ key }) => (
                    <td key={key}>{group.counts[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {columns.map(({ key }) => (
                  <td key={key}>{report.totals[key]}</td>
                ))}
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
      {report.totals.other > 0 && (
        <p className="calendar-report-note">
          Other includes custom steps with names other than Phone call, Intro, Tech, or Final.
        </p>
      )}
    </>
  );
}
