// Ölçek testi: 100 bilgisayarın 1 yıllık verisiyle veritabanı boyutu ve ekran hızları.
// Doğruluk ve boyut her güncellemede denetlenir. Süre sınırları yalnız `npm run test:hiz` ile zorunludur: süre, sunucunun
// donanımına ve o anki yüküne bağlıdır; yavaş bir sunucu bu yüzden güncellemesiz kalmamalı, orada yalnız uyarı yazılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { issueSetupToken } from '../backend/src/settings.ts';
import { runMaintenance, storageInfo } from '../backend/src/storage.ts';
import { client, ADMIN, host } from './helpers.ts';
import { generateScale } from './olcek.ts';

const DEVICES = 100, dir = mkdtempSync(join(tmpdir(), 'izvelum-olcek-')), file = join(dir, 'olcek.sqlite');
const now = Date.now();
const db = openDatabase(file);
const gen = generateScale(db, { devices: DEVICES, days: 395, detailDays: 31, flowsPerSlot: 15, dnsPerSlot: 5, now });
test.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const strict = process.env.npm_lifecycle_event === 'test:hiz';
const fast = (ok: boolean, message: string) => { if (strict) assert.ok(ok, message); else if (!ok) console.log(`# UYARI, yavaş: ${message}`); };
const timed = async <T>(fn: () => Promise<T> | T): Promise<[T, number]> => { const t = performance.now(); const v = await fn(); return [v, performance.now() - t]; };
const best = async (fn: () => Promise<unknown>) => { let m = Infinity; for (let i = 0; i < 3; i++) m = Math.min(m, (await timed(fn))[1]); return m; };

test(`${DEVICES} cihaz x 1 yıl: gece bakımı süresi dolan ayrıntıyı siler, eski özetleri boşaltır`, () => {
  assert.equal(gen.intervals, DEVICES * 395 * 96);
  const r = runMaintenance(db, now);
  console.log(`# gece bakımı: ${r.ms} ms, ${r.deletedDetails} ayrıntı silindi, ${r.compactedIntervals} özet boşaltıldı, ${r.rolledDays} gün özetlendi`);
  assert.ok(r.deletedDetails > 0, 'süresi dolan ayrıntı silinmeli');
  assert.ok(r.compactedIntervals > 0, 'eski özetlerin akış listesi boşaltılmalı');
  assert.ok(r.rolledDays >= 1, 'dün özetlenmeli');
  fast(r.ms < 15_000, `gece bakımı ${r.ms} ms sürdü`);
  const again = runMaintenance(db, now);
  assert.equal(again.deletedDetails + again.compactedIntervals + again.deletedIntervals, 0, 'bakım ikinci kez boşuna iş yapmamalı');
});

test(`${DEVICES} cihaz x 1 yıl: veritabanı cihaz başına 10 MB'ı geçmez`, () => {
  const s = storageInfo(db, file);
  const perDevice = (s.dbBytes - s.freeBytes) / DEVICES;
  console.log(`# boyut: toplam ${(s.dbBytes / 1e6).toFixed(0)} MB, boş ${(s.freeBytes / 1e6).toFixed(0)} MB, cihaz başına ${(perDevice / 1e6).toFixed(1)} MB`);
  assert.ok(perDevice < 10e6, `cihaz başına ${(perDevice / 1e6).toFixed(1)} MB`);
});

test(`${DEVICES} cihaz x 1 yıl: ekranlar ve veri alma hızlı kalır`, async () => {
  // İlk açılış disk önbelleğini ısıtır (büyük yazmanın hemen ardından); ölçülen ikinci açılıştır.
  const [warm, warmMs] = await timed(() => buildApp(db, { serveUi: false, dbPath: file })); await warm.close();
  const [app, startMs] = await timed(() => buildApp(db, { serveUi: false, dbPath: file }));
  try {
    fast(warmMs < 15_000 && startMs < 3_000, `açılış ${warmMs.toFixed(0)} / ${startMs.toFixed(0)} ms`);
    const admin = await client(app);
    assert.equal((await admin.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: issueSetupToken(db) })).statusCode, 200);
    const times: Record<string, number> = {};
    for (const url of ['/api/dashboard', '/api/intervals', '/api/admin/storage', '/api/notifications']) {
      const r = await admin.call('GET', url); assert.equal(r.statusCode, 200, url + ' ' + r.body.slice(0, 200));
      times[url] = await best(() => admin.call('GET', url));
    }
    // Bir ajanın 1 dakikalık özeti (60 akış).
    const key = (await admin.call('POST', '/api/admin/agent-keys', { name: 'ölçek' })).json().key;
    const en = await app.inject({ method: 'POST', url: '/api/agent/v1/kayit', headers: { host }, payload: { enrollmentKey: key, machineId: 'olcek-yeni', hostname: 'YENI-PC' } });
    const auth = { host, authorization: `Bearer ${en.json().agentKey}` };
    let seq = 0; const t = Math.floor(now / 60_000) * 60;
    const flows = Array.from({ length: 60 }, (_, i) => ({ p: `uygulama${i % 7}.exe`, d: `20.0.${i}.1`, port: 443, proto: 'tcp', o: 1000 * i, i: 2000, c: 1 }));
    times['ajan verisi'] = await best(async () => {
      const r = await app.inject({ method: 'POST', url: '/api/agent/v1/telemetry', headers: auth, payload: { seq: ++seq, windows: [{ t, flows }] } });
      assert.equal(r.statusCode, 200, r.body);
    });
    console.log('# süreler (ms): ' + Object.entries(times).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', '));
    for (const [k, v] of Object.entries(times)) fast(v < (k === 'ajan verisi' ? 250 : 2_000), `${k} ${v.toFixed(0)} ms`);   // Güncelleme sırasında hizmet de çalışır: pay bırakıldı
  } finally { await app.close(); }
});

test(`${DEVICES} cihaz x 1 yıl: 13 aydan eski özetler silinir, boyut sabit kalır`, () => {
  const before = storageInfo(db, file);
  const later = runMaintenance(db, now + 40 * 86_400_000);
  assert.ok(later.deletedIntervals > 0, '13 aydan eski özetler silinmeli');
  const after = storageInfo(db, file);
  assert.ok(after.dbBytes <= before.dbBytes, 'silinen yer dosyadan geri verilmeli');
});
