import { z } from 'zod';
import { MAX_CREDITS, RESOURCE_TYPES, ROLES, SUPPORTED_TIMEZONES } from './constants';

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Password must be at least 8 characters'),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  company: z.string().trim().max(120).nullable().optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const createBookingSchema = z.object({
  resourceId: z.string().min(1),
  startTime: z.string().datetime({ offset: true }),
  endTime: z.string().datetime({ offset: true }),
  attendeeCount: z.number().int().min(1).default(1),
  title: z.string().trim().max(140).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  /** Admins may book on behalf of another member. */
  memberId: z.string().min(1).optional(),
});
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

export const updateBookingSchema = z.object({
  title: z.string().trim().max(140).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  attendeeCount: z.number().int().min(1).optional(),
});
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>;

export const resourceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(RESOURCE_TYPES),
  capacity: z.number().int().min(1).max(500),
  hourlyCreditCost: z.number().int().min(0).max(1000),
  hourlyRate: z.number().min(0).max(10000),
  description: z.string().trim().max(1000).nullable().optional(),
  floor: z.string().trim().max(40).nullable().optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  availableFrom: z.number().int().min(0).max(23).default(0),
  availableUntil: z.number().int().min(1).max(24).default(24),
});
export type ResourceInput = z.infer<typeof resourceInputSchema>;

export const resourceUpdateSchema = resourceInputSchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type ResourceUpdateInput = z.infer<typeof resourceUpdateSchema>;

export const createMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(1).max(120),
  role: z.enum(ROLES).default('member'),
  password: z.string().min(8),
  phone: z.string().trim().max(40).nullable().optional(),
  company: z.string().trim().max(120).nullable().optional(),
  initialCredits: z.number().int().min(0).max(10000).default(0),
});
export type CreateMemberInput = z.infer<typeof createMemberSchema>;

export const updateMemberSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ROLES).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  company: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const grantCreditsSchema = z.object({
  amount: z
    .number()
    .int()
    .max(MAX_CREDITS)
    .refine((value) => value !== 0, 'Amount must not be zero'),
  type: z.enum(['purchase', 'adjustment']).default('purchase'),
  note: z.string().trim().max(280).nullable().optional(),
});
export type GrantCreditsInput = z.infer<typeof grantCreditsSchema>;

export const transferCreditsSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  amount: z.number().int().positive(),
  note: z.string().trim().max(280).nullable().optional(),
});
export type TransferCreditsInput = z.infer<typeof transferCreditsSchema>;

export const tenantSettingsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  contactEmail: z.string().trim().email().optional(),
  timezone: z.enum(SUPPORTED_TIMEZONES).optional(),
  cancellationWindowHours: z.number().int().min(0).max(168).optional(),
  lateCancelRefundPercent: z.number().int().min(0).max(100).optional(),
  maxBookingHours: z.number().int().min(1).max(24).optional(),
});
export type TenantSettingsInput = z.infer<typeof tenantSettingsSchema>;

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(60),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

export const generateInvoiceSchema = z.object({
  /** Billing month, `YYYY-MM`. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be formatted as YYYY-MM')
    // Dates outside this range cannot be calculated with.
    .refine(
      (month) => month >= '1000-01' && month < '9999-12',
      'Month must be formatted as YYYY-MM',
    ),
});
export type GenerateInvoiceInput = z.infer<typeof generateInvoiceSchema>;
