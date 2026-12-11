import type { Candidate } from './types';

export const communicationApps = [
  {
    key: 'whatsappNumber',
    label: 'WhatsApp 1',
    inputLabel: 'WhatsApp 1',
    placeholder: '+1 555 000 0000',
    maxLength: 40,
    type: 'tel',
  },
  {
    key: 'whatsappNumber2',
    label: 'WhatsApp 2',
    inputLabel: 'WhatsApp 2',
    placeholder: '+1 555 000 0000',
    maxLength: 40,
    type: 'tel',
  },
  {
    key: 'telegramId',
    label: 'Telegram',
    inputLabel: 'Telegram ID',
    placeholder: '@username',
    maxLength: 100,
    type: 'text',
  },
] as const;

export type CommunicationApp = (typeof communicationApps)[number]['key'];
export type CandidateCommunication = Pick<Candidate, CommunicationApp>;

export function candidateContacts(candidate: CandidateCommunication) {
  return communicationApps
    .map((app) => ({ ...app, value: candidate[app.key] || '' }))
    .filter((contact) => contact.value.trim());
}
