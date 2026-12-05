'use strict';

jest.mock('../src/db-context', () => ({
  runWithRlsContext: (_payload, operation) => operation(),
}));
jest.mock('../src/services/account-status.service', () => ({
  isAccountActive: jest.fn().mockResolvedValue(true),
}));
jest.mock('../src/services/session.service', () => ({
  ACCESS_COOKIE: 'reservorio_access',
  getCookie: jest.fn((req, name) => {
    const cookie = String(req.headers.cookie || '')
      .split(';')
      .map(value => value.trim())
      .find(value => value.startsWith(`${name}=`));
    return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null;
  }),
  authenticateAccessToken: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const sessionService = require('../src/services/session.service');
const { requireAuth } = require('../src/middleware/auth');

function createApp() {
  const app = express();
  app.get('/private', requireAuth, (req, res) => res.json({ role: req.authPayload.role }));
  return app;
}

describe('session-based authentication middleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects Bearer authentication', async () => {
    const response = await request(createApp()).get('/private').set('Authorization', 'Bearer legacy-token');

    expect(response.status).toBe(401);
    expect(sessionService.authenticateAccessToken).not.toHaveBeenCalled();
  });

  it('authenticates with the access cookie and a matching context', async () => {
    sessionService.authenticateAccessToken.mockResolvedValue({
      role: 'business-admin',
      businessId: 'business-1',
    });

    const response = await request(createApp())
      .get('/private')
      .set('Cookie', 'reservorio_access=session-access')
      .set('X-Auth-Context', 'business:business-1');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ role: 'business-admin' });
    expect(sessionService.authenticateAccessToken).toHaveBeenCalledWith('session-access', 'business:business-1');
  });
});
