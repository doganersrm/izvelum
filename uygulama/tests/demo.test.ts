// Örnek verileri silme: yalnız sentetik cihazlar gider; gerçek ajan cihazı, hesaplar ve kurallar kalır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { issueSetupToken } from '../backend/src/settings.ts';
import { client, ADMIN, host } from './helpers.ts';

const db = openDatabase(':memory:');
await seedDemo(db);
const app = await buildApp(db, { serveUi: false });
const admin = await client(app);
assert.equal((await admin.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: issueSetupToken(db) })).statusCode, 200);
test.after(async () => { await app.close(); db.close(); });
const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);

test('örnek veriler silinir, ajanla gelen gerçek cihaz kalır', async () => {
  const key = (await admin.call('POST', '/api/admin/agent-keys', { name: 'Deneme' })).json().key as string;
  const enrolled = await app.inject({ method: 'POST', url: '/api/agent/v1/kayit', headers: { host, 'content-type': 'application/json' },
    payload: { enrollmentKey: key, machineId: 'DEMO-TEST-0001', hostname: 'TEST-PC-01', os: 'Windows 11 Pro', agentVersion: '0.2.0', chassis: 'laptop' } });
  assert.equal(enrolled.statusCode, 200, enrolled.body);
  const before = (await admin.call('GET', '/api/admin/storage')).json();
  assert.equal(before.counts.demoDevices, 24);
  assert.ok(count('SELECT count(*) n FROM anomalies') > 0);

  assert.equal((await admin.call('POST', '/api/admin/demo/remove', { confirm: 'evet' })).statusCode, 400);
  const r = await admin.call('POST', '/api/admin/demo/remove', { confirm: 'SİL' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().devices, 24);
  assert.equal(r.json().storage.counts.demoDevices, 0);

  assert.deepEqual((db.prepare('SELECT name FROM devices').all() as Array<{ name: string }>).map((d) => d.name), ['TEST-PC-01']);
  assert.equal(count('SELECT count(*) n FROM anomalies'), 0);
  assert.equal(count("SELECT count(*) n FROM data_sources WHERE source_key='synthetic-demo'"), 0);
  assert.equal(count('SELECT count(*) n FROM accounts'), 1);
  assert.ok(count('SELECT count(*) n FROM alert_rules') > 0);
  assert.equal((db.prepare('PRAGMA foreign_key_check').all()).length, 0);

  const dash = await admin.call('GET', '/api/dashboard');
  assert.equal(dash.statusCode, 200, dash.body);
  assert.equal((await admin.call('GET', '/api/intervals')).statusCode, 200);
  // İkinci kez çalıştırmak zararsız.
  assert.equal((await admin.call('POST', '/api/admin/demo/remove', { confirm: 'SİL' })).json().devices, 0);
});

test('örnek verileri yalnız yönetici silebilir', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/admin/demo/remove', headers: { host, 'content-type': 'application/json' }, payload: { confirm: 'SİL' } })).statusCode, 403);
});
