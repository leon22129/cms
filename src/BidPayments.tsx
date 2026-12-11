import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BellRing,
  CheckCircle2,
  Copy,
  Eye,
  Pencil,
  Plus,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type { BidPaymentMember, BidPaymentRequest } from '../shared/types';
import {
  bidPaymentCurrencies,
  bidPaymentNetworks,
  paymentAmount,
  paymentAmountPattern,
  sumPaymentAmounts,
} from '../shared/financial';
import { formatInZone } from '../shared/time';
import { api, refreshData } from './api';
import { copyText } from './clipboard';
import { useAuth, useData, useTimeZone, useToast } from './hooks';
import { Empty, ErrorState, Field, FormFooter, Loading, Modal, submitHandler } from './components';
import './financial.css';

export function useBidPayments<T extends BidPaymentRequest = BidPaymentRequest>(path: string) {
  const result = useData<T[]>(path);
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
      onClick={async (event) => {
        try {
          await copyText(payment.walletAddress, event.currentTarget);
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
        <dt>Requested by</dt>
        <dd>
          <strong>{payment.requesterName}</strong>
          <small>{payment.requesterEmail}</small>
        </dd>
      </div>
      <div>
        <dt>{payment.allocations.length > 1 ? 'Total payment' : 'Payment'}</dt>
        <dd>
          <strong>{paymentAmount(payment.amount, payment.currency)}</strong>
          <small>{payment.network}</small>
        </dd>
      </div>
      {payment.allocations.length > 1 && (
        <div className="bid-payment-breakdown">
          <dt>Members and amounts</dt>
          <dd>
            <ul>
              {payment.allocations.map((allocation) => (
                <li key={allocation.id}>
                  <span>{allocation.memberName}</span>
                  <strong>{paymentAmount(allocation.amount, payment.currency)}</strong>
                </li>
              ))}
            </ul>
          </dd>
        </div>
      )}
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
      {payment.status === 'DENIED' && payment.processedAt && (
        <div className="bid-payment-denial">
          <p>
            Denied by {payment.deniedByName} ·{' '}
            {formatInZone(payment.processedAt, timeZone, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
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
        {payment.allocations.length > 1 && ` + ${payment.allocations.length - 1}`}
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

function MyPaymentRequestsTable({
  payments,
  onEdit,
  onRemove,
}: {
  payments: BidPaymentRequest[];
  onEdit: (payment: BidPaymentRequest) => void;
  onRemove: (payment: BidPaymentRequest) => void;
}) {
  const { user } = useAuth();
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
          <col className="request-actions-column" />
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
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={payment.id} className={`is-${payment.status.toLowerCase()}`}>
              <td title={`${payment.requesterName} (${payment.requesterEmail})`}>
                {payment.requesterName}
              </td>
              <td
                className="request-amount"
                title={paymentAmount(payment.amount, payment.currency)}
              >
                {paymentAmount(payment.amount, '').trim()}
                {payment.allocations.length > 1 && (
                  <small className="bid-payment-share">
                    Your share:{' '}
                    {paymentAmount(
                      payment.allocations.find((row) => row.memberId === user!.id)?.amount || '0',
                      '',
                    ).trim()}
                  </small>
                )}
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
                <div className="bid-payment-request-actions">
                  <PaymentDetailsButton payment={payment} />
                  {payment.status === 'PENDING' && payment.requesterId === user?.id && (
                    <>
                      <button
                        type="button"
                        className="icon-button"
                        title="Edit payment request"
                        aria-label={`Edit payment request for ${payment.requesterName}`}
                        onClick={() => onEdit(payment)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-button btn-danger-text"
                        title="Remove payment request"
                        aria-label={`Remove payment request for ${payment.requesterName}`}
                        onClick={() => onRemove(payment)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RequestPaymentForm({
  payment,
  onClose,
}: {
  payment?: BidPaymentRequest;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const {
    data: choices,
    loading: membersLoading,
    error: membersError,
    retry: reloadMembers,
  } = useData<BidPaymentMember[]>('/bid-payment-members');
  const [members, setMembers] = useState<{ key: number; memberId: string; amount: string }[]>(() =>
    (payment?.allocations || [])
      .filter((allocation) => allocation.memberId !== user!.id)
      .map((allocation, key) => ({
        key,
        memberId: allocation.memberId || allocation.id,
        amount: paymentAmount(allocation.amount, '').trim(),
      })),
  );
  const nextMemberKey = useRef(members.length);
  const [requestId] = useState(() => {
    // getRandomValues also works when the workspace is opened over a home LAN's HTTP URL.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  });
  const [form, setForm] = useState({
    amount: paymentAmount(
      payment?.allocations.find((row) => row.memberId === user!.id)?.amount || '',
      '',
    ).trim(),
    currency: payment?.currency || bidPaymentCurrencies[0],
    network: payment?.network || bidPaymentNetworks[0],
    walletAddress: payment?.walletAddress || '',
    reason: payment?.reason || '',
  });
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const total = sumPaymentAmounts([form.amount, ...members.map((member) => member.amount)]);
  const updateMember = (key: number, field: 'memberId' | 'amount', value: string) =>
    setMembers((rows) => rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal
      title={payment ? 'Edit payment request' : 'Request bid payment'}
      subtitle={`Requested by ${user!.name}`}
      onClose={close}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current || !total) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api(payment ? `/bid-payment-requests/${payment.id}` : '/bid-payment-requests', {
              method: payment ? 'PUT' : 'POST',
              body: JSON.stringify({
                ...(payment ? { expectedVersion: payment.version } : { requestId }),
                ...form,
                members: members.map(({ memberId, amount }) => ({ memberId, amount })),
              }),
            });
            refreshData();
            toast(payment ? 'Payment request updated.' : 'Bid payment requested.');
            onClose();
          } catch (e) {
            setError((e as Error).message);
            if (payment) refreshData();
          } finally {
            busy.current = false;
            setSaving(false);
          }
        })}
      >
        <div className="modal-body">
          <div className="form-grid">
            <Field label="Your amount *" hint={user!.name}>
              <input
                required
                inputMode="decimal"
                aria-label="Payment amount"
                pattern={paymentAmountPattern.source.slice(1, -1)}
                placeholder="0.00"
                value={form.amount}
                disabled={saving}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </Field>
            <Field label="Currency *">
              <select
                required
                aria-label="Payment currency"
                value={form.currency}
                disabled={saving}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              >
                {bidPaymentCurrencies.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="bid-payment-members">
            {members.map((member, index) => (
              <div className="bid-payment-member-row" key={member.key}>
                <Field label={`Member ${index + 2}`}>
                  <select
                    required
                    aria-label={`Member ${index + 2}`}
                    value={member.memberId}
                    disabled={saving}
                    onChange={(event) => updateMember(member.key, 'memberId', event.target.value)}
                  >
                    <option value="">Select a member</option>
                    {member.memberId &&
                      !choices?.some((choice) => choice.id === member.memberId) && (
                        <option value={member.memberId} disabled>
                          {payment?.allocations.find(
                            (row) => (row.memberId || row.id) === member.memberId,
                          )?.memberName || 'Member'}
                          {membersLoading ? '' : ' (unavailable)'}
                        </option>
                      )}
                    {(choices || [])
                      .filter(
                        (choice) =>
                          choice.id === member.memberId ||
                          !members.some((row) => row.memberId === choice.id),
                      )
                      .map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Amount *">
                  <input
                    required
                    aria-label={`Amount for member ${index + 2}`}
                    inputMode="decimal"
                    pattern={paymentAmountPattern.source.slice(1, -1)}
                    placeholder="0.00"
                    value={member.amount}
                    disabled={saving}
                    onChange={(event) => updateMember(member.key, 'amount', event.target.value)}
                  />
                </Field>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove member ${index + 2}`}
                  disabled={saving}
                  onClick={() => setMembers((rows) => rows.filter((row) => row.key !== member.key))}
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-small"
              disabled={
                saving ||
                membersLoading ||
                !choices?.length ||
                members.length >= Math.min(49, choices.length)
              }
              onClick={() =>
                setMembers((rows) => [
                  ...rows,
                  { key: nextMemberKey.current++, memberId: '', amount: '' },
                ])
              }
            >
              <Plus size={16} /> Add member
            </button>
            {membersError && <ErrorState message={membersError} retry={reloadMembers} />}
            <div className="bid-payment-total">
              <span>Total payment</span>
              <output aria-label="Total payment">
                {total ? paymentAmount(total, form.currency).trim() : '—'}
              </output>
            </div>
            {members.length > 0 && (
              <small>
                One payment to the wallet below, with a separate record for each member.
              </small>
            )}
          </div>
          <Field label="Wallet network *">
            <select
              required
              aria-label="Wallet network *"
              value={form.network}
              disabled={saving}
              onChange={(e) => setForm({ ...form, network: e.target.value })}
            >
              {bidPaymentNetworks.map((network) => (
                <option key={network} value={network}>
                  {network}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Wallet address *">
            <textarea
              required
              aria-label="Wallet address *"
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
              aria-label="Reason *"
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
        <FormFooter
          saving={saving}
          disabled={!total || members.some((member) => !member.memberId)}
          onClose={close}
          label={payment ? 'Save changes' : 'Submit request'}
        />
      </form>
    </Modal>
  );
}

function RemovePaymentForm({
  payment,
  onClose,
}: {
  payment: BidPaymentRequest;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  const toast = useToast();
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal title="Remove payment request" onClose={close}>
      <form
        onSubmit={submitHandler(async () => {
          if (busy.current) return;
          busy.current = true;
          setSaving(true);
          setError('');
          try {
            await api(`/bid-payment-requests/${payment.id}`, {
              method: 'DELETE',
              body: JSON.stringify({ expectedVersion: payment.version }),
            });
            refreshData();
            toast('Payment request removed.');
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
          <p>
            This removes the pending request for all included members. This action cannot be undone.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <FormFooter saving={saving} onClose={close} label="Remove request" />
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
              body: JSON.stringify({
                transactionReference: reference,
                expectedVersion: payment.version,
              }),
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
              body: JSON.stringify({ note, expectedVersion: payment.version }),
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
  const requests = data?.filter((payment) => payment.status === 'PENDING');
  const [requesting, setRequesting] = useState(false);
  const [editing, setEditing] = useState<BidPaymentRequest | null>(null);
  const [removing, setRemoving] = useState<BidPaymentRequest | null>(null);
  return (
    <>
      <section
        className={`panel bid-payment-panel my-bid-payment-requests${requests?.some((payment) => payment.status === 'PENDING') ? ' has-pending' : ''}`}
        aria-labelledby="my-bid-payments-title"
      >
        <div className="panel-heading">
          <div>
            <h2 id="my-bid-payments-title">
              <Wallet size={18} /> My payment requests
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
        ) : !requests?.length ? (
          <Empty
            title="No payment requests yet"
            description="Add the payment amount, wallet address, and reason to submit a request."
          />
        ) : (
          <MyPaymentRequestsTable payments={requests} onEdit={setEditing} onRemove={setRemoving} />
        )}
      </section>
      {requesting && <RequestPaymentForm onClose={() => setRequesting(false)} />}
      {editing && <RequestPaymentForm payment={editing} onClose={() => setEditing(null)} />}
      {removing && <RemovePaymentForm payment={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}
