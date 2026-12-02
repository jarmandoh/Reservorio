'use strict';

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/services/businesses.service', () => ({ invalidateBusinessCache: jest.fn() }));

const db = require('../src/db');
const subscriptions = require('../src/services/subscriptions.service');

describe('Subscriptions service', () => {
  const transferEnv = {
    TRANSFER_BANK: process.env.TRANSFER_BANK,
    TRANSFER_BENEFICIARY: process.env.TRANSFER_BENEFICIARY,
    TRANSFER_IBAN: process.env.TRANSFER_IBAN,
  };

  beforeEach(() => {
    db.query.mockReset();
    db.connect.mockReset();
    process.env.TRANSFER_BANK = 'Banco de prueba';
    process.env.TRANSFER_BENEFICIARY = 'Reservorio';
    process.env.TRANSFER_IBAN = '0000000000';
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(transferEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('uses the server-configured discounted monthly price for a subscription payment', async () => {
    const client = {
      query: jest.fn(async sql => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('SELECT id FROM businesses')) return { rows: [{ id: 'business1' }] };
        if (sql.includes('FROM subscription_plans')) {
          return {
            rows: [
              {
                id: 'annual',
                name: 'Anual',
                commitment_months: 12,
                discount_percent: 20,
                base_monthly_price: '1000',
                benefits: [],
                currency: 'COP',
                enabled: true,
              },
            ],
          };
        }
        if (sql.includes('FROM business_subscriptions')) return { rows: [] };
        if (sql.includes('INSERT INTO business_subscriptions')) {
          return { rows: [{ id: 'subscription1', current_period_end: null }] };
        }
        if (sql.includes('FROM business_subscription_payments')) return { rows: [] };
        if (sql.includes('SELECT COALESCE($1::timestamptz')) {
          return {
            rows: [{ period_start: '2026-01-01T00:00:00.000Z', period_end: '2026-02-01T00:00:00.000Z' }],
          };
        }
        if (sql.includes('INSERT INTO business_subscription_payments')) {
          return {
            rows: [{ id: 'payment1', amount: 800, currency: 'COP', transfer_reference: 'op-123', status: 'pending' }],
          };
        }
        throw new Error(`Unexpected SQL in test: ${sql}`);
      }),
      release: jest.fn(),
    };
    db.connect.mockResolvedValue(client);

    const result = await subscriptions.requestMonthlyPayment({
      businessId: 'business1',
      planId: 'annual',
      transferReference: 'op-123',
      idempotencyKey: 'subscription-attempt-1',
    });

    expect(result.status).toBe(201);
    const subscriptionInsert = client.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO business_subscriptions')
    );
    expect(subscriptionInsert[1]).toEqual(['business1', 'annual', 12, 800, 20]);
    const paymentInsert = client.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO business_subscription_payments')
    );
    expect(paymentInsert[1][2]).toBe(800);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('does not open a payment transaction until transfer details are configured', async () => {
    delete process.env.TRANSFER_IBAN;

    const result = await subscriptions.requestMonthlyPayment({
      businessId: 'business1',
      planId: 'monthly',
      transferReference: 'op-123',
      idempotencyKey: 'subscription-attempt-1',
    });

    expect(result.status).toBe(503);
    expect(db.connect).not.toHaveBeenCalled();
  });
});
