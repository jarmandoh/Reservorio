'use strict';

process.env.JWT_SECRET = 'test-secret';

const request = require('supertest');
const express = require('express');

jest.mock('../src/db', () => ({ query: jest.fn() }));
jest.mock('../src/services/account-status.service', () => ({ isAccountActive: jest.fn().mockResolvedValue(true) }));
jest.mock('../src/services/syncService', () => ({ syncInBackground: jest.fn() }));

const db = require('../src/db');
const { sign } = require('../src/middleware/jwt');
const businessesRoutes = require('../src/routes/businesses.routes');

const app = express();
app.use(express.json());
app.use('/api/businesses', businessesRoutes);

describe('Businesses routes', () => {
  beforeEach(() => {
    db.query.mockReset();
  });

  test('GET /api/businesses/all denies anonymous access', async () => {
    const response = await request(app).get('/api/businesses/all');
    expect(response.status).toBe(401);
    expect(response.body.ok).toBe(false);
    expect(response.body.message).toContain('Token requerido');
  });

  test('GET /api/businesses rejects invalid public directory filters', async () => {
    const response = await request(app).get('/api/businesses?verified=maybe&minRating=6&sortBy=unsafe');

    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('GET /api/businesses rejects non-numeric taxonomy filters', async () => {
    const response = await request(app).get('/api/businesses?categoryId=home&professionCategoryId=trade');

    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('POST /api/businesses requires a profession for onsite service providers', async () => {
    const token = sign({ role: 'admin' });
    const response = await request(app).post('/api/businesses').set('Authorization', `Bearer ${token}`).send({
      name: 'Servicio eléctrico',
      category: 'Servicios',
      businessType: 'onsite_service',
      pin: '1234',
    });

    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('GET /api/businesses/all allows admin access', async () => {
    const token = sign({ role: 'admin' });
    db.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'negocio1',
          name: 'Test',
          category: 'Test',
          rating: 4.5,
          reviews: 10,
          tags: '',
          gradient: '',
          icon: '',
          schedule: '',
          logo: '',
          phone: '',
          active: true,
        },
      ],
    });

    const response = await request(app).get('/api/businesses/all').set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.data[0].id).toBe('negocio1');
  });

  test('POST /api/businesses/:id/services allows business-admin access', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query.mockResolvedValueOnce({});

    const response = await request(app)
      .post('/api/businesses/negocio1/services')
      .set('Authorization', `Bearer ${token}`)
      .send({ nombre: 'Corte de cabello' });

    expect(response.status).toBe(201);
    expect(response.body.ok).toBe(true);
    expect(response.body.data.nombre).toBe('Corte de cabello');
    expect(response.body.data.precio).toBeNull();
    expect(response.body.data.variaciones).toBe('');
    expect(db.query).toHaveBeenCalledWith(
      'INSERT INTO services (business_id, nombre, precio, variaciones) VALUES ($1, $2, $3, $4)',
      ['negocio1', 'Corte de cabello', null, '']
    );
  });

  const baseRow = {
    id: 'negocio1',
    name: 'Negocio',
    category: 'Belleza',
    rating: 4.2,
    reviews: 3,
    tags: '',
    gradient: '',
    icon: '',
    schedule: '',
    logo: '',
    phone: '',
    active: true,
    verified: false,
    cancellation_policy: '',
    reservations_enabled: false,
    reservation_payment_required: false,
    phone_contact_enabled: false,
    whatsapp_contact_enabled: false,
  };

  test('PUT /api/businesses/:id strips rating/reviews for non-admin', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query.mockResolvedValue({ rows: [baseRow] });

    await request(app)
      .put('/api/businesses/negocio1')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Negocio', rating: 5, reviews: 999 });

    const updateCall = db.query.mock.calls.find(c => c[0] && String(c[0]).includes('UPDATE businesses'));
    expect(updateCall).toBeDefined();
    expect(String(updateCall[0])).not.toContain('rating');
    expect(String(updateCall[0])).not.toContain('reviews');
  });

  test('PATCH /api/businesses/:id/verify denies non-admin', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });

    const response = await request(app)
      .patch('/api/businesses/negocio1/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ verified: true });

    expect(response.status).toBe(403);
  });

  test('PATCH /api/businesses/:id/verify allows admin', async () => {
    const token = sign({ role: 'admin' });
    db.query.mockResolvedValue({ rows: [baseRow] });

    const response = await request(app)
      .patch('/api/businesses/negocio1/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ verified: true });

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(db.query).toHaveBeenCalledWith('UPDATE businesses SET verified = $1 WHERE id = $2 RETURNING *', [
      true,
      'negocio1',
    ]);
  });

  test('GET /api/businesses/:id/availability is public and hides personal data', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ reservations_enabled: true }] }).mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          franja: '10:00',
          disponibilidad: 'Disponible',
          cliente: 'Juan',
          telefono: '123456789',
          servicio: 'x',
          notas: '',
        },
        {
          id: 2,
          franja: '11:00',
          disponibilidad: 'Reservado',
          cliente: 'Ana',
          telefono: '987654321',
          servicio: 'y',
          notas: '',
        },
      ],
    });

    const response = await request(app).get('/api/businesses/negocio1/availability');

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.data).toHaveLength(2);
    expect(response.body.data[0]).toEqual({ id: 1, franja: '10:00', disponibilidad: 'Disponible' });
    expect(response.body.data[0]).not.toHaveProperty('cliente');
    expect(response.body.data[0]).not.toHaveProperty('telefono');
    expect(response.body.data[1]).not.toHaveProperty('servicio');
  });

  test('GET /api/businesses/:id/availability hides an expired business', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get('/api/businesses/negocio1/availability');

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Tienda no disponible.');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('PATCH /api/businesses/:id/reservation-settings requires setup before activation', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query.mockResolvedValueOnce({
      rows: [{ schedule: 'Lun a vie', active_service_count: 1, available_slot_count: 0, priced_service_count: 1 }],
    });

    const response = await request(app)
      .patch('/api/businesses/negocio1/reservation-settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ reservationsEnabled: true, paymentRequired: false });

    expect(response.status).toBe(409);
    expect(response.body.message).toContain('horario disponible');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('PATCH /api/businesses/:id/reservation-settings enables configured reservations', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query
      .mockResolvedValueOnce({
        rows: [{ schedule: 'Lun a vie', active_service_count: 1, available_slot_count: 2, priced_service_count: 1 }],
      })
      .mockResolvedValueOnce({
        rows: [{ ...baseRow, reservations_enabled: true, reservation_payment_required: true }],
      });

    const response = await request(app)
      .patch('/api/businesses/negocio1/reservation-settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ reservationsEnabled: true, paymentRequired: true });

    expect(response.status).toBe(200);
    expect(response.body.data.reservationsEnabled).toBe(true);
    expect(response.body.data.reservationPaymentRequired).toBe(true);
    expect(db.query.mock.calls[1][1]).toEqual([true, true, 'negocio1']);
  });

  test('PATCH /api/businesses/:id/reservation-settings requires priced services for payment', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query.mockResolvedValueOnce({
      rows: [{ schedule: 'Lun a vie', active_service_count: 2, available_slot_count: 2, priced_service_count: 1 }],
    });

    const response = await request(app)
      .patch('/api/businesses/negocio1/reservation-settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ reservationsEnabled: true, paymentRequired: true });

    expect(response.status).toBe(409);
    expect(response.body.message).toContain('precio');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('POST /api/businesses/:id/reservations blocks customers when a business is unpublished', async () => {
    const token = sign({ role: 'customer', customerId: 'customer1' });
    db.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .post('/api/businesses/negocio1/reservations')
      .set('Authorization', `Bearer ${token}`)
      .send({ franja: '10:00', cliente: 'Cliente', telefono: '123456789' });

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Tienda no disponible.');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('POST /api/businesses/:id/checkout blocks customers when a business is unpublished', async () => {
    const token = sign({ role: 'customer', customerId: 'customer1' });
    db.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .post('/api/businesses/negocio1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ franja: '10:00', cliente: 'Cliente', telefono: '123456789' });

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Tienda no disponible.');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('PUT /api/businesses/:id/reservations/:row accepts estado Cancelado', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });
    db.query.mockResolvedValue({ rows: [{ id: 1, franja: '10:00', business_id: 'negocio1' }], rowCount: 1 });

    const response = await request(app)
      .put('/api/businesses/negocio1/reservations/1')
      .set('Authorization', `Bearer ${token}`)
      .send({ disponibilidad: 'Cancelado' });

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(db.query).toHaveBeenCalledWith(
      'UPDATE reservations SET disponibilidad = $1, notas = $2, updated_at = now()\n     WHERE id = $3 AND business_id = $4 RETURNING *',
      ['Cancelado', '', 1, 'negocio1']
    );
  });

  test('PUT /api/businesses/:id/reservations/:row rejects invalid estado', async () => {
    const token = sign({ role: 'business-admin', businessId: 'negocio1' });

    const response = await request(app)
      .put('/api/businesses/negocio1/reservations/1')
      .set('Authorization', `Bearer ${token}`)
      .send({ disponibilidad: 'NO_EXISTE' });

    expect(response.status).toBe(400);
  });

  test('POST /api/businesses/:id/checkout rejects missing telefono', async () => {
    const token = sign({ role: 'customer', customerId: 'c1' });
    const response = await request(app)
      .post('/api/businesses/negocio1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ franja: '10:00', cliente: 'Ana' });

    expect(response.status).toBe(400);
  });

  test('POST /api/businesses/:id/checkout rejects invalid email', async () => {
    const token = sign({ role: 'customer', customerId: 'c1' });
    const response = await request(app)
      .post('/api/businesses/negocio1/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ franja: '10:00', cliente: 'Ana', telefono: '600000000', email: 'no-es-email' });

    expect(response.status).toBe(400);
  });
});
