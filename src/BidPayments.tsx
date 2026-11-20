import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, CheckCircle2, Copy, Eye, Plus, Wallet, XCircle } from 'lucide-react';
import type { BidPaymentRequest } from '../shared/types';
import { paymentAmount } from '../shared/financial';
import { formatInZone } from '../shared/time';
import { api, refreshData } from './api';
import { useAuth, useData, useTimeZone, useToast } from './hooks';
import { Empty, ErrorState, Field, FormFooter, Loading, Modal, submitHandler } from './components';
import './financial.css';

export function useBidPayments(path: string) {
  const result = useData<BidPaymentRequest[]>(path);
  const retry = useRef(result.retry);
  retry.current = result.retry;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') retry.current();
    };
    const timer = setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return result;
}

function CopyWalletButton({ payment }: { payment: BidPaymentRequest }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="icon-button"
      title="Copy wallet address"
      aria-label={`Copy wallet address for ${payment.requesterName}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(payment.walletAddress);
          toast('Wallet address copied.');
        } catch {
          toast('Could not copy. Select the wallet address to copy it.', 'error');
        }
      }}
    >
      <Copy size={14} />
    </button>
  );
}

export function PaymentDetails({ payment }: { payment: BidPaymentRequest }) {
  return (
    <dl className="bid-payment-details">
      <div>
        <dt>Username</dt>
        <dd>
          <strong>{payment.requesterName}</strong>
          <small>{payment.requesterEmail}</small>
        </dd>
      </div>
      <div>
        <dt>Payment</dt>
        <dd>
          <strong>{paymentAmount(payment.amount, payment.currency)}</strong>
          <small>{payment.network}</small>
        </dd>
      </div>
      <div className="bid-payment-reason">
        <dt>Reason</dt>
        <dd>{payment.reason}</dd>
      </div>
      <div className="bid-payment-wallet">
        <dt>Wallet address</dt>
        <dd>
          <code>{payment.walletAddress}</code>
          <CopyWalletButton payment={payment} />
        </dd>
      </div>
    </dl>
  );
}

function PaymentOutcome({ payment }: { payment: BidPaymentRequest }) {
  const timeZone = useTimeZone();
  return (
    <>
      {payment.deniedAt && (
        <div className="bid-payment-denial">
          <p>
            Denied by {payment.deniedByName} ·{' '}
            {formatInZone(payment.deniedAt, timeZone, { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
          <strong>Rejection note</strong>
          <p>{payment.denialNote}</p>
        </div>
      )}
      {payment.processedAt && (
        <p className="bid-payment-processed">
          Processed by {payment.processedByName} ·{' '}
          {formatInZone(payment.processedAt, timeZone, { dateStyle: 'medium', timeStyle: 'short' })}
          {payment.transactionReference && (
            <>
              {' '}
              · Reference: <code>{payment.transactionReference}</code>
            </>
          )}
        </p>
      )}
    </>
  );
}

function RequestedAt({ at }: { at: string }) {
  const timeZone = useTimeZone();
  return (
    <time
      dateTime={at}
      title={`Requested ${formatInZone(at, timeZone, { dateStyle: 'medium', timeStyle: 'short' })}`}
    >
      {formatInZone(at, timeZone, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })}
    </time>
  );
}

function PaymentDetailsButton({ payment }: { payment: BidPaymentRequest }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="icon-button"
        title="View payment details"
        aria-label={`View payment details for ${payment.requesterName}`}
        onClick={() => setOpen(true)}
      >
        <Eye size={16} />
      </button>
      {open &&
        createPortal(
          <Modal title="Bid payment details" onClose={() => setOpen(false)}>
            <div className="modal-body">
              <PaymentDetails payment={payment} />
              <p className="bid-payment-processed">
                Requested <RequestedAt at={payment.createdAt} />
              </p>
              <PaymentOutcome payment={payment} />
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}

function PaymentSummary({ payment }: { payment: BidPaymentRequest }) {
  return (
    <div className="bid-payment-summary">
      <span
        className="bid-payment-name"
        title={`${payment.requesterName} (${payment.requesterEmail})`}
      >
        {payment.requesterName}
      </span>
      <span className="bid-payment-value" title={paymentAmount(payment.amount, payment.currency)}>
        {paymentAmount(payment.amount, payment.currency)}
      </span>
      <small className="bid-payment-network" title={payment.network}>
        {payment.network}
      </small>
      <span className="bid-payment-summary-reason" title={payment.reason}>
        {payment.reason}
      </span>
      <span className="bid-payment-summary-wallet">
        <small>Wallet:</small>
        <code title={payment.walletAddress}>{payment.walletAddress}</code>
        <CopyWalletButton payment={payment} />
      </span>
      <PaymentDetailsButton payment={payment} />
    </div>
  );
}

function MyPaymentRequestsTable({ payments }: { payments: BidPaymentRequest[] }) {
  return (
    <div
      className="bid-payment-request-scroll"
      role="region"
      aria-label="Bid payment requests table"
      tabIndex={0}
    >
      <table className="bid-payment-request-table" aria-labelledby="my-bid-payments-title">
        <colgroup>
          <col className="request-user-column" />
          <col className="request-amount-column" />
          <col className="request-currency-column" />
          <col className="request-network-column" />
          <col className="request-wallet-column" />
          <col />
          <col className="request-date-column" />
          <col className="request-status-column" />
          <col className="request-details-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">User</th>
            <th scope="col" className="request-amount">
              Amount
            </th>
            <th scope="col">Currency</th>
            <th scope="col">Wallet network</th>
            <th scope="col">Wallet address</th>
            <th scope="col">Reason</th>
            <th scope="col">Requested</th>
            <th scope="col" className="request-status">
              Status
            </th>
            <th scope="col">
              <span className="visually-hidden">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr
              key={payment.id}
              className={payment.status === 'PENDING' ? 'is-pending' : undefined}
            >
              <td title={`${payment.requesterName} (${payment.requesterEmail})`}>
                {payment.requesterName}
              </td>
              <td
                className="request-amount"
                title={paymentAmount(payment.amount, payment.currency)}
              >
                {paymentAmount(payment.amount, '').trim()}
              </td>
              <td title={payment.currency}>{payment.currency}</td>
              <td title={payment.network}>{payment.network}</td>
              <td>
                <span className="bid-payment-summary-wallet">
                  <code title={payment.walletAddress}>{payment.walletAddress}</code>
                  <CopyWalletButton payment={payment} />
                </span>
              </td>
              <td title={payment.reason}>{payment.reason}</td>
              <td>
                <RequestedAt at={payment.createdAt} />
              </td>
              <td className="request-status">
                <span
                  className={`badge ${payment.status === 'PROCESSED' ? 'badge-active' : payment.status === 'DENIED' ? 'badge-rejected' : 'badge-pending'}`}
                >
                  {payment.status === 'PROCESSED'
                    ? 'Processed'
                    : payment.status === 'DENIED'
                      ? 'Denied'
                      : 'Pending'}
                </span>
              </td>
              <td>
                <PaymentDetailsButton payment={payment} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RequestPaymentForm({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const [requestId] = useState(() => {
    // getRandomValues also works when the workspace is opened over a home LAN's HTTP URL.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  });
  const [form, setForm] = useState({
    amount: '',
    currency: '',
    network: '',
    walletAddress: '',
    reason: '',
  });
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal title="Request bid payment" subtitle={`Requested by ${user!.name}`} onClose={close}>
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api('/bid-payment-requests', {
              method: 'POST',
              body: JSON.stringify({ requestId, ...form }),
            });
            refreshData();
            toast('Bid payment requested.');
            onClose();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            busy.current = false;
            setSaving(false);
          }
        })}
      >
        <div className="modal-body">
          <div className="form-grid">
            <Field label="Payment amount *">
              <input
                required
                inputMode="decimal"
                aria-label="Payment amount"
                pattern="(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,18})?"
                placeholder="0.00"
                value={form.amount}
                disabled={saving}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </Field>
            <Field label="Currency *">
              <input
                required
                aria-label="Payment currency"
                maxLength={12}
                placeholder="e.g. USDT"
                value={form.currency}
                disabled={saving}
                onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
              />
            </Field>
          </div>
          <Field label="Wallet network *">
            <input
              required
              maxLength={80}
              placeholder="Enter the wallet network"
              value={form.network}
              disabled={saving}
              onChange={(e) => setForm({ ...form, network: e.target.value })}
            />
          </Field>
          <Field label="Wallet address *">
            <textarea
              required
              maxLength={500}
              rows={2}
              spellCheck={false}
              value={form.walletAddress}
              disabled={saving}
              onChange={(e) => setForm({ ...form, walletAddress: e.target.value })}
            />
          </Field>
          <Field label="Reason *">
            <textarea
              required
              maxLength={2000}
              rows={3}
              placeholder="What is this bid payment for?"
              value={form.reason}
              disabled={saving}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </Field>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter saving={saving} onClose={close} label="Submit request" />
      </form>
    </Modal>
  );
}

function ProcessPaymentForm({
  payment,
  onClose,
}: {
  payment: BidPaymentRequest;
  onClose: () => void;
}) {
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal
      title="Process bid payment"
      subtitle="Record a payment you have already sent."
      onClose={close}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current || !confirmed) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api(`/financial/bid-payment-requests/${payment.id}/process`, {
              method: 'POST',
              body: JSON.stringify({ transactionReference: reference }),
            });
            refreshData();
            toast('Payment processed and transaction saved.');
            onClose();
          } catch (e) {
            setError((e as Error).message);
            refreshData();
          } finally {
            busy.current = false;
            setSaving(false);
          }
        })}
      >
        <div className="modal-body">
          <PaymentDetails payment={payment} />
          <Field
            label="Transaction reference"
            hint="Add the transaction hash or payment reference, if available."
          >
            <input
              maxLength={250}
              value={reference}
              disabled={saving}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <label className="bid-payment-confirm">
            <input
              type="checkbox"
              required
              checked={confirmed}
              disabled={saving}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              I have sent {paymentAmount(payment.amount, payment.currency)} to this wallet.
            </span>
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter saving={saving} disabled={!confirmed} onClose={close} label="Process" />
      </form>
    </Modal>
  );
}

function RejectPaymentForm({
  payment,
  onClose,
}: {
  payment: BidPaymentRequest;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal
      title="Reject bid payment"
      className="bid-payment-rejection-modal"
      subtitle="The requester will receive your note with the denial notification."
      onClose={close}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current || !note.trim()) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api(`/financial/bid-payment-requests/${payment.id}/reject`, {
              method: 'POST',
              body: JSON.stringify({ note }),
            });
            refreshData();
            toast('Payment request denied and requester notified.');
            onClose();
          } catch (e) {
            setError((e as Error).message);
            refreshData();
          } finally {
            busy.current = false;
            setSaving(false);
          }
        })}
      >
        <div className="modal-body">
          <PaymentDetails payment={payment} />
          <Field label="Rejection note *" hint="Explain why this payment request is being denied.">
            <textarea
              required
              maxLength={2000}
              rows={4}
              value={note}
              disabled={saving}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter
          saving={saving}
          disabled={!note.trim()}
          onClose={close}
          label="Reject request"
        />
      </form>
    </Modal>
  );
}

export function BidPaymentReminders() {
  const { user } = useAuth();
  const { data, loading, error, retry } = useBidPayments('/financial/bid-payment-requests');
  const [processing, setProcessing] = useState<BidPaymentRequest | null>(null);
  const [rejecting, setRejecting] = useState<BidPaymentRequest | null>(null);
  return (
    <>
      <section
        className={`panel bid-payment-panel bid-payment-reminders${data?.length ? ' has-pending' : ''}`}
        aria-labelledby="bid-payment-reminders-title"
      >
        <div className="panel-heading">
          <div>
            <h2 id="bid-payment-reminders-title">
              <BellRing size={18} /> Bid payment reminders{' '}
              {data && <span className="count-bubble">{data.length}</span>}
            </h2>
          </div>
          <a className="text-link" href="#bid-payment-transactions" aria-label="View transactions">
            Transactions
          </a>
        </div>
        {error ? (
          <ErrorState message={error} retry={retry} />
        ) : !data && loading ? (
          <Loading />
        ) : !data?.length ? (
          <Empty
            title="No pending bid payments"
            description="New payment requests will appear here."
          />
        ) : (
          <ul className="bid-payment-list">
            {data.map((payment) => (
              <li key={payment.id}>
                <PaymentSummary payment={payment} />
                <div className="bid-payment-footer">
                  <RequestedAt at={payment.createdAt} />
                  {user?.isFinancial && (
                    <div className="bid-payment-actions">
                      <button
                        type="button"
                        className="btn bid-payment-reject btn-small"
                        aria-label={`Reject payment for ${payment.requesterName}`}
                        onClick={() => setRejecting(payment)}
                      >
                        <XCircle size={16} /> Reject
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        aria-label={`Process payment for ${payment.requesterName}`}
                        onClick={() => setProcessing(payment)}
                      >
                        <CheckCircle2 size={16} /> Process
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {processing && (
        <ProcessPaymentForm payment={processing} onClose={() => setProcessing(null)} />
      )}
      {rejecting && <RejectPaymentForm payment={rejecting} onClose={() => setRejecting(null)} />}
    </>
  );
}

export function MyBidPaymentRequests() {
  const { data, loading, error, retry } = useBidPayments('/bid-payment-requests');
  const [requesting, setRequesting] = useState(false);
  return (
    <>
      <section
        className={`panel bid-payment-panel my-bid-payment-requests${data?.some((payment) => payment.status === 'PENDING') ? ' has-pending' : ''}`}
        aria-labelledby="my-bid-payments-title"
      >
        <div className="panel-heading">
          <div>
            <h2 id="my-bid-payments-title">
              <Wallet size={18} /> My bid payment requests
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => setRequesting(true)}
          >
            <Plus size={16} /> Request bid payment
          </button>
        </div>
        {error ? (
          <ErrorState message={error} retry={retry} />
        ) : !data && loading ? (
          <Loading />
        ) : !data?.length ? (
          <Empty
            title="No payment requests yet"
            description="Add the payment amount, wallet address, and reason to submit a request."
          />
        ) : (
          <MyPaymentRequestsTable payments={data} />
        )}
      </section>
      {requesting && <RequestPaymentForm onClose={() => setRequesting(false)} />}
    </>
  );
}
