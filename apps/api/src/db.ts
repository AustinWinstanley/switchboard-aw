import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.PRISMA_LOG_QUERIES === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  // The defaults are 2 and 5 seconds. Bookings on one resource wait for each other, so a slow one
  // would otherwise fail the requests behind it.
  transactionOptions: { maxWait: 5_000, timeout: 10_000 },
});

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}
