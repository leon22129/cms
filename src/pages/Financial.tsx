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
                : 'Request bid payments and track their status.'
        }
      />
      {canReviewRequests && <BidPaymentReminders />}
      {canRequest && <MyBidPaymentRequests key={user.id} />}
      {canViewTransactions && (
        <FinancialTransactions key={`${user!.id}:${groupOnly}`} groupOnly={groupOnly} />
      )}
    </>
  );
}

function FinancialTransactions({ groupOnly }: { groupOnly: boolean }) {
  const { data, loading, error, retry } = useBidPayments<BidPaymentTransaction>(
    '/financial/bid-payment-transactions',
  );
  const [search, setSearch] = useState('');
  const timeZone = useTimeZone();
  const title = groupOnly ? 'Group payment history' : 'Bid payment transactions';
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
              {groupOnly
                ? 'Processed bid payments for you and your group members.'
                : 'Each record preserves the request, payment details, and processing history.'}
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
                : groupOnly
                  ? 'Processed payments for your group will appear here.'
                  : 'Processed bid payments will appear here.'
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
                  <th>Processed</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((payment) => (
                  <tr key={payment.transactionId}>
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
                    <td data-label="Processed">
                      <strong>{payment.processedByName}</strong>
                      <small>
                        {payment.processedAt &&
                          formatInZone(payment.processedAt, timeZone, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                      </small>
                    </td>
                    <td data-label="Transaction">
                      <code>{payment.transactionReference || 'No reference provided'}</code>
                      <small>Record: {payment.transactionId}</small>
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
