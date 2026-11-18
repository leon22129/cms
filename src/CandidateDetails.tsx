import type { Candidate } from '../shared/types';
import { candidateContacts } from '../shared/candidate-communication';
import { Avatar, Badge, Modal } from './components';

export function CandidateDetails({
  candidate,
  onClose,
}: {
  candidate: Candidate;
  onClose: () => void;
}) {
  return (
    <Modal
      title={candidate.name}
      subtitle="Shared with your admin team. The owner and admins can edit this profile."
      onClose={onClose}
      wide
    >
      <div className="modal-body candidate-details">
        <div className="person-cell">
          <Avatar name={candidate.name} photo={candidate.photo} size="large" />
          <span>
            <strong>{candidate.position}</strong>
            <small>{candidate.location || 'Location not added'}</small>
          </span>
        </div>
        <dl className="candidate-details-grid">
          <div>
            <dt>Owner</dt>
            <dd>{candidate.ownerName}</dd>
          </div>
          <div>
            <dt>Admin</dt>
            <dd>{candidate.adminName}</dd>
          </div>
          <div>
            <dt>Verification</dt>
            <dd>
              <Badge value={candidate.status} />
            </dd>
          </div>
          <div>
            <dt>Job status</dt>
            <dd>
              <Badge value={candidate.jobStatus} />
            </dd>
          </div>
          <div className="span-2">
            <dt>Tech stacks</dt>
            <dd>{candidate.stacks.join(', ') || 'Not added'}</dd>
          </div>
          <div>
            <dt>Activity</dt>
            <dd>
              <Badge value={candidate.active ? 'ACTIVE' : 'INACTIVE'} />
            </dd>
          </div>
          {candidateContacts(candidate).length ? (
            candidateContacts(candidate).map((contact) => (
              <div key={contact.key}>
                <dt>{contact.inputLabel}</dt>
                <dd>{contact.value}</dd>
              </div>
            ))
          ) : (
            <div>
              <dt>Communication</dt>
              <dd>Not added</dd>
            </div>
          )}
          <div className="span-2">
            <dt>Working hours</dt>
            <dd>{candidate.workingHours.split(';').join('\n').trim() || 'Not added'}</dd>
          </div>
        </dl>
      </div>
      <div className="form-footer">
        <div className="footer-spacer" />
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
