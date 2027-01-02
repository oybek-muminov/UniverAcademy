import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { createCluster } from './cluster.mjs';

test('cluster shutdown lets a late PostgreSQL client disconnect cleanly', { timeout: 120000 }, async () => {
  const cluster = await createCluster({ expandCabinetId: false });
  const client = new pg.Client({ connectionString: cluster.adminUrl });
  const errors = [];
  client.on('error', error => errors.push(error));
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (error) {
    try { await client.end(); } finally { await cluster.close(); }
    throw error;
  }

  // Model a pool that has already returned from end() while the last client
  // is still sending Terminate. Fast shutdown must not abort that session.
  const disconnect = delay(250).then(() => client.end());
  try {
    await cluster.close();
  } finally {
    await disconnect;
  }
  assert.deepEqual(errors, []);
});
