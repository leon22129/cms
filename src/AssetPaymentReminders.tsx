import { useRef, useState } from 'react';
import { BellRing, CheckCircle2, Laptop } from 'lucide-react';
import type { AssetBroker, CompanyLaptop } from '../shared/assets';
import { laptopPaymentReminder, latestLaptopPaymentDate } from '../shared/asset-payments';
import { formatDate } from '../shared/time';
import { api, refreshData } from './api';
import { useAuth, useToast } from './hooks';
import { Field, FormFooter, Modal, submitHandler } from './components';

function LaptopPaymentConfirmation({
  options,
  today,
  saving,
  error,
  onClose,
  onConfirm,
}: {
  options: { broker: AssetBroker; laptop: CompanyLaptop }[];
  today: string;
  saving: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (laptop: CompanyLaptop, payDate: string) => Promise<boolean>;
}) {
  const [laptopId, setLaptopId] = useState('');
  const [payDate, setPayDate] = useState('');
  const laptop = options.find((option) => option.laptop.id === laptopId)?.laptop;
  const confirmed = laptop?.confirmedPayDates?.some((confirmedDate) => confirmedDate >= payDate);
  return (
    <Modal
      title="Confirm laptop payment"
      subtitle="Choose the laptop and monthly payment date, including payments outside the reminder window."
      onClose={onClose}
    >
      <form
        onSubmit={submitHandler(async () => {
          if (!saving && laptop && payDate && !confirmed && (await onConfirm(laptop, payDate)))
            onClose();
        })}
      >
        <div className="modal-body asset-form">
          <Field label="Company laptop *">
            <select
              aria-label="Company laptop"
              required
              autoFocus
              disabled={saving}
              value={laptopId}
              onChange={(event) => {
                const selected = options.find(
                  (option) => option.laptop.id === event.target.value,
                )?.laptop;
                setLaptopId(event.target.value);
                setPayDate(
                  selected
                    ? laptopPaymentReminder(selected.setupDate, today, selected.confirmedPayDates)
                        ?.payDate ||
                        latestLaptopPaymentDate(selected.setupDate, today) ||
                        ''
                    : '',
                );
              }}
            >
              <option value="">Select a company laptop</option>
              {options.map(({ broker, laptop }) => (
                <option key={laptop.id} value={laptop.id}>
                  {laptop.name} · {broker.name} · {laptop.company}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Payment date *"
            hint={
              laptop?.setupDate
                ? `Payments repeat monthly from ${formatDate(laptop.setupDate, { month: 'short', day: 'numeric', year: 'numeric' })}. Shorter months use their last day.`
                : 'Choose a laptop to see its monthly payment date.'
            }
          >
            <input
              aria-label="Payment date"
              required
              type="date"
              disabled={!laptop || saving}
              min={laptop?.setupDate || undefined}
              value={payDate}
              onChange={(event) => setPayDate(event.target.value)}
            />
          </Field>
          {confirmed && (
            <p role="status" className="muted">
              This payment is already confirmed.
            </p>
          )}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>
        <FormFooter
          saving={saving}
          disabled={!laptop || !payDate || confirmed}
          onClose={onClose}
          label="Confirm payment"
        />
      </form>
    </Modal>
  );
}

export function AssetPaymentReminders({
  brokers,
  today,
  onOpen,
}: {
  brokers: AssetBroker[];
  today: string;
  onOpen: (broker: AssetBroker, laptop: CompanyLaptop) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const busy = useRef(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const canConfirm = user?.role === 'SUPER_ADMIN';
  if (user?.role !== 'ADMIN' && user?.role !== 'SUPER_ADMIN') return null;

  async function confirmPayment(laptop: CompanyLaptop, payDate: string) {
    if (!canConfirm || busy.current) return false;
    busy.current = true;
    setSaving(laptop.id);
    setError('');
    try {
      await api(
        `/assets/brokers/${laptop.brokerId}/company-laptops/${laptop.id}/payments/${payDate}`,
        {
          method: 'PUT',
        },
      );
      toast('Laptop payment confirmed.');
      refreshData();
      return true;
    } catch (error) {
      setError((error as Error).message);
      refreshData();
      return false;
    } finally {
      busy.current = false;
      setSaving(null);
    }
  }

  const paymentOptions = brokers.flatMap((broker) =>
    broker.companyLaptops
      .filter((laptop) => laptop.setupDate)
      .map((laptop) => ({ broker, laptop })),
  );
  const reminders = brokers
    .flatMap((broker) =>
      broker.companyLaptops.flatMap((laptop) => {
        const reminder = laptopPaymentReminder(laptop.setupDate, today, laptop.confirmedPayDates);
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
        {canConfirm && (
          <button
            type="button"
            className="btn btn-primary"
            aria-label="Confirm laptop payment"
            disabled={!paymentOptions.length || saving !== null}
            onClick={() => {
              setError('');
              setConfirmationOpen(true);
            }}
          >
            <CheckCircle2 size={16} aria-hidden="true" />
            Confirm payment
          </button>
        )}
      </header>
      {error && !confirmationOpen && (
        <p className="form-error asset-payment-error" role="alert">
          {error}
        </p>
      )}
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
                {canConfirm && (
                  <button
                    type="button"
                    className="btn payment-confirm"
                    aria-label={`Confirm payment for ${laptop.name} on ${payDate}`}
                    disabled={saving !== null}
                    onClick={() => void confirmPayment(laptop, payDate)}
                  >
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {saving === laptop.id ? 'Confirming…' : 'Confirm payment'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="asset-payment-empty">No laptop payments due today or in the next two days.</p>
      )}
      {confirmationOpen && (
        <LaptopPaymentConfirmation
          options={paymentOptions}
          today={today}
          saving={saving !== null}
          error={error}
          onClose={() => {
            if (!busy.current) {
              setConfirmationOpen(false);
              setError('');
            }
          }}
          onConfirm={confirmPayment}
        />
      )}
    </section>
  );
}
