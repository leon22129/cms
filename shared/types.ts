import type { ThemePreference } from './theme';

export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'USER';
export interface User {
  id: string;
  name: string;
  email: string;
  avatar: string;
  role: Role;
  isDefaultSuperAdmin: boolean;
  isFinancial?: boolean;
  isAssetManager?: boolean;
  accountStatus: 'ACTIVE' | 'PENDING' | 'REJECTED';
  adminId: string | null;
  timeZone: string | null;
  theme: ThemePreference;
  calendarColor: number;
  adminName?: string | null;
  candidateCount?: number;
  interviewCount?: number;
  jobCount?: number;
  profileCount?: number;
  teamMemberCount?: number;
  createdAt?: string;
}
export const candidateStatuses = [
  'TESTING',
  'VERIFIED',
  'SENIOR_VERIFIED',
  'EXPERT_VERIFIED',
] as const;
export type CandidateStatus = (typeof candidateStatuses)[number];
export const stickyNoteColors = ['yellow', 'green', 'blue', 'purple', 'pink', 'white'] as const;
export type StickyNoteColor = (typeof stickyNoteColors)[number];
export interface StickyNote {
  id: string;
  title: string;
  bodyHtml: string;
  color: StickyNoteColor;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}
export type ReportScope = 'MEMBER' | 'ADMIN';
export type ReportType = 'DAILY' | 'WEEKLY';
export type ReportFieldType = 'TEXT' | 'NUMBER' | 'BOOLEAN';
export interface ReportSettings {
  scope: ReportScope;
  ownerId: string | null;
  ownerName: string | null;
  dueTime: string;
  updatedAt: string;
}
export interface ReportField {
  id: string;
  scope: ReportScope;
  ownerId: string | null;
  reportType: ReportType;
  label: string;
  helpText: string;
  fieldType: ReportFieldType;
  required: boolean;
  sortOrder: number;
  active: boolean;
}
export type ReportAnswerValue = string | boolean;
export interface ReportAnswerSnapshot {
  fieldId: string;
  label: string;
  value: ReportAnswerValue;
  sortOrder: number;
}
export type ReportAnswers = Record<string, ReportAnswerValue> | ReportAnswerSnapshot[];
export interface ReportSubmission {
  id: string;
  submitterId: string;
  submitterName: string;
  submitterAvatar: string;
  submitterRole: Role;
  recipientId: string | null;
  recipientName: string | null;
  reportType: ReportType;
  reportDate: string;
  answers: ReportAnswers;
  createdAt: string;
  updatedAt: string;
}
export interface ReportsDashboard {
  today: string;
  timeZone: string;
  memberSettings: ReportSettings | null;
  adminSettings: ReportSettings | null;
  memberFields: ReportField[];
  adminFields: ReportField[];
  fieldDirectory: ReportField[];
  submissions: ReportSubmission[];
}
export type JobStatus = 'IN_INTERVIEW' | 'HIRED';
export interface Candidate {
  id: string;
  name: string;
  location: string;
  whatsappNumber: string;
  whatsappNumber2: string;
  telegramId: string;
  position: string;
  stacks: string[];
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string;
  adminId: string;
  adminName: string;
  status: CandidateStatus;
  jobStatus: JobStatus;
  active: boolean;
  workingHours: string;
  photo: string;
  createdAt: string;
}
export interface CandidateInterviewCounts {
  month: number;
  week: number;
  day: number;
}
export interface CandidateWithInterviewCounts extends Candidate {
  interviewCounts: CandidateInterviewCounts;
}
export interface Interview {
  id: string;
  profileId?: string | null;
  profileName?: string | null;
  name: string;
  candidateId: string | null;
  candidateName: string | null;
  candidatePosition: string | null;
  candidatePhoto?: string | null;
  handler: 'CANDIDATE' | 'MEMBER';
  company: string;
  role: string;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string;
  adminId: string;
  adminName: string;
  ownerCalendarColor: number;
  adminCalendarColor: number;
  step: string;
  startsAt: string;
  scheduledDate: string;
  durationMinutes: number;
  meetingUrl: string;
  note: string;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
}
export type PayFrequency = 'WEEKLY' | 'SEMI_MONTHLY' | 'BI_WEEKLY' | 'MONTHLY';
export type EmploymentType = 'CONTRACT' | 'EMPLOYEE';
export type PaymentStatus = 'CONFIRMED' | 'REJECTED';
export interface JobPayment {
  payDate: string;
  status: PaymentStatus;
  rejectionComment?: string | null;
  updatedAt: string;
  updatedByName: string | null;
}
export interface Job {
  id: string;
  profileId?: string | null;
  company: string;
  companyDomain: string;
  headquartersAddress: string;
  photo: string;
  role: string;
  profileName: string;
  employmentType: EmploymentType | null;
  candidateId: string | null;
  candidateName: string | null;
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string;
  adminId: string;
  adminName: string;
  status: 'ACTIVE' | 'ON_HOLD' | 'ENDED';
  backgroundCheck: 'PENDING' | 'IN_PROGRESS' | 'CLEARED' | 'FAILED';
  laptopStatus: 'NOT_REQUESTED' | 'REQUESTED' | 'ORDERED' | 'SHIPPED' | 'DELIVERED' | 'RETURNED';
  laptopBrokerId: string | null;
  laptopAddress: string;
  bankName: string;
  payFrequency: PayFrequency;
  payDay1: number | null;
  payDay2: number | null;
  payAnchor: string | null;
  nextPayDate: string | null;
  payments: JobPayment[];
  startDate: string;
  paymentTrackingStartDate: string;
  note: string;
}
export interface Options {
  profiles: ProfileOption[];
  users: UserOption[];
  admins: UserOption[];
  candidates: CandidateOption[];
  interviewSteps: string[];
  brokers: BrokerOption[];
}
export interface BrokerOption {
  id: string;
  name: string;
  location: string;
}
export const profileStatuses = [
  'Active',
  'Deprecated',
  'Hired',
  'Linkedin issue',
  'Phone issue',
] as const;
export interface Profile {
  id: string;
  ownerId: string;
  ownerName: string;
  adminId: string;
  adminName: string;
  name: string;
  address: string;
  dob: string | null;
  originDl: boolean;
  note: string;
  status: string;
  hired: boolean;
  usesBidder: boolean;
  interviewCount: number;
  jobCount: number;
}
export type ProfileOption = Pick<Profile, 'id' | 'name' | 'ownerId' | 'status' | 'usesBidder'>;
export interface BidEntry {
  profileId: string;
  profileName: string;
  ownerId: string;
  ownerName: string;
  status: string;
  usesBidder: boolean;
  date: string;
  count: number | null;
}
export interface BidPaymentAllocation {
  id: string;
  memberId: string | null;
  memberName: string;
  memberEmail: string;
  amount: string;
}
export interface BidPaymentMember {
  id: string;
  name: string;
}
export interface BidPaymentRequest {
  id: string;
  version: number;
  requesterId: string | null;
  requesterName: string;
  requesterEmail: string;
  reason: string;
  walletAddress: string;
  amount: string;
  currency: string;
  network: string;
  createdAt: string;
  status: 'PENDING' | 'PROCESSED' | 'DENIED';
  transactionId: string | null;
  processedByName: string | null;
  processedAt: string | null;
  transactionReference: string | null;
  deniedByName: string | null;
  denialNote: string | null;
  allocations: BidPaymentAllocation[];
}
export interface BidPaymentTransaction extends BidPaymentRequest {
  allocationId: string;
  memberId: string | null;
  memberName: string;
  memberEmail: string;
  requestAmount: string;
}
export interface MemberSpendingSummary {
  memberId: string;
  memberName: string;
  memberEmail: string;
  role: 'ADMIN' | 'USER';
  spending: { currency: string; amount: string }[];
}
export interface UserNotification {
  id: string;
  requestId: string | null;
  jobId: string | null;
  jobPayDate: string | null;
  reminderDate?: string | null;
  reminderPeriod?: 'MORNING' | 'EVENING' | null;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
}
export interface NotificationsResponse {
  items: UserNotification[];
  unreadCount: number;
}
export type UserOption = Pick<
  User,
  'id' | 'name' | 'role' | 'adminId' | 'adminName' | 'accountStatus'
>;
export type CandidateOption = Pick<
  Candidate,
  'id' | 'name' | 'position' | 'ownerId' | 'ownerName' | 'adminId' | 'active' | 'workingHours'
>;
export interface InterviewStep {
  id: string;
  name: string;
  interviewCount: number;
}
export interface UserActivity {
  ownerId: string;
  ownerName: string;
  ownerAvatar?: string;
  adminId: string;
  adminName: string;
  role: Role;
  bidsToday: number;
  bidsYesterday: number;
  bidsLastWorkDay: number;
  bidsWeek: number;
  bidsLastWeek: number;
  bidsMonth: number;
  interviewsToday: number;
  interviewsYesterday: number;
  interviewsLastWorkDay: number;
  interviewsWeek: number;
  interviewsLastWeek: number;
  interviewsMonth: number;
}
export interface DashboardActivity {
  date: string;
  yesterday: string;
  lastWorkDay: string | null;
  timeZone: string;
  weekFrom: string;
  weekTo: string;
  lastWeekFrom: string;
  lastWeekTo: string;
  monthFrom: string;
  monthTo: string;
  users: UserActivity[];
}
export interface Dashboard {
  activity: DashboardActivity;
  stats: {
    candidates: number;
    verified: number;
    interviews: number;
    activeJobs: number;
    users: number;
  };
  pipeline: { inInterview: number; hired: number };
  recentCandidates: Candidate[];
  upcomingInterviews: Interview[];
  paymentJobs: Job[];
}
export const labels: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  ADMIN: 'Admin',
  USER: 'User',
  TESTING: 'Testing',
  VERIFIED: 'Verified',
  SENIOR_VERIFIED: 'Senior verified',
  EXPERT_VERIFIED: 'Expert verified',
  IN_INTERVIEW: 'In interview',
  HIRED: 'Hired',
  SCHEDULED: 'Scheduled',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  ON_HOLD: 'In Background check',
  ENDED: 'Ended',
  PENDING: 'Pending',
  DAILY: 'Daily',
  IN_PROGRESS: 'In progress',
  CLEARED: 'Cleared',
  FAILED: 'Failed',
  NOT_REQUESTED: 'Not requested',
  REQUESTED: 'Requested',
  ORDERED: 'Ordered',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  RETURNED: 'Returned',
  CONTRACT: 'Contract',
  EMPLOYEE: 'Employee',
  WEEKLY: 'Weekly',
  SEMI_MONTHLY: 'Semi-monthly',
  BI_WEEKLY: 'Bi-weekly',
  MONTHLY: 'Monthly',
  REJECTED: 'Rejected',
};
