export function BidInterviewRate({ bids, interviews }: { bids: number; interviews: number }) {
  const rate =
    interviews > 0
      ? (bids / interviews).toLocaleString(undefined, { maximumFractionDigits: 2 })
      : null;
  const label = rate === null ? 'No interviews in this period' : `${rate} bids per interview`;
  return (
    <span className="bid-interview-rate" aria-label={label} title={label}>
      {rate ?? '—'}
    </span>
  );
}
