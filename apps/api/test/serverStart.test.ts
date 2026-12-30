import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC_SECRET = 'dev-only-secret-change-me';

/** Runs the real entry point until it listens or exits. */
function start(env: Record<string, string | undefined>) {
  return new Promise<{ started: boolean; output: string }>((resolve) => {
    const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: API_DIR,
      env: { ...process.env, LOG_LEVEL: 'info', HOST: '127.0.0.1', PORT: '0', ...env },
    });
    let output = '';
    let started = false;
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (!started && output.includes('Server listening')) {
        started = true;
        server.kill();
      }
    };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.on('close', () => resolve({ started, output }));
  });
}

describe('starting the server', () => {
  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '  '],
    ['the public default', PUBLIC_SECRET],
  ])('is refused in production when JWT_SECRET is %s', async (_case, secret) => {
    const { started, output } = await start({ NODE_ENV: 'production', JWT_SECRET: secret });
    expect(started).toBe(false);
    expect(output).toContain('Set JWT_SECRET to a private value');
  });

  it('works in production with a private secret', async () => {
    const { started } = await start({ NODE_ENV: 'production', JWT_SECRET: 'a-private-value' });
    expect(started).toBe(true);
  });

  it('works in development without one', async () => {
    const { started } = await start({ NODE_ENV: 'development', JWT_SECRET: undefined });
    expect(started).toBe(true);
  });
});
