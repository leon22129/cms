import type { Interview } from './types';

export function interviewHandlerName(interview: Interview) {
  return interview.handler === 'MEMBER'
    ? interview.ownerName
    : interview.candidateName || 'Candidate';
}
