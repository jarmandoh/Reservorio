'use strict';

process.env.JWT_SECRET = 'test-secret';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === '1';
if (RUN_INTEGRATION) {
  const { getTestDatabaseUrl } = require('./helpers/test-database-url');
  process.env.DATABASE_URL = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
}

// ── Tests de integración con PostgreSQL real ────────────────────────────────
// Se omiten en `npm test` normal y solo corren cuando se activan explícitamente:
//
// Usa únicamente una base desechable local llamada reservorio_test.
// Las credenciales de migración (superusuario) y aplicación (sin BYPASSRLS) son distintas.
//   export DATABASE_URL='postgres://reservorio_test:pass@127.0.0.1:5432/reservorio_test'
//   export TEST_DATABASE_URL='postgres://reservorio_app:pass@127.0.0.1:5432/reservorio_test'
//   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE ROLE reservorio_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'pass';"
//   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/init.sql
//   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "GRANT CONNECT ON DATABASE reservorio_test TO reservorio_app; GRANT USAGE ON SCHEMA public TO reservorio_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO reservorio_app; GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO reservorio_app;"
//   export RUN_INTEGRATION=1
//   pnpm test -- test/real-business.routes.test.js
//
// Cubren los bugs #2 y #3 que los tests con BD mockeada no podían detectar:
// restricciones reales (índice único de doble reserva) y flujo de pago completo
// (booking confirmado + notificación persistida).

const request = require('supertest');
const express = require('express');

const db = require('../src/db');
const { runWithRlsContext } = require('../src/db-context');
const { sign } = require('../src/middleware/jwt');
const idempotency = require('../src/services/idempotency.service');
const { sessionHeaders } = require('./helpers/session-auth');

const customersRoutes = require('../src/routes/customers.routes');
const bookingsRoutes = require('../src/routes/bookings.routes');
const paymentsRoutes = require('../src/routes/payments.routes');
const notificationsRoutes = require('../src/routes/notifications.routes');
const businessesRoutes = require('../src/routes/businesses.routes');

const app = express();
app.use(express.json());
app.use('/api/customers', customersRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/businesses', businessesRoutes);

const maybeDescribe = RUN_INTEGRATION ? describe : describe.skip;

const BUSINESS_ID = 'negocio-it';
const LEGACY_BUSINESS_ID = 'negocio-heredado-it';
const UNSUBSCRIBED_BUSINESS_ID = 'negocio-sin-plan-it';
const CUSTOMER_ID = 'cliente-it';

async function resetDb() {
  await runWithRlsContext({ role: 'admin' }, async () => {
    await db.query('DELETE FROM ratings');
    await db.query('DELETE FROM payments');
    await db.query('DELETE FROM notifications');
    await db.query('DELETE FROM bookings');
    await db.query('DELETE FROM idempotency_requests');
    await db.query('DELETE FROM payment_webhook_events');
    await db.query('DELETE FROM reservations');
    await db.query('DELETE FROM services');
    await db.query('DELETE FROM customers');
    await db.query('DELETE FROM business_owners');
    await db.query('DELETE FROM businesses');
  });
}

async function seed() {
  await runWithRlsContext({ role: 'admin' }, async () => {
    await db.query(
      'INSERT INTO businesses (id, name, category, reservations_enabled, pin_hash) VALUES ($1, $2, $3, true, $4)',
      [BUSINESS_ID, 'Negocio IT', 'Tecnología', '$2a$10$sin-usar-en-tests']
    );
    await db.query(
      `INSERT INTO business_subscriptions (
         business_id, plan_id, commitment_months, monthly_amount, discount_percent,
         status, current_period_start, current_period_end
       ) VALUES ($1, 'monthly', 1, 0, 0, 'active', now(), now() + interval '30 days')`,
      [BUSINESS_ID]
    );
    await db.query('INSERT INTO customers (id, name, email, phone) VALUES ($1, $2, $3, $4)', [
      CUSTOMER_ID,
      'Cliente IT',
      'cliente@it.test',
      '600000000',
    ]);
    await db.query('INSERT INTO services (business_id, nombre, precio) VALUES ($1, $2, $3)', [
      BUSINESS_ID,
      'Corte',
      30,
    ]);
  });
}

const bookingPayload = {
  providerId: BUSINESS_ID,
  customerId: CUSTOMER_ID,
  serviceId: 'Corte',
  date: '2026-10-01',
  slot: '10:00',
};
const customerToken = sign({ role: 'customer', customerId: CUSTOMER_ID });
const businessToken = sign({ role: 'business-admin', businessId: BUSINESS_ID });

maybeDescribe('Integración con PostgreSQL real', () => {
  beforeAll(async () => {
    await db.query('SELECT 1');
  });

  beforeEach(async () => {
    await resetDb();
    await seed();
  });

  afterAll(async () => {
    await db.end();
  });

  test('POST /api/bookings crea la reserva y persiste su notificación', async () => {
    const res = await request(app).post('/api/bookings').set(sessionHeaders(customerToken)).send(bookingPayload);

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.status).toBe('pending');
    expect(res.body.data.providerId).toBe(BUSINESS_ID);

    const notifications = await request(app)
      .get('/api/notifications')
      .set(sessionHeaders(businessToken))
      .query({ businessId: BUSINESS_ID, bookingId: res.body.data.id });

    expect(notifications.status).toBe(200);
    expect(notifications.body.data.length).toBe(1);
    expect(notifications.body.data[0].type).toBe('booking_created');
  });

  test('el rol de aplicación no omite RLS entre negocios o clientes', async () => {
    const {
      rows: [role],
    } = await db.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });

    const otherBusinessId = 'negocio-it-otro';
    const otherCustomerId = 'cliente-it-otro';
    await runWithRlsContext({ role: 'admin' }, async () => {
      await db.query('INSERT INTO businesses (id, name, category, pin_hash) VALUES ($1, $2, $3, $4)', [
        otherBusinessId,
        'Otro negocio IT',
        'Tecnología',
        '$2a$10$sin-usar-en-tests',
      ]);
      await db.query('INSERT INTO customers (id, name, email, phone) VALUES ($1, $2, $3, $4)', [
        otherCustomerId,
        'Otro cliente IT',
        'otro-cliente@it.test',
        '600000001',
      ]);
    });

    const businesses = await runWithRlsContext({ role: 'business-admin', businessId: BUSINESS_ID }, () =>
      db.query('SELECT id FROM businesses WHERE id = ANY($1::text[]) ORDER BY id', [[BUSINESS_ID, otherBusinessId]])
    );
    expect(businesses.rows.map(row => row.id)).toEqual([BUSINESS_ID]);

    const customers = await runWithRlsContext({ role: 'customer', customerId: CUSTOMER_ID }, () =>
      db.query('SELECT id FROM customers WHERE id = ANY($1::text[]) ORDER BY id', [[CUSTOMER_ID, otherCustomerId]])
    );
    expect(customers.rows.map(row => row.id)).toEqual([CUSTOMER_ID]);
  });

  test('las tablas públicas tienen RLS y no conceden acceso directo a anon/authenticated', async () => {
    const { rows: tables } = await db.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p')
    `);
    expect(tables.length).toBeGreaterThan(0);
    expect(tables.every(table => table.relrowsecurity && table.relforcerowsecurity)).toBe(true);

    const { rows: roles } = await db.query(`SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])`, [
      ['anon', 'authenticated'],
    ]);
    for (const { rolname } of roles) {
      const { rows: privileges } = await db.query(
        `SELECT c.relname,
                has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS has_access
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`,
        [rolname]
      );
      expect(privileges.filter(table => table.has_access)).toEqual([]);

      const { rows: sequencePrivileges } = await db.query(
        `SELECT c.relname,
                has_sequence_privilege($1, c.oid, 'USAGE,SELECT,UPDATE') AS has_access
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relkind = 'S'`,
        [rolname]
      );
      expect(sequencePrivileges.filter(sequence => sequence.has_access)).toEqual([]);
    }
  });

  test('GET /api/businesses includes grandfathered legacy businesses but not new unsubscribed ones', async () => {
    await runWithRlsContext({ role: 'admin' }, async () => {
      await db.query(
        'INSERT INTO businesses (id, name, category, active, legacy_public_access, pin_hash) VALUES ($1, $2, $3, true, true, $4)',
        [LEGACY_BUSINESS_ID, 'Negocio heredado IT', 'Tecnología', '$2a$10$sin-usar-en-tests']
      );
      await db.query('INSERT INTO businesses (id, name, category, active, pin_hash) VALUES ($1, $2, $3, true, $4)', [
        UNSUBSCRIBED_BUSINESS_ID,
        'Negocio sin plan IT',
        'Tecnología',
        '$2a$10$sin-usar-en-tests',
      ]);
    });

    const response = await request(app).get('/api/businesses?page=1&pageSize=12');
    const businessIds = Array.isArray(response.body.data) ? response.body.data.map(business => business.id) : [];

    expect(response.status).toBe(200);
    expect(response.body.meta.total).toBe(2);
    expect(businessIds).toContain(BUSINESS_ID);
    expect(businessIds).toContain(LEGACY_BUSINESS_ID);
    expect(businessIds).not.toContain(UNSUBSCRIBED_BUSINESS_ID);

    const legacyStorefront = await request(app).get(`/api/businesses/${LEGACY_BUSINESS_ID}/storefront`);
    const unsubscribedStorefront = await request(app).get(`/api/businesses/${UNSUBSCRIBED_BUSINESS_ID}/storefront`);

    expect(legacyStorefront.status).toBe(200);
    expect(legacyStorefront.body.data.id).toBe(LEGACY_BUSINESS_ID);
    expect(unsubscribedStorefront.status).toBe(404);
  });

  test('a grandfathered business can continue accepting bookings', async () => {
    await runWithRlsContext({ role: 'admin' }, async () => {
      await db.query('DELETE FROM business_subscriptions WHERE business_id = $1', [BUSINESS_ID]);
      await db.query('UPDATE businesses SET legacy_public_access = true WHERE id = $1', [BUSINESS_ID]);
    });

    const response = await request(app).post('/api/bookings').set(sessionHeaders(customerToken)).send(bookingPayload);

    expect(response.status).toBe(201);
    expect(response.body.data.providerId).toBe(BUSINESS_ID);
  });

  test('el índice único real rechaza una doble reserva en la misma franja (bug #2)', async () => {
    const first = await request(app).post('/api/bookings').set(sessionHeaders(customerToken)).send(bookingPayload);
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/bookings')
      .set(sessionHeaders(customerToken))
      .send({
        ...bookingPayload,
        customerId: 'cliente-it',
        notes: 'segunda petición en la misma franja',
      });

    expect(second.status).toBe(409);
    expect(second.body.ok).toBe(false);
    expect(second.body.message).toContain('no disponible');
  });

  test('RLS impide a otro negocio reclamar idempotencia para una reserva ajena', async () => {
    const booking = await request(app).post('/api/bookings').set(sessionHeaders(customerToken)).send(bookingPayload);
    expect(booking.status).toBe(201);

    await expect(
      runWithRlsContext({ role: 'business-admin', businessId: 'otro-negocio' }, () =>
        idempotency.claim(`payment-create:${booking.body.data.id}`, 'other-business-payment', {
          bookingId: booking.body.data.id,
        })
      )
    ).rejects.toMatchObject({ code: '42501' });
  });

  test('confirmar un pago actualiza el booking a confirmed y notifica payment_received (bug #3)', async () => {
    const booking = await request(app).post('/api/bookings').set(sessionHeaders(customerToken)).send(bookingPayload);
    expect(booking.status).toBe(201);
    const bookingId = booking.body.data.id;

    const payment = await request(app)
      .post('/api/payments')
      .set(sessionHeaders(businessToken))
      .set('Idempotency-Key', 'integration-payment-create')
      .send({
        bookingId,
        providerId: BUSINESS_ID,
        customerId: CUSTOMER_ID,
        amount: 1,
        method: 'cash',
        status: 'paid',
      });
    expect(payment.status).toBe(201);
    const paymentId = payment.body.data.id;
    expect(payment.body.data.amount).toBe(30);
    expect(payment.body.data.status).toBe('pending');

    const confirm = await request(app)
      .patch(`/api/payments/${paymentId}`)
      .set(sessionHeaders(businessToken))
      .send({ status: 'paid' });

    expect(confirm.status).toBe(200);
    expect(confirm.body.data.status).toBe('paid');

    const bookingRow = await runWithRlsContext({ role: 'admin' }, () =>
      db.query('SELECT status FROM bookings WHERE id = $1', [bookingId])
    );
    expect(bookingRow.rows[0].status).toBe('confirmed');

    const notifications = await request(app)
      .get('/api/notifications')
      .set(sessionHeaders(businessToken))
      .query({ businessId: BUSINESS_ID, bookingId });

    expect(notifications.body.data.some(n => n.type === 'payment_received')).toBe(true);
  });
});
