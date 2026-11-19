import { useSearchParams } from 'react-router-dom';
import { Field } from './components';

export const bidderLabel = (usesBidder: boolean) => (usesBidder ? 'Uses bidder' : 'No bidder');
export const bidderClass = (usesBidder: boolean) => (usesBidder ? 'with-bidder' : 'without-bidder');

export function BidderBadge({ usesBidder }: { usesBidder: boolean }) {
  return (
    <span className={`bidder-badge ${bidderClass(usesBidder)}`}>{bidderLabel(usesBidder)}</span>
  );
}

export function BidderFilter() {
  const [params, setParams] = useSearchParams();
  const value = params.get('usesBidder') || '';
  return (
    <Field label="Bidder use">
      <select
        aria-label="Filter by bidder use"
        value={value}
        onChange={(e) => {
          const next = new URLSearchParams(params);
          e.target.value ? next.set('usesBidder', e.target.value) : next.delete('usesBidder');
          setParams(next);
        }}
      >
        <option value="">All profiles</option>
        <option value="true">Uses bidder</option>
        <option value="false">No bidder</option>
      </select>
    </Field>
  );
}
