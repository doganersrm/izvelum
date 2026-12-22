import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { totpAt, totpStep, hashPassword, verifyPassword, passwordProblem, base32Decode, base32Encode } from '../backend/src/security.ts';
import { evaluateRule, inWindow, normalizeParams, type DeviceDay } from '../backend/src/alerts.ts';
import { client, ADMIN, host } from './helpers.ts';
import { issueSetupToken, checkSetupToken } from '../backend/src/settings.ts';

const db = openDatabase(':memory:');
await seedDemo(db);
const app = await buildApp(db, { serveUi: false });
test.after(async () => { await app.close(); db.close(); });
const MB = 1_000_000;

test('şifre özeti doğrulanır, düz metin saklanmaz', async () => {
  const h = await hashPassword('Deneme-Sifre-1');
  assert.ok(h.startsWith('scrypt$') && !h.includes('Deneme'));
  assert.equal(await verifyPassword('Deneme-Sifre-1', h), true);
  assert.equal(await verifyPassword('deneme-sifre-1', h), false);
  assert.ok(passwordProblem('kisa1')); assert.ok(passwordProblem('sadeceharfler')); assert.equal(passwordProblem('uzun-ve-1-rakam'), null);
});

test('TOTP RFC 6238 test vektörüyle uyumludur', () => {
  // RFC 6238 Ek B, SHA1, gizli anahtar "12345678901234567890", T=59 s -> 94287082 (son 6 hane)
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(totpAt(secret, Math.floor(59 / 30)), '287082');
  assert.equal(totpAt(secret, Math.floor(1111111109 / 30)), '081804');
});

test('ilk kurulumdan önce veri kapalıdır; kurulum bir kez yapılır', async () => {
  const anon = await client(app);
  const state = (await anon.call('GET', '/api/auth/state')).json();
  assert.equal(state.setupRequired, true); assert.equal(state.account, null);
  assert.equal((await anon.call('GET', '/api/dashboard')).statusCode, 401);
  assert.equal((await anon.call('GET', '/api/intervals')).statusCode, 401);
  const setupToken = issueSetupToken(db);
  assert.equal((await anon.call('POST', '/api/auth/setup/check', { setupToken: 'yanlis-sifre' })).statusCode, 401);
  assert.equal((await anon.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: 'yanlis-sifre' })).statusCode, 401);
  assert.equal((await anon.call('POST', '/api/auth/setup', ADMIN)).statusCode, 400);
  assert.equal((await anon.call('POST', '/api/auth/setup/check', { setupToken })).statusCode, 200);
  assert.equal((await anon.call('POST', '/api/auth/setup', { ...ADMIN, setupToken, password: 'zayif' })).statusCode, 400);
  const ok = await anon.call('POST', '/api/auth/setup', { ...ADMIN, setupToken });
  assert.equal(ok.statusCode, 200); assert.equal(ok.json().account.role, 'admin');
  assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  assert.equal((await anon.call('GET', '/api/dashboard')).json().devices.length, 24);
  assert.equal(checkSetupToken(db, setupToken), false, 'kurulum şifresi tek kullanımlıktır');
  const again = await (await client(app)).call('POST', '/api/auth/setup', { ...ADMIN, setupToken, username: 'ikinci' });
  assert.equal(again.statusCode, 409);
  assert.equal((await anon.call('GET', '/api/alerts/rules')).json().length, 6);
});

test('hatalı şifre beş denemede hesabı kilitler', async () => {
  const a = await client(app), ip = '10.0.0.5';
  await (await login(ADMIN.username, ADMIN.password)).call('POST', '/api/admin/accounts', { username: 'kilit', displayName: 'Kilit', role: 'analyst', password: 'Gecici-Sifre-11' });
  for (let i = 0; i < 4; i++) assert.equal((await a.call('POST', '/api/auth/login', { username: 'kilit', password: 'yanlis-sifre-0' }, ip)).statusCode, 401);
  const locked = await a.call('POST', '/api/auth/login', { username: 'kilit', password: 'yanlis-sifre-0' }, ip);
  assert.equal(locked.statusCode, 401); assert.match(locked.json().error, /kilitlendi/);
  assert.equal((await a.call('POST', '/api/auth/login', { username: 'kilit', password: 'Gecici-Sifre-11' }, ip)).statusCode, 423);
  assert.equal((await a.call('POST', '/api/auth/login', { username: 'yok', password: 'x' }, ip)).statusCode, 401);
});

async function login(username: string, password: string, ip = '10.0.0.' + Math.floor(Math.random() * 200 + 20)) {
  const c = await client(app);
  const r = await c.call('POST', '/api/auth/login', { username, password }, ip);
  assert.equal(r.statusCode, 200, r.body);
  return c;
}

test('iki adımlı doğrulama QR ile açılır, girişte kod ister ve kod tekrar kullanılamaz', async () => {
  const me = await login(ADMIN.username, ADMIN.password);
  const setup = (await me.call('POST', '/api/me/mfa/setup')).json();
  assert.match(setup.qr, /^data:image\/svg\+xml;base64,/); assert.match(setup.url, /^otpauth:\/\/totp\//);
  assert.equal((await me.call('POST', '/api/me/mfa/enable', { code: '000000' })).statusCode, 400);
  const code = totpAt(setup.secret, totpStep());
  assert.equal((await me.call('POST', '/api/me/mfa/enable', { code })).json().mfaEnabled, true);

  const c = await client(app);
  const first = await c.call('POST', '/api/auth/login', ADMIN && { username: ADMIN.username, password: ADMIN.password }, '10.0.1.1');
  assert.deepEqual(first.json(), { mfaRequired: true });
  assert.equal((await c.call('GET', '/api/dashboard')).statusCode, 401);
  assert.equal((await c.call('POST', '/api/auth/mfa', { code }, '10.0.1.1')).statusCode, 401, 'aynı adımdaki kod ikinci kez kullanılamaz');
  const next = totpAt(setup.secret, totpStep() + 1);
  assert.equal((await c.call('POST', '/api/auth/mfa', { code: next }, '10.0.1.1')).statusCode, 200);
  assert.equal((await c.call('GET', '/api/dashboard')).statusCode, 200);
  // Kapatmak şifre ister.
  assert.equal((await c.call('POST', '/api/me/mfa/disable', { password: 'yanlis' })).statusCode, 400);
  assert.equal((await c.call('POST', '/api/me/mfa/disable', { password: ADMIN.password })).json().mfaEnabled, false);
});

test('analist yalnız atanan grup ve cihazları görür; yönetim uçları kapalıdır', async () => {
  const adm = await login(ADMIN.username, ADMIN.password);
  const groups = (await adm.call('POST', '/api/admin/groups', { name: 'Sunucular', description: 'Altyapı', devices: [20, 21, 22] })).json();
  const g = groups.find((x: { name: string }) => x.name === 'Sunucular');
  assert.deepEqual(g.devices, [20, 21, 22]);
  const created = await adm.call('POST', '/api/admin/accounts', { username: 'ayse', displayName: 'Ayşe', role: 'analyst', password: 'Gecici-Sifre-22', groups: [g.id], devices: [2] });
  assert.equal(created.statusCode, 200);
  assert.equal((await adm.call('POST', '/api/admin/accounts', { username: 'AYSE', displayName: 'Kopya', role: 'analyst', password: 'Gecici-Sifre-22' })).statusCode, 409);

  const ay = await login('ayse', 'Gecici-Sifre-22');
  const blocked = await ay.call('GET', '/api/dashboard');
  assert.equal(blocked.statusCode, 403); assert.equal(blocked.json().code, 'password_change_required');
  assert.equal((await ay.call('POST', '/api/me/password', { current: 'Gecici-Sifre-22', next: 'Yeni-Sifre-2026' })).statusCode, 200);
  const dash = (await ay.call('GET', '/api/dashboard')).json();
  assert.deepEqual(dash.devices.map((d: { id: number }) => d.id), [2, 20, 21, 22]);
  assert.ok(dash.anomalies.every((a: { deviceId: number }) => [2, 20, 21, 22].includes(a.deviceId)));
  const series = (await ay.call('GET', '/api/intervals')).json();
  assert.equal(series.devices.length, 4); assert.equal(series.raw[1], undefined);
  // DEPO-07 olayı (id 1) görünmüyor; karar da verilemez.
  assert.equal((await ay.call('POST', '/api/anomalies/1/decisions', { decision: 'Şüpheli', note: '', expectedVersion: 0 })).statusCode, 404);
  for (const [m, u] of [['GET', '/api/admin/accounts'], ['POST', '/api/admin/groups'], ['POST', '/api/admin/alerts/rules']] as const)
    assert.equal((await ay.call(m, u, m === 'POST' ? { name: 'x', kind: 'high_volume', severity: 'Orta' } : undefined)).statusCode, 403, u);
  // Yönetici son yöneticiyi düşüremez.
  const me = (await adm.call('GET', '/api/me')).json();
  assert.equal((await adm.call('PATCH', `/api/admin/accounts/${me.id}`, { role: 'analyst' })).statusCode, 409);
});

test('alarm kuralı bildirim üretir; bildirimler görünürlüğe göre süzülür ve okundu işaretlenir', async () => {
  const adm = await login(ADMIN.username, ADMIN.password);
  const rules = (await adm.call('POST', '/api/admin/alerts/rules', { name: 'Çok büyük gönderim', kind: 'high_volume', params: { thresholdMB: 400 }, severity: 'Yüksek' })).json();
  const rule = rules.find((r: { name: string }) => r.name === 'Çok büyük gönderim');
  assert.deepEqual(rule.params, { thresholdMB: 400 });
  assert.equal((await adm.call('POST', '/api/admin/alerts/rules', { name: 'Hatalı', kind: 'passive_hours', params: { from: '22:10', to: '07:00' }, severity: 'Orta' })).statusCode, 400);
  const notes = (await adm.call('GET', '/api/notifications')).json();
  const mine = notes.items.filter((n: { ruleId: number }) => n.ruleId === rule.id);
  assert.equal(mine.length, 1); assert.equal(mine[0].device, 'DEPO-07'); assert.equal(mine[0].slot, 57);
  assert.match(mine[0].body, /480 MB/);
  // Analist DEPO-07'yi görmez.
  const ay = await login('ayse', 'Yeni-Sifre-2026');
  const theirs = (await ay.call('GET', '/api/notifications')).json();
  assert.ok(theirs.items.every((n: { deviceId: number }) => [2, 20, 21, 22].includes(n.deviceId)));
  // Okundu
  const before = notes.unread;
  await adm.call('POST', '/api/notifications/read', { ids: [mine[0].id] });
  assert.equal((await adm.call('GET', '/api/notifications')).json().unread, before - 1);
  await adm.call('POST', '/api/notifications/read', { all: true });
  assert.equal((await adm.call('GET', '/api/notifications')).json().unread, 0);
  // Kural kapatılınca bildirimleri kalkar.
  await adm.call('PATCH', `/api/admin/alerts/rules/${rule.id}`, { enabled: false });
  assert.equal((await adm.call('GET', '/api/notifications')).json().items.filter((n: { ruleId: number }) => n.ruleId === rule.id).length, 0);
});

test('çıkış oturumu sonlandırır; CSRF olmadan yazma reddedilir', async () => {
  const c = await login(ADMIN.username, ADMIN.password);
  assert.equal((await c.call('POST', '/api/auth/logout')).statusCode, 200);
  assert.equal((await c.call('GET', '/api/me')).statusCode, 401);
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { host, origin: 'http://127.0.0.1:4310' }, payload: { username: ADMIN.username, password: ADMIN.password } });
  assert.equal(r.statusCode, 403);
});

const day = (slots: Array<number | null>, median: Array<number | null> = Array(96).fill(null)): DeviceDay => ({ id: 1, name: 'SRV', slots, median, anomalies: [] });
test('pasif saat penceresi gece yarısını aşar ve yalnız eşiği geçen aralıkları sayar', () => {
  assert.equal(inWindow(90, '22:00', '07:00'), true); assert.equal(inWindow(10, '22:00', '07:00'), true); assert.equal(inWindow(40, '22:00', '07:00'), false);
  assert.equal(inWindow(40, '09:00', '12:00'), true);
  const slots = Array(96).fill(1 * MB); slots[8] = 9 * MB; slots[92] = 6 * MB; slots[50] = 80 * MB;
  const hit = evaluateRule({ kind: 'passive_hours', name: 'Pasif', params: normalizeParams('passive_hours', { from: '22:00', to: '07:00', minMB: 5 }) }, day(slots));
  assert.ok(hit); assert.equal(hit.slot, 8); assert.match(hit.body, /2 aralıkta toplam 15 MB/);
  assert.equal(evaluateRule({ kind: 'passive_hours', name: 'P', params: { from: '22:00', to: '07:00', minMB: 50 } }, day(slots)), null);
});
test('yüksek kullanım olağanın katına ve en az hacme bakar', () => {
  const slots = Array(96).fill(2 * MB), median = Array(96).fill(2 * MB);
  slots[30] = 30 * MB; slots[31] = 9 * MB;
  const hit = evaluateRule({ kind: 'high_usage', name: 'K', params: normalizeParams('high_usage', { ratio: 4, minMB: 10 }) }, day(slots, median));
  assert.ok(hit); assert.equal(hit.slot, 30); assert.match(hit.body, /^1 aralıkta/);
  assert.equal(evaluateRule({ kind: 'daily_total', name: 'G', params: { thresholdMB: 1000 } }, day(slots)), null);
  assert.ok(evaluateRule({ kind: 'daily_total', name: 'G', params: { thresholdMB: 200 } }, day(slots)));
});
