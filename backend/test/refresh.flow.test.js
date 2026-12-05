'use strict';

process.env.JWT_SECRET = 'test-secret';

const request = require('supertest');
const express = require('express');
const authRoutes = require('../src/routes/auth.routes');
const sessionService = require('../src/services/session.service');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

describe('Auth API — renovación de sesión revocable', () => {
  beforeEach(() => {
    sessionService.refreshSession.mockReset().mockResolvedValue(null);
  });

  test('rechaza la renovación sin cookie de refresh y no acepta Bearer legacy', async () => {
    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Authorization', 'Bearer legacy-token')
      .send({ token: 'legacy-token' });

    expect(response.status).toBe(401);
    expect(response.body.ok).toBe(false);
    expect(response.body.data).toBeUndefined();
    expect(sessionService.refreshSession).toHaveBeenCalledWith(null, undefined);
  });

  test('rechaza refresh tokens inválidos y limpia las cookies', async () => {
    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'reservorio_refresh=invalid')
      .set('X-Auth-Context', 'customer');

    expect(response.status).toBe(401);
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringContaining('reservorio_access=')])
    );
    expect(sessionService.refreshSession).toHaveBeenCalledWith('invalid', 'customer');
  });

  test('rota el refresh token y devuelve los contextos activos', async () => {
    const session = {
      accessToken: 'new-access-cookie',
      refreshToken: 'f42a77a1-5600-4a2d-b6f7-23e1816e4432.' + 'x'.repeat(43),
      refreshMaxAgeMs: 60_000,
      contexts: [{ contextKey: 'customer', role: 'customer', customerId: 'customer-1' }],
    };
    sessionService.refreshSession.mockResolvedValue(session);

    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'reservorio_refresh=old-refresh-secret')
      .set('X-Auth-Context', 'customer');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, data: { contexts: session.contexts } });
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([
        expect.stringContaining('reservorio_access=new-access-cookie'),
        expect.stringContaining('reservorio_refresh=f42a77a1-5600-4a2d-b6f7-23e1816e4432'),
      ])
    );
    expect(sessionService.refreshSession).toHaveBeenCalledWith('old-refresh-secret', 'customer');
  });
});
