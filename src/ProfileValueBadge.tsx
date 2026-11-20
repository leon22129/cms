export function ProfileValueBadge({ value }: { value: boolean | number }) {
  const positive = typeof value === 'boolean' ? value : value > 0;
  return (
    <span className={`badge profile-value-${positive ? 'positive' : 'negative'}`}>
      <i aria-hidden="true" />
      {typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value.toLocaleString()}
    </span>
  );
}
