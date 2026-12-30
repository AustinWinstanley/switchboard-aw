import { Prisma, type Member } from '@prisma/client';
import {
  ROLE_RANK,
  type CreateMemberInput,
  type MemberDetail,
  type MemberDto,
  type UpdateMemberInput,
} from '@switchboard/shared';
import { prisma } from '../db';
import { memberDeleted } from '../errors';
import { httpErrors } from '../lib/httpErrors';
import { hashPassword } from '../lib/password';
import { sendMail } from '../mail/mailer';
import { welcomeEmail } from '../mail/templates';
import type { AuthContext } from '../plugins/auth';
import { toBookingDto, toMemberDto } from '../serializers';
import { OPENING_BALANCE_NOTE, applyCredits } from './creditLedger';
import { getLedgerForMember } from './creditService';
import { assertAnotherActiveOwner, lockWorkspaceOwnership } from './ownerGuard';

const RECENT_BOOKINGS = 10;

export async function findMember(
  tenantId: string,
  memberId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<Member> {
  const member = await db.member.findFirst({ where: { id: memberId, tenantId } });
  if (!member) throw httpErrors.notFound('Member not found');
  return member;
}

export async function getMemberDetail(actor: AuthContext, memberId: string): Promise<MemberDetail> {
  const member = await findMember(actor.tenantId, memberId);

  const [ledger, bookings] = await Promise.all([
    getLedgerForMember(member.id, 50),
    prisma.booking.findMany({
      where: { memberId: member.id },
      include: { resource: true, member: true },
      orderBy: { startTime: 'desc' },
      take: RECENT_BOOKINGS,
    }),
  ]);

  return {
    ...toMemberDto(member),
    ledger,
    recentBookings: bookings.map(toBookingDto),
  };
}

export async function createMember(
  actor: AuthContext,
  input: CreateMemberInput,
): Promise<MemberDto> {
  if (ROLE_RANK[input.role] > ROLE_RANK[actor.role]) {
    throw httpErrors.forbidden('You cannot create a member with a higher role than your own');
  }

  const emailTaken = () => httpErrors.conflict('A member with that email already exists');
  const existing = await prisma.member.findUnique({ where: { email: input.email } });
  if (existing) throw emailTaken();

  const passwordHash = await hashPassword(input.password);
  const member = await prisma.$transaction(async (tx) => {
    const created = await tx.member
      .create({
        data: {
          tenantId: actor.tenantId,
          email: input.email,
          name: input.name,
          role: input.role,
          passwordHash,
          phone: input.phone ?? null,
          company: input.company ?? null,
          creditBalance: 0,
        },
      })
      .catch((err: unknown) => {
        // Another request took the email after the check above; it is the only unique field we set.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw emailTaken();
        }
        throw err;
      });
    if (input.initialCredits === 0) return created;

    const opening = await applyCredits(tx, {
      tenantId: actor.tenantId,
      memberId: created.id,
      amount: input.initialCredits,
      type: 'purchase',
      note: OPENING_BALANCE_NOTE,
      createdById: actor.id,
    });
    return opening.member;
  });

  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { name: true },
    });
    await sendMail(
      welcomeEmail(member, tenant?.name ?? 'Switchboard', input.password),
      actor.tenantId,
    );
  } catch (err) {
    console.error(`Failed to send welcome email to member ${member.id}`, err);
  }

  return toMemberDto(member);
}

export async function updateMember(
  actor: AuthContext,
  memberId: string,
  input: UpdateMemberInput,
): Promise<MemberDto> {
  const updated = await prisma.$transaction(async (tx) => {
    await lockWorkspaceOwnership(tx, actor.tenantId);
    const member = await findMember(actor.tenantId, memberId, tx);
    if (member.deletedAt) throw memberDeleted();
    assertMayUpdate(actor, member, input);

    const losesOwner =
      member.role === 'owner' &&
      ((input.role !== undefined && input.role !== 'owner') || input.isActive === false);
    if (losesOwner) await assertAnotherActiveOwner(tx, member);

    return tx.member.update({
      where: { id: member.id },
      data: {
        name: input.name,
        role: input.role,
        phone: input.phone,
        company: input.company,
        isActive: input.isActive,
      },
    });
  });
  return toMemberDto(updated);
}

function assertMayUpdate(actor: AuthContext, member: Member, input: UpdateMemberInput): void {
  const changesRole = input.role !== undefined && input.role !== member.role;

  if (member.id === actor.id) {
    if (changesRole) throw httpErrors.badRequest('You cannot change your own role');
    if (input.isActive === false) {
      throw httpErrors.badRequest('You cannot deactivate your own account');
    }
  }
  if (actor.role !== 'owner') {
    if (member.role === 'owner') {
      throw httpErrors.forbidden("Only owners can change an owner's account");
    }
    if (changesRole && input.role === 'owner') {
      throw httpErrors.forbidden('Only owners can grant the owner role');
    }
  }
}
