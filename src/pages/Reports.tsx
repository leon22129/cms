import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Clock3,
  FileText,
  Pencil,
  Plus,
  Send,
  Settings,
  Trash2,
} from 'lucide-react';
import type {
  ReportAnswerSnapshot,
  ReportAnswerValue,
  ReportField,
  ReportFieldType,
  ReportScope,
  ReportSettings,
  ReportSubmission,
  ReportType,
  ReportsDashboard,
} from '../../shared/types';
import { labels } from '../../shared/types';
import { formatDate, formatInZone, validDateKey, weekStart } from '../../shared/time';
import { api, refreshData } from '../api';
import { useAuth, useData, useToast } from '../hooks';
import {
  Avatar,
  Empty,
  ErrorState,
  Field,
  FormFooter,
  Loading,
  Modal,
  PageHeader,
  submitHandler,
} from '../components';
import '../reports.css';

const reportTypes: ReportType[] = ['DAILY', 'WEEKLY'];
const fieldTypes: ReportFieldType[] = ['TEXT', 'NUMBER', 'BOOLEAN'];

function dayOfWeek(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function addDays(date: string, amount: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + amount);
  return result.toISOString().slice(0, 10);
}

function defaultReportDate(type: ReportType, today: string) {
  const day = dayOfWeek(today);
  if (type === 'WEEKLY') return day === 5 ? today : addDays(today, -((day + 2) % 7 || 7));
  if (day >= 1 && day <= 5) return today;
  return addDays(today, day === 0 ? -2 : -1);
}

function reportDateHint(type: ReportType, date: string) {
  const day = dayOfWeek(date);
  if (!validDateKey(date)) return 'Choose a valid report date.';
  if (type === 'WEEKLY')
    return day === 5 ? 'Weekly report date.' : 'Weekly reports are sent on Friday.';
  return day >= 1 && day <= 5 ? 'Weekday report date.' : 'Daily reports are sent on weekdays.';
}

function ReportTypeBadge({ type }: { type: ReportType }) {
  return <span className={`badge report-type-${type.toLowerCase()}`}>{labels[type]}</span>;
}

function isAnswerSnapshots(answers: ReportSubmission['answers']): answers is ReportAnswerSnapshot[] {
  return Array.isArray(answers);
}

function answersForForm(
  submission: ReportSubmission | undefined,
  fields: ReportField[],
): Record<string, ReportAnswerValue> {
  if (!submission) return {};
  if (isAnswerSnapshots(submission.answers)) {
    return Object.fromEntries(
      submission.answers
        .filter((answer) => fields.some((field) => field.id === answer.fieldId))
        .map((answer) => [answer.fieldId, answer.value]),
    );
  }
  const answerRecord = submission.answers;
  return Object.fromEntries(
    fields
      .map((field) => {
        const value = answerRecord[field.id] ?? answerRecord[field.label];
        return value === undefined ? null : ([field.id, value] as const);
      })
      .filter((entry): entry is readonly [string, ReportAnswerValue] => entry !== null),
  );
}

function answerRowsForDisplay(submission: ReportSubmission, fields: Map<string, ReportField>) {
  if (isAnswerSnapshots(submission.answers)) {
    return submission.answers
      .map((answer, index) => ({
        key: `${answer.fieldId || answer.label}-${index}`,
        label: answer.label || fields.get(answer.fieldId)?.label || 'Removed field',
        value: answer.value,
        sortOrder: answer.sortOrder,
        index,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.index - b.index);
  }
  const answerRecord = submission.answers;
  const displayedKeys = new Set<string>();
  const orderedAnswers = [...fields.values()]
    .filter(
      (field) =>
        field.reportType === submission.reportType &&
        Object.prototype.hasOwnProperty.call(answerRecord, field.id),
    )
    .map((field) => {
      displayedKeys.add(field.id);
      return {
        key: field.id,
        label: field.label,
        value: answerRecord[field.id],
        sortOrder: field.sortOrder,
      };
    });
  const remainingAnswers = Object.entries(answerRecord)
    .filter(([fieldId]) => !displayedKeys.has(fieldId))
    .map(([fieldId, value], index) => ({
      key: fieldId,
      label: fields.get(fieldId)?.label || fieldId,
      value,
      sortOrder: fields.get(fieldId)?.sortOrder ?? Number.MAX_SAFE_INTEGER,
      index,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.index - b.index);
  return [...orderedAnswers, ...remainingAnswers];
}

function SubmissionForm({
  type,
  fields,
  settings,
  today,
  existing,
}: {
  type: ReportType;
  fields: ReportField[];
  settings: ReportSettings | null;
  today: string;
  existing: ReportSubmission[];
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(() => defaultReportDate(type, today));
  const saved = existing.find(
    (submission) =>
      submission.submitterId === user?.id &&
      submission.reportType === type &&
      submission.reportDate === date,
  );
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fieldSignature = fields.map((field) => field.id).join('|');
  useEffect(() => {
    setAnswers(answersForForm(saved, fields));
    setError('');
  }, [saved?.id, date, fieldSignature]);
  const setAnswer = (id: string, value: string | boolean) =>
    setAnswers((current) => ({ ...current, [id]: value }));
  const textAnswer = (id: string) => {
    const value = answers[id];
    return typeof value === 'string' ? value : '';
  };
  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await api('/reports/submissions', {
        method: 'POST',
        body: JSON.stringify({ reportType: type, reportDate: date, answers }),
      });
      refreshData();
      toast(`${labels[type]} report sent.`);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="report-submit-card" onSubmit={submitHandler(submit)}>
      <div className="report-submit-heading">
        <div>
          <ReportTypeBadge type={type} />
          <h3>{labels[type]} report</h3>
        </div>
        {settings && (
          <span className="report-due">
            <Clock3 size={14} />
            Due {settings.dueTime}
          </span>
        )}
      </div>
      <Field label="Report date" hint={reportDateHint(type, date)}>
        <input type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
      </Field>
      {!fields.length ? (
        <Empty
          title="No fields available"
          description="Your report fields have not been configured yet."
        />
      ) : (
        <div className="report-fields-stack">
          {fields.map((field) =>
            field.fieldType === 'BOOLEAN' ? (
              <label className="report-check-field" key={field.id}>
                <input
                  type="checkbox"
                  checked={answers[field.id] === true}
                  onChange={(event) => setAnswer(field.id, event.target.checked)}
                />
                <span>
                  {field.label}
                  {field.required && ' *'}
                </span>
                {field.helpText && <small>{field.helpText}</small>}
              </label>
            ) : (
              <Field
                key={field.id}
                label={`${field.label}${field.required ? ' *' : ''}`}
                hint={field.helpText || undefined}
              >
                {field.fieldType === 'NUMBER' ? (
                  <input
                    type="number"
                    required={field.required}
                    value={textAnswer(field.id)}
                    onChange={(event) => setAnswer(field.id, event.target.value)}
                  />
                ) : (
                  <textarea
                    rows={3}
                    required={field.required}
                    maxLength={5000}
                    value={textAnswer(field.id)}
                    onChange={(event) => setAnswer(field.id, event.target.value)}
                  />
                )}
              </Field>
            ),
          )}
        </div>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="report-submit-footer">
        <span className="muted">{saved ? 'Saving updates the report already sent.' : ''}</span>
        <button className="btn btn-primary" disabled={saving || !fields.length}>
          <Send size={16} />
          {saving ? 'Sending...' : saved ? 'Update report' : 'Send report'}
        </button>
      </div>
    </form>
  );
}

function DueTimeForm({
  scope,
  settings,
}: {
  scope: ReportScope;
  settings: ReportSettings | null;
}) {
  const toast = useToast();
  const [dueTime, setDueTime] = useState(settings?.dueTime || '17:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setDueTime(settings?.dueTime || '17:00'), [settings?.dueTime]);
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api(`/reports/settings/${scope.toLowerCase()}`, {
        method: 'PUT',
        body: JSON.stringify({ dueTime }),
      });
      refreshData();
      toast('Report due time updated.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="report-due-form" onSubmit={submitHandler(save)}>
      <Field
        label="Due time"
        hint={
          scope === 'MEMBER'
            ? 'Members should send their daily and Friday weekly reports by this time.'
            : 'Admins should send their daily and Friday weekly reports by this time.'
        }
      >
        <input
          type="time"
          required
          value={dueTime}
          onChange={(event) => setDueTime(event.target.value)}
        />
      </Field>
      <button className="btn btn-secondary" disabled={saving || dueTime === settings?.dueTime}>
        {saving ? 'Saving...' : 'Save time'}
      </button>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

function FieldEditor({
  scope,
  field,
  onClose,
}: {
  scope: ReportScope;
  field?: ReportField;
  onClose: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState({
    reportType: field?.reportType || 'DAILY',
    label: field?.label || '',
    helpText: field?.helpText || '',
    fieldType: field?.fieldType || 'TEXT',
    required: field?.required ?? true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api(field ? `/reports/fields/${field.id}` : `/reports/fields/${scope.toLowerCase()}`, {
        method: field ? 'PUT' : 'POST',
        body: JSON.stringify(form),
      });
      refreshData();
      toast(field ? 'Report field updated.' : 'Report field added.');
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={field ? 'Edit report field' : 'Add report field'}
      subtitle={scope === 'MEMBER' ? 'Used by members in your team.' : 'Used by admins.'}
      onClose={onClose}
    >
      <form onSubmit={submitHandler(save)}>
        <div className="modal-body">
          <div className="form-grid">
            <Field label="Report">
              <select
                value={form.reportType}
                onChange={(event) => set('reportType', event.target.value)}
              >
                {reportTypes.map((type) => (
                  <option key={type} value={type}>
                    {labels[type]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Field type">
              <select
                value={form.fieldType}
                onChange={(event) => set('fieldType', event.target.value)}
              >
                {fieldTypes.map((type) => (
                  <option key={type} value={type}>
                    {type[0] + type.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Label *" className="span-2">
              <input
                autoFocus
                required
                maxLength={160}
                value={form.label}
                onChange={(event) => set('label', event.target.value)}
              />
            </Field>
            <Field label="Help text" className="span-2">
              <input
                maxLength={300}
                value={form.helpText}
                onChange={(event) => set('helpText', event.target.value)}
              />
            </Field>
            <label className="report-check-field span-2">
              <input
                type="checkbox"
                checked={form.required}
                onChange={(event) => set('required', event.target.checked)}
              />
              <span>Required field</span>
            </label>
          </div>
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <FormFooter
          onClose={onClose}
          saving={saving}
          label={field ? 'Save field' : 'Add field'}
        />
      </form>
    </Modal>
  );
}

function FieldsManager({
  scope,
  title,
  description,
  settings,
  fields,
}: {
  scope: ReportScope;
  title: string;
  description: string;
  settings: ReportSettings | null;
  fields: ReportField[];
}) {
  const toast = useToast();
  const [editor, setEditor] = useState<ReportField | 'new' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const sortedFields = [...fields].sort(
    (a, b) =>
      reportTypes.indexOf(a.reportType) - reportTypes.indexOf(b.reportType) ||
      a.sortOrder - b.sortOrder ||
      a.label.localeCompare(b.label) ||
      a.id.localeCompare(b.id),
  );
  const byReportType = new Map<ReportType, ReportField[]>(
    reportTypes.map((type) => [type, sortedFields.filter((field) => field.reportType === type)]),
  );
  const remove = async (field: ReportField) => {
    if (!window.confirm('Remove this report field from future reports?')) return;
    setRemoving(field.id);
    try {
      await api(`/reports/fields/${field.id}`, { method: 'DELETE' });
      refreshData();
      toast('Report field removed.');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setRemoving(null);
    }
  };
  const move = async (field: ReportField, direction: 'UP' | 'DOWN') => {
    setMoving(field.id);
    try {
      await api(`/reports/fields/${field.id}/order`, {
        method: 'POST',
        body: JSON.stringify({ direction }),
      });
      refreshData();
      toast('Report field order updated.');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setMoving(null);
    }
  };
  return (
    <section className="panel report-manager">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditor('new')}>
          <Plus size={16} /> Add field
        </button>
      </div>
      <DueTimeForm scope={scope} settings={settings} />
      <div className="report-field-groups">
        {reportTypes.map((type) => {
          const fieldsForType = byReportType.get(type) || [];
          return (
            <section className="report-field-group" key={type}>
              <div className="report-field-group-heading">
                <div>
                  <ReportTypeBadge type={type} />
                  <h3>{labels[type]} report fields</h3>
                </div>
                <span>
                  {fieldsForType.length} {fieldsForType.length === 1 ? 'field' : 'fields'}
                </span>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Type</th>
                      <th>Required</th>
                      <th>Order</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fieldsForType.map((field, position) => (
                      <tr key={field.id}>
                        <td>
                          <strong>{field.label}</strong>
                          {field.helpText && <small>{field.helpText}</small>}
                        </td>
                        <td>{field.fieldType[0] + field.fieldType.slice(1).toLowerCase()}</td>
                        <td>{field.required ? 'Yes' : 'No'}</td>
                        <td>
                          <div className="report-order-actions">
                            <button
                              type="button"
                              className="icon-button"
                              disabled={moving !== null || position <= 0}
                              onClick={() => void move(field, 'UP')}
                              aria-label={`Move ${field.label} up`}
                              title="Move up"
                            >
                              <ArrowUp size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              disabled={moving !== null || position === fieldsForType.length - 1}
                              onClick={() => void move(field, 'DOWN')}
                              aria-label={`Move ${field.label} down`}
                              title="Move down"
                            >
                              <ArrowDown size={15} />
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="report-row-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-small"
                              onClick={() => setEditor(field)}
                            >
                              <Pencil size={14} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-text btn-small"
                              disabled={removing !== null}
                              onClick={() => void remove(field)}
                            >
                              <Trash2 size={14} />{' '}
                              {removing === field.id ? 'Removing...' : 'Remove'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!fieldsForType.length && (
                      <tr>
                        <td colSpan={5}>
                          <span className="muted">No {labels[type].toLowerCase()} fields configured.</span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
      {editor && (
        <FieldEditor
          scope={scope}
          field={editor === 'new' ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
    </section>
  );
}

function SubmissionAnswers({
  submission,
  fields,
}: {
  submission: ReportSubmission;
  fields: Map<string, ReportField>;
}) {
  const answers = answerRowsForDisplay(submission, fields);
  if (!answers.length) return <span className="muted">No answers saved.</span>;
  return (
    <dl className="report-answer-list">
      {answers.map(({ key, label, value }) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value}</dd>
        </div>
      ))}
    </dl>
  );
}

function formatShortDate(date: string) {
  return formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });
}

function ReportHistoryPanel({
  title,
  description,
  submissions,
  fields,
  timeZone,
  today,
}: {
  title: string;
  description: string;
  submissions: ReportSubmission[];
  fields: ReportField[];
  timeZone: string;
  today: string;
}) {
  const [type, setType] = useState<ReportType>('DAILY');
  const [selectedDate, setSelectedDate] = useState(() => defaultReportDate('DAILY', today));
  const fieldMap = useMemo(() => new Map(fields.map((field) => [field.id, field])), [fields]);
  const safeDate = validDateKey(selectedDate) ? selectedDate : today;
  const weekFrom = weekStart(safeDate);
  const weekTo = addDays(weekFrom, 6);
  const rows = submissions.filter((submission) =>
    type === 'DAILY'
      ? submission.reportType === 'DAILY' && submission.reportDate === safeDate
      : submission.reportType === 'WEEKLY' &&
        submission.reportDate >= weekFrom &&
        submission.reportDate <= weekTo,
  );
  const groups = [...rows]
    .sort(
      (a, b) =>
        (a.recipientName || 'Super admins').localeCompare(b.recipientName || 'Super admins') ||
        a.submitterName.localeCompare(b.submitterName) ||
        b.updatedAt.localeCompare(a.updatedAt),
    )
    .reduce<
      Array<{
        id: string;
        name: string;
        senders: Array<{
          id: string;
          name: string;
          avatar: string;
          role: string;
          reports: ReportSubmission[];
        }>;
      }>
    >((list, submission) => {
      const groupId = submission.recipientId || 'super-admins';
      let group = list.find((item) => item.id === groupId);
      if (!group) {
        group = {
          id: groupId,
          name: submission.recipientName
            ? `Reports to ${submission.recipientName}`
            : 'Reports to super admins',
          senders: [],
        };
        list.push(group);
      }
      let sender = group.senders.find((item) => item.id === submission.submitterId);
      if (!sender) {
        sender = {
          id: submission.submitterId,
          name: submission.submitterName,
          avatar: submission.submitterAvatar,
          role: labels[submission.submitterRole],
          reports: [],
        };
        group.senders.push(sender);
      }
      sender.reports.push(submission);
      return list;
    }, []);
  const senderCount = groups.reduce((total, group) => total + group.senders.length, 0);
  const periodLabel =
    type === 'DAILY' ? formatShortDate(safeDate) : `${formatShortDate(weekFrom)} - ${formatShortDate(weekTo)}`;
  const emptyTitle =
    type === 'DAILY' ? 'No daily reports for this date' : 'No weekly reports for this week';
  const setReportType = (nextType: ReportType) => {
    setType(nextType);
    setSelectedDate(defaultReportDate(nextType, today));
  };
  const setRelativePeriod = (amount: number) => {
    if (type === 'DAILY') {
      setSelectedDate(addDays(today, amount));
      return;
    }
    setSelectedDate(addDays(weekStart(today), amount * 7));
  };
  return (
    <section className="panel report-history profile-analytics">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="tabs-row report-history-tabs">
        <div className="tabs" role="group" aria-label={`${title} report type`}>
          {reportTypes.map((reportType) => (
            <button
              type="button"
              key={reportType}
              className={type === reportType ? 'active' : ''}
              onClick={() => setReportType(reportType)}
            >
              {labels[reportType]}
            </button>
          ))}
        </div>
      </div>
      <div className="analytics-controls report-history-controls">
        <Field label={type === 'DAILY' ? 'Report date' : 'Week of'}>
          <input
            type="date"
            value={safeDate}
            onChange={(event) => setSelectedDate(event.target.value)}
          />
        </Field>
        <div className="analytics-presets report-period-presets">
          <button type="button" className="date-shortcut" onClick={() => setRelativePeriod(0)}>
            {type === 'DAILY' ? 'Today' : 'This week'}
          </button>
          <button type="button" className="date-shortcut" onClick={() => setRelativePeriod(-1)}>
            {type === 'DAILY' ? 'Yesterday' : 'Last week'}
          </button>
        </div>
      </div>
      <div className="report-history-period">
        <strong>{periodLabel}</strong>
        <span>
          {rows.length} {rows.length === 1 ? 'report' : 'reports'} from {senderCount}{' '}
          {senderCount === 1 ? 'sender' : 'senders'}
        </span>
      </div>
      {!rows.length ? (
        <Empty
          title={emptyTitle}
          description="Submitted reports for the selected period will appear here."
        />
      ) : (
        <div className="report-tiles">
          <p className="report-tiles-note">
            Showing {labels[type].toLowerCase()} reports for {periodLabel}.
          </p>
          {groups.map((group) => {
            const groupReportCount = group.senders.reduce(
              (total, sender) => total + sender.reports.length,
              0,
            );
            return (
              <section className="report-team" key={group.id}>
                <div className="report-team-heading">
                  <div className="report-team-title">
                    <h3>{group.name}</h3>
                    <span>
                      {group.senders.length} {group.senders.length === 1 ? 'sender' : 'senders'}
                    </span>
                  </div>
                  <dl className="report-team-totals" aria-label={`${group.name} totals`}>
                    <div>
                      <dt>Reports</dt>
                      <dd>{groupReportCount}</dd>
                    </div>
                    <div>
                      <dt>Senders</dt>
                      <dd>{group.senders.length}</dd>
                    </div>
                  </dl>
                </div>
                <ul className="report-user-grid" role="list" aria-label={`${group.name} senders`}>
                  {group.senders.map((sender) => (
                    <li className="stat-card report-user-tile" key={sender.id}>
                      <div className="report-user-heading">
                        <div>
                          <h4>{sender.name}</h4>
                          <span>
                            {sender.role} - {sender.reports.length}{' '}
                            {sender.reports.length === 1 ? 'report' : 'reports'}
                          </span>
                        </div>
                        <Avatar name={sender.name} photo={sender.avatar} size="small" />
                      </div>
                      <div className="report-tile-list">
                        {sender.reports.map((submission) => (
                          <article className="report-tile-entry" key={submission.id}>
                            <div className="report-tile-entry-heading">
                              <ReportTypeBadge type={submission.reportType} />
                              <span>{formatShortDate(submission.reportDate)}</span>
                            </div>
                            <small>
                              Sent{' '}
                              {formatInZone(submission.updatedAt, timeZone, {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}
                            </small>
                            <SubmissionAnswers submission={submission} fields={fieldMap} />
                          </article>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <div className="report-overall-totals">
            <strong>Total</strong>
            <dl className="report-team-totals" aria-label="Report totals">
              <div>
                <dt>Reports</dt>
                <dd>{rows.length}</dd>
              </div>
              <div>
                <dt>Senders</dt>
                <dd>{senderCount}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}

export function ReportsPage() {
  const { user } = useAuth();
  const { data, loading, error, retry } = useData<ReportsDashboard>('/reports');
  const memberSubmissions = data?.submissions.filter((item) => item.submitterRole === 'USER') || [];
  const adminSubmissions = data?.submissions.filter((item) => item.submitterRole === 'ADMIN') || [];
  return (
    <>
      <PageHeader
        eyebrow="REPORTING"
        title="Reports"
        description={
          user?.role === 'SUPER_ADMIN'
            ? 'Review reports from admins and members.'
            : user?.role === 'ADMIN'
              ? 'Send reports to super admins and review reports from your members.'
              : 'Send your daily and Friday weekly reports to your admin.'
        }
        actions={
          user?.role !== 'USER' && (
            <Link className="btn btn-secondary" to="/reports/settings">
              <Settings size={16} />
              Report settings
            </Link>
          )
        }
      />
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        data && (
          <div className="reports-page">
            {user?.role !== 'SUPER_ADMIN' && (
              <section className="panel report-submit-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Send report</h2>
                    <p>
                      Daily reports are weekdays. Weekly reports are due every Friday at the set
                      time.
                    </p>
                  </div>
                  <FileText size={20} />
                </div>
                <div className="report-submit-grid">
                  {reportTypes.map((type) => (
                    <SubmissionForm
                      key={type}
                      type={type}
                      today={data.today}
                      settings={user?.role === 'ADMIN' ? data.adminSettings : data.memberSettings}
                      fields={(user?.role === 'ADMIN' ? data.adminFields : data.memberFields).filter(
                        (field) => field.reportType === type,
                      )}
                      existing={data.submissions}
                    />
                  ))}
                </div>
              </section>
            )}
            {user?.role === 'SUPER_ADMIN' ? (
              <>
                <ReportHistoryPanel
                  title="Admin reports"
                  description="Daily and weekly reports admins sent to super admins."
                  submissions={adminSubmissions}
                  fields={data.fieldDirectory}
                  timeZone={data.timeZone}
                  today={data.today}
                />
                <ReportHistoryPanel
                  title="Member reports to admins"
                  description="Daily and weekly reports members sent to their admins."
                  submissions={memberSubmissions}
                  fields={data.fieldDirectory}
                  timeZone={data.timeZone}
                  today={data.today}
                />
              </>
            ) : (
              <ReportHistoryPanel
                title={user?.role === 'ADMIN' ? 'Team Report' : 'My report history'}
                description={
                  user?.role === 'ADMIN'
                    ? 'Reports received from members in your team.'
                    : 'Reports you sent to your admin.'
                }
                submissions={user?.role === 'ADMIN' ? memberSubmissions : data.submissions}
                fields={data.fieldDirectory}
                timeZone={data.timeZone}
                today={data.today}
              />
            )}
          </div>
        )
      )}
    </>
  );
}

export function ReportsSettingsPage() {
  const { user } = useAuth();
  const { data, loading, error, retry } = useData<ReportsDashboard>('/reports');
  return (
    <>
      <PageHeader
        eyebrow="REPORTING"
        title="Report settings"
        description={
          user?.role === 'SUPER_ADMIN'
            ? 'Configure the reports admins send to super admins.'
            : 'Configure the reports members send to you.'
        }
        actions={
          <Link className="btn btn-secondary" to="/reports">
            <ArrowLeft size={16} />
            Back to reports
          </Link>
        }
      />
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        data && (
          <div className="reports-page">
            {user?.role === 'ADMIN' && (
              <FieldsManager
                scope="MEMBER"
                title="Member report setup"
                description="Choose what members in your team answer and when they should send reports."
                settings={data.memberSettings}
                fields={data.memberFields}
              />
            )}
            {user?.role === 'SUPER_ADMIN' && (
              <FieldsManager
                scope="ADMIN"
                title="Admin report setup"
                description="Choose what admins answer and when they should send reports."
                settings={data.adminSettings}
                fields={data.adminFields}
              />
            )}
          </div>
        )
      )}
    </>
  );
}
