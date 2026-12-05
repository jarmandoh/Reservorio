'use strict';

const testPath = expect.getState().testPath || '';
if (!/(session\.(middleware|service\.integration)|jwt\.hardening)\.test\.js$/.test(testPath)) {
  beforeAll(() => {
    const crypto = require('crypto');
    const sessions = require('../src/services/session.service');
    const { contextKeyForPayload, decodePayload } = require('./helpers/session-auth');

    sessions.authenticateAccessToken = jest.fn(async (accessToken, contextKey) => {
      let payload;
      try {
        payload = decodePayload(accessToken);
      } catch {
        return null;
      }

      try {
        if (contextKeyForPayload(payload) !== contextKey) return null;
      } catch {
        return null;
      }
      return { ...payload, sessionId: payload.sid || 'unit-test-session', contextKey };
    });

    sessions.createSessionForRequest = jest.fn(async (_req, res, payload) => {
      const context = {
        contextKey: contextKeyForPayload(payload),
        role: payload.role,
        ...(payload.ownerId ? { ownerId: String(payload.ownerId) } : {}),
        ...(payload.businessId ? { businessId: String(payload.businessId) } : {}),
        ...(payload.customerId ? { customerId: String(payload.customerId) } : {}),
      };
      const sessionId = crypto.randomUUID();
      const accessPayload = Buffer.from(JSON.stringify({ ...payload, sid: sessionId, type: 'access' })).toString(
        'base64url'
      );
      const refreshSecret = crypto.randomBytes(32).toString('base64url');

      sessions.setSessionCookies(res, {
        accessToken: `test.${accessPayload}.signature`,
        refreshToken: `${sessionId}.${refreshSecret}`,
        refreshMaxAgeMs: 30 * 24 * 60 * 60 * 1000,
      });

      return { context, contexts: [context] };
    });

    sessions.refreshSession = jest.fn().mockResolvedValue(null);
    sessions.listContextsForAccessToken = jest.fn().mockResolvedValue(null);
    sessions.revokeSession = jest.fn().mockResolvedValue(false);
    sessions.revokeContext = jest.fn().mockResolvedValue({ revoked: false, contexts: [], sessionActive: false });
  });
}
