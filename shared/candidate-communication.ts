import type { Candidate } from './types';

export const communicationApps = [
  {
    key: 'discordId',
    label: 'Discord',
    inputLabel: 'Discord username',
    placeholder: 'username',
    maxLength: 100,
    type: 'text',
  },
  {
    key: 'telegramId',
    label: 'Telegram',
    inputLabel: 'Telegram ID',
    placeholder: '@username',
    maxLength: 100,
    type: 'text',
  },
  {
    key: 'whatsappNumber',
    label: 'WhatsApp',
    inputLabel: 'WhatsApp number',
    placeholder: '+1 555 000 0000',
    maxLength: 40,
    type: 'tel',
  },
] as const;

export type CommunicationApp = (typeof communicationApps)[number]['key'];
export type CandidateCommunication = Pick<Candidate, CommunicationApp>;

export function candidateContacts(candidate: CandidateCommunication) {
  return communicationApps
    .map((app) => ({ ...app, value: candidate[app.key] || '' }))
    .filter((contact) => contact.value.trim());
}
