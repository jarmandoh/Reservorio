'use strict';

const { createClient } = require('@supabase/supabase-js');

const USERS_PER_PAGE = 1000;
const MAX_AUTH_USER_PAGES = 100;
let cachedClient;
let cachedConfig;

function createServiceError(message, status = 502) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getAdminClient() {
  const rawUrl = String(process.env.SUPABASE_URL || '').trim();
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl.replace(/\/+$/, '') : rawUrl ? `https://${rawUrl}` : '';
  const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey) {
    throw createServiceError('Configura SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY para editar correos.', 503);
  }

  if (!cachedClient || cachedConfig !== `${url}:${serviceRoleKey}`) {
    cachedClient = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    cachedConfig = `${url}:${serviceRoleKey}`;
  }
  return cachedClient;
}

async function findUserIdByEmail(email) {
  const client = getAdminClient();
  const normalizedEmail = String(email || '')
    .trim()
    .toLowerCase();
  for (let page = 1; page <= MAX_AUTH_USER_PAGES; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) {
      throw createServiceError('No se pudo consultar la identidad en Supabase Auth.');
    }

    if (!Array.isArray(data?.users)) {
      throw createServiceError('Supabase Auth devolvió una respuesta de usuarios inválida.');
    }
    const users = data.users;
    const match = users.find(
      user =>
        String(user.email || '')
          .trim()
          .toLowerCase() === normalizedEmail
    );
    if (match) return match.id;
    if (users.length < USERS_PER_PAGE) return null;
  }

  throw createServiceError('La búsqueda de la identidad en Supabase Auth superó el límite permitido.');
}

async function updateUserEmail(userId, email) {
  const client = getAdminClient();
  const { error } = await client.auth.admin.updateUserById(userId, { email });
  if (!error) return;

  if (error.code === 'email_exists' || error.code === 'user_already_exists') {
    throw createServiceError('Ese correo ya está registrado en Supabase Auth.', 409);
  }
  throw createServiceError('No se pudo actualizar el correo en Supabase Auth.');
}

module.exports = { findUserIdByEmail, updateUserEmail };
