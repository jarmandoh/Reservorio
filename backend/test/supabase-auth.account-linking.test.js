'use strict';

process.env.SUPABASE_URL = 'https://project.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';

jest.mock('../src/db', () => ({ query: jest.fn() }));

const db = require('../src/db');
const { resolveAuthPayload } = require('../src/services/supabase-auth.service');

describe('Supabase Auth account resolution', () => {
  const originalFetch = global.fetch;
  const user = {
    id: 'auth-user-1',
    email: 'account@example.com',
    app_metadata: {},
    user_metadata: { name: 'Account' },
  };

  beforeEach(() => {
    db.query.mockReset();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => user,
    });
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  test('does not resolve a linked but blocked customer identity', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'customer-1', is_active: false }] });

    await expect(resolveAuthPayload('access-token')).resolves.toBeNull();
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  test('links a legacy owner by email to the stable Supabase user ID', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'owner-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'owner-1', is_active: true }] });

    await expect(resolveAuthPayload('access-token')).resolves.toEqual({
      role: 'owner',
      ownerId: 'owner-1',
      supabaseUserId: 'auth-user-1',
    });
    expect(db.query.mock.calls[3][0]).toContain('SET supabase_user_id = $1');
  });

  test('creates a new customer profile linked to its Supabase identity', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'customer-1', is_active: true }] });

    await expect(resolveAuthPayload('access-token')).resolves.toEqual({
      role: 'customer',
      customerId: 'customer-1',
      supabaseUserId: 'auth-user-1',
    });
    expect(db.query.mock.calls[4][0]).toContain('INSERT INTO customers');
  });
});
