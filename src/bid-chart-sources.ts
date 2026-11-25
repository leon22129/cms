export const bidChartSources = [
  { key: 'ownBids', label: 'Own bids', total: 'bids' },
  { key: 'bidderBids', label: "Bidder's bids", total: 'bids' },
  { key: 'selfInterviews', label: 'Self interviews', total: 'interviews' },
  { key: 'candidateInterviews', label: 'Candidate interviews', total: 'interviews' },
] as const;

export function chartPercentage(value: number, total: number) {
  return `${(total ? (value / total) * 100 : 0).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  })}%`;
}
