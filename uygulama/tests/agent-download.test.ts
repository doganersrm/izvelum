// Tek satırlık kurulum: bilgisayarlar kurulum betiğini ve ajan dosyasını oturumsuz indirir; özet dosyayla tutar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { issueSetupToken } from '../backend/src/settings.ts';
import { client, ADMIN, host } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'izv-ajan-')), exe = join(dir, 'izvelum-ajan.exe');
const db = openDatabase(':memory:');
await seedDemo(db);
const app = await buildApp(db, { serveUi: false, agentExe: exe });
const admin = await client(app);
assert.equal((await admin.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: issueSetupToken(db) })).statusCode, 200);
test.after(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
const get = (url: string) => app.inject({ method: 'GET', url, headers: { host } });

test('ajan dosyası yokken anlaşılır hata verilir, yönetici durumu görür', async () => {
  const r = await get('/api/agent/v1/ajan.exe');
  assert.equal(r.statusCode, 404); assert.equal(r.json().code, 'agent_binary_missing');
  assert.equal((await get('/api/agent/v1/ajan.sha256')).statusCode, 404);
  assert.equal((await admin.call('GET', '/api/admin/agent-binary')).json().available, false);
  assert.equal((await get('/api/admin/agent-binary')).statusCode, 401);
});

test('kurulum betiği ve ajan dosyası oturumsuz indirilir, özet tutar', async () => {
  const bytes = randomBytes(64 * 1024); writeFileSync(exe, bytes);
  const want = createHash('sha256').update(bytes).digest('hex').toUpperCase();
  const ps = await get('/api/agent/v1/kur.ps1');
  assert.equal(ps.statusCode, 200);
  assert.match(ps.body, /kur --sunucu \$s --parmakizi \$f --anahtar \$k/);
  assert.equal(/[^\x00-\x7f]/.test(ps.body), false, 'betik yalnız ASCII olmalı');
  // Sunucu ya da parmak izi değiştiyse (yeni sunucuya taşıma) 'güncel' denip geçilmez.
  assert.match(ps.body, /\$cfg\.server -eq \$s\.TrimEnd\('\/'\) -and \$cfg\.caFingerprint -eq \$f/);
  assert.match(ps.body, /if \(\$same -and \$svc/);
  // Ajanın geri döndüğü sürüm GPO ile yeniden kurulmaz.
  assert.match(ps.body, /IzvelumAjan\\guncelleme\.json/);
  assert.match(ps.body, /if \(\$same -and \$svc -and \$skip/);
  assert.equal((await get('/api/agent/v1/ajan.sha256')).body, want);
  const bin = await get('/api/agent/v1/ajan.exe');
  assert.equal(bin.statusCode, 200);
  assert.equal(bin.headers['x-sha256'], want);
  assert.equal(createHash('sha256').update(bin.rawPayload).digest('hex').toUpperCase(), want);
  const info = (await admin.call('GET', '/api/admin/agent-binary')).json();
  assert.equal(info.available, true); assert.equal(info.sha256, want); assert.equal(info.size, bytes.length);
});
