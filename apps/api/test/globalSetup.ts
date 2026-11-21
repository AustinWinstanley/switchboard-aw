import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://switchboard:switchboard@localhost:5432/switchboard_test';

async function ensureDatabaseExists(): Promise<void> {
  const url = new URL(testDatabaseUrl);
  const name = url.pathname.replace(/^\//, '');
  url.pathname = '/postgres';

  const admin = new PrismaClient({ datasourceUrl: url.toString() });
  try {
    const rows = await admin.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${name}) AS exists`;
    if (!rows[0]?.exists) {
      await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    }
  } finally {
    await admin.$disconnect();
  }
}

export default async function setup(): Promise<void> {
  try {
    await ensureDatabaseExists();
  } catch (err) {
    throw new Error(
      `Could not reach the test database at ${testDatabaseUrl}. Is the db service running (make up)?\n${String(err)}`,
    );
  }

  execSync('pnpm exec prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl },
    stdio: 'pipe',
  });
}
