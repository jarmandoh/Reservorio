'use strict';

process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/db', () => ({ query: jest.fn() }));
jest.mock('../src/services/supabase-auth.service', () => ({ resolveAuthPayload: jest.fn() }));
jest.mock('bcrypt', () => ({
  compare: jest.fn().mockResolvedValue(true),
  hash: jest.fn().mockResolvedValue('hash'),
}));

const request = require('supertest');
const express = require('express');
const db = require('../src/db');
const { sign } = require('../src/middleware/jwt');
const { requireAuth } = require('../src/middleware/auth');
const authService = require('../src/services/auth.service');
const { sessionHeaders } = require('./helpers/session-auth');

const app = express();
app.get('/private', requireAuth, (req, res) => res.status(200).json({ ok: true, role: req.authPayload.role }));

describe('account blocking', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://test';
    db.query.mockReset();
  });

  afterAll(() => {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  test('denies existing JWTs when their customer account is blocked', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ is_active: false }] });
    const token = sign({ role: 'customer', customerId: 'customer-1' });

    const response = await request(app).get('/private').set(sessionHeaders(token));

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('bloqueada');
  });

  test('returns unavailable instead of allowing access when account status cannot be checked', async () => {
    delete process.env.DATABASE_URL;
    const token = sign({ role: 'owner', ownerId: 'owner-1' });

    const response = await request(app).get('/private').set(sessionHeaders(token));

    expect(response.status).toBe(503);
    expect(response.body.ok).toBe(false);
  });

  test('rejects local owner login for a blocked owner', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'owner-1', name: 'Ana', email: 'ana@example.com', password_hash: 'hash', is_active: false }],
    });

    const result = await authService.loginOwner({ email: 'ana@example.com', password: 'valid-password' });

    expect(result).toMatchObject({ ok: false, status: 401, message: 'Credenciales inválidas' });
  });

  test('denies a valid owner session when the owner account is blocked', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ is_active: false }] });
    const token = sign({ role: 'owner', ownerId: 'owner-1' });

    const response = await request(app).get('/private').set(sessionHeaders(token));

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('bloqueada');
  });
});
