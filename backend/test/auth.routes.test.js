'use strict';

process.env.JWT_SECRET = 'test-secret';
process.env.ADMIN_PIN = '1234';

const request = require('supertest');
const express = require('express');
const authRoutes = require('../src/routes/auth.routes');
const sessionService = require('../src/services/session.service');
const logger = require('../src/logger');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

describe('Auth API', () => {
  test('POST /api/auth/admin returns 400 when pin is missing', async () => {
    const response = await request(app).post('/api/auth/admin').send({});
    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
    expect(response.body.message).toContain('Validación fallida');
    expect(response.body.errors[0]).toContain('pin requerido');
  });

  test('POST /api/auth/admin returns 401 for invalid pin', async () => {
    const response = await request(app).post('/api/auth/admin').send({ pin: 'wrong' });
    expect(response.status).toBe(401);
    expect(response.body.ok).toBe(false);
    expect(response.body.message).toContain('PIN incorrecto');
  });

  test('POST /api/auth/admin logs session creation errors with details', async () => {
    const error = new Error('session database unavailable');
    const sessionSpy = jest.spyOn(sessionService, 'createSessionForRequest').mockRejectedValueOnce(error);
    const loggerSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

    try {
      const response = await request(app).post('/api/auth/admin').send({ pin: '1234' });

      expect(response.status).toBe(500);
      expect(response.body.message).toBe('Server error');
      expect(loggerSpy).toHaveBeenCalledWith({ err: error }, 'Error en autenticación admin');
    } finally {
      sessionSpy.mockRestore();
      loggerSpy.mockRestore();
    }
  });

  test('POST /api/auth/owner/register rejects passwords shorter than nine characters', async () => {
    const response = await request(app).post('/api/auth/owner/register').send({
      name: 'Ana García',
      email: 'ana@example.com',
      password: 'Aa1!bcde',
    });

    expect(response.status).toBe(400);
    expect(response.body.errors.join(' ')).toContain('al menos 9 caracteres');
  });
});
