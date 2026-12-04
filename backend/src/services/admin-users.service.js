'use strict';

const db = require('../db');
const logger = require('../logger');
const supabaseAdmin = require('./supabase-admin.service');

const USER_TABLES = {
  owner: 'owners',
  customer: 'customers',
};

function databaseUnavailable() {
  return { ok: false, status: 503, message: 'La base de datos no está configurada.' };
}

function mapUser(row, role) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone ?? '',
    role,
    isActive: row.is_active,
  };
}

async function listAdminUsers() {
  if (!process.env.DATABASE_URL) return databaseUnavailable();

  try {
    const { rows } = await db.query(
      `SELECT id, name, email, phone, is_active, 'owner'::text AS role
         FROM owners
       UNION ALL
       SELECT id, name, email, phone, is_active, 'customer'::text AS role
         FROM customers
       ORDER BY name, role, id`
    );
    return {
      ok: true,
      status: 200,
      data: rows.map(row => mapUser(row, row.role)),
    };
  } catch (error) {
    logger.error('[admin-users] list failed:', error.message);
    return { ok: false, status: 500, message: 'No se pudieron cargar los usuarios.' };
  }
}

async function hasEmailConflict(email, role, id) {
  const { rows } = await db.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM owners
          WHERE lower(email) = $1 AND NOT ($2 = 'owner' AND owners.id = $3)
       )
       OR EXISTS (
         SELECT 1 FROM customers
          WHERE lower(email) = $1 AND NOT ($2 = 'customer' AND customers.id = $3)
       ) AS conflict`,
    [email, role, id]
  );
  return rows[0]?.conflict === true;
}

async function restoreAuthEmail(userId, email, role, id) {
  try {
    await supabaseAdmin.updateUserEmail(userId, email);
    return true;
  } catch (error) {
    logger.error('[admin-users] email rollback failed:', {
      role,
      id,
      status: error.status,
      message: error.message,
    });
    return false;
  }
}

async function updateAdminUser(role, id, payload) {
  const table = USER_TABLES[role];
  if (!table || !String(id || '').trim()) {
    return { ok: false, status: 400, message: 'El tipo o identificador del usuario no es válido.' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, message: 'Los datos del usuario no son válidos.' };
  }
  if (!process.env.DATABASE_URL) return databaseUnavailable();

  const name = String(payload.name ?? '').trim();
  const email = String(payload.email ?? '')
    .trim()
    .toLowerCase();
  const phone = String(payload.phone ?? '').trim();
  if (
    !name ||
    name.length > 160 ||
    !email ||
    email.length > 254 ||
    typeof payload.phone !== 'string' ||
    phone.length > 40
  ) {
    return { ok: false, status: 400, message: 'Los datos del usuario no son válidos.' };
  }

  let existing;
  try {
    const { rows } = await db.query(
      `SELECT id, name, email, phone, is_active, supabase_user_id
         FROM ${table}
        WHERE id = $1`,
      [id]
    );
    existing = rows[0];
  } catch (error) {
    logger.error('[admin-users] profile read failed:', { role, id, message: error.message });
    return { ok: false, status: 500, message: 'No se pudo leer el usuario.' };
  }
  if (!existing) return { ok: false, status: 404, message: 'Usuario no encontrado.' };

  try {
    if (await hasEmailConflict(email, role, id)) {
      return { ok: false, status: 409, message: 'Ese correo ya está asociado a otra cuenta.' };
    }
  } catch (error) {
    logger.error('[admin-users] email conflict check failed:', { role, id, message: error.message });
    return { ok: false, status: 500, message: 'No se pudo validar la disponibilidad del correo.' };
  }

  const emailChanged = email !== String(existing.email).trim().toLowerCase();
  let authUserId = existing.supabase_user_id;
  let authEmailUpdated = false;

  if (emailChanged) {
    try {
      authUserId = authUserId || (await supabaseAdmin.findUserIdByEmail(existing.email));
      if (authUserId && !existing.supabase_user_id) {
        const { rowCount } = await db.query(
          `UPDATE ${table}
              SET supabase_user_id = $1, updated_at = now()
            WHERE id = $2
              AND (supabase_user_id IS NULL OR supabase_user_id = $1)`,
          [authUserId, id]
        );
        if (!rowCount) {
          return { ok: false, status: 409, message: 'El usuario cambió durante la operación. Vuelve a intentarlo.' };
        }
      }

      if (authUserId) {
        await supabaseAdmin.updateUserEmail(authUserId, email);
        authEmailUpdated = true;
      }
    } catch (error) {
      return {
        ok: false,
        status: error.status || 502,
        message: error.message || 'No se pudo sincronizar el correo con Supabase Auth.',
      };
    }
  }

  try {
    const { rows } = await db.query(
      `UPDATE ${table}
          SET name = $1,
              email = $2,
              phone = $3,
              supabase_user_id = COALESCE(supabase_user_id, $4),
              updated_at = now()
        WHERE id = $5
        RETURNING id, name, email, phone, is_active`,
      [name, email, phone, authUserId, id]
    );
    if (!rows.length) {
      if (authEmailUpdated && !(await restoreAuthEmail(authUserId, existing.email, role, id))) {
        return {
          ok: false,
          status: 500,
          message: 'No se pudo guardar el usuario ni restaurar su correo en Supabase Auth. Contacta soporte.',
        };
      }
      return { ok: false, status: 404, message: 'Usuario no encontrado.' };
    }
    return { ok: true, status: 200, data: mapUser(rows[0], role) };
  } catch (error) {
    if (authEmailUpdated && !(await restoreAuthEmail(authUserId, existing.email, role, id))) {
      return {
        ok: false,
        status: 500,
        message: 'No se pudo guardar el usuario ni restaurar su correo en Supabase Auth. Contacta soporte.',
      };
    }
    if (error.code === '23505') {
      return { ok: false, status: 409, message: 'Ese correo ya está asociado a otra cuenta.' };
    }
    logger.error('[admin-users] profile update failed:', { role, id, message: error.message });
    return { ok: false, status: 500, message: 'No se pudo guardar el usuario.' };
  }
}

async function setAdminUserActive(role, id, isActive) {
  const table = USER_TABLES[role];
  if (!table || !String(id || '').trim() || typeof isActive !== 'boolean') {
    return { ok: false, status: 400, message: 'El tipo, identificador o estado del usuario no es válido.' };
  }
  if (!process.env.DATABASE_URL) return databaseUnavailable();

  try {
    const { rows } = await db.query(
      `UPDATE ${table}
          SET is_active = $1, updated_at = now()
        WHERE id = $2
        RETURNING id, name, email, phone, is_active`,
      [isActive, id]
    );
    if (!rows.length) return { ok: false, status: 404, message: 'Usuario no encontrado.' };
    return { ok: true, status: 200, data: mapUser(rows[0], role) };
  } catch (error) {
    logger.error('[admin-users] status update failed:', { role, id, message: error.message });
    return { ok: false, status: 500, message: 'No se pudo cambiar el estado del usuario.' };
  }
}

module.exports = { listAdminUsers, updateAdminUser, setAdminUserActive };
