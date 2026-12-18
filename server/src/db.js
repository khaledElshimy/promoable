'use strict';
// Postgres access: a pool, a transaction helper and the schema migration.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

function createDb(connectionString, { ssl = false, max = 10 } = {}) {
  const pool = new Pool({ connectionString, ssl: ssl ? { rejectUnauthorized: false } : false, max });
  return {
    query: (text, params) => pool.query(text, params),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    migrate: () => pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')),
    end: () => pool.end(),
  };
}

module.exports = { createDb };
