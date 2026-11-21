import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Role } from '@switchboard/shared';
import { config } from '../config';

export interface TokenClaims {
  sub: string;
  tenantId: string;
  role: Role;
}

export function signToken(claims: TokenClaims): string {
  const options: SignOptions = { expiresIn: config.jwtExpiresIn as SignOptions['expiresIn'] };
  return jwt.sign(claims, config.jwtSecret, options);
}

export function verifyToken(token: string): TokenClaims {
  const payload = jwt.verify(token, config.jwtSecret);
  if (typeof payload === 'string' || !payload.sub || !payload.tenantId) {
    throw new Error('Malformed token');
  }
  return {
    sub: String(payload.sub),
    tenantId: String(payload.tenantId),
    role: payload.role as Role,
  };
}
