'use strict';

jest.mock('../src/db', () => ({ query: jest.fn() }));
jest.mock('../src/services/supabase-admin.service', () => ({
  findUserIdByEmail: jest.fn(),
  updateUserEmail: jest.fn(),
}));

const db = require('../src/db');
const supabaseAdmin = require('../src/services/supabase-admin.service');
const { updateAdminUser, setAdminUserActive } = require('../src/services/admin-users.service');

const existingOwner = {
  id: 'owner-1',
  name: 'Ana',
  email: 'ana@example.com',
  phone: '300',
  is_active: true,
  supabase_user_id: 'auth-1',
};

describe('admin-users.service', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://test';
    db.query.mockReset();
    supabaseAdmin.findUserIdByEmail.mockReset();
    supabaseAdmin.updateUserEmail.mockReset().mockResolvedValue(undefined);
  });

  test('rejects a missing update payload without querying the database', async () => {
    const result = await updateAdminUser('customer', 'customer-1', null);

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(db.query).not.toHaveBeenCalled();
  });

  test('sincroniza el nuevo correo con Supabase Auth antes de guardar el perfil', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [existingOwner] })
      .mockResolvedValueOnce({ rows: [{ conflict: false }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'owner-1',
            name: 'Ana María',
            email: 'ana.maria@example.com',
            phone: '301',
            is_active: true,
          },
        ],
      });

    const result = await updateAdminUser('owner', 'owner-1', {
      name: 'Ana María',
      email: 'ana.maria@example.com',
      phone: '301',
    });

    expect(result.ok).toBe(true);
    expect(result.data.email).toBe('ana.maria@example.com');
    expect(supabaseAdmin.updateUserEmail).toHaveBeenCalledWith('auth-1', 'ana.maria@example.com');
  });

  test('restaura el correo de Auth si falla la escritura del perfil', async () => {
    const databaseError = Object.assign(new Error('unique constraint'), { code: '23505' });
    db.query
      .mockResolvedValueOnce({ rows: [existingOwner] })
      .mockResolvedValueOnce({ rows: [{ conflict: false }] })
      .mockRejectedValueOnce(databaseError);

    const result = await updateAdminUser('owner', 'owner-1', {
      name: 'Ana',
      email: 'ana.new@example.com',
      phone: '300',
    });

    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(supabaseAdmin.updateUserEmail).toHaveBeenNthCalledWith(1, 'auth-1', 'ana.new@example.com');
    expect(supabaseAdmin.updateUserEmail).toHaveBeenNthCalledWith(2, 'auth-1', 'ana@example.com');
  });

  test('cambia el estado de una cuenta sin alterar sus datos de perfil', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'customer-1', name: 'Luis', email: 'luis@example.com', phone: '', is_active: false }],
    });

    const result = await setAdminUserActive('customer', 'customer-1', false);

    expect(result).toMatchObject({ ok: true, data: { id: 'customer-1', isActive: false, role: 'customer' } });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('SET is_active = $1'), [false, 'customer-1']);
  });
});
