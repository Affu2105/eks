import { jest } from '@jest/globals';
import request from 'supertest';
import { app } from './app.js';
import { normalizeCorsOrigins, normalizeDbSsl } from './config/env.js';
import { pool } from './db/database.js';

describe('API foundation', () => {
  it('returns a healthy status', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('protects employee routes from unauthenticated access', async () => {
    const response = await request(app).post('/api/employees').send({ email: 'bad-email' });
    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe('Authentication required');
  });
});

describe('Signup database failures', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['SSL refusal', new Error('The server does not support SSL connections'), 503, 'DB_SSL'],
    ['database login failure', Object.assign(new Error('password authentication failed for user "private_role"'), { code: '28P01' }), 503, 'DB_PASSWORD'],
    ['missing table', new Error('relation "users" does not exist'), 500, 'relation']
  ])('keeps diagnostics out of the response for %s', async (_name, error, status, diagnostic) => {
    jest.spyOn(pool, 'query').mockRejectedValue(error);
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Test User', email: 'test@example.com', password: 'test-only-password'
    });

    expect(response.status).toBe(status);
    expect(response.body).toEqual({
      success: false,
      message: status === 503 ? 'Database unavailable. Please try again later.' : 'Internal server error'
    });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(diagnostic));
  });
});

describe('Environment configuration', () => {
  it('accepts the local Vite frontend and the Docker frontend origins', () => {
    expect(normalizeCorsOrigins('http://localhost:5173, http://localhost:3000')).toEqual([
      'http://localhost:5173',
      'http://localhost:3000'
    ]);
  });

  it('defaults to TLS for RDS connections unless SSL is explicitly disabled', () => {
    expect(normalizeDbSsl(undefined)).toBe(true);
    expect(normalizeDbSsl('true')).toBe(true);
    expect(normalizeDbSsl('false')).toBe(false);
  });
});
