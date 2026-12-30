import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';

describe('when the database cannot be reached in time', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    app.get<{ Params: { code: string } }>('/fails/:code', async (req) => {
      throw new Prisma.PrismaClientKnownRequestError('Unable to start a transaction', {
        code: req.params.code,
        clientVersion: 'test',
      });
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each(['P2024', 'P2028'])('answers %s with a 503 that says when to retry', async (code) => {
    const response = await request(app.server).get(`/fails/${code}`);

    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.body).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'The service is busy. Please try again in a moment.',
    });
  });

  it('keeps answering other database errors with a 500', async () => {
    const response = await request(app.server).get('/fails/P2010');

    expect(response.status).toBe(500);
    expect(response.headers['retry-after']).toBeUndefined();
    expect(response.body.message).toBe('Something went wrong');
  });
});
