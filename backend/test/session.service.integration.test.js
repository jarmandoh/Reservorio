'use strict';

const { randomUUID } = require('crypto');
const RUN_INTEGRATION = process.env.RUN_INTEGRATION === '1';

if (RUN_INTEGRATION) {
  const { getTestDatabaseUrl } = require('./helpers/test-database-url');
  process.env.DATABASE_URL = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
}

const db = require('../src/db');
const { runWithRlsContext } = require('../src/db-context');
const sessions = require('../src/services/session.service');
const express = require('express');
const request = require('supertest');
const { requireAuth } = require('../src/middleware/auth');
const maybeDescribe = RUN_INTEGRATION ? describe : describe.skip;

const app = express();
app.get('/private', requireAuth, (req, res) => res.json({ role: req.authPayload.role }));

maybeDescribe('Revocable PostgreSQL sessions', () => {
  afterAll(async () => {
    await db.end();
  });

  test('authenticates an HTTP request with the persisted access cookie and context', async () => {
    const session = await sessions.createContext({ role: 'admin' });

    try {
      const response = await request(app)
        .get('/private')
        .set('Cookie', `${sessions.ACCESS_COOKIE}=${session.accessToken}`)
        .set('X-Auth-Context', 'admin');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ role: 'admin' });

      const bearerResponse = await request(app).get('/private').set('Authorization', `Bearer ${session.accessToken}`);
      expect(bearerResponse.status).toBe(401);
    } finally {
      await sessions.revokeSession(session.refreshToken, session.accessToken);
    }
  });

  test('preserves multiple role/business contexts under one browser session', async () => {
    const businessId = `session-test-${randomUUID()}`;
    const businessSession = await sessions.createContext({ role: 'admin' });
    await runWithRlsContext({ role: 'admin' }, () =>
      db.query('INSERT INTO businesses (id, name, category, pin_hash) VALUES ($1, $2, $3, $4)', [
        businessId,
        'Session test business',
        'Testing',
        '$2a$10$not-a-real-password-hash',
      ])
    );

    try {
      const combinedSession = await sessions.createContext(
        { role: 'business-admin', businessId },
        businessSession.refreshToken
      );

      expect(combinedSession.sessionId).toBe(businessSession.sessionId);
      expect(combinedSession.contexts.map(context => context.contextKey)).toEqual(['admin', `business:${businessId}`]);
      await expect(
        sessions.authenticateAccessToken(combinedSession.accessToken, `business:${businessId}`)
      ).resolves.toMatchObject({ role: 'business-admin', businessId });
      await expect(
        sessions.authenticateAccessToken(combinedSession.accessToken, 'business:another-business')
      ).resolves.toBeNull();
    } finally {
      await sessions.revokeSession(businessSession.refreshToken, businessSession.accessToken);
      await runWithRlsContext({ role: 'admin' }, () => db.query('DELETE FROM businesses WHERE id = $1', [businessId]));
    }
  });

  test('rotates refresh tokens and revokes a session when a consumed token is replayed', async () => {
    const initialSession = await sessions.createContext({ role: 'admin' });

    try {
      const rotatedSession = await sessions.refreshSession(initialSession.refreshToken, 'admin');
      expect(rotatedSession).toMatchObject({ sessionId: initialSession.sessionId });
      expect(rotatedSession.refreshToken).not.toBe(initialSession.refreshToken);

      await expect(sessions.refreshSession(initialSession.refreshToken, 'admin')).resolves.toBeNull();
      await expect(sessions.authenticateAccessToken(rotatedSession.accessToken, 'admin')).resolves.toBeNull();
    } finally {
      await sessions.revokeSession(initialSession.refreshToken, initialSession.accessToken);
    }
  });
});
