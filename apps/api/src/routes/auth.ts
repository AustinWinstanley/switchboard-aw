import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import {
  changePasswordSchema,
  loginSchema,
  updateProfileSchema,
  type LoginResponse,
  type MeResponse,
} from '@switchboard/shared';
import { prisma } from '../db';
import { AppError, unauthorized, validationError } from '../errors';
import { hashPassword, verifyPassword } from '../lib/password';
import { signToken } from '../lib/tokens';
import { authenticate } from '../plugins/auth';
import { toAuthUser, toTenantSummary } from '../serializers';

/**
 * For updates that only match an active member. The account can be deactivated or deleted while the
 * request is in progress, and nothing may be written back to it afterwards.
 */
function endSessionIfGone(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    throw unauthorized('Session expired, please sign in again');
  }
  throw err;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/login', async (request): Promise<LoginResponse> => {
    const { email, password } = loginSchema.parse(request.body);

    const member = await prisma.member.findUnique({
      where: { email },
      include: { tenant: true },
    });
    const invalid = new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
    if (!member) throw invalid;

    const matches = await verifyPassword(password, member.passwordHash);
    if (!matches) throw invalid;
    if (!member.isActive) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }

    await prisma.member
      .update({ where: { id: member.id, isActive: true }, data: { lastLoginAt: new Date() } })
      .catch(endSessionIfGone);

    const token = signToken({ sub: member.id, tenantId: member.tenantId, role: member.role });
    return {
      token,
      user: toAuthUser(member),
      tenant: toTenantSummary(member.tenant),
    };
  });

  app.get('/auth/me', { preHandler: authenticate }, async (request): Promise<MeResponse> => {
    const member = await prisma.member.findUnique({
      where: { id: request.user.id },
      include: { tenant: true },
    });
    if (!member) throw unauthorized();
    return { user: toAuthUser(member), tenant: toTenantSummary(member.tenant) };
  });

  app.patch('/auth/me', { preHandler: authenticate }, async (request): Promise<MeResponse> => {
    const input = updateProfileSchema.parse(request.body);
    const member = await prisma.member
      .update({
        where: { id: request.user.id, isActive: true },
        data: {
          name: input.name,
          phone: input.phone === '' ? null : input.phone,
          company: input.company === '' ? null : input.company,
        },
        include: { tenant: true },
      })
      .catch(endSessionIfGone);
    return { user: toAuthUser(member), tenant: toTenantSummary(member.tenant) };
  });

  app.post('/auth/change-password', { preHandler: authenticate }, async (request, reply) => {
    const input = changePasswordSchema.parse(request.body);
    const member = await prisma.member.findUnique({ where: { id: request.user.id } });
    if (!member) throw unauthorized();

    const matches = await verifyPassword(input.currentPassword, member.passwordHash);
    if (!matches) {
      throw validationError('Current password is incorrect');
    }
    if (input.currentPassword === input.newPassword) {
      throw validationError('New password must be different from the current one');
    }

    const passwordHash = await hashPassword(input.newPassword);
    await prisma.member
      .update({ where: { id: member.id, isActive: true }, data: { passwordHash } })
      .catch(endSessionIfGone);
    return reply.code(204).send();
  });
}
