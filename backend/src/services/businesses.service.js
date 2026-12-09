'use strict';

const bcrypt = require('bcryptjs');
const { clean } = require('../middleware/sanitize');
const { syncInBackground } = require('./syncService');
const { createNotification } = require('./notifications.service');
const businessRepository = require('../repositories/business.repository');
const db = require('../db');
const cache = require('../cache');
const { parsePagination } = require('../utils/pagination');
const { getRlsContext, runWithRlsContext } = require('../db-context');

const CACHE_TTL_SECONDS = parseInt(process.env.CACHE_TTL_SECONDS || '60', 10);
const CACHE_ENABLED = process.env.NODE_ENV !== 'test' && String(process.env.CACHE_DISABLED || '').toLowerCase() !== '1';

function stableStringify(obj) {
  if (!obj || typeof obj !== 'object') return String(obj ?? '');
  const keys = Object.keys(obj).sort();
  const sorted = {};
  for (const k of keys) sorted[k] = obj[k];
  return JSON.stringify(sorted);
}

function businessListCacheKey(filters) {
  const raw = stableStringify(filters || {});
  // Evita keys gigantes: hash simple si es muy largo
  if (raw.length > 200) {
    const { createHash } = require('crypto');
    return `biz:list:${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
  }
  return `biz:list:${raw}`;
}

async function invalidateBusinessCache(businessId) {
  // Invalida listados y detalle. No bloquea la respuesta si falla.
  try {
    await cache.delByPrefix('biz:list:');
    await cache.delByPrefix('biz:listAll');
    await cache.delByPrefix('biz:owner:');
    if (businessId) {
      await cache.del(`biz:detail:${businessId}`);
      await cache.del(`ratings:avg:${businessId}`);
      await cache.delByPrefix(`ratings:list:${businessId}`);
    }
  } catch {}
}

async function attachLiveRatings(rows) {
  if (!rows || !rows.length) return rows;
  const ids = rows.map(r => String(r.id));
  try {
    const { rows: agg } = await db.query(
      `SELECT business_id,
              ROUND(AVG(rating)::numeric, 1) AS avg_rating,
              COUNT(*) AS review_count
         FROM ratings
        WHERE business_id = ANY($1::text[])
        GROUP BY business_id`,
      [ids]
    );
    const byId = new Map(agg.map(a => [String(a.business_id), a]));
    return rows.map(row => {
      const live = byId.get(String(row.id));
      if (live && Number(live.review_count) > 0) {
        return { ...row, rating: Number(live.avg_rating), reviews: Number(live.review_count) };
      }
      return row;
    });
  } catch (_error) {
    return rows;
  }
}

function safenegocio(b) {
  return {
    id: b.id,
    name: b.name,
    category: b.category,
    categoryId: b.category_id == null ? null : Number(b.category_id),
    professionCategoryId: b.profession_category_id == null ? null : Number(b.profession_category_id),
    businessType: b.business_type ?? 'appointment',
    profession: b.profession ?? '',
    description: b.description,
    location: b.location,
    rating: Number(b.rating),
    reviews: b.reviews,
    tags: b.tags
      ? b.tags
          .split(',')
          .map(t => t.trim())
          .filter(Boolean)
      : [],
    gradient: b.gradient,
    icon: b.icon,
    schedule: b.schedule,
    logo: b.logo,
    storeCoverImage: b.store_cover_image ?? '',
    phone: b.phone,
    whatsapp: b.whatsapp ?? '',
    reservationsEnabled: !!b.reservations_enabled,
    reservationPaymentRequired: !!b.reservation_payment_required,
    phoneContactEnabled: !!b.phone_contact_enabled,
    whatsappContactEnabled: !!b.whatsapp_contact_enabled,
    active: b.active,
    verified: !!b.verified,
    cancellationPolicy: b.cancellation_policy ?? '',
    updatedAt: b.updated_at ?? undefined,
    available: 0,
    total: 0,
    routePath: `/booking/${b.id}`,
  };
}

async function resolveCategorySelection(categoryId, professionCategoryId = null) {
  if (categoryId == null || categoryId === '') {
    return professionCategoryId == null || professionCategoryId === ''
      ? { ok: true, data: null }
      : { ok: false, message: 'Selecciona una categoría general para el oficio' };
  }

  const { rows } = await businessRepository.findCategorySelection(categoryId, professionCategoryId || null);
  const selection = rows[0];
  if (!selection || (professionCategoryId && !selection.profession_category_id)) {
    return { ok: false, message: 'La categoría u oficio seleccionado no es válido' };
  }
  return { ok: true, data: selection };
}

async function listBusinesses(filters = {}) {
  const pagination = parsePagination(filters);
  const key = businessListCacheKey(filters);
  // No cachear cuando hay paginación activa para no duplicar lógica de invalidación por página;
  // el pre-caché P0 ya evitaba thundering en listas grandes, la paginación reduce el costo.
  if (CACHE_ENABLED && !pagination.paginated) {
    const cached = await cache.get(key);
    if (cached) {
      const { rows: visibleRows } = await db.query('SELECT id FROM businesses WHERE id = ANY($1::text[])', [
        cached.map(business => String(business.id)),
      ]);
      const visibleIds = new Set(visibleRows.map(row => String(row.id)));
      return { ok: true, status: 200, data: cached.filter(business => visibleIds.has(String(business.id))) };
    }
  }
  const { rows } = await businessRepository.listBusinesses(filters, pagination.paginated ? pagination : null);
  const live = await attachLiveRatings(rows);
  const data = live.map(safenegocio);
  if (CACHE_ENABLED && !pagination.paginated) await cache.set(key, data, CACHE_TTL_SECONDS);
  if (pagination.paginated) {
    const total = await businessRepository.countBusinesses(filters);
    return { ok: true, status: 200, data, meta: { total, page: pagination.page, pageSize: pagination.pageSize } };
  }
  return { ok: true, status: 200, data };
}

async function isPubliclyPublished(businessId) {
  const { rows } = await db.query(
    `SELECT id FROM businesses
      WHERE id = $1 AND active
        AND (legacy_public_access OR EXISTS (
          SELECT 1 FROM business_subscriptions s
           WHERE s.business_id = businesses.id
             AND s.status = 'active'
             AND s.current_period_end > now()
        ))`,
    [businessId]
  );
  return rows.length > 0;
}

async function isReservationsEnabled(businessId) {
  const { rows } = await db.query(
    `SELECT b.reservations_enabled
       FROM businesses b
      WHERE b.id = $1 AND b.active
        AND (b.legacy_public_access OR EXISTS (
          SELECT 1 FROM business_subscriptions s
           WHERE s.business_id = b.id
             AND s.status = 'active'
             AND s.current_period_end > now()
        ))`,
    [businessId]
  );
  return rows[0]?.reservations_enabled === true;
}

async function listAllBusinesses() {
  const key = 'biz:listAll:all';
  if (CACHE_ENABLED) {
    const cached = await cache.get(key);
    if (cached) return { ok: true, status: 200, data: cached };
  }
  const { rows } = await businessRepository.listAllBusinesses();
  const live = await attachLiveRatings(rows);
  const data = live.map(safenegocio);
  if (CACHE_ENABLED) await cache.set(key, data, CACHE_TTL_SECONDS);
  return { ok: true, status: 200, data };
}

async function listOwnerBusinesses(ownerId) {
  const key = `biz:owner:${String(ownerId)}`;
  if (CACHE_ENABLED) {
    const cached = await cache.get(key);
    if (cached) return { ok: true, status: 200, data: cached };
  }
  const { rows } = await businessRepository.listOwnerBusinesses(ownerId);
  const live = await attachLiveRatings(rows);
  const data = live.map(safenegocio);
  if (CACHE_ENABLED) await cache.set(key, data, CACHE_TTL_SECONDS);
  return { ok: true, status: 200, data };
}

async function authenticateBusiness(businessId, pin) {
  const { rows } = await businessRepository.findBusinessById(businessId);
  if (!rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }

  const negocio = rows[0];
  if (!negocio.pin_hash) {
    return { ok: false, status: 503, message: 'PIN no configurado para este negocio' };
  }

  const valid = await bcrypt.compare(String(pin), negocio.pin_hash);
  if (!valid) {
    return { ok: false, status: 401, message: 'PIN incorrecto' };
  }

  return {
    ok: true,
    status: 200,
    data: {
      session: { businessId: negocio.id, role: 'business-admin' },
      business: safenegocio(negocio),
    },
  };
}

async function createBusiness(payload, ownerId = null) {
  const {
    name,
    category,
    categoryId,
    professionCategoryId,
    businessType,
    profession,
    description,
    location,
    rating,
    reviews,
    tags,
    gradient,
    icon,
    schedule,
    logo,
    phone,
    facebook,
    instagram,
    tiktok,
    whatsapp,
    linkedin,
    pin,
  } = payload ?? {};

  const normalizedBusinessType = businessType ?? 'appointment';
  const normalizedProfession = clean(profession ?? '', 100);
  const taxonomy = await resolveCategorySelection(categoryId, professionCategoryId);
  if (!taxonomy.ok) return { ok: false, status: 400, message: taxonomy.message };
  const normalizedCategory = taxonomy.data?.category_name ?? category;
  const canonicalProfession = taxonomy.data?.profession_name ?? normalizedProfession;
  if (normalizedBusinessType === 'onsite_service' && !canonicalProfession) {
    return { ok: false, status: 400, message: 'La profesión es obligatoria para servicios presenciales' };
  }

  const id =
    clean(name)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 16) +
    '_' +
    Date.now().toString(36);
  const pinHash = await bcrypt.hash(String(pin), 10);
  const tagsStr = Array.isArray(tags) ? tags.join(',') : clean(tags ?? '');

  const rows = await runWithRlsContext({ ...getRlsContext(), creatingBusinessId: id }, async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows: settings } = await client.query(
        `SELECT free_registration_enabled, free_registration_starts_at, free_registration_ends_at
           FROM business_registration_settings
          WHERE id = 1`
      );
      const freeRegistration = settings[0];
      const freePublication =
        ownerId &&
        freeRegistration?.free_registration_enabled &&
        new Date(freeRegistration.free_registration_starts_at).getTime() <= Date.now() &&
        new Date(freeRegistration.free_registration_ends_at).getTime() > Date.now();

      await businessRepository.createBusiness(
        {
          id,
          name,
          category: normalizedCategory,
          categoryId: taxonomy.data?.category_id ?? null,
          professionCategoryId: taxonomy.data?.profession_category_id ?? null,
          businessType: normalizedBusinessType,
          profession: canonicalProfession || null,
          description,
          location,
          rating,
          reviews,
          tagsStr,
          gradient,
          icon,
          schedule,
          logo,
          phone,
          facebook,
          instagram,
          tiktok,
          whatsapp,
          linkedin,
          pinHash,
        },
        ownerId,
        client
      );

      if (freePublication) {
        await client.query(
          `INSERT INTO business_subscriptions
            (business_id, plan_id, commitment_months, monthly_amount, discount_percent, status,
             access_source, current_period_start, current_period_end, commitment_ends_at)
           VALUES ($1, 'monthly', 1, 0, 0, 'active', 'free_registration',
                   now(), now() + interval '1 month', now() + interval '1 month')`,
          [id]
        );
      }

      const { rows: created } = await client.query('SELECT * FROM businesses WHERE id = $1', [id]);
      await client.query('COMMIT');
      return created;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  await invalidateBusinessCache(id);
  return { ok: true, status: 201, data: safenegocio(rows[0]) };
}

async function getBusinessById(businessId) {
  const key = `biz:detail:${businessId}`;
  if (CACHE_ENABLED) {
    const cached = await cache.get(key);
    if (cached) return { ok: true, status: 200, data: cached };
  }
  const { rows } = await businessRepository.findBusinessById(businessId);
  if (!rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }
  const live = await attachLiveRatings(rows);
  const data = safenegocio(live[0]);
  if (CACHE_ENABLED) await cache.set(key, data, CACHE_TTL_SECONDS);
  return { ok: true, status: 200, data };
}

async function updateBusiness(businessId, payload) {
  const sets = [];
  const vals = [];
  let idx = 1;
  let taxonomy = null;
  if (payload?.categoryId !== undefined || payload?.professionCategoryId !== undefined) {
    const selection = await resolveCategorySelection(payload.categoryId, payload.professionCategoryId);
    if (!selection.ok) return { ok: false, status: 400, message: selection.message };
    taxonomy = selection.data;
  }

  const strFields = [
    'name',
    'category',
    'description',
    'location',
    'gradient',
    'icon',
    'schedule',
    'logo',
    'storeCoverImage',
    'phone',
    'facebook',
    'instagram',
    'tiktok',
    'whatsapp',
    'linkedin',
  ];
  for (const key of strFields) {
    if (key === 'category' && taxonomy) continue;
    if (payload?.[key] !== undefined) {
      const column = key === 'storeCoverImage' ? 'store_cover_image' : key;
      sets.push(`${column} = $${idx++}`);
      vals.push(clean(payload[key]));
    }
  }

  if (taxonomy) {
    sets.push(`category = $${idx++}`);
    vals.push(taxonomy.category_name);
    sets.push(`category_id = $${idx++}`);
    vals.push(taxonomy.category_id);
    sets.push(`profession_category_id = $${idx++}`);
    vals.push(taxonomy.profession_category_id ?? null);
    if (taxonomy.profession_name && payload.profession === undefined) {
      sets.push(`profession = $${idx++}`);
      vals.push(taxonomy.profession_name);
    }
  }

  if (payload?.businessType !== undefined) {
    sets.push(`business_type = $${idx++}`);
    vals.push(payload.businessType);
  }

  if (payload?.profession !== undefined) {
    sets.push(`profession = $${idx++}`);
    vals.push(clean(payload.profession, 100) || null);
  }

  if (payload?.cancellationPolicy !== undefined) {
    sets.push(`cancellation_policy = $${idx++}`);
    vals.push(clean(payload.cancellationPolicy));
  }

  for (const [field, column] of [
    ['phoneContactEnabled', 'phone_contact_enabled'],
    ['whatsappContactEnabled', 'whatsapp_contact_enabled'],
  ]) {
    if (payload?.[field] !== undefined) {
      sets.push(`${column} = $${idx++}`);
      vals.push(payload[field] === true);
    }
  }

  if (payload?.rating !== undefined) {
    sets.push(`rating = $${idx++}`);
    vals.push(Number(payload.rating));
  }

  if (payload?.reviews !== undefined) {
    sets.push(`reviews = $${idx++}`);
    vals.push(Number(payload.reviews));
  }

  if (payload?.tags !== undefined) {
    const t = Array.isArray(payload.tags) ? payload.tags.join(',') : clean(payload.tags);
    sets.push(`tags = $${idx++}`);
    vals.push(t);
  }

  if (payload?.pin !== undefined) {
    sets.push(`pin_hash = $${idx++}`);
    vals.push(await bcrypt.hash(String(payload.pin), 10));
  }

  if (!sets.length) {
    return { ok: false, status: 400, message: 'Sin campos para actualizar' };
  }

  const result = await businessRepository.updateBusiness(businessId, sets, vals);
  if (!result.rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }

  await invalidateBusinessCache(businessId);
  return { ok: true, status: 200, data: safenegocio(result.rows[0]) };
}

async function updateReservationSettings(businessId, payload = {}) {
  if (typeof payload.reservationsEnabled !== 'boolean' || typeof payload.paymentRequired !== 'boolean') {
    return { ok: false, status: 400, message: 'reservationsEnabled y paymentRequired deben ser booleanos' };
  }

  const reservationsEnabled = payload.reservationsEnabled;
  const paymentRequired = payload.paymentRequired;
  if (reservationsEnabled) {
    const { rows } = await db.query(
      `SELECT b.schedule,
              COUNT(DISTINCT service.id)::int AS active_service_count,
              COUNT(DISTINCT reservation.id)::int AS available_slot_count,
              COUNT(DISTINCT service.id) FILTER (WHERE service.precio > 0)::int AS priced_service_count
         FROM businesses b
         LEFT JOIN services service
           ON service.business_id = b.id AND service.active
         LEFT JOIN reservations reservation
           ON reservation.business_id = b.id AND reservation.disponibilidad = 'Disponible'
        WHERE b.id = $1
        GROUP BY b.id`,
      [businessId]
    );
    const setup = rows[0];
    if (!setup) return { ok: false, status: 404, message: 'Negocio no encontrado' };
    if (!String(setup.schedule ?? '').trim()) {
      return { ok: false, status: 409, message: 'Configura el horario del negocio antes de activar las reservas.' };
    }
    if (Number(setup.active_service_count) < 1) {
      return { ok: false, status: 409, message: 'Agrega al menos un servicio antes de activar las reservas.' };
    }
    if (Number(setup.available_slot_count) < 1) {
      return {
        ok: false,
        status: 409,
        message: 'Configura y sincroniza al menos un horario disponible antes de activar las reservas.',
      };
    }
    if (paymentRequired && Number(setup.priced_service_count) !== Number(setup.active_service_count)) {
      return {
        ok: false,
        status: 409,
        message: 'Todos los servicios activos deben tener un precio mayor que cero para exigir el pago.',
      };
    }
  }

  const { rows } = await db.query(
    `UPDATE businesses
        SET reservations_enabled = $1,
            reservation_payment_required = $2
      WHERE id = $3
      RETURNING *`,
    [reservationsEnabled, paymentRequired, businessId]
  );
  if (!rows.length) return { ok: false, status: 404, message: 'Negocio no encontrado' };
  await invalidateBusinessCache(businessId);
  return { ok: true, status: 200, data: safenegocio(rows[0]) };
}

async function toggleBusiness(businessId) {
  const result = await businessRepository.toggleBusiness(businessId);
  if (!result.rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }
  await invalidateBusinessCache(businessId);
  return { ok: true, status: 200, data: safenegocio(result.rows[0]) };
}

async function setBusinessVerified(businessId, verified) {
  const result = await businessRepository.setBusinessVerified(businessId, !!verified);
  if (!result.rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }
  await invalidateBusinessCache(businessId);
  return { ok: true, status: 200, data: safenegocio(result.rows[0]) };
}

async function deleteBusiness(businessId) {
  const result = await businessRepository.deleteBusiness(businessId);
  if (!result.rows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }
  await invalidateBusinessCache(businessId);
  return { ok: true, status: 200, data: safenegocio(result.rows[0]) };
}

async function listReservations(businessId, query = {}) {
  const pagination = parsePagination(query);
  const { rows } = await businessRepository.listReservations(businessId, pagination.paginated ? pagination : null);
  if (pagination.paginated) {
    const total = await businessRepository.countReservations(businessId);
    return { ok: true, status: 200, data: rows, meta: { total, page: pagination.page, pageSize: pagination.pageSize } };
  }
  return { ok: true, status: 200, data: rows };
}

async function listAvailability(businessId) {
  const { rows } = await businessRepository.listReservations(businessId);
  return {
    ok: true,
    status: 200,
    data: rows.map(r => ({ id: r.id, franja: r.franja, disponibilidad: r.disponibilidad })),
  };
}

async function createReservation(businessId, payload) {
  const { franja, cliente, telefono, servicio, notas } = payload ?? {};
  const { rows: negocioRows } = await businessRepository.findBusinessById(businessId);
  if (!negocioRows.length) {
    return { ok: false, status: 404, message: 'Negocio no encontrado' };
  }

  let rows;
  try {
    const result = await businessRepository.createReservation(businessId, franja, cliente, telefono, servicio, notas);
    rows = result.rows;
  } catch (error) {
    if (String(error.code) === '23505') {
      return { ok: false, status: 409, message: 'Franja no disponible' };
    }
    throw error;
  }

  if (!rows.length) {
    return { ok: false, status: 409, message: 'Franja no disponible' };
  }

  syncInBackground(businessId, 'reservations');

  await createNotification({
    businessId,
    type: 'booking_created',
    channel: 'in_app',
    title: 'Nueva reserva',
    message: `${cliente || 'Un cliente'} pidió la franja de las ${franja}.`,
    status: 'queued',
  });

  return { ok: true, status: 201, data: rows[0] };
}

async function updateReservation(businessId, reservationId, payload) {
  const result = await businessRepository.updateReservation(
    businessId,
    reservationId,
    payload.disponibilidad,
    payload?.notas ?? ''
  );
  if (!result.rows.length) {
    return { ok: false, status: 404, message: 'Reserva no encontrada' };
  }
  syncInBackground(businessId, 'reservations');

  const estado = String(payload.disponibilidad ?? '')
    .trim()
    .toLowerCase();
  if (estado === 'confirmado' || estado === 'cancelado') {
    await createNotification({
      businessId,
      type: estado === 'confirmado' ? 'booking_confirmed' : 'booking_cancelled',
      channel: 'in_app',
      title: estado === 'confirmado' ? 'Reserva confirmada' : 'Reserva cancelada',
      message:
        estado === 'confirmado'
          ? `La reserva de las ${result.rows[0].franja} fue confirmada.`
          : `La reserva de las ${result.rows[0].franja} fue cancelada.`,
      status: 'queued',
    });
  }

  return { ok: true, status: 200, data: result.rows[0] };
}

async function listServices(businessId) {
  const { rows } = await businessRepository.listServices(businessId);
  return {
    ok: true,
    status: 200,
    data: rows.map(row => ({
      nombre: row.nombre,
      precio: row.precio == null ? null : Number(row.precio),
      variaciones: row.variaciones || '',
    })),
  };
}

async function addService(businessId, nombre, precio, variaciones) {
  const cleanedName = clean(nombre);
  await businessRepository.addService(businessId, cleanedName, precio, variaciones);
  syncInBackground(businessId, 'services');
  return {
    ok: true,
    status: 201,
    data: { nombre: cleanedName, precio: precio ?? null, variaciones: variaciones ?? '' },
  };
}

async function removeService(businessId, nombre) {
  const cleanedName = clean(decodeURIComponent(nombre ?? ''));
  const result = await businessRepository.removeService(businessId, cleanedName);
  if (!result.rowCount) {
    return { ok: false, status: 404, message: 'Servicio no encontrado' };
  }
  syncInBackground(businessId, 'services');
  return { ok: true, status: 200 };
}

module.exports = {
  safenegocio,
  invalidateBusinessCache,
  isPubliclyPublished,
  isReservationsEnabled,
  updateReservationSettings,
  listBusinesses,
  listAllBusinesses,
  listOwnerBusinesses,
  authenticateBusiness,
  createBusiness,
  getBusinessById,
  updateBusiness,
  toggleBusiness,
  setBusinessVerified,
  deleteBusiness,
  listReservations,
  listAvailability,
  createReservation,
  updateReservation,
  listServices,
  addService,
  removeService,
};
