import { z } from 'zod';
import { isTimeZone } from '../shared/time';
import { candidateStatuses, profileStatuses } from '../shared/types';
import {
  bidPaymentCurrencies,
  bidPaymentNetworks,
  paymentAmountPattern,
} from '../shared/financial';

const short = (max: number) => z.string().trim().max(max);
const required = (max: number) => short(max).min(1, 'This field is required.');
const uuid = z.string().uuid('Please select a valid record.');
const url = z.union([
  z.literal(''),
  z
    .string()
    .url()
    .max(2000)
    .refine((s) => /^https?:\/\//i.test(s), 'Use an https:// or http:// URL.'),
]);
export const password = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(72, 'Use at most 72 characters.')
  .refine((s) => Buffer.byteLength(s, 'utf8') <= 72, 'Password must be at most 72 bytes.');
export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(200),
});
export const avatarSchema = z.string().refine((value) => {
  if (value === '') return true;
  const match = /^data:image\/([^;,\s]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return false;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.toString('base64') !== match[2]) return false;
  if (match[1] === 'png')
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (match[1] === 'jpeg')
    return bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (match[1] === 'webp')
    return (
      bytes.length > 12 &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP'
    );
  return true;
}, 'Choose a valid image.');
export const avatarUpdateSchema = z.object({ avatar: avatarSchema }).strict();
export const userCreateSchema = z.object({
  name: required(120),
  email: z.string().trim().email().max(254).toLowerCase(),
  password,
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'USER']),
  adminId: uuid.nullable().optional(),
  avatar: avatarSchema.optional(),
});
export const registrationSchema = userCreateSchema
  .omit({ avatar: true })
  .extend({ role: z.enum(['ADMIN', 'USER']) })
  .superRefine((data, ctx) => {
    if (data.role === 'USER' && !data.adminId) {
      ctx.addIssue({ code: 'custom', path: ['adminId'], message: 'Choose your admin.' });
    }
    if (data.role === 'ADMIN' && data.adminId) {
      ctx.addIssue({
        code: 'custom',
        path: ['adminId'],
        message: 'Admin accounts are approved by the super admin.',
      });
    }
  });
export const userUpdateSchema = z.object({
  name: required(120),
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.union([z.literal(''), password]).optional(),
  role: z.enum(['ADMIN', 'USER']).optional(),
  adminId: uuid.nullable().optional(),
  replacementOwnerId: uuid.nullable().optional(),
  expectedRole: z.enum(['ADMIN', 'USER']).optional(),
  isFinancial: z.boolean().optional(),
  expectedFinanceMemberId: uuid.nullable().optional(),
  isAssetManager: z.boolean().optional(),
  expectedAssetManager: z.boolean().optional(),
  avatar: avatarSchema.optional(),
});
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Use a valid calendar date.');
export const candidateSchema = z.object({
  name: required(120),
  location: short(200).default(''),
  whatsappNumber: short(40).default(''),
  whatsappNumber2: short(40).optional(),
  telegramId: short(100).default(''),
  position: required(160),
  stacks: z.array(required(50)).max(20),
  ownerId: uuid,
  status: z.enum(candidateStatuses),
  jobStatus: z.enum(['IN_INTERVIEW', 'HIRED']).optional(),
  workingHours: short(4000).default(''),
  photo: avatarSchema.default(''),
});
export const interviewStepSchema = z.object({ name: required(100) });
export const interviewSchema = z
  .object({
    confirmAvailability: z.boolean().default(false),
    name: required(180),
    candidateId: uuid.nullable().default(null),
    handler: z.enum(['CANDIDATE', 'MEMBER']).default('CANDIDATE'),
    company: required(160),
    role: required(160),
    ownerId: uuid,
    step: required(100),
    profileId: uuid.nullable().optional(),
    startsAt: z.string().datetime({ offset: true }),
    scheduledDate: date,
    durationMinutes: z.number().int().min(15).max(480),
    meetingUrl: url.default(''),
    note: short(5000).default(''),
    status: z.enum(['SCHEDULED', 'COMPLETED', 'CANCELLED', 'FAILED']),
  })
  .superRefine((data, ctx) => {
    if (data.handler === 'CANDIDATE' && !data.candidateId)
      ctx.addIssue({
        code: 'custom',
        path: ['candidateId'],
        message: 'Choose the candidate attending this interview.',
      });
    if (data.handler === 'MEMBER' && data.candidateId)
      ctx.addIssue({
        code: 'custom',
        path: ['candidateId'],
        message: 'Choose either a candidate or the scheduler as the interview handler.',
      });
  });
export const jobSchema = z
  .object({
    company: required(160),
    companyDomain: short(253).optional(),
    headquartersAddress: short(1000).optional(),
    photo: avatarSchema.optional(),
    role: required(160),
    profileName: short(160).optional(),
    profileId: uuid.nullable().optional(),
    employmentType: z.enum(['CONTRACT', 'EMPLOYEE']).nullable().optional(),
    candidateId: uuid.nullable().optional(),
    ownerId: uuid,
    status: z.enum(['ACTIVE', 'ON_HOLD', 'ENDED']),
    backgroundCheck: z.enum(['PENDING', 'IN_PROGRESS', 'CLEARED', 'FAILED']),
    laptopStatus: z.enum([
      'NOT_REQUESTED',
      'REQUESTED',
      'ORDERED',
      'SHIPPED',
      'DELIVERED',
      'RETURNED',
    ]),
    laptopBrokerId: uuid.nullable().optional(),
    laptopAddress: short(1000),
    bankName: short(160).optional(),
    payFrequency: z.enum(['WEEKLY', 'SEMI_MONTHLY', 'BI_WEEKLY', 'MONTHLY']),
    payDay1: z.number().int().min(1).max(31).nullable(),
    payDay2: z.number().int().min(1).max(31).nullable(),
    payAnchor: date.nullable(),
    startDate: date,
    note: short(5000),
  })
  .superRefine((data, ctx) => {
    const valid =
      data.payFrequency === 'WEEKLY' || data.payFrequency === 'BI_WEEKLY'
        ? data.payAnchor && data.payDay1 === null && data.payDay2 === null
        : data.payFrequency === 'MONTHLY'
          ? data.payDay1 && data.payDay2 === null && data.payAnchor === null
          : data.payDay1 && data.payDay2 && data.payDay1 < data.payDay2 && data.payAnchor === null;
    if (!valid)
      ctx.addIssue({
        code: 'custom',
        path: ['payFrequency'],
        message:
          'Choose valid pay days (first day before second day) or a weekly/bi-weekly reference date.',
      });
  });
export const jobPaymentSchema = z
  .object({
    payDate: date,
    status: z.enum(['CONFIRMED', 'REJECTED']),
    expectedStatus: z.enum(['PENDING', 'CONFIRMED', 'REJECTED']),
    rejectionComment: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((data) => data.status !== 'REJECTED' || Boolean(data.rejectionComment), {
    path: ['rejectionComment'],
    message: 'Add a comment explaining why this payment was rejected.',
  });
export const filtersSchema = z.object({
  profileId: uuid.optional(),
  adminId: uuid.optional(),
  ownerId: uuid.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});
export const candidateFiltersSchema = filtersSchema.extend({
  countDate: date.optional(),
  timeZone: z.string().max(100).refine(isTimeZone, 'Choose a valid timezone.').optional(),
});
export const dashboardFiltersSchema = filtersSchema.extend({
  date: date.optional(),
  timeZone: z.string().max(100).refine(isTimeZone, 'Choose a valid timezone.').optional(),
});
export const interviewFiltersSchema = filtersSchema.extend({
  profileId: uuid.optional(),
  candidateId: uuid.optional(),
  handler: z.enum(['CANDIDATE', 'MEMBER']).optional(),
});
export const profileSchema = z
  .object({
    name: required(160),
    ownerId: uuid,
    address: short(1000).default(''),
    dob: date.nullable().default(null),
    originDl: z.boolean().default(false),
    note: short(5000).default(''),
    status: required(100)
      .transform(
        (value) => profileStatuses.find((s) => s.toLowerCase() === value.toLowerCase()) || value,
      )
      .pipe(z.enum(profileStatuses))
      .default('Active'),
    hired: z.boolean().default(false),
    usesBidder: z.boolean().optional(),
  })
  .strict();
export const bidSchema = z
  .object({
    profileId: uuid,
    date,
    count: z.number().int().min(0).max(1000000),
    expectedCount: z.number().int().min(0).max(1000000).nullable(),
  })
  .strict();
export const bidFiltersSchema = z.object({
  usesBidder: z.enum(['true', 'false']).optional(),
  adminId: uuid.optional(),
  ownerId: uuid.optional(),
  date,
});
export const bulkBidSchema = z
  .object({
    date,
    entries: z
      .array(bidSchema.omit({ date: true }))
      .min(1)
      .max(1000)
      .refine(
        (entries) => new Set(entries.map((entry) => entry.profileId)).size === entries.length,
        'Each profile can appear only once.',
      ),
  })
  .strict();
export const financialMemberSchema = z
  .object({
    memberId: uuid.nullable(),
    expectedMemberId: uuid.nullable(),
  })
  .strict();
const bidPaymentAmountSchema = z
  .string()
  .trim()
  .regex(paymentAmountPattern, 'Enter a positive amount with up to 18 decimal places.')
  .refine((value) => /[1-9]/.test(value), 'Amount must be greater than zero.');
const bidPaymentCurrencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    (value) => bidPaymentCurrencies.includes(value as (typeof bidPaymentCurrencies)[number]),
    'Choose a supported currency.',
  );
const bidPaymentNetworkSchema = z
  .string()
  .trim()
  .refine(
    (value) => bidPaymentNetworks.includes(value as (typeof bidPaymentNetworks)[number]),
    'Choose a supported network.',
  );
export const bidPaymentRequestSchema = z
  .object({
    requestId: uuid,
    reason: required(2000),
    walletAddress: required(500).refine(
      (value) => !/\s/.test(value),
      'Wallet addresses cannot contain spaces.',
    ),
    amount: bidPaymentAmountSchema,
    members: z
      .array(z.object({ memberId: uuid, amount: bidPaymentAmountSchema }).strict())
      .max(49)
      .default([]),
    currency: bidPaymentCurrencySchema,
    network: bidPaymentNetworkSchema,
  })
  .strict();
export const pendingBidPaymentSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();
export const editBidPaymentRequestSchema = bidPaymentRequestSchema
  .omit({ requestId: true })
  .extend(pendingBidPaymentSchema.shape);
export const processBidPaymentSchema = z
  .object({
    transactionReference: short(250).default(''),
    expectedVersion: pendingBidPaymentSchema.shape.expectedVersion.optional(),
  })
  .strict();
export const rejectBidPaymentSchema = z
  .object({
    note: required(2000),
    expectedVersion: pendingBidPaymentSchema.shape.expectedVersion.optional(),
  })
  .strict();
export const analyticsFiltersSchema = z
  .object({
    usesBidder: z.enum(['true', 'false']).optional(),
    ownerRole: z.literal('ADMIN').optional(),
    adminId: uuid.optional(),
    ownerId: uuid.optional(),
    profileId: uuid.optional(),
    from: date,
    to: date,
    period: z.enum(['day', 'week', 'month']).default('day'),
    timeZone: z.string().max(100).refine(isTimeZone, 'Choose a valid timezone.'),
  })
  .refine(
    (value) =>
      value.from <= value.to && Date.parse(value.to) - Date.parse(value.from) <= 1096 * 86400000,
    'Choose an end date on or after the start, within three years.',
  );
