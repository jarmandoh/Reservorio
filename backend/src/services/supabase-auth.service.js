'use strict';

const { randomUUID } = require('crypto');
const db = require('../db');
const { runWithRlsContext } = require('../db-context');

const rawBaseUrl = String(process.env.SUPABASE_URL || '').trim();
const baseUrl = /^https?:\/\//i.test(rawBaseUrl)
  ? rawBaseUrl.replace(/\/+$/, '')
  : rawBaseUrl
    ? `https://${rawBaseUrl.replace(/\/+$/, '')}`
    : '';
const publishableKey = String(process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();

function isConfigured() {
  return Boolean(baseUrl && publishableKey);
}

/**
 * Valida el access token directamente contra Supabase Auth.
 * La publishable key identifica el proyecto; el JWT del usuario autentica la petición.
 */
async function getSupabaseUser(accessToken) {
  if (!isConfigured() || !accessToken) return null;

  const response = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) return null;
  return response.json();
}

async function findProfileBySupabaseId(userId) {
  const owner = await db.query('SELECT id, is_active FROM owners WHERE supabase_user_id = $1 LIMIT 1', [userId]);
  if (owner.rows[0]) return { role: 'owner', profile: owner.rows[0] };

  const customer = await db.query('SELECT id, is_active FROM customers WHERE supabase_user_id = $1 LIMIT 1', [userId]);
  if (customer.rows[0]) return { role: 'customer', profile: customer.rows[0] };
  return null;
}

async function linkSupabaseUser(table, profileId, userId) {
  const { rows } = await db.query(
    `UPDATE ${table}
        SET supabase_user_id = $1, updated_at = now()
      WHERE id = $2
        AND (supabase_user_id IS NULL OR supabase_user_id = $1)
      RETURNING id, is_active`,
    [userId, profileId]
  );
  return rows[0] || null;
}

/**
 * Resuelve el JWT de Supabase a los IDs internos que consume el backend.
 * Los roles privilegiados solo se aceptan desde app_metadata (gestionada en servidor),
 * nunca desde user_metadata, que el propio usuario puede editar.
 */
async function resolveAuthPayload(accessToken) {
  const user = await getSupabaseUser(accessToken);
  if (!user?.id || !user.email) return null;

  const email = String(user.email).trim().toLowerCase();
  const appRole = String(user.app_metadata?.role || '').toLowerCase();

  if (appRole === 'admin') {
    return { role: 'admin', supabaseUserId: user.id };
  }

  return runWithRlsContext({ role: 'auth' }, async () => {
    const linkedProfile = await findProfileBySupabaseId(user.id);
    if (linkedProfile) {
      if (!linkedProfile.profile.is_active) return null;
      return linkedProfile.role === 'owner'
        ? { role: 'owner', ownerId: linkedProfile.profile.id, supabaseUserId: user.id }
        : { role: 'customer', customerId: linkedProfile.profile.id, supabaseUserId: user.id };
    }

    const owner = await db.query('SELECT id FROM owners WHERE email = $1', [email]);
    if (owner.rows[0]) {
      const profile = await linkSupabaseUser('owners', owner.rows[0].id, user.id);
      if (!profile?.is_active) return null;
      return { role: 'owner', ownerId: profile.id, supabaseUserId: user.id };
    }

    const customerByEmail = await db.query('SELECT id, is_active, supabase_user_id FROM customers WHERE email = $1', [
      email,
    ]);
    if (customerByEmail.rows[0]) {
      const customer = customerByEmail.rows[0];
      if (customer.supabase_user_id && customer.supabase_user_id !== user.id) return null;
      const profile = await linkSupabaseUser('customers', customer.id, user.id);
      if (!profile?.is_active) return null;
      return { role: 'customer', customerId: profile.id, supabaseUserId: user.id };
    }

    // El cliente puede autenticarse por password, Google, OTP o magic-link.
    // Si su identidad de Auth es nueva, se crea su perfil interno de cliente.
    const displayName = String(user.user_metadata?.full_name || user.user_metadata?.name || email.split('@')[0])
      .trim()
      .slice(0, 160);
    const customer = await db.query(
      `INSERT INTO customers (id, name, email, phone, supabase_user_id)
       VALUES ($1, $2, $3, '', $4)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, is_active`,
      [randomUUID(), displayName || 'Cliente', email, user.id]
    );

    if (customer.rows[0]) {
      if (!customer.rows[0].is_active) return null;
      return { role: 'customer', customerId: customer.rows[0].id, supabaseUserId: user.id };
    }

    const racedCustomer = await db.query('SELECT id, is_active, supabase_user_id FROM customers WHERE email = $1', [
      email,
    ]);
    if (!racedCustomer.rows[0] || !racedCustomer.rows[0].is_active) return null;
    if (racedCustomer.rows[0].supabase_user_id && racedCustomer.rows[0].supabase_user_id !== user.id) return null;
    const linkedCustomer = await linkSupabaseUser('customers', racedCustomer.rows[0].id, user.id);
    if (!linkedCustomer?.is_active) return null;
    return { role: 'customer', customerId: linkedCustomer.id, supabaseUserId: user.id };
  });
}

module.exports = { isConfigured, getSupabaseUser, resolveAuthPayload };
