const env = process.env;

function numberFromEnv(name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    throw new Error(`Environment variable ${name} must be a number, got "${raw}"`);
  }
  return parsed;
}

/** In the repository, so anyone could use it to sign a token for any account. */
const PUBLIC_JWT_SECRET = 'dev-only-secret-change-me';

const nodeEnv = env.NODE_ENV ?? 'development';

export const config = {
  env: nodeEnv,
  isTest: nodeEnv === 'test',
  isProduction: nodeEnv === 'production',
  host: env.HOST ?? '0.0.0.0',
  port: numberFromEnv('PORT', 3000),
  logLevel: env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
  jwtSecret: env.JWT_SECRET ?? PUBLIC_JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN ?? '12h',
  smtp: {
    host: env.SMTP_HOST ?? 'localhost',
    port: numberFromEnv('SMTP_PORT', 1025),
  },
  mailFrom: env.MAIL_FROM ?? 'Switchboard <bookings@switchboard.example.com>',
  mailEnabled: env.MAIL_ENABLED ? env.MAIL_ENABLED === 'true' : nodeEnv !== 'test',
  webBaseUrl: env.WEB_BASE_URL ?? 'http://localhost:5173',
  corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim()),
};

export type AppConfig = typeof config;

/** For the server only: scheduled jobs share this config but never sign tokens. */
export function assertPrivateJwtSecret(): void {
  const secret = config.jwtSecret.trim();
  if (config.isProduction && (secret === '' || secret === PUBLIC_JWT_SECRET)) {
    throw new Error('Set JWT_SECRET to a private value before starting the API in production');
  }
}
