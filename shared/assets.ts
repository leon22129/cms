import type { Role } from './types';

export interface PersonalLaptop {
  id: string;
  brokerId: string;
  name: string;
  memberId: string | null;
  memberName: string | null;
  memberAvatar: string | null;
  candidateId: string | null;
  candidateName: string | null;
  candidatePhoto: string | null;
  jobId: string | null;
  jobCompany: string | null;
  jobRole: string | null;
  jobPhoto: string | null;
  jobOwnerName: string | null;
  jobOwnerRole: Role | null;
}

export interface CompanyLaptop {
  id: string;
  brokerId: string;
  name: string;
  jobId: string;
  company: string;
  role: string;
  jobPhoto: string | null;
  jobOwnerName: string | null;
  jobOwnerRole: Role | null;
  personalLaptopId: string | null;
}

export interface AssetBroker {
  id: string;
  adminId: string;
  adminName: string;
  name: string;
  location: string;
  personalLaptops: PersonalLaptop[];
  companyLaptops: CompanyLaptop[];
}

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
  admins: { id: string; name: string }[];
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
