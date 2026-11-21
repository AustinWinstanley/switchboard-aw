import { createHash, randomBytes } from 'node:crypto';

const KEY_PREFIX = 'sw_live_';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateApiKey(): { key: string; prefix: string; keyHash: string } {
  const secret = randomBytes(24).toString('base64url');
  const key = `${KEY_PREFIX}${secret}`;
  return {
    key,
    prefix: key.slice(0, KEY_PREFIX.length + 6),
    keyHash: hashApiKey(key),
  };
}

export function displayPrefix(key: string): string {
  return key.slice(0, KEY_PREFIX.length + 6);
}
