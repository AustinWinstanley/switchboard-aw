import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasRole, type Role } from '@switchboard/shared';
import { prisma } from '../db';
import { forbidden, unauthorized } from '../errors';
import { verifyToken } from '../lib/tokens';

export interface AuthContext {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthContext;
  }
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const token = bearerToken(request);
  if (!token) throw unauthorized();

  let memberId: string;
  try {
    memberId = verifyToken(token).sub;
  } catch {
    throw unauthorized('Session expired, please sign in again');
  }

  const member = await prisma.member.findUnique({ where: { id: memberId } });
  if (!member || !member.isActive) {
    throw unauthorized('Session expired, please sign in again');
  }

  request.user = {
    id: member.id,
    tenantId: member.tenantId,
    email: member.email,
    name: member.name,
    role: member.role,
  };
}

export function requireRole(role: Role) {
  return async function checkRole(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    if (!request.user || !hasRole(request.user.role, role)) {
      throw forbidden();
    }
  };
}

export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('user', null as unknown as AuthContext);
}
