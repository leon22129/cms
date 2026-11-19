import { useId, useState } from 'react';
import type { Interview } from '../shared/types';
import {
  calendarReport,
  calendarReportRange,
  type CalendarReportCounts,
  type CalendarReportCandidate,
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
  { key: 'byCaller', label: 'Caller interviews', stageLabel: 'Caller steps' },
  { key: 'byUser', label: 'Own interviews', stageLabel: 'Own steps' },
] as const;

type StageColumn = { key: Exclude<keyof CalendarReportStageCounts, 'total'>; label: string };
type ReportGrouping = 'user' | 'candidate';

function ReportNumber({ value }: { value: number }) {
  return (
    <span className={`calendar-report-number ${value > 0 ? 'is-positive' : 'is-zero'}`}>
      {value}
    </span>
  );
}

function ReportCountCells({
  counts,
  stageColumns,
  showStages,
}: {
  counts: CalendarReportCounts;
  stageColumns: StageColumn[];
  showStages: boolean;
}) {
  return (
    <>
      <td className="calendar-report-total-cell">
        <ReportNumber value={counts.total} />
      </td>
      <td>
        <ReportNumber value={counts.byCaller.total} />
      </td>
      <td>
        <ReportNumber value={counts.byUser.total} />
      </td>
      {showStages &&
        handlers.flatMap(({ key: handler }) =>
          stageColumns.map(({ key }, index) => (
            <td
              key={`${handler}-${key}`}
              className={index === 0 ? 'calendar-report-group-start' : ''}
            >
              <ReportNumber value={counts[handler][key]} />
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
  onClose,
}: {
  today: string;
  filters: {
    adminId?: string;
    ownerId?: string;
    candidateId?: string;
    handler?: string;
    profileId?: string;
  };
  timeZone: string;
  scopeDescription: string;
  onClose: () => void;
}) {
  const currentWeek = () => {
    const startDate = weekStart(today);
    return { startDate, endDate: addDays(startDate, 6) };
  };
  const [{ startDate, endDate }, setDates] = useState(currentWeek);
  const rangeErrorId = useId();
  const [groupBy, setGroupBy] = useState<ReportGrouping>('user');
  const [showStages, setShowStages] = useState(true);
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
            showStages={showStages}
            onShowStagesChange={setShowStages}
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
  showStages,
  onShowStagesChange,
}: {
  path: string;
  scopeDescription: string;
  groupBy: ReportGrouping;
  onGroupChange: (group: ReportGrouping) => void;
  showStages: boolean;
  onShowStagesChange: (show: boolean) => void;
}) {
  const { data: interviews, loading, error, retry } = useData<Interview[]>(path);
  if (loading) return <Loading />;
  if (error) return <ErrorState message={error} retry={retry} />;
  if (!interviews) return null;
  const report = calendarReport(interviews);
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
      <div className="calendar-report-toolbar">
        <h3>Interview breakdown</h3>
        <div className="segmented" role="group" aria-label="Report grouping">
          {(['user', 'candidate'] as const).map((group) => (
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
      {groupBy === 'candidate' ? (
        <CandidateReport candidates={report.byCandidate} />
      ) : (
        <>
          <label className="calendar-report-details-toggle">
            <input
              type="checkbox"
              checked={showStages}
              onChange={(event) => onShowStagesChange(event.target.checked)}
            />
            Show stage breakdown
          </label>
          <dl className="calendar-report-summary" aria-label="Scheduled interview totals">
            <div>
              <dt>Scheduled interviews</dt>
              <dd>
                <ReportNumber value={report.totals.total} />
              </dd>
            </div>
            {handlers.map(({ key, label }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  <ReportNumber value={report.totals[key].total} />
                </dd>
              </div>
            ))}
          </dl>
          <p className="calendar-report-note">
            Each scheduler's total equals caller interviews (a candidate attends) plus own
            interviews (the scheduling user attends themselves).
          </p>
          {report.byAdmin.length ? (
            <div
              className="table-scroll calendar-report-scroll"
              role="region"
              aria-label={`Interview report by ${groupBy}`}
              tabIndex={0}
            >
              <table
                className={`calendar-report-table${showStages ? '' : ' calendar-report-counts'}`}
                aria-label={`Interviews by ${groupBy}`}
              >
                <colgroup span={4} />
                {showStages &&
                  handlers.map(({ key }) => <colgroup key={key} span={stageColumns.length} />)}
                <thead>
                  <tr>
                    <th scope="col" rowSpan={showStages ? 2 : 1} className="calendar-report-person">
                      Admin / user (scheduler)
                    </th>
                    <th scope="col" rowSpan={showStages ? 2 : 1}>
                      Scheduled interviews
                    </th>
                    {handlers.map(({ key, label }) => (
                      <th scope="col" rowSpan={showStages ? 2 : 1} key={key}>
                        {label}
                      </th>
                    ))}
                    {showStages &&
                      handlers.map(({ key, stageLabel }) => (
                        <th
                          scope="colgroup"
                          colSpan={stageColumns.length}
                          key={key}
                          className="calendar-report-handler-header"
                        >
                          {stageLabel}
                        </th>
                      ))}
                  </tr>
                  {showStages && (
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
                  )}
                </thead>
                <tbody>
                  <tr className="calendar-report-grand-total">
                    <th scope="row">Total</th>
                    <ReportCountCells
                      counts={report.totals}
                      stageColumns={stageColumns}
                      showStages={showStages}
                    />
                  </tr>
                </tbody>
                {report.byAdmin.map((admin) => (
                  <tbody key={admin.id} aria-label={`Admin ${admin.name}`}>
                    <tr className="calendar-report-admin-row">
                      <th scope="row">
                        <strong>{admin.name}</strong>
                        <small>Admin total</small>
                      </th>
                      <ReportCountCells
                        counts={admin.counts}
                        stageColumns={stageColumns}
                        showStages={showStages}
                      />
                    </tr>
                    {admin.users.map((user) => (
                      <tr key={user.id} className="calendar-report-user-row">
                        <th scope="row">
                          <strong>{user.name}</strong>
                          <small>{user.id === admin.id ? 'Admin' : 'User'}</small>
                        </th>
                        <ReportCountCells
                          counts={user.counts}
                          stageColumns={stageColumns}
                          showStages={showStages}
                        />
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          ) : (
            <Empty
              title="No interviews in this period"
              description="Choose another date range or adjust the calendar filters to see a report."
            />
          )}
          {showStages && hasOther && (
            <p className="calendar-report-note">
              Other includes custom steps with names other than Phone call, Intro, Tech, or Final.
            </p>
          )}
        </>
      )}
    </>
  );
}

function CandidateReport({ candidates }: { candidates: CalendarReportCandidate[] }) {
  const hasOther = candidates.some((candidate) => candidate.counts.other > 0);
  const columns = [
    ...stages,
    ...(hasOther ? [{ key: 'other' as const, label: 'Other' }] : []),
    { key: 'total' as const, label: 'Total' },
  ];
  return (
    <>
      <p className="calendar-report-note">
        Interviews scheduled for each candidate across all users in this report. Interviews attended
        by members themselves are excluded.
      </p>
      {candidates.length ? (
        <div
          className="table-scroll calendar-report-scroll"
          role="region"
          aria-label="Interview report by candidate"
          tabIndex={0}
        >
          <table className="calendar-report-table" aria-label="Interviews by candidate">
            <thead>
              <tr>
                <th scope="col" className="calendar-report-person">
                  Candidate
                </th>
                {columns.map(({ key, label }) => (
                  <th key={key} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="calendar-report-grand-total">
                <th scope="row">Total</th>
                {columns.map(({ key }) => (
                  <td
                    key={key}
                    className={key === 'total' ? 'calendar-report-total-cell' : undefined}
                  >
                    <ReportNumber
                      value={candidates.reduce(
                        (total, candidate) => total + candidate.counts[key],
                        0,
                      )}
                    />
                  </td>
                ))}
              </tr>
              {candidates.map((candidate) => (
                <tr key={candidate.id}>
                  <th scope="row">
                    <strong>{candidate.name}</strong>
                    {candidate.position && <small>{candidate.position}</small>}
                  </th>
                  {columns.map(({ key }) => (
                    <td
                      key={key}
                      className={key === 'total' ? 'calendar-report-total-cell' : undefined}
                    >
                      <ReportNumber value={candidate.counts[key]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title="No candidate interviews in this period"
          description="Choose another date range or adjust the calendar filters to see interviews scheduled for candidates."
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
