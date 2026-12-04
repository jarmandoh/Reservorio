'use strict';

const { randomUUID } = require('crypto');
const bcrypt = require('bcrypt');
const { sign, verify } = require('../middleware/jwt');
const db = require('../db');
const { isAccountActive } = require('./account-status.service');
const logger = require('../logger');

const ADMIN_PIN = process.env.ADMIN_PIN || '1234';

// Hash bcrypt del PIN de administración. Se usa ADMIN_PIN_HASH si está definido
// (mezcla de sal aleatoria en el entorno); en caso contrario, se deriva de ADMIN_PIN
// una sola vez en memoria. Esto evita comparar el PIN en texto plano.
let adminHashPromise = null;
function getAdminHash() {
  if (!adminHashPromise) {
    const configured = String(process.env.ADMIN_PIN_HASH || '').trim();
    adminHashPromise = configured ? Promise.resolve(configured) : bcrypt.hash(String(ADMIN_PIN), 10);
  }
  return adminHashPromise;
}

async function authenticateAdmin(pin) {
  const hash = await getAdminHash();
  const matches = await bcrypt.compare(String(pin), hash);
  if (!matches) {
    return { ok: false, status: 401, message: 'PIN incorrecto' };
  }

  const token = sign({ role: 'admin' }, '2h');
  return { ok: true, status: 200, data: { token } };
}

async function registerOwner({ name, email, password }) {
  const normalizedName = String(name).trim();
  const normalizedEmail = String(email).trim().toLowerCase();
  const passwordValue = String(password);

  const { rows: existing } = await db.query('SELECT id FROM owners WHERE email = $1', [normalizedEmail]);
  if (existing.length) {
    return { ok: false, status: 409, message: 'Ya existe un dueño con ese correo' };
  }

  const ownerId = randomUUID();
  const passwordHash = await bcrypt.hash(passwordValue, 10);
  await db.query('INSERT INTO owners (id, name, email, password_hash) VALUES ($1, $2, $3, $4)', [
    ownerId,
    normalizedName,
    normalizedEmail,
    passwordHash,
  ]);

  const token = sign({ role: 'owner', ownerId }, '8h');
  return {
    ok: true,
    status: 201,
    data: { token, owner: { id: ownerId, name: normalizedName, email: normalizedEmail } },
  };
}

async function loginOwner({ email, password }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const passwordValue = String(password);

  const { rows } = await db.query('SELECT * FROM owners WHERE email = $1', [normalizedEmail]);
  if (!rows.length) {
    return { ok: false, status: 401, message: 'Credenciales inválidas' };
  }

  const owner = rows[0];
  const valid = await bcrypt.compare(passwordValue, owner.password_hash);
  if (!valid || owner.is_active === false) {
    return { ok: false, status: 401, message: 'Credenciales inválidas' };
  }

  const token = sign({ role: 'owner', ownerId: owner.id }, '8h');
  return {
    ok: true,
    status: 200,
    data: { token, owner: { id: owner.id, name: owner.name, email: owner.email } },
  };
}

async function getOwnerProfile(ownerId) {
  const { rows } = await db.query('SELECT id, name, email, created_at FROM owners WHERE id = $1', [ownerId]);
  if (!rows.length) {
    return { ok: false, status: 404, message: 'Dueño no encontrado' };
  }
  return { ok: true, status: 200, data: rows[0] };
}

/**
 * Reemite un token de acceso sin pedir credenciales de nuevo.
 *
 * Estrategia de "deslizamiento": se admite un token ya expirado siempre que haya
 * expirado dentro de la ventana REFRESH_GRACE (en horas, defecto 6). Se valida la
 * firma (HS256) y se re-firma el mismo rol/identidad con expiración completa.
 * Esto evita cortar sesiones activas sin introducir almacenamiento de refresh tokens.
 */
async function refreshAccessToken(tokenValue) {
  let payload;
  try {
    payload = verify(String(tokenValue).trim(), { ignoreExpiration: true });
  } catch {
    return { ok: false, status: 401, message: 'Token inválido' };
  }

  const allowedRoles = ['admin', 'owner', 'business-admin', 'customer'];
  if (!allowedRoles.includes(payload.role)) {
    return { ok: false, status: 401, message: 'Token inválido' };
  }

  const graceMs = (Number(process.env.REFRESH_GRACE) || 6) * 60 * 60 * 1000;
  const expMs = Number(payload.exp ?? 0) * 1000;
  if (!expMs || Date.now() > expMs + graceMs) {
    return { ok: false, status: 401, message: 'Sesión expirada; vuelve a iniciar sesión' };
  }

  if (payload.role === 'owner' || payload.role === 'customer') {
    const accountId = payload.role === 'owner' ? payload.ownerId : payload.customerId;
    try {
      if (!(await isAccountActive(payload.role, accountId))) {
        return { ok: false, status: 401, message: 'La cuenta está bloqueada; vuelve a iniciar sesión.' };
      }
    } catch (error) {
      logger.error('[auth] refresh account status check failed:', error.message);
      return { ok: false, status: 503, message: 'No se pudo verificar el estado de la cuenta.' };
    }
  }

  const freshPayload = { role: payload.role };
  if (payload.role === 'owner') freshPayload.ownerId = payload.ownerId;
  if (payload.role === 'business-admin') freshPayload.businessId = payload.businessId;
  if (payload.role === 'customer') freshPayload.customerId = payload.customerId;

  const expiresIn = payload.role === 'admin' ? '2h' : '8h';
  const token = sign(freshPayload, expiresIn);

  return { ok: true, status: 200, data: { token } };
}

module.exports = {
  authenticateAdmin,
  registerOwner,
  loginOwner,
  getOwnerProfile,
  refreshAccessToken,
};
