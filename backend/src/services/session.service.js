'use strict';

const crypto = require('crypto');
const { sign, verify } = require('../middleware/jwt');
const { runWithRlsContext } = require('../db-context');
const db = require('../db');

const ACCESS_COOKIE = 'reservorio_access';
const REFRESH_COOKIE = 'reservorio_refresh';
const ACCESS_TTL_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_POLICIES = {
  admin: { idleSeconds: 12 * 60 * 60, absoluteMs: DAY_MS },
  'business-admin': { idleSeconds: 12 * 60 * 60, absoluteMs: DAY_MS },
  owner: { idleSeconds: 7 * 24 * 60 * 60, absoluteMs: 30 * DAY_MS },
  customer: { idleSeconds: 7 * 24 * 60 * 60, absoluteMs: 30 * DAY_MS },
};

function hashRefreshSecret(secret) {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

function parseRefreshToken(token) {
  const match = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(String(token || ''));
  if (!match) return null;
  return { sessionId: match[1], secret: match[2] };
}

function getCookie(req, name) {
  const header = String(req.headers.cookie || '');
  const prefix = `${name}=`;
  const cookie = header
    .split(';')
    .map(value => value.trim())
    .find(value => value.startsWith(prefix));
  if (!cookie) return null;

  try {
    return decodeURIComponent(cookie.slice(prefix.length));
  } catch {
    return null;
  }
}

function getIdentityContext(payload) {
  if (!payload || !SESSION_POLICIES[payload.role]) return null;

  if (payload.role === 'owner' && payload.ownerId) {
    return { contextKey: 'owner', role: payload.role, ownerId: String(payload.ownerId) };
  }
  if (payload.role === 'customer' && payload.customerId) {
    return { contextKey: 'customer', role: payload.role, customerId: String(payload.customerId) };
  }
  if (payload.role === 'business-admin' && payload.businessId) {
    const businessId = String(payload.businessId);
    return { contextKey: `business:${businessId}`, role: payload.role, businessId };
  }
  if (payload.role === 'admin') {
    return { contextKey: 'admin', role: payload.role };
  }
  return null;
}

function createAccessToken(sessionId) {
  return sign({ sid: sessionId, type: 'access' }, '15m');
}

async function withAuthTransaction(operation) {
  return runWithRlsContext({ role: 'auth' }, async () => {
    const client = await db.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      const result = await operation(client);
      await client.query('COMMIT');
      transactionStarted = false;
      return result;
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}

async function listActiveContexts(client, sessionId) {
  const { rows } = await client.query(
    `SELECT context_key, role, owner_id, business_id, customer_id, absolute_expires_at
       FROM auth_session_contexts
      WHERE session_id = $1
        AND revoked_at IS NULL
        AND absolute_expires_at > now()
        AND last_seen_at + idle_timeout_seconds * interval '1 second' > now()
      ORDER BY context_key`,
    [sessionId]
  );
  return rows.map(row => ({
    contextKey: row.context_key,
    role: row.role,
    ...(row.owner_id ? { ownerId: row.owner_id } : {}),
    ...(row.business_id ? { businessId: row.business_id } : {}),
    ...(row.customer_id ? { customerId: row.customer_id } : {}),
    expiresAt: row.absolute_expires_at,
  }));
}

async function createContext(payload, existingRefreshToken) {
  const identity = getIdentityContext(payload);
  if (!identity) throw new Error('Identidad de sesión inválida');

  const policy = SESSION_POLICIES[identity.role];
  const refreshExpiry = new Date(Date.now() + policy.absoluteMs);
  const parsed = parseRefreshToken(existingRefreshToken);
  const initialSecret = crypto.randomBytes(32).toString('base64url');
  const initialHash = hashRefreshSecret(initialSecret);

  const result = await withAuthTransaction(async client => {
    await client.query(
      `DELETE FROM auth_sessions
        WHERE revoked_at IS NOT NULL AND revoked_at <= now() - interval '30 days'`
    );
    await client.query('DELETE FROM auth_sessions WHERE revoked_at IS NULL AND refresh_expires_at <= now()');

    let sessionId = null;
    let reusedSession = false;
    let sessionExpiry = refreshExpiry;

    if (parsed) {
      const { rows: sessions } = await client.query(
        'SELECT id, refresh_expires_at, revoked_at FROM auth_sessions WHERE id = $1 FOR UPDATE',
        [parsed.sessionId]
      );
      const session = sessions[0];
      if (session && !session.revoked_at && new Date(session.refresh_expires_at) > new Date()) {
        const { rows: contexts } = await client.query(
          `SELECT absolute_expires_at, revoked_at
             FROM auth_session_contexts
            WHERE session_id = $1 AND context_key = $2`,
          [parsed.sessionId, identity.contextKey]
        );
        const existingContext = contexts[0];
        const { rows: tokens } = await client.query(
          `SELECT consumed_at, expires_at
             FROM auth_refresh_tokens
            WHERE session_id = $1 AND token_hash = $2
            FOR UPDATE`,
          [parsed.sessionId, hashRefreshSecret(parsed.secret)]
        );
        const token = tokens[0];
        if (token && !token.consumed_at && new Date(token.expires_at) > new Date()) {
          sessionId = session.id;
          reusedSession = true;
          const contextExpiry =
            existingContext && !existingContext.revoked_at && new Date(existingContext.absolute_expires_at) > new Date()
              ? new Date(existingContext.absolute_expires_at)
              : refreshExpiry;
          sessionExpiry = new Date(Math.max(new Date(session.refresh_expires_at).getTime(), contextExpiry.getTime()));
        } else if (token?.consumed_at) {
          await client.query('UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1', [
            parsed.sessionId,
          ]);
          await client.query(
            'UPDATE auth_session_contexts SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1',
            [parsed.sessionId]
          );
        }
      }
    }

    if (!sessionId) {
      sessionId = crypto.randomUUID();
      await client.query('INSERT INTO auth_sessions (id, refresh_expires_at) VALUES ($1, $2)', [
        sessionId,
        refreshExpiry,
      ]);
      await client.query('INSERT INTO auth_refresh_tokens (token_hash, session_id, expires_at) VALUES ($1, $2, $3)', [
        initialHash,
        sessionId,
        refreshExpiry,
      ]);
    }

    await client.query(
      `INSERT INTO auth_session_contexts (
         session_id, context_key, role, owner_id, business_id, customer_id,
         idle_timeout_seconds, last_seen_at, absolute_expires_at, revoked_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, NULL)
       ON CONFLICT (session_id, context_key) DO UPDATE SET
         role = EXCLUDED.role,
         owner_id = EXCLUDED.owner_id,
         business_id = EXCLUDED.business_id,
         customer_id = EXCLUDED.customer_id,
         idle_timeout_seconds = EXCLUDED.idle_timeout_seconds,
         last_seen_at = now(),
         absolute_expires_at = CASE
           WHEN auth_session_contexts.revoked_at IS NULL
             AND auth_session_contexts.absolute_expires_at > now()
           THEN auth_session_contexts.absolute_expires_at
           ELSE EXCLUDED.absolute_expires_at
         END,
         revoked_at = NULL`,
      [
        sessionId,
        identity.contextKey,
        identity.role,
        identity.ownerId || null,
        identity.businessId || null,
        identity.customerId || null,
        policy.idleSeconds,
        refreshExpiry,
      ]
    );
    await client.query('UPDATE auth_sessions SET refresh_expires_at = GREATEST(refresh_expires_at, $2) WHERE id = $1', [
      sessionId,
      sessionExpiry,
    ]);
    await client.query(
      `UPDATE auth_refresh_tokens
          SET expires_at = GREATEST(expires_at, $2)
        WHERE session_id = $1 AND consumed_at IS NULL`,
      [sessionId, sessionExpiry]
    );

    const contexts = await listActiveContexts(client, sessionId);
    const token = reusedSession ? existingRefreshToken : `${sessionId}.${initialSecret}`;

    return {
      sessionId,
      accessToken: createAccessToken(sessionId),
      refreshToken: token,
      refreshMaxAgeMs: Math.max(0, sessionExpiry.getTime() - Date.now()),
      contexts,
    };
  });

  return result;
}

async function createSessionForRequest(req, res, payload) {
  const session = await createContext(payload, getCookie(req, REFRESH_COOKIE));
  setSessionCookies(res, session);
  return {
    context: session.contexts.find(context => context.contextKey === getIdentityContext(payload).contextKey),
    contexts: session.contexts,
  };
}

async function authenticateAccessToken(accessToken, contextKey) {
  if (!contextKey || !/^(admin|owner|customer|business:.+)$/.test(String(contextKey))) return null;

  let claims;
  try {
    claims = verify(String(accessToken || ''));
  } catch {
    return null;
  }
  if (claims.type !== 'access' || !claims.sid) return null;

  return runWithRlsContext({ role: 'auth' }, async () => {
    await db.query(
      `UPDATE auth_session_contexts c
          SET last_seen_at = now()
         FROM auth_sessions s
        WHERE c.session_id = s.id
          AND s.id = $1
          AND c.context_key = $2
          AND s.revoked_at IS NULL
          AND s.refresh_expires_at > now()
          AND c.revoked_at IS NULL
          AND c.absolute_expires_at > now()
          AND c.last_seen_at + c.idle_timeout_seconds * interval '1 second' > now()
          AND c.last_seen_at < now() - interval '1 minute'`,
      [claims.sid, contextKey]
    );
    const { rows } = await db.query(
      `SELECT c.role, c.owner_id, c.business_id, c.customer_id
         FROM auth_session_contexts c
         JOIN auth_sessions s ON s.id = c.session_id
        WHERE s.id = $1
          AND c.context_key = $2
          AND s.revoked_at IS NULL
          AND s.refresh_expires_at > now()
          AND c.revoked_at IS NULL
          AND c.absolute_expires_at > now()
          AND c.last_seen_at + c.idle_timeout_seconds * interval '1 second' > now()`,
      [claims.sid, contextKey]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      role: row.role,
      ...(row.owner_id ? { ownerId: row.owner_id } : {}),
      ...(row.business_id ? { businessId: row.business_id } : {}),
      ...(row.customer_id ? { customerId: row.customer_id } : {}),
      sessionId: claims.sid,
      contextKey,
    };
  });
}

async function listContextsForAccessToken(accessToken) {
  let claims;
  try {
    claims = verify(String(accessToken || ''));
  } catch {
    return null;
  }
  if (claims.type !== 'access' || !claims.sid) return null;

  return runWithRlsContext({ role: 'auth' }, async () => {
    const { rows } = await db.query(
      `SELECT 1
         FROM auth_sessions
        WHERE id = $1 AND revoked_at IS NULL AND refresh_expires_at > now()`,
      [claims.sid]
    );
    if (!rows.length) return null;
    return listActiveContexts({ query: db.query }, claims.sid);
  });
}

async function refreshSession(refreshToken, contextKey) {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed || !/^(admin|owner|customer|business:.+)$/.test(String(contextKey || ''))) return null;

  return withAuthTransaction(async client => {
    const { rows: sessions } = await client.query(
      'SELECT id, refresh_expires_at, revoked_at FROM auth_sessions WHERE id = $1 FOR UPDATE',
      [parsed.sessionId]
    );
    const session = sessions[0];
    if (!session || session.revoked_at || new Date(session.refresh_expires_at) <= new Date()) return null;

    const tokenHash = hashRefreshSecret(parsed.secret);
    const { rows: tokens } = await client.query(
      `SELECT token_hash, expires_at, consumed_at
         FROM auth_refresh_tokens
        WHERE session_id = $1 AND token_hash = $2
        FOR UPDATE`,
      [parsed.sessionId, tokenHash]
    );
    const token = tokens[0];
    if (!token) return null;
    if (token.consumed_at) {
      await client.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1', [parsed.sessionId]);
      await client.query(
        'UPDATE auth_session_contexts SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1',
        [parsed.sessionId]
      );
      return null;
    }
    if (new Date(token.expires_at) <= new Date()) return null;

    await client.query(
      `UPDATE auth_session_contexts
          SET last_seen_at = now()
        WHERE session_id = $1
          AND context_key = $2
          AND revoked_at IS NULL
          AND absolute_expires_at > now()
          AND last_seen_at + idle_timeout_seconds * interval '1 second' > now()`,
      [parsed.sessionId, contextKey]
    );

    const contexts = await listActiveContexts(client, parsed.sessionId);
    if (!contexts.length) {
      await client.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1', [parsed.sessionId]);
      return null;
    }

    const secret = crypto.randomBytes(32).toString('base64url');
    await client.query('UPDATE auth_refresh_tokens SET consumed_at = now() WHERE token_hash = $1', [tokenHash]);
    await client.query('INSERT INTO auth_refresh_tokens (token_hash, session_id, expires_at) VALUES ($1, $2, $3)', [
      hashRefreshSecret(secret),
      parsed.sessionId,
      session.refresh_expires_at,
    ]);

    return {
      sessionId: parsed.sessionId,
      accessToken: createAccessToken(parsed.sessionId),
      refreshToken: `${parsed.sessionId}.${secret}`,
      refreshMaxAgeMs: Math.max(0, new Date(session.refresh_expires_at).getTime() - Date.now()),
      contexts,
    };
  });
}

async function revokeSession(refreshToken, accessToken) {
  const parsed = parseRefreshToken(refreshToken);
  let accessClaims = null;
  try {
    accessClaims = verify(String(accessToken || ''), { ignoreExpiration: true });
  } catch {
    accessClaims = null;
  }

  const sessionId = parsed?.sessionId || accessClaims?.sid;
  if (!sessionId || (accessClaims?.sid && accessClaims.sid !== sessionId)) return false;

  return withAuthTransaction(async client => {
    const { rows: sessions } = await client.query('SELECT id FROM auth_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    if (!sessions.length) return false;

    let hasProof = Boolean(accessClaims?.sid === sessionId && accessClaims?.type === 'access');
    if (parsed) {
      const { rows } = await client.query(
        'SELECT 1 FROM auth_refresh_tokens WHERE session_id = $1 AND token_hash = $2',
        [sessionId, hashRefreshSecret(parsed.secret)]
      );
      hasProof = hasProof || rows.length > 0;
    }
    if (!hasProof) return false;

    await client.query('UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1', [sessionId]);
    await client.query(
      'UPDATE auth_session_contexts SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1',
      [sessionId]
    );
    return true;
  });
}

async function revokeContext(refreshToken, accessToken, contextKey) {
  if (!contextKey) return { revoked: false, contexts: [], sessionActive: false };
  const parsed = parseRefreshToken(refreshToken);
  let accessClaims = null;
  try {
    accessClaims = verify(String(accessToken || ''), { ignoreExpiration: true });
  } catch {
    accessClaims = null;
  }
  const sessionId = parsed?.sessionId || accessClaims?.sid;
  if (!sessionId || (accessClaims?.sid && accessClaims.sid !== sessionId)) {
    return { revoked: false, contexts: [], sessionActive: false };
  }

  return withAuthTransaction(async client => {
    const { rows: sessions } = await client.query('SELECT id FROM auth_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    if (!sessions.length) return { revoked: false, contexts: [], sessionActive: false };

    let hasProof = Boolean(accessClaims?.sid === sessionId && accessClaims?.type === 'access');
    if (parsed) {
      const { rows } = await client.query(
        'SELECT 1 FROM auth_refresh_tokens WHERE session_id = $1 AND token_hash = $2',
        [sessionId, hashRefreshSecret(parsed.secret)]
      );
      hasProof = hasProof || rows.length > 0;
    }
    if (!hasProof) return { revoked: false, contexts: [], sessionActive: false };

    const result = await client.query(
      `UPDATE auth_session_contexts
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE session_id = $1 AND context_key = $2`,
      [sessionId, contextKey]
    );
    const contexts = await listActiveContexts(client, sessionId);
    if (!contexts.length) {
      await client.query('UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1', [
        sessionId,
      ]);
    }
    return { revoked: result.rowCount > 0, contexts, sessionActive: contexts.length > 0 };
  });
}

function setSessionCookies(res, session) {
  const secure = process.env.NODE_ENV === 'production';
  res.cookie(ACCESS_COOKIE, session.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api',
    maxAge: ACCESS_TTL_MS,
  });
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: session.refreshMaxAgeMs,
  });
}

function clearSessionCookies(res) {
  const secure = process.env.NODE_ENV === 'production';
  res.clearCookie(ACCESS_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: '/api' });
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: '/api/auth' });
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  createContext,
  createSessionForRequest,
  authenticateAccessToken,
  listContextsForAccessToken,
  refreshSession,
  revokeSession,
  revokeContext,
  setSessionCookies,
  clearSessionCookies,
  getCookie,
};
