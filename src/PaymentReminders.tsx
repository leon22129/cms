import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, CheckCircle2, XCircle } from 'lucide-react';
import type { Job, PaymentStatus } from '../shared/types';
import { labels } from '../shared/types';
import { paymentReminderJobs } from '../shared/ownership';
import { comparePaymentReminders, confirmedPaymentsForDay, paymentReminders } from '../shared/pay';
import { formatDate, formatInZone } from '../shared/time';
import { api, refreshData } from './api';
import { useAuth, useToast } from './hooks';
import { Field, FormFooter, Modal, submitHandler } from './components';

const payDateLabel = (date: string) =>
  formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });

function PaymentJobDetails({ job }: { job: Job }) {
  return (
    <div className="payday-alert-job">
      <strong title={job.company}>{job.company}</strong>
      <span title={job.role}>{job.role}</span>
      {job.profileName && (
        <small className="payment-profile" title={`Profile: ${job.profileName}`}>
          Profile:{' '}
          {job.profileId ? (
            <Link className="payment-profile-badge" to={`/profiles/${job.profileId}`}>
              {job.profileName}
            </Link>
          ) : (
            <span className="payment-profile-badge">{job.profileName}</span>
          )}
        </small>
      )}
      {job.employmentType && (
        <small title={labels[job.employmentType]}>{labels[job.employmentType]}</small>
      )}
      <small className="payment-owner" title={`Owner: ${job.ownerName}`}>
        Owner: <span className="payment-owner-badge">{job.ownerName}</span>
      </small>
      {job.candidateName && (
        <small title={`Candidate: ${job.candidateName}`}>Candidate: {job.candidateName}</small>
      )}
      {job.bankName && (
        <small className="payment-bank" title={`Bank: ${job.bankName}`}>
          Bank: <span className="payment-bank-badge">{job.bankName}</span>
        </small>
      )}
    </div>
  );
}

export function PaymentReminders({
  jobs,
  today,
  timeZone,
}: {
  jobs: Job[];
  today: string;
  timeZone: string;
}) {
  const { user } = useAuth();
  const canDecide = user?.role === 'SUPER_ADMIN';
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [rejection, setRejection] = useState<{
    job: Job;
    payDate: string;
    expectedStatus: PaymentStatus | 'PENDING';
  } | null>(null);
  const [comment, setComment] = useState('');
  const busy = useRef(false);
  const toast = useToast();
  if (!user) return null;

  const ownJobs = paymentReminderJobs(jobs, user);
  const alerts = ownJobs
    .flatMap((job) => paymentReminders(job, today).map((reminder) => ({ job, ...reminder })))
    .sort(
      (a, b) => comparePaymentReminders(a, b, today) || a.job.company.localeCompare(b.job.company),
    );
  const confirmed = ownJobs
    .flatMap((job) =>
      confirmedPaymentsForDay(job.payments, today, timeZone, job.paymentTrackingStartDate).map(
        (payment) => ({
          job,
          ...payment,
        }),
      ),
    )
    .sort(
      (a, b) => b.payDate.localeCompare(a.payDate) || a.job.company.localeCompare(b.job.company),
    );

  async function decide(
    job: Job,
    payDate: string,
    status: PaymentStatus,
    expectedStatus: PaymentStatus | 'PENDING',
    rejectionComment?: string,
  ) {
    if (!canDecide || busy.current) return false;
    busy.current = true;
    setSaving(`${job.id}:${payDate}`);
    setError('');
    try {
      await api(`/jobs/${job.id}/payments/${payDate}`, {
        method: 'PUT',
        body: JSON.stringify({ status, expectedStatus, rejectionComment }),
      });
      toast(status === 'CONFIRMED' ? 'Payment confirmed.' : 'Payment marked as rejected.');
      refreshData();
      return true;
    } catch (e) {
      setError((e as Error).message);
      // Refresh after a conflict or uncertain network result before another decision.
      refreshData();
      return false;
    } finally {
      busy.current = false;
      setSaving(null);
    }
  }

  function requestRejection(job: Job, payDate: string, expectedStatus: PaymentStatus | 'PENDING') {
    setComment('');
    setError('');
    setRejection({ job, payDate, expectedStatus });
  }
  function closeRejection() {
    if (!busy.current) {
      setRejection(null);
      setError('');
    }
  }

  if (!alerts.length && !confirmed.length) return null;
  return (
    <div className="payment-sections">
      {error && !rejection && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <section className="payday-alerts" aria-labelledby="payday-alert-title">
        <div className="payday-alert-heading">
          <BellRing size={21} aria-hidden="true" />
          <div>
            <h2 id="payday-alert-title">
              Payday reminders <span>{alerts.length}</span>
            </h2>
            <p>Unconfirmed payments · Rejected first, then dates closest to today · {timeZone}</p>
          </div>
        </div>
        <div className="visually-hidden" role="status">
          {alerts.length} payment reminders. {confirmed.length} confirmed payments.
        </div>
        {!alerts.length ? (
          <p className="payment-empty">No payments need attention right now.</p>
        ) : (
          <ul className="payday-alert-list">
            {alerts.map(({ job, payDate, status, tone, label }) => (
              <li key={`${job.id}:${payDate}`} className={`payday-alert-item payday-${tone}`}>
                <PaymentJobDetails job={job} />
                <div className="payday-alert-date">
                  <span className={`payday-badge ${tone}`}>{label}</span>
                  <time dateTime={payDate}>{payDateLabel(payDate)}</time>
                  {status === 'REJECTED' && (
                    <small className="payment-failure-note visually-hidden">
                      Payment failed · Needs attention
                    </small>
                  )}
                  {canDecide && (
                    <div className="payment-actions">
                      <button
                        className="btn payment-confirm"
                        disabled={saving !== null}
                        aria-label={`Confirm payment for ${job.company} on ${payDateLabel(payDate)}`}
                        onClick={() => void decide(job, payDate, 'CONFIRMED', status)}
                      >
                        <CheckCircle2 size={15} aria-hidden="true" /> Confirmed
                      </button>
                      {status !== 'REJECTED' && (
                        <button
                          className="btn payment-reject"
                          disabled={saving !== null}
                          aria-label={`Reject payment for ${job.company} on ${payDateLabel(payDate)}`}
                          onClick={() => requestRejection(job, payDate, status)}
                        >
                          <XCircle size={15} aria-hidden="true" /> Rejected
                        </button>
                      )}
                    </div>
                  )}
                  {saving === `${job.id}:${payDate}` && (
                    <small role="status">Saving payment…</small>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {confirmed.length > 0 && (
        <section
          className="payday-alerts confirmed-payments"
          aria-labelledby="confirmed-payment-title"
        >
          <div className="payday-alert-heading">
            <CheckCircle2 size={21} aria-hidden="true" />
            <div>
              <h2 id="confirmed-payment-title">
                Confirmed payments <span>{confirmed.length}</span>
              </h2>
              <p>Payments confirmed today · {timeZone}</p>
            </div>
          </div>
          <ul className="payday-alert-list">
            {confirmed.map(({ job, payDate, updatedAt, updatedByName }) => {
              const reviewedLabel = `${updatedByName || 'Former member'} · ${formatInZone(
                updatedAt,
                timeZone,
                {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                },
              )}`;
              return (
                <li key={`${job.id}:${payDate}`} className="payday-alert-item payday-confirmed">
                  <PaymentJobDetails job={job} />
                  <div className="payday-alert-date">
                    <span className="payday-badge confirmed">
                      <CheckCircle2 size={13} aria-hidden="true" /> Payment confirmed
                    </span>
                    <time dateTime={payDate}>{payDateLabel(payDate)}</time>
                    <small className="payment-reviewed" title={reviewedLabel}>
                      {reviewedLabel}
                    </small>
                    {canDecide && (
                      <button
                        className="payment-correction"
                        disabled={saving !== null}
                        aria-label={`Mark payment for ${job.company} on ${payDateLabel(payDate)} as rejected`}
                        onClick={() => requestRejection(job, payDate, 'CONFIRMED')}
                      >
                        Mark rejected
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {rejection && (
        <Modal
          title="Reject job payment"
          className="job-payment-rejection-modal"
          subtitle={`${rejection.job.ownerName} will receive your comment in their notification.`}
          onClose={closeRejection}
        >
          <form
            onSubmit={submitHandler(async () => {
              if (!comment.trim()) return;
              const saved = await decide(
                rejection.job,
                rejection.payDate,
                'REJECTED',
                rejection.expectedStatus,
                comment.trim(),
              );
              if (saved) setRejection(null);
            })}
          >
            <div className="modal-body">
              <p>
                {rejection.job.company} · {rejection.job.role} · {payDateLabel(rejection.payDate)}
              </p>
              <Field label="Rejection comment *" hint="Explain why this job payment was rejected.">
                <textarea
                  required
                  maxLength={2000}
                  rows={4}
                  value={comment}
                  disabled={saving !== null}
                  onChange={(event) => setComment(event.target.value)}
                />
              </Field>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </div>
            <FormFooter
              saving={saving !== null}
              disabled={!comment.trim()}
              onClose={closeRejection}
              label="Reject payment"
            />
          </form>
        </Modal>
      )}
    </div>
  );
}
