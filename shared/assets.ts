import type { Role } from './types';

export interface LaptopAssignee {
  memberId: string | null;
  memberName: string | null;
  memberAvatar: string | null;
  candidateId: string | null;
  candidateName: string | null;
  candidatePhoto: string | null;
}

export interface PersonalLaptop extends LaptopAssignee {
  id: string;
  brokerId: string;
  name: string;
  note: string;
  personalLaptopId?: string | null;
  jobId: string | null;
  jobCompany: string | null;
  jobRole: string | null;
  jobPhoto: string | null;
  jobOwnerName: string | null;
  jobOwnerRole: Role | null;
}

export interface CompanyLaptop extends LaptopAssignee {
  id: string;
  brokerId: string;
  name: string;
  note: string;
  jobId: string | null;
  company: string;
  role: string;
  jobPhoto: string | null;
  jobOwnerName: string | null;
  jobOwnerRole: Role | null;
  personalLaptopId: string | null;
  setupDate: string | null;
  confirmedPayDates: string[];
}

export interface AssetBroker {
  id: string;
  name: string;
  location: string;
  personalLaptops: PersonalLaptop[];
  companyLaptops: CompanyLaptop[];
}

export const formatBrokerAddress = (broker: { name: string; location: string }) =>
  `${broker.name} - ${broker.location || 'Location not added'}`;

export function personalJobConnections(broker: AssetBroker) {
  return broker.personalLaptops.filter(
    (personal) =>
      personal.jobId &&
      !broker.companyLaptops.some(
        (company) => company.personalLaptopId === personal.id && company.jobId === personal.jobId,
      ),
  );
}

export interface AssetOptions {
  members: { id: string; name: string; adminId: string }[];
  candidates: { id: string; name: string; ownerName: string; adminId: string }[];
  jobs: {
    id: string;
    company: string;
    role: string;
    ownerName: string;
    ownerRole: Role;
    profileName: string;
    adminId: string;
    status: string;
  }[];
}
