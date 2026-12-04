'use strict';

const { verify } = require('./jwt');
const db = require('../db');
const { runWithRlsContext } = require('../db-context');
const { resolveAuthPayload } = require('../services/supabase-auth.service');
const { isAccountActive } = require('../services/account-status.service');
const logger = require('../logger');

function getBearerToken(req) {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

async function resolveToken(token) {
  try {
    return verify(token);
  } catch {
    return resolveAuthPayload(token);
  }
}

async function ensureActiveAccount(payload, res) {
  if (payload.role !== 'owner' && payload.role !== 'customer') return true;

  const accountId = payload.role === 'owner' ? payload.ownerId : payload.customerId;
  try {
    if (await isAccountActive(payload.role, accountId)) return true;
    res.status(403).json({ ok: false, message: 'La cuenta está bloqueada o ya no está disponible.' });
  } catch (error) {
    logger.error('[auth] account status check failed:', error.message);
    res.status(503).json({ ok: false, message: 'No se pudo verificar el estado de la cuenta.' });
  }
  return false;
}

function requireAuth(req, res, next) {
  const token = getBearerToken(req);
  if (!token) {
    return res.status(401).json({ ok: false, message: 'Token requerido' });
  }

  return resolveToken(token).then(
    async payload => {
      if (!payload) return res.status(401).json({ ok: false, message: 'Token invalido o expirado' });
      if (!(await ensureActiveAccount(payload, res))) return;
      req.authPayload = payload;
      return runWithRlsContext(req.authPayload, next);
    },
    () => res.status(401).json({ ok: false, message: 'Token invalido o expirado' })
  );
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.authPayload.role !== 'admin') {
      return res.status(403).json({ ok: false, message: 'Requiere rol admin' });
    }
    next();
  });
}

function requireOwnerAuth(req, res, next) {
  requireAuth(req, res, () => {
    if (req.authPayload.role !== 'owner') {
      return res.status(403).json({ ok: false, message: 'Requiere rol owner' });
    }
    next();
  });
}

function requireCustomer(req, res, next) {
  requireAuth(req, res, () => {
    if (req.authPayload.role !== 'customer' || !req.authPayload.customerId) {
      return res.status(403).json({ ok: false, message: 'Requiere rol cliente' });
    }
    req.customerId = req.authPayload.customerId;
    next();
  });
}

function requireAdminOrOwner(req, res, next) {
  requireAuth(req, res, () => {
    if (req.authPayload.role !== 'admin' && req.authPayload.role !== 'owner') {
      return res.status(403).json({ ok: false, message: 'Requiere rol admin u owner' });
    }
    next();
  });
}

function canAccessBusinessId(req, res, businessId) {
  const payload = req.authPayload;
  if (!payload) {
    res.status(401).json({ ok: false, message: 'Token requerido' });
    return false;
  }

  if (payload.role === 'admin') return true;
  if (payload.role === 'business-admin' && String(payload.businessId) === String(businessId)) return true;

  res.status(403).json({ ok: false, message: 'Sin acceso a este negocio' });
  return false;
}

async function canAccessBusiness(req, res) {
  const payload = req.authPayload;
  const businessId = req.params.id ?? req.params.businessId;
  if (!payload) {
    res.status(401).json({ ok: false, message: 'Token requerido' });
    return false;
  }

  if (payload.role === 'admin') return true;
  if (payload.role === 'business-admin' && payload.businessId === businessId) return true;

  if (payload.role === 'owner') {
    try {
      const { rows } = await db.query('SELECT 1 FROM business_owners WHERE business_id = $1 AND owner_id = $2', [
        businessId,
        payload.ownerId,
      ]);
      if (rows.length) return true;
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
      return false;
    }
  }

  res.status(403).json({ ok: false, message: 'Sin acceso a este negocio' });
  return false;
}

async function requireBusinessAuth(req, res, next) {
  const token = getBearerToken(req);
  if (!token) {
    return res.status(401).json({ ok: false, message: 'Token requerido' });
  }

  return resolveToken(token).then(
    async payload => {
      if (!payload) return res.status(401).json({ ok: false, message: 'Token invalido o expirado' });
      if (!(await ensureActiveAccount(payload, res))) return;
      req.authPayload = payload;
      return runWithRlsContext(req.authPayload, async () => {
        if (!(await canAccessBusiness(req, res))) return;
        next();
      });
    },
    () => res.status(401).json({ ok: false, message: 'Token invalido o expirado' })
  );
}

module.exports = {
  requireAuth,
  requireAdmin,
  requireOwnerAuth,
  requireCustomer,
  requireAdminOrOwner,
  requireBusinessAuth,
  canAccessBusiness,
  canAccessBusinessId,
  getBearerToken,
};
