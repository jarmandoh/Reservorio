'use strict';

const db = require('../db');
const { DEFAULT_CURRENCY } = require('../config/currency');
const businessesService = require('./businesses.service');

const PLAN_DEFAULTS = {
  monthly: { name: 'Mensual', months: 1, discount: 0 },
  semester: { name: 'Semestral', months: 6, discount: 10 },
  annual: { name: 'Anual', months: 12, discount: 20 },
};

function mapPlan(row) {
  const baseMonthlyPrice = row.base_monthly_price == null ? null : Number(row.base_monthly_price);
  const discountPercent = Number(row.discount_percent);
  const monthlyPrice =
    baseMonthlyPrice == null ? null : Math.round(baseMonthlyPrice * (1 - discountPercent / 100) * 100) / 100;

  return {
    id: row.id,
    name: row.name,
    commitmentMonths: Number(row.commitment_months),
    baseMonthlyPrice,
    monthlyPrice,
    discountPercent,
    benefits: row.benefits ?? [],
    currency: row.currency,
    enabled: row.enabled,
    available: row.enabled && monthlyPrice != null && monthlyPrice > 0,
  };
}

function mapSubscription(row) {
  if (!row) return null;
  const end = row.current_period_end ? new Date(row.current_period_end) : null;
  const expired = row.status === 'active' && (!end || end.getTime() <= Date.now());
  const remainingMs = end ? Math.max(0, end.getTime() - Date.now()) : 0;
  return {
    id: row.id,
    businessId: row.business_id,
    planId: row.plan_id,
    planName: row.plan_name,
    commitmentMonths: Number(row.commitment_months),
    monthlyAmount: Number(row.monthly_amount),
    discountPercent: Number(row.discount_percent),
    status: expired ? 'expired' : row.status,
    accessSource: row.access_source,
    currentPeriodStart: row.current_period_start,
    currentPeriodEnd: row.current_period_end,
    commitmentEndsAt: row.commitment_ends_at,
    daysRemaining: Math.ceil(remainingMs / (24 * 60 * 60 * 1000)),
    latestPayment: row.payment_id
      ? {
          id: row.payment_id,
          amount: Number(row.payment_amount),
          transferReference: row.transfer_reference,
          status: row.payment_status,
          adminNote: row.admin_note,
          createdAt: row.payment_created_at,
        }
      : null,
  };
}

const subscriptionSelect = `
  SELECT s.*, p.name AS plan_name,
         pay.id AS payment_id, pay.amount AS payment_amount,
         pay.transfer_reference, pay.status AS payment_status,
         pay.admin_note, pay.created_at AS payment_created_at
    FROM business_subscriptions s
    JOIN subscription_plans p ON p.id = s.plan_id
    LEFT JOIN LATERAL (
      SELECT id, amount, transfer_reference, status, admin_note, created_at
        FROM business_subscription_payments
       WHERE subscription_id = s.id
       ORDER BY created_at DESC
       LIMIT 1
    ) pay ON true`;

async function listPlans() {
  const { rows } = await db.query(`SELECT * FROM subscription_plans ORDER BY commitment_months`);
  return rows.map(mapPlan);
}

async function getOwnerSubscription(businessId) {
  const { rows } = await db.query(
    `${subscriptionSelect}
      WHERE s.business_id = $1
      ORDER BY s.created_at DESC
      LIMIT 1`,
    [businessId]
  );
  return mapSubscription(rows[0]);
}

function getTransferInformation() {
  const bank = String(process.env.TRANSFER_BANK ?? '').trim();
  const beneficiary = String(process.env.TRANSFER_BENEFICIARY ?? '').trim();
  const account = String(process.env.TRANSFER_IBAN ?? '').trim();
  return {
    configured: Boolean(bank && beneficiary && account),
    bank,
    beneficiary,
    account,
    currency: DEFAULT_CURRENCY,
  };
}

async function getFreeRegistrationSettings() {
  const { rows } = await db.query(
    `SELECT free_registration_enabled AS enabled,
            free_registration_starts_at AS "startsAt",
            free_registration_ends_at AS "endsAt",
            updated_at AS "updatedAt"
       FROM business_registration_settings
      WHERE id = 1`
  );
  const row = rows[0];
  if (!row) throw new Error('No existe la configuración de registro gratuito');
  return {
    ...row,
    currentlyFree:
      row.enabled && new Date(row.startsAt).getTime() <= Date.now() && new Date(row.endsAt).getTime() > Date.now(),
  };
}

async function updateFreeRegistrationSettings({ enabled, startsAt, endsAt }) {
  if (typeof enabled !== 'boolean') {
    return { ok: false, status: 400, message: 'El estado del periodo gratuito no es válido.' };
  }
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    return { ok: false, status: 400, message: 'El rango de fechas del periodo gratuito no es válido.' };
  }

  const { rows } = await db.query(
    `UPDATE business_registration_settings
        SET free_registration_enabled = $1,
            free_registration_starts_at = $2,
            free_registration_ends_at = $3,
            updated_by = 'admin',
            updated_at = now()
      WHERE id = 1
      RETURNING free_registration_enabled AS enabled,
                free_registration_starts_at AS "startsAt",
                free_registration_ends_at AS "endsAt",
                updated_at AS "updatedAt"`,
    [enabled, start.toISOString(), end.toISOString()]
  );
  if (!rows.length) throw new Error('No existe la configuración de registro gratuito');
  return { ok: true, status: 200, data: rows[0] };
}

async function updatePlan(planId, payload) {
  const defaults = PLAN_DEFAULTS[planId];
  if (!defaults) return { ok: false, status: 404, message: 'Plan no encontrado.' };
  if (typeof payload.enabled !== 'boolean') {
    return { ok: false, status: 400, message: 'El estado del plan no es válido.' };
  }
  const price = payload.baseMonthlyPrice == null ? null : Number(payload.baseMonthlyPrice);
  const benefits =
    Array.isArray(payload.benefits) && payload.benefits.every(value => typeof value === 'string')
      ? payload.benefits
          .map(value => value.trim())
          .filter(Boolean)
          .slice(0, 8)
      : null;
  if (price != null && (!Number.isFinite(price) || price <= 0 || price > 1000000000)) {
    return { ok: false, status: 400, message: 'El precio mensual debe ser mayor que cero.' };
  }
  if (benefits == null || benefits.some(value => value.length > 200)) {
    return { ok: false, status: 400, message: 'Los beneficios del plan no son válidos.' };
  }
  if (payload.enabled && price == null) {
    return { ok: false, status: 400, message: 'Configura un precio antes de habilitar este plan.' };
  }

  const { rows } = await db.query(
    `UPDATE subscription_plans
        SET base_monthly_price = $1, benefits = $2, enabled = $3, updated_at = now()
      WHERE id = $4 AND commitment_months = $5 AND discount_percent = $6
      RETURNING *`,
    [price, benefits, payload.enabled, planId, defaults.months, defaults.discount]
  );
  if (!rows.length) throw new Error(`Falta el plan inicial ${planId} en la base de datos`);
  return { ok: true, status: 200, data: mapPlan(rows[0]) };
}

async function requestMonthlyPayment({ businessId, planId, transferReference, idempotencyKey }) {
  const planDefinition = PLAN_DEFAULTS[planId];
  const reference = String(transferReference ?? '').trim();
  const key = String(idempotencyKey ?? '').trim();
  if (!planDefinition || reference.length < 3 || reference.length > 120 || key.length < 8 || key.length > 128) {
    return { ok: false, status: 400, message: 'Plan, referencia de transferencia o clave de operación inválidos.' };
  }
  if (!getTransferInformation().configured) {
    return { ok: false, status: 503, message: 'El administrador aún no configuró los datos de transferencia.' };
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: businessRows } = await client.query('SELECT id FROM businesses WHERE id = $1 FOR UPDATE', [
      businessId,
    ]);
    if (!businessRows.length) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, message: 'Negocio no encontrado.' };
    }

    const { rows: planRows } = await client.query(
      `SELECT * FROM subscription_plans
        WHERE id = $1 AND enabled = true AND base_monthly_price > 0
        FOR SHARE`,
      [planId]
    );
    if (!planRows.length) {
      await client.query('ROLLBACK');
      return { ok: false, status: 409, message: 'Este plan no está disponible para compra.' };
    }

    const plan = mapPlan(planRows[0]);
    const { rows: openRows } = await client.query(
      `SELECT * FROM business_subscriptions
        WHERE business_id = $1 AND status IN ('pending', 'active')
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [businessId]
    );
    let subscription = openRows[0] ?? null;

    if (subscription?.status === 'active' && new Date(subscription.current_period_end).getTime() <= Date.now()) {
      await client.query(`UPDATE business_subscriptions SET status = 'expired', updated_at = now() WHERE id = $1`, [
        subscription.id,
      ]);
      subscription = null;
    }

    if (subscription?.status === 'active' && subscription.plan_id !== planId) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 409,
        message: 'El compromiso actual sigue vigente. Renueva con el mismo plan hasta su vencimiento.',
      };
    }
    if (subscription?.status === 'pending') {
      const { rows: replayRows } = await client.query(
        `SELECT id, amount, currency, transfer_reference, status
           FROM business_subscription_payments
          WHERE subscription_id = $1 AND idempotency_key = $2`,
        [subscription.id, key]
      );
      if (replayRows.length) {
        await client.query('COMMIT');
        return { ok: true, status: 200, data: replayRows[0], replayed: true };
      }
      await client.query('ROLLBACK');
      return { ok: false, status: 409, message: 'Ya existe una solicitud de suscripción pendiente.' };
    }

    const amount = subscription?.access_source === 'paid' ? Number(subscription.monthly_amount) : plan.monthlyPrice;
    if (subscription) {
      const { rows: pendingRows } = await client.query(
        `SELECT id FROM business_subscription_payments
          WHERE subscription_id = $1 AND status = 'pending'
          LIMIT 1`,
        [subscription.id]
      );
      if (pendingRows.length) {
        const { rows: replayRows } = await client.query(
          `SELECT id, amount, currency, transfer_reference, status
             FROM business_subscription_payments
            WHERE subscription_id = $1 AND idempotency_key = $2`,
          [subscription.id, key]
        );
        if (replayRows.length) {
          await client.query('COMMIT');
          return { ok: true, status: 200, data: replayRows[0], replayed: true };
        }
        await client.query('ROLLBACK');
        return { ok: false, status: 409, message: 'Ya hay un pago mensual pendiente de revisión.' };
      }
    } else {
      const { rows } = await client.query(
        `INSERT INTO business_subscriptions
          (business_id, plan_id, commitment_months, monthly_amount, discount_percent, status, access_source)
         VALUES ($1, $2, $3, $4, $5, 'pending', 'paid')
         RETURNING *`,
        [businessId, planId, plan.commitmentMonths, amount, plan.discountPercent]
      );
      subscription = rows[0];
    }

    const { rows: duplicateRows } = await client.query(
      `SELECT id, amount, currency, transfer_reference, status
         FROM business_subscription_payments
        WHERE subscription_id = $1 AND idempotency_key = $2`,
      [subscription.id, key]
    );
    if (duplicateRows.length) {
      await client.query('COMMIT');
      return { ok: true, status: 200, data: duplicateRows[0], replayed: true };
    }

    const { rows: periodRows } = await client.query(
      `SELECT COALESCE($1::timestamptz, now()) AS period_start,
              COALESCE($1::timestamptz, now()) + interval '1 month' AS period_end`,
      [subscription.current_period_end]
    );
    const period = periodRows[0];
    const { rows: paymentRows } = await client.query(
      `INSERT INTO business_subscription_payments
        (subscription_id, idempotency_key, amount, currency, transfer_reference, period_start, period_end)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, amount, currency, transfer_reference, status, period_start AS "periodStart",
                 period_end AS "periodEnd"`,
      [subscription.id, key, amount, plan.currency, reference, period.period_start, period.period_end]
    );
    await client.query('COMMIT');
    return { ok: true, status: 201, data: paymentRows[0] };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listAdminSubscriptionPayments() {
  const { rows } = await db.query(
    `SELECT pay.id, pay.amount::float8 AS amount, pay.currency, pay.transfer_reference AS "transferReference",
            pay.status, pay.admin_note AS "adminNote", pay.created_at AS "createdAt",
            s.id AS "subscriptionId", s.plan_id AS "planId", s.commitment_months AS "commitmentMonths",
            b.id AS "businessId", b.name AS "businessName",
            o.id AS "ownerId", o.name AS "ownerName", o.email AS "ownerEmail"
       FROM business_subscription_payments pay
       JOIN business_subscriptions s ON s.id = pay.subscription_id
       JOIN businesses b ON b.id = s.business_id
       LEFT JOIN LATERAL (
         SELECT owner.id, owner.name, owner.email
           FROM business_owners link
           JOIN owners owner ON owner.id = link.owner_id
          WHERE link.business_id = b.id
          ORDER BY owner.created_at
          LIMIT 1
       ) o ON true
      ORDER BY (pay.status = 'pending') DESC, pay.created_at DESC
      LIMIT 500`
  );
  return rows;
}

async function listAdminSubscriptions() {
  const { rows } = await db.query(
    `SELECT s.id, s.business_id AS "businessId", b.name AS "businessName",
            o.name AS "ownerName", o.email AS "ownerEmail",
            s.plan_id AS "planId", p.name AS "planName",
            s.commitment_months AS "commitmentMonths", s.monthly_amount::float8 AS "monthlyAmount",
            s.discount_percent AS "discountPercent",
            CASE WHEN s.status = 'active' AND s.current_period_end <= now()
                 THEN 'expired' ELSE s.status END AS status,
            s.access_source AS "accessSource",
            s.current_period_start AS "currentPeriodStart",
            s.current_period_end AS "currentPeriodEnd",
            s.commitment_ends_at AS "commitmentEndsAt", s.created_at AS "createdAt"
       FROM business_subscriptions s
       JOIN businesses b ON b.id = s.business_id
       JOIN subscription_plans p ON p.id = s.plan_id
       LEFT JOIN LATERAL (
         SELECT owner.name, owner.email
           FROM business_owners link
           JOIN owners owner ON owner.id = link.owner_id
          WHERE link.business_id = b.id
          ORDER BY owner.created_at
          LIMIT 1
       ) o ON true
      ORDER BY s.current_period_end DESC NULLS LAST, s.created_at DESC
      LIMIT 500`
  );
  return rows;
}

async function reviewSubscriptionPayment(paymentId, status, adminNote = '') {
  if (!['approved', 'rejected'].includes(status)) {
    return { ok: false, status: 400, message: 'El estado de revisión no es válido.' };
  }
  const note = String(adminNote).trim().slice(0, 500);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: payments } = await client.query(
      `SELECT pay.*, s.business_id, s.status AS subscription_status,
              s.current_period_end, s.commitment_months, s.id AS sid
         FROM business_subscription_payments pay
         JOIN business_subscriptions s ON s.id = pay.subscription_id
        WHERE pay.id = $1
        FOR UPDATE OF pay, s`,
      [paymentId]
    );
    const payment = payments[0];
    if (!payment) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, message: 'Pago de suscripción no encontrado.' };
    }
    if (payment.status !== 'pending') {
      await client.query('ROLLBACK');
      return { ok: false, status: 409, message: 'Este pago ya fue revisado.' };
    }

    let periodStart = payment.period_start;
    let periodEnd = payment.period_end;
    if (status === 'approved') {
      const { rows } = await client.query(
        `SELECT GREATEST($1::timestamptz, COALESCE($2::timestamptz, now()), now()) AS starts_at`,
        [periodStart, payment.current_period_end]
      );
      periodStart = rows[0].starts_at;
      const { rows: ends } = await client.query(`SELECT $1::timestamptz + interval '1 month' AS ends_at`, [
        periodStart,
      ]);
      periodEnd = ends[0].ends_at;
      const commitmentEndsAt =
        payment.subscription_status === 'pending'
          ? (
              await client.query(`SELECT $1::timestamptz + ($2::text || ' months')::interval AS ends_at`, [
                periodStart,
                payment.commitment_months,
              ])
            ).rows[0].ends_at
          : undefined;

      await client.query(
        `UPDATE business_subscriptions
            SET status = 'active',
                current_period_start = $1,
                current_period_end = $2,
                commitment_ends_at = COALESCE($3, commitment_ends_at),
                updated_at = now()
          WHERE id = $4`,
        [periodStart, periodEnd, commitmentEndsAt ?? null, payment.sid]
      );
    } else if (payment.subscription_status === 'pending') {
      await client.query(`UPDATE business_subscriptions SET status = 'cancelled', updated_at = now() WHERE id = $1`, [
        payment.sid,
      ]);
    }

    const { rows: updated } = await client.query(
      `UPDATE business_subscription_payments
          SET status = $1, admin_note = $2, reviewed_by = 'admin', reviewed_at = now(),
              period_start = $3, period_end = $4
        WHERE id = $5
        RETURNING id, subscription_id AS "subscriptionId", amount::float8 AS amount, currency,
                  transfer_reference AS "transferReference", status, admin_note AS "adminNote",
                  reviewed_at AS "reviewedAt"`,
      [status, note, periodStart, periodEnd, paymentId]
    );
    await client.query(
      `INSERT INTO owner_notifications (owner_id, title, message)
       SELECT bo.owner_id, $1, $2
         FROM business_owners bo
        WHERE bo.business_id = $3`,
      [
        status === 'approved' ? 'Suscripción activada' : 'Pago de suscripción rechazado',
        status === 'approved'
          ? 'Tu pago fue confirmado. El negocio ya cuenta con un mes de publicación.'
          : `No pudimos confirmar el pago. ${note || 'Revisa la referencia y contacta al administrador.'}`,
        payment.business_id,
      ]
    );
    await client.query('COMMIT');
    if (status === 'approved') await businessesService.invalidateBusinessCache(payment.business_id);
    return { ok: true, status: 200, data: updated[0] };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listOwnerNotifications(ownerId) {
  const { rows } = await db.query(
    `SELECT id, title, message, created_at AS "createdAt", read_at AS "readAt"
       FROM owner_notifications
      WHERE owner_id = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    [ownerId]
  );
  return rows;
}

async function markOwnerNotificationRead(ownerId, notificationId) {
  const { rows } = await db.query(
    `UPDATE owner_notifications SET read_at = COALESCE(read_at, now())
      WHERE id = $1 AND owner_id = $2
      RETURNING id, read_at AS "readAt"`,
    [notificationId, ownerId]
  );
  return rows[0] ?? null;
}

async function listOwners() {
  const { rows } = await db.query('SELECT id, name, email FROM owners ORDER BY name');
  return rows;
}

async function sendOwnerNotification({ ownerId, title, message }) {
  const cleanTitle = String(title ?? '').trim();
  const cleanMessage = String(message ?? '').trim();
  if (!cleanTitle || cleanTitle.length > 120 || !cleanMessage || cleanMessage.length > 2000) {
    return {
      ok: false,
      status: 400,
      message: 'El título y el mensaje son requeridos y deben respetar el límite de longitud.',
    };
  }
  const recipient = String(ownerId ?? '').trim();
  const result = recipient
    ? await db.query(
        `INSERT INTO owner_notifications (owner_id, title, message)
         SELECT id, $2, $3 FROM owners WHERE id = $1
         RETURNING id`,
        [recipient, cleanTitle, cleanMessage]
      )
    : await db.query(
        `INSERT INTO owner_notifications (owner_id, title, message)
         SELECT id, $1, $2 FROM owners
         RETURNING id`,
        [cleanTitle, cleanMessage]
      );
  if (recipient && !result.rowCount) {
    return { ok: false, status: 404, message: 'Propietario no encontrado.' };
  }
  return { ok: true, status: 201, data: { sent: result.rowCount } };
}

module.exports = {
  listPlans,
  getTransferInformation,
  getOwnerSubscription,
  getFreeRegistrationSettings,
  updateFreeRegistrationSettings,
  updatePlan,
  requestMonthlyPayment,
  listAdminSubscriptionPayments,
  listAdminSubscriptions,
  reviewSubscriptionPayment,
  listOwnerNotifications,
  markOwnerNotificationRead,
  listOwners,
  sendOwnerNotification,
};
