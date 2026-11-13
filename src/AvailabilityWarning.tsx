import { AlertTriangle } from 'lucide-react';
import type { AvailabilityWarning as Warning } from '../shared/availability';
import { formatInZone } from '../shared/time';
import { Modal } from './components';

export function AvailabilityWarning({
  warning,
  timeZone,
  onCancel,
  onContinue,
}: {
  warning: Warning;
  timeZone: string;
  onCancel: () => void;
  onContinue: () => void;
}) {
  const zone = warning.timeZone || timeZone;
  const when = (instant: string | number) =>
    formatInZone(instant, zone, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  return (
    <Modal
      title={
        warning.status === 'outside'
          ? 'Outside candidate availability'
          : 'Availability could not be verified'
      }
      role="alertdialog"
      onClose={onCancel}
    >
      <div className="modal-body availability-warning">
        <div className="availability-warning-message">
          <AlertTriangle size={22} />
          <p>{warning.reason}</p>
        </div>
        <dl>
          <div>
            <dt>Candidate</dt>
            <dd>{warning.candidateName}</dd>
          </div>
          <div>
            <dt>Available working hours</dt>
            <dd>{warning.workingHours || 'Not set'}</dd>
          </div>
          <div>
            <dt>Interview time</dt>
            <dd>
              {when(warning.startsAt)} –{' '}
              {when(Date.parse(warning.startsAt) + warning.durationMinutes * 60_000)}
              <small>
                {warning.durationMinutes} minutes · {zone}
              </small>
            </dd>
          </div>
        </dl>
        <p>Would you like to continue scheduling this interview?</p>
      </div>
      <div className="form-footer">
        <div className="footer-spacer" />
        <button type="button" className="btn btn-secondary" autoFocus onClick={onCancel}>
          Change time
        </button>
        <button type="button" className="btn btn-primary" onClick={onContinue}>
          Continue anyway
        </button>
      </div>
    </Modal>
  );
}
