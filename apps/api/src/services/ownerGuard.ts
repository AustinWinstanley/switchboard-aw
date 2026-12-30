import type { Member, Prisma } from '@prisma/client';
import { httpErrors } from '../lib/httpErrors';

/**
 * Makes changes that could remove an owner take turns within a workspace.
 *
 * Call this first in the transaction, before reading the member: anything read earlier may be out of
 * date by the time the lock is granted. The lock is held until the transaction ends. NO KEY UPDATE
 * leaves bookings and other inserts that reference the workspace free to continue.
 */
export async function lockWorkspaceOwnership(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId} FOR NO KEY UPDATE`;
}

/**
 * Call before demoting, deactivating or deleting an owner. Only reliable while the transaction holds
 * `lockWorkspaceOwnership`.
 */
export async function assertAnotherActiveOwner(
  tx: Prisma.TransactionClient,
  member: Pick<Member, 'id' | 'tenantId'>,
): Promise<void> {
  const others = await tx.member.count({
    where: { tenantId: member.tenantId, role: 'owner', isActive: true, id: { not: member.id } },
  });
  if (others === 0) throw httpErrors.badRequest('A workspace must keep at least one owner');
}
