import { BellRing, Laptop } from 'lucide-react';
import type { AssetBroker, CompanyLaptop } from '../shared/assets';
import { laptopPaymentReminder } from '../shared/asset-payments';
import { dateInZone, formatDate } from '../shared/time';
import { useAuth, useCurrentTime, useTimeZone } from './hooks';

export function AssetPaymentReminders({
  brokers,
  onOpen,
}: {
  brokers: AssetBroker[];
  onOpen: (broker: AssetBroker, laptop: CompanyLaptop) => void;
}) {
  const { user } = useAuth();
  const timeZone = useTimeZone();
  const today = dateInZone(useCurrentTime(), timeZone);
  if (user?.role !== 'ADMIN' && user?.role !== 'SUPER_ADMIN') return null;

  const reminders = brokers
    .flatMap((broker) =>
      broker.companyLaptops.flatMap((laptop) => {
        const reminder = laptopPaymentReminder(laptop.setupDate, today);
        return reminder ? [{ broker, laptop, ...reminder }] : [];
      }),
    )
    .sort(
      (a, b) =>
        a.payDate.localeCompare(b.payDate) ||
        a.broker.name.localeCompare(b.broker.name) ||
        a.laptop.name.localeCompare(b.laptop.name),
    );

  return (
    <section className="panel asset-payment-reminders" aria-labelledby="asset-payments-title">
      <header className="panel-heading">
        <div>
          <h2 id="asset-payments-title">
            <BellRing size={18} aria-hidden="true" />
            Laptop payment reminders <span className="asset-payment-count">{reminders.length}</span>
          </h2>
          <p>Super admins handle monthly payments. Reminders start two days before the due date.</p>
        </div>
      </header>
      {reminders.length ? (
        <ul className="asset-payment-list">
          {reminders.map(({ broker, laptop, payDate, label, dueToday }) => (
            <li key={laptop.id} className={`asset-payment-item${dueToday ? ' is-due-today' : ''}`}>
              <Laptop size={19} className="asset-payment-icon" aria-hidden="true" />
              <div className="asset-payment-details">
                <button
                  className="asset-payment-name"
                  aria-label={`View laptop ${laptop.name}`}
                  onClick={() => onOpen(broker, laptop)}
                >
                  {laptop.name}
                </button>
                <p>
                  {broker.name}
                  {broker.location ? ` · ${broker.location}` : ''}
                </p>
                <p>
                  {laptop.company}
                  {laptop.role ? ` · ${laptop.role}` : ''}
                </p>
              </div>
              <div className="asset-payment-due">
                <span className="asset-payment-status">{label}</span>
                <time dateTime={payDate}>
                  {formatDate(payDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                </time>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="asset-payment-empty">No laptop payments due today or in the next two days.</p>
      )}
    </section>
  );
}
