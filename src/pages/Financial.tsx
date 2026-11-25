import { useState } from 'react';
import type { BidPaymentTransaction } from '../../shared/types';
import { canViewFinancial, paymentAmount } from '../../shared/financial';
import { formatInZone } from '../../shared/time';
import { useAuth, useTimeZone } from '../hooks';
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

function FinancialTransactions({ groupOnly, ownOnly }: { groupOnly: boolean; ownOnly: boolean }) {
  const { data, loading, error, retry } = useBidPayments<BidPaymentTransaction>(
    '/financial/bid-payment-transactions',
  );
  const [search, setSearch] = useState('');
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
                {rows.map((payment) => (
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
                        {(payment.status === 'DENIED' ? payment.deniedAt : payment.processedAt) &&
                          formatInZone(
                            (payment.status === 'DENIED' ? payment.deniedAt : payment.processedAt)!,
                            timeZone,
                            {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            },
                          )}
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
      </section>
    </>
  );
}
