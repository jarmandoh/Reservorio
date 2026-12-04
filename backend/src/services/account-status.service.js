'use strict';

const db = require('../db');
const { runWithRlsContext } = require('../db-context');

const ACCOUNT_TABLES = {
  owner: { table: 'owners', idField: 'ownerId' },
  customer: { table: 'customers', idField: 'customerId' },
};

async function isAccountActive(role, accountId) {
  const account = ACCOUNT_TABLES[role];
  if (!account || !accountId) return false;
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL no está configurada para verificar el estado de la cuenta.');
  }

  return runWithRlsContext({ role: 'auth' }, async () => {
    const { rows } = await db.query(`SELECT is_active FROM ${account.table} WHERE id = $1`, [accountId]);
    return rows[0]?.is_active === true;
  });
}

module.exports = { isAccountActive };
