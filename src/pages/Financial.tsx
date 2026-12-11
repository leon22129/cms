import { useEffect, useState, type FormEvent } from 'react';
import type { BidPaymentTransaction, MemberSpendingSummary } from '../../shared/types';
import { canViewFinancial, paymentAmount, sumPaymentAmounts } from '../../shared/financial';
import { dateInZone, formatDate, formatInZone, validDateKey } from '../../shared/time';
import { queryString } from '../api';
import { useAuth, useCurrentTime, useData, useTimeZone } from '../hooks';
import { BidPaymentReminders, MyBidPaymentRequests, useBidPayments } from '../BidPayments';
import { Empty, ErrorState, Loading, PageHeader, SearchBox } from '../components';
import '../financial.css';

export function FinancialPage() {
  const { user } = useAuth();
  const canViewTransactions = canViewFinancial(user);
  const canReviewRequests = canViewTransactions && user?.isFinancial === true;
  const groupOnly = user?.role === 'ADMIN' && !user.isFinancial;
  const ownOnly = user?.role === 'USER' && !user.isFinancial;
  const canRequest = user?.role === 'ADMIN' || user?.role === 'USER';
  return (
    <>
      <PageHeader
        title="Financial"
        description={
          canReviewRequests
            ? 'Review payment requests, reminders, and transactions across all teams.'
            : groupOnly
              ? 'Request bid payments and review payment history for your group.'
              : canViewTransactions
                ? 'Review bid payment transactions across all teams.'
                : 'Request bid payments and review your payment history.'
        }
      />
      {canReviewRequests && <BidPaymentReminders />}
      {canRequest && <MyBidPaymentRequests key={user.id} />}
      {user && (user.role === 'SUPER_ADMIN' || user.isFinancial) && <MemberSpending />}
      {user && (
        <FinancialTransactions
          key={`${user.id}:${groupOnly}:${ownOnly}`}
          groupOnly={groupOnly}
          ownOnly={ownOnly}
        />
      )}
    </>
  );
}

const spendingPresetPeriods = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['this-week', 'This week'],
  ['last-week', 'Last week'],
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
] as const;
type SpendingPresetPeriod = (typeof spendingPresetPeriods)[number][0];
type SpendingPeriod = SpendingPresetPeriod | 'custom';

function spendingQuery(period: SpendingPeriod, timeZone: string, from: string, to: string) {
  return period === 'custom'
    ? queryString({ period, from, to, timeZone })
    : queryString({ period, timeZone });
}

function spendingPeriodLabel(period: SpendingPeriod, from: string, to: string) {
  if (period === 'custom') {
    const start = formatDate(from, { month: 'short', day: 'numeric', year: 'numeric' });
    const end = formatDate(to, { month: 'short', day: 'numeric', year: 'numeric' });
    return from === to ? start : `${start} - ${end}`;
  }
  return spendingPresetPeriods.find(([value]) => value === period)?.[1] ?? 'Selected period';
}

function spendingTotals(rows: MemberSpendingSummary[] | null) {
  const byCurrency = new Map<string, string[]>();
  for (const row of rows ?? []) {
    for (const item of row.spending) {
      byCurrency.set(item.currency, [...(byCurrency.get(item.currency) ?? []), item.amount]);
    }
  }
  return [...byCurrency.entries()]
    .map(([currency, amounts]) => {
      const amount = sumPaymentAmounts(amounts);
      return amount ? { currency, amount } : null;
    })
    .filter((item): item is { currency: string; amount: string } => item !== null)
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

const dollarCurrencies = new Set(['USD', 'USDC', 'USDT']);

function formatSpendingTotals(totals: { currency: string; amount: string }[]) {
  const dollarTotal = sumPaymentAmounts(
    totals
      .filter((item) => dollarCurrencies.has(item.currency.toUpperCase()))
      .map((item) => item.amount),
  );
  const cryptoTotals = totals.filter((item) => !dollarCurrencies.has(item.currency.toUpperCase()));
  const formatted = cryptoTotals.map(({ amount, currency }) => paymentAmount(amount, currency));
  if (dollarTotal) formatted.push(`$${dollarTotal}`);
  return formatted.length ? formatted.join(' / ') : 'No processed payments';
}

function MemberSpending() {
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  const [period, setPeriod] = useState<SpendingPeriod>('this-month');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [draftFrom, setDraftFrom] = useState(today);
  const [draftTo, setDraftTo] = useState(today);
  const [member, setMember] = useState<MemberSpendingSummary | null>(null);
  const path = `/financial/member-spending${spendingQuery(period, timeZone, customFrom, customTo)}`;
  const { data, loading, error, retry } = useData<MemberSpendingSummary[]>(path);
  const totals = spendingTotals(data);
  const customReady = validDateKey(draftFrom) && validDateKey(draftTo) && draftFrom <= draftTo;
  const periodLabel = spendingPeriodLabel(period, customFrom, customTo);
  const choosePeriod = (next: SpendingPresetPeriod) => {
    setPeriod(next);
    setMember(null);
  };
  const applyCustomRange = (event: FormEvent) => {
    event.preventDefault();
    if (!customReady) return;
    setCustomFrom(draftFrom);
    setCustomTo(draftTo);
    setPeriod('custom');
    setMember(null);
  };
  return (
    <section className="panel member-spending" aria-labelledby="member-spending-title">
      <div className="panel-heading">
        <div>
          <h2 id="member-spending-title">Member spending</h2>
          <p>Processed bid payments by member for the selected period.</p>
        </div>
      </div>
      <div className="spending-controls">
        <div className="spending-periods" role="group" aria-label="Spending period">
          {spendingPresetPeriods.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`btn btn-small${period === value ? ' btn-primary' : ''}`}
              aria-pressed={period === value}
              onClick={() => choosePeriod(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          className="spending-custom-range"
          aria-label="Custom spending range"
          onSubmit={applyCustomRange}
        >
          <label>
            <span>From</span>
            <input
              type="date"
              value={draftFrom}
              max={draftTo || undefined}
              onChange={(event) => setDraftFrom(event.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={draftTo}
              min={draftFrom || undefined}
              onChange={(event) => setDraftTo(event.target.value)}
            />
          </label>
          <button
            type="submit"
            className={`btn btn-small${period === 'custom' ? ' btn-primary' : ''}`}
            disabled={!customReady}
          >
            Apply range
          </button>
        </form>
      </div>
      <div className="spending-summary" aria-live="polite">
        <span>
          Period <strong>{periodLabel}</strong>
        </span>
        <span>
          Total spent{' '}
          <strong>{formatSpendingTotals(totals)}</strong>
        </span>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        <div className="table-scroll">
          <table className="data-table spending-table" aria-label="Member spending">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Spent</th>
                <th aria-label="View history" />
              </tr>
            </thead>
            <tbody>
              {data?.map((row) => (
                <tr key={row.memberId}>
                  <td data-label="Member">
                    <strong>{row.memberName}</strong>
                    <small>{row.memberEmail}</small>
                  </td>
                  <td data-label="Role">{row.role === 'ADMIN' ? 'Admin' : 'Member'}</td>
                  <td data-label="Spent" className="spending-amount">
                    {row.spending.length
                      ? row.spending.map(({ amount, currency }) => (
                          <strong key={currency}>{paymentAmount(amount, currency)}</strong>
                        ))
                      : 'No payments'}
                  </td>
                  <td className="spending-action">
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`View transaction history for ${row.memberName}`}
                      onClick={() => setMember(row)}
                    >
                      History
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {member && (
        <MemberSpendingHistory
          member={member}
          period={period}
          periodLabel={periodLabel}
          customFrom={customFrom}
          customTo={customTo}
          timeZone={timeZone}
        />
      )}
    </section>
  );
}

function MemberSpendingHistory({
  member,
  period,
  periodLabel,
  customFrom,
  customTo,
  timeZone,
}: {
  member: MemberSpendingSummary;
  period: SpendingPeriod;
  periodLabel: string;
  customFrom: string;
  customTo: string;
  timeZone: string;
}) {
  const path = `/financial/member-spending/${member.memberId}${spendingQuery(
    period,
    timeZone,
    customFrom,
    customTo,
  )}`;
  const { data, loading, error, retry } = useData<BidPaymentTransaction[]>(path);
  return (
    <div className="member-spending-history" aria-live="polite">
      <h3>
        {member.memberName}'s transaction history <span>{periodLabel}</span>
      </h3>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorState message={error} retry={retry} />
      ) : !data?.length ? (
        <Empty
          title="No processed payments"
          description="There are no payments for this member in this period."
        />
      ) : (
        <div className="table-scroll">
          <table
            className="data-table financial-table"
            aria-label={`${member.memberName} transaction history`}
          >
            <thead>
              <tr>
                <th>Date</th>
                <th>Reason</th>
                <th>Payment</th>
                <th>Transaction</th>
              </tr>
            </thead>
            <tbody>
              {data.map((payment) => (
                <tr key={payment.allocationId} className="is-processed">
                  <td data-label="Date">
                    {payment.processedAt &&
                      formatInZone(payment.processedAt, timeZone, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                  </td>
                  <td data-label="Reason">{payment.reason}</td>
                  <td data-label="Payment">
                    <strong>{paymentAmount(payment.amount, payment.currency)}</strong>
                    <small>{payment.network}</small>
                  </td>
                  <td data-label="Transaction">
                    <code>{payment.transactionReference || 'No reference provided'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FinancialTransactions({ groupOnly, ownOnly }: { groupOnly: boolean; ownOnly: boolean }) {
  const { data, loading, error, retry } = useBidPayments<BidPaymentTransaction>(
    '/financial/bid-payment-transactions',
  );
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const timeZone = useTimeZone();
  const title = groupOnly
    ? 'Group payment history'
    : ownOnly
      ? 'My payment history'
      : 'Bid payment transactions';
  const rows = data?.filter((payment) =>
    [
      payment.requesterName,
      payment.requesterEmail,
      payment.memberName,
      payment.memberEmail,
      payment.reason,
      payment.walletAddress,
      payment.currency,
      payment.network,
      payment.transactionReference,
      payment.transactionId,
      payment.processedByName,
      payment.deniedByName,
      payment.denialNote,
      payment.status,
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil((rows?.length || 0) / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows?.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => setPage(1), [search]);
  return (
    <>
      <section
        className="panel financial-transactions"
        id="bid-payment-transactions"
        aria-labelledby="bid-payment-transactions-title"
      >
        <div className="panel-heading">
          <div>
            <h2 id="bid-payment-transactions-title">{title}</h2>
            <p>
              {ownOnly
                ? 'Your processed and rejected bid payments.'
                : groupOnly
                  ? 'Processed and rejected bid payments for you and your group members.'
                  : 'Processed and rejected bid payments, including their decision details.'}
            </p>
          </div>
        </div>
        <div className="table-toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Search transactions…" />
        </div>
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} retry={retry} />
        ) : !rows?.length ? (
          <Empty
            title="No transactions to show"
            description={
              search
                ? 'Try another name, wallet address, or reference.'
                : ownOnly
                  ? 'Your processed and rejected payments will appear here.'
                  : groupOnly
                    ? 'Processed and rejected payments for your group will appear here.'
                    : 'Processed and rejected bid payments will appear here.'
            }
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table financial-table" aria-label={title}>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Reason</th>
                  <th>Payment</th>
                  <th>Wallet address</th>
                  <th>Status</th>
                  <th>Decided by</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows?.map((payment) => (
                  <tr key={payment.allocationId} className={`is-${payment.status.toLowerCase()}`}>
                    <td data-label="Member">
                      <strong>{payment.memberName}</strong>
                      <small>{payment.memberEmail}</small>
                      {payment.allocations.length > 1 && (
                        <small>Requested by {payment.requesterName}</small>
                      )}
                    </td>
                    <td data-label="Reason">{payment.reason}</td>
                    <td data-label="Payment">
                      <strong>{paymentAmount(payment.amount, payment.currency)}</strong>
                      <small>{payment.network}</small>
                    </td>
                    <td data-label="Wallet address">
                      <code>{payment.walletAddress}</code>
                    </td>
                    <td data-label="Status">
                      <strong>{payment.status === 'DENIED' ? 'Rejected' : 'Processed'}</strong>
                    </td>
                    <td data-label="Decided by">
                      <strong>
                        {payment.status === 'DENIED'
                          ? payment.deniedByName
                          : payment.processedByName}
                      </strong>
                      <small>
                        {payment.processedAt &&
                          formatInZone(payment.processedAt, timeZone, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                      </small>
                    </td>
                    <td data-label="Transaction">
                      {payment.status === 'DENIED' ? (
                        <span>Rejection note: {payment.denialNote}</span>
                      ) : (
                        <>
                          <code>{payment.transactionReference || 'No reference provided'}</code>
                          <small>Record: {payment.transactionId}</small>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!!rows?.length && pageCount > 1 && (
          <div className="table-pagination" aria-label="Transaction pages">
            <button
              type="button"
              className="btn btn-small"
              disabled={currentPage === 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </button>
            <span>
              Page {currentPage} of {pageCount}
            </span>
            <button
              type="button"
              className="btn btn-small"
              disabled={currentPage === pageCount}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </>
  );
}
