'use strict';

function decodePayload(token) {
  const value = String(token || '').replace(/^Bearer\s+/i, '');
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Test access token must be a JWT');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

function contextKeyForPayload(payload) {
  if (payload.role === 'admin') return 'admin';
  if (payload.role === 'owner' && payload.ownerId) return 'owner';
  if (payload.role === 'customer' && payload.customerId) return 'customer';
  if (payload.role === 'business-admin' && payload.businessId) return `business:${payload.businessId}`;
  throw new Error('Test access token has no session context');
}

function sessionHeaders(token) {
  const value = String(token || '').replace(/^Bearer\s+/i, '');
  return {
    Cookie: `reservorio_access=${encodeURIComponent(value)}`,
    'X-Auth-Context': contextKeyForPayload(decodePayload(value)),
  };
}

module.exports = { decodePayload, contextKeyForPayload, sessionHeaders };
