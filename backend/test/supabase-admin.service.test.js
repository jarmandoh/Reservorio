'use strict';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const { createClient } = require('@supabase/supabase-js');
const supabaseAdmin = require('../src/services/supabase-admin.service');

const listUsers = jest.fn();
const updateUserById = jest.fn();
const adminClient = {
  auth: {
    admin: { listUsers, updateUserById },
  },
};

describe('supabase-admin.service', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-key';
    createClient.mockReset().mockReturnValue(adminClient);
    listUsers.mockReset();
    updateUserById.mockReset().mockResolvedValue({ error: null });
  });

  test('finds an Auth identity using paginated admin user listing', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `user-${index}`,
      email: `${index}@example.com`,
    }));
    listUsers
      .mockResolvedValueOnce({ data: { users: firstPage }, error: null })
      .mockResolvedValueOnce({ data: { users: [{ id: 'auth-user-1', email: 'ana@example.com' }] }, error: null });

    await expect(supabaseAdmin.findUserIdByEmail('ana@example.com')).resolves.toBe('auth-user-1');
    expect(listUsers).toHaveBeenNthCalledWith(1, { page: 1, perPage: 1000 });
    expect(listUsers).toHaveBeenNthCalledWith(2, { page: 2, perPage: 1000 });
    expect(createClient).toHaveBeenCalledWith(
      'https://project.supabase.co',
      'server-only-key',
      expect.objectContaining({ auth: { autoRefreshToken: false, persistSession: false } })
    );
  });

  test('updates Auth email by stable user ID', async () => {
    await expect(supabaseAdmin.updateUserEmail('auth-user-1', 'new@example.com')).resolves.toBeUndefined();
    expect(updateUserById).toHaveBeenCalledWith('auth-user-1', { email: 'new@example.com' });
  });

  test('reports an explicit conflict when Supabase Auth rejects a duplicate email', async () => {
    updateUserById.mockResolvedValueOnce({
      error: { code: 'email_exists' },
    });

    await expect(supabaseAdmin.updateUserEmail('auth-user-1', 'taken@example.com')).rejects.toMatchObject({
      status: 409,
    });
  });
});
