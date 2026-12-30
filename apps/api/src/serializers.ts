import type {
  ApiKey,
  Booking,
  CreditLedger,
  EmailLog,
  Invoice,
  InvoiceCorrection,
  InvoiceLineItem,
  Member,
  Resource,
  Tenant,
} from '@prisma/client';
import type {
  ApiKeyDto,
  AuthUser,
  BookingDto,
  BookingSource,
  EmailLogDto,
  InvoiceCorrectionDto,
  InvoiceDetail,
  InvoiceDto,
  LedgerEntryDto,
  MemberDto,
  ResourceDto,
  TenantSettings,
  TenantSummary,
} from '@switchboard/shared';
import { dateOnlyToString } from './lib/time';

export function toTenantSummary(tenant: Tenant): TenantSummary {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    timezone: tenant.timezone,
    currency: tenant.currency,
  };
}

export function toTenantSettings(tenant: Tenant): TenantSettings {
  return {
    ...toTenantSummary(tenant),
    contactEmail: tenant.contactEmail,
    cancellationWindowHours: tenant.cancellationWindowHours,
    lateCancelRefundPercent: tenant.lateCancelRefundPercent,
    maxBookingHours: tenant.maxBookingHours,
    taxRate: tenant.taxRate,
    taxLabel: tenant.taxLabel,
  };
}

export function toAuthUser(member: Member): AuthUser {
  return {
    id: member.id,
    tenantId: member.tenantId,
    email: member.email,
    name: member.name,
    role: member.role,
    creditBalance: member.creditBalance,
    phone: member.phone,
    company: member.company,
  };
}

export function toMemberDto(member: Member): MemberDto {
  return {
    id: member.id,
    email: member.email,
    name: member.name,
    role: member.role,
    creditBalance: member.creditBalance,
    phone: member.phone,
    company: member.company,
    isActive: member.isActive,
    joinedAt: member.joinedAt.toISOString(),
    deletedAt: member.deletedAt ? member.deletedAt.toISOString() : null,
  };
}

export function toResourceDto(resource: Resource): ResourceDto {
  return {
    id: resource.id,
    name: resource.name,
    type: resource.type,
    capacity: resource.capacity,
    hourlyCreditCost: resource.hourlyCreditCost,
    hourlyRate: resource.hourlyRate,
    description: resource.description,
    floor: resource.floor,
    amenities: resource.amenities,
    availableFrom: resource.availableFrom,
    availableUntil: resource.availableUntil,
    isActive: resource.isActive,
  };
}

type BookingWithNames = Booking & {
  resource: Pick<Resource, 'name'>;
  member: Pick<Member, 'name'>;
};

export function toBookingDto(booking: BookingWithNames): BookingDto {
  return {
    id: booking.id,
    resourceId: booking.resourceId,
    resourceName: booking.resource.name,
    memberId: booking.memberId,
    memberName: booking.member.name,
    startTime: booking.startTime.toISOString(),
    endTime: booking.endTime.toISOString(),
    attendeeCount: booking.attendeeCount,
    status: booking.status,
    title: booking.title,
    notes: booking.notes,
    creditCost: booking.creditCost,
    source: booking.source as BookingSource,
    createdAt: booking.createdAt.toISOString(),
    cancelledAt: booking.cancelledAt ? booking.cancelledAt.toISOString() : null,
  };
}

export function toLedgerEntryDto(
  entry: CreditLedger,
  createdByName: string | null = null,
  counterpartyName: string | null = null,
): LedgerEntryDto {
  return {
    id: entry.id,
    amount: entry.amount,
    type: entry.type,
    note: entry.note,
    bookingId: entry.bookingId,
    createdAt: entry.createdAt.toISOString(),
    createdByName,
    counterpartyName,
  };
}

function toInvoiceCorrectionDto(correction: InvoiceCorrection): InvoiceCorrectionDto {
  return {
    number: correction.number,
    invoiceChanged: correction.invoiceChanged,
    original: {
      subtotal: correction.originalSubtotal,
      tax: correction.originalTax,
      total: correction.originalTotal,
    },
    corrected: {
      subtotal: correction.correctedSubtotal,
      tax: correction.correctedTax,
      total: correction.correctedTotal,
    },
    difference: {
      subtotal: correction.subtotalDifference,
      tax: correction.taxDifference,
      total: correction.totalDifference,
    },
    reason: correction.reason,
    createdAt: correction.createdAt.toISOString(),
  };
}

type InvoiceWithCorrection = Invoice & { correction: InvoiceCorrection | null };

export function toInvoiceDto(invoice: InvoiceWithCorrection): InvoiceDto {
  return {
    id: invoice.id,
    number: invoice.number,
    periodStart: dateOnlyToString(invoice.periodStart),
    periodEnd: dateOnlyToString(invoice.periodEnd),
    status: invoice.status,
    subtotal: invoice.subtotal,
    tax: invoice.tax,
    total: invoice.total,
    currency: invoice.currency,
    issuedAt: invoice.issuedAt ? invoice.issuedAt.toISOString() : null,
    paidAt: invoice.paidAt ? invoice.paidAt.toISOString() : null,
    correction: invoice.correction ? toInvoiceCorrectionDto(invoice.correction) : null,
  };
}

export function toInvoiceDetail(
  invoice: InvoiceWithCorrection & { lineItems: InvoiceLineItem[] },
): InvoiceDetail {
  return {
    ...toInvoiceDto(invoice),
    taxLabel: invoice.taxLabel,
    taxRate: invoice.taxRate,
    lineItems: [...invoice.lineItems]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((item) => ({
        id: item.id,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: item.amount,
      })),
  };
}

export function toApiKeyDto(apiKey: ApiKey): ApiKeyDto {
  return {
    id: apiKey.id,
    name: apiKey.name,
    prefix: apiKey.prefix,
    createdAt: apiKey.createdAt.toISOString(),
    lastUsedAt: apiKey.lastUsedAt ? apiKey.lastUsedAt.toISOString() : null,
    revokedAt: apiKey.revokedAt ? apiKey.revokedAt.toISOString() : null,
  };
}

export function toEmailLogDto(entry: EmailLog): EmailLogDto {
  return {
    id: entry.id,
    to: entry.toAddress,
    subject: entry.subject,
    status: entry.status === 'failed' ? 'failed' : 'sent',
    error: entry.error,
    createdAt: entry.createdAt.toISOString(),
  };
}
