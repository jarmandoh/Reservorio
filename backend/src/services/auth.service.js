'use strict';

const { randomUUID } = require('crypto');
const bcrypt = require('bcrypt');
const db = require('../db');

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

  return { ok: true, status: 200, data: { session: { role: 'admin' } } };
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

  return {
    ok: true,
    status: 201,
    data: { session: { role: 'owner', ownerId }, owner: { id: ownerId, name: normalizedName, email: normalizedEmail } },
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

  return {
    ok: true,
    status: 200,
    data: {
      session: { role: 'owner', ownerId: owner.id },
      owner: { id: owner.id, name: owner.name, email: owner.email },
    },
  };
}

async function getOwnerProfile(ownerId) {
  const { rows } = await db.query('SELECT id, name, email, created_at FROM owners WHERE id = $1', [ownerId]);
  if (!rows.length) {
    return { ok: false, status: 404, message: 'Dueño no encontrado' };
  }
  return { ok: true, status: 200, data: rows[0] };
}

module.exports = {
  authenticateAdmin,
  registerOwner,
  loginOwner,
  getOwnerProfile,
};
