// Gerçek ajan uçları: kurulum anahtarı, kayıt, özet veri (gzip), tekrar gönderim, iptal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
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

const agent = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, headers: { host, 'content-type': 'application/json', ...headers }, payload: payload as object });
const minute = () => { const t = Math.floor(Date.now() / 1000); return t - (t % 60); };

let enrollKey = '', agentKey = '', agentId = '';

test('kurulum anahtarı yalnız yöneticiye ve bir kez gösterilir', async () => {
  const r = await admin.call('POST', '/api/admin/agent-keys', { name: 'GPO 2026', expiresDays: 365 });
  assert.equal(r.statusCode, 200);
  enrollKey = r.json().key; assert.match(enrollKey, /^izv_[A-Za-z0-9_-]{43}$/);
  const list = (await admin.call('GET', '/api/admin/agent-keys')).json();
  assert.equal(list.length, 1); assert.equal(JSON.stringify(list).includes(enrollKey), false);
  const anon = await app.inject({ method: 'GET', url: '/api/admin/agent-keys', headers: { host } });
  assert.equal(anon.statusCode, 401);
});

test('ajan kurulum anahtarıyla kaydolur, yanlış anahtar reddedilir', async () => {
  const body = { machineId: 'A1B2C3D4-0000-1111-2222-333344445555', hostname: 'MUH-PC-01', domain: 'sirket.local', os: 'Windows 11 Pro', agentVersion: '0.1.0', chassis: 'laptop', ips: ['127.0.0.1', '10.0.0.21'] };
  assert.equal((await agent('/api/agent/v1/kayit', { ...body, enrollmentKey: 'izv_yanlis_anahtar_000000000000000000000000000' })).statusCode, 403);
  const r = await agent('/api/agent/v1/kayit', { ...body, enrollmentKey: enrollKey });
  assert.equal(r.statusCode, 200, r.body);
  ({ agentKey, agentId } = r.json());
  const dev = db.prepare("SELECT name,ip_address,kind FROM devices WHERE external_id='ajan:a1b2c3d4-0000-1111-2222-333344445555'").get() as { name: string; ip_address: string; kind: string };
  assert.deepEqual({ ...dev }, { name: 'MUH-PC-01', ip_address: '10.0.0.21', kind: 'Dizüstü' });
  // Aynı bilgisayar yeniden kurulursa aynı cihaz ve ajan kimliği kullanılır, eski anahtar geçersiz olur.
  const again = await agent('/api/agent/v1/kayit', { ...body, enrollmentKey: enrollKey });
  assert.equal(again.json().agentId, agentId);
  assert.equal((await agent('/api/agent/v1/telemetry', { seq: 1, windows: [] }, { authorization: `Bearer ${agentKey}` })).statusCode, 401);
  agentKey = again.json().agentKey;
  assert.equal((db.prepare("SELECT count(*) n FROM devices WHERE name='MUH-PC-01'").get() as { n: number }).n, 1);
});

test('özet veri 15 dakikalık dilime toplanır; gzip kabul edilir; tekrar gönderim sayılmaz', async () => {
  const t = minute();
  const w = (s: number, o: number) => ({ t: s, flows: [
    { p: 'chrome.exe', d: '142.250.187.110', h: 'google.com', port: 443, proto: 'tcp', o, i: o * 4, c: 3 },
    { p: 'Teams.exe', d: '52.112.0.10', port: 3478, proto: 'udp', o: 1000, i: 500, c: 1 }], dns: [{ n: 'Google.com', c: 2 }] });
  const auth = { authorization: `Bearer ${agentKey}` };
  const r1 = await agent('/api/agent/v1/telemetry', { seq: 1, hostname: 'MUH-PC-01', windows: [w(t - 60, 5000), w(t, 7000)] }, auth);
  assert.equal(r1.statusCode, 200, r1.body); assert.equal(r1.json().accepted, 4);
  const gz = await app.inject({ method: 'POST', url: '/api/agent/v1/telemetry', headers: { host, ...auth, 'content-type': 'application/json', 'content-encoding': 'gzip' }, payload: gzipSync(JSON.stringify({ seq: 2, windows: [w(t, 3000)] })) });
  assert.equal(gz.statusCode, 200, gz.body);
  const dup = await agent('/api/agent/v1/telemetry', { seq: 2, windows: [w(t, 3000)] }, auth);
  assert.equal(dup.json().duplicate, true);
  const dev = (db.prepare("SELECT id FROM devices WHERE name='MUH-PC-01'").get() as { id: number }).id;
  const chrome = db.prepare("SELECT sum(bytes_out) o, sum(conns) c FROM flow_details WHERE device_id=? AND process='chrome.exe'").get(dev) as { o: number; c: number };
  assert.deepEqual({ ...chrome }, { o: 15000, c: 9 });
  const total = db.prepare('SELECT sum(bytes_out) v FROM time_intervals WHERE device_id=?').get(dev) as { v: number };
  assert.equal(total.v, 15000 + 3000);
  const flows = JSON.parse((db.prepare('SELECT flows_json f FROM time_intervals WHERE device_id=? ORDER BY start_utc DESC LIMIT 1').get(dev) as { f: string }).f);
  assert.equal(flows[0].dst, '142.250.187.110');
  assert.equal((db.prepare('SELECT sum(count) n FROM dns_details WHERE device_id=? AND name=?').get(dev, 'google.com') as { n: number }).n, 6);
});

test('bozuk gövde, sahte anahtar ve sıkıştırma bombası reddedilir', async () => {
  assert.equal((await agent('/api/agent/v1/telemetry', { seq: 3, windows: [] }, { authorization: `Bearer ${agentId}.sahteanahtarsahteanahtarsahte` })).statusCode, 401);
  assert.equal((await agent('/api/agent/v1/telemetry', { seq: 3, windows: [{ t: minute(), flows: [{ p: 'x', d: '1.1.1.1', port: 1, proto: 'icmp', o: 1, i: 1, c: 1 }] }] }, { authorization: `Bearer ${agentKey}` })).statusCode, 400);
  const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, 32));
  const r = await app.inject({ method: 'POST', url: '/api/agent/v1/telemetry', headers: { host, authorization: `Bearer ${agentKey}`, 'content-type': 'application/json', 'content-encoding': 'gzip' }, payload: bomb });
  assert.equal(r.statusCode, 413);
});

test('ajan listesi ve iptal: iptal edilen ajan veri gönderemez ve kendini yeniden kaydedemez', async () => {
  const list = (await admin.call('GET', '/api/admin/agents')).json();
  assert.equal(list.length, 1); assert.equal(list[0].status, 'çevrimiçi'); assert.equal(list[0].agentVersion, '0.1.0');
  assert.equal((await admin.call('POST', `/api/admin/agents/${agentId}/revoke`)).statusCode, 200);
  const r = await agent('/api/agent/v1/telemetry', { seq: 10, windows: [] }, { authorization: `Bearer ${agentKey}` });
  assert.equal(r.statusCode, 401); assert.equal(r.json().code, 'revoked');
  const re = await agent('/api/agent/v1/kayit', { enrollmentKey: enrollKey, machineId: 'A1B2C3D4-0000-1111-2222-333344445555', hostname: 'MUH-PC-01' });
  assert.equal(re.statusCode, 403);
  assert.equal((await admin.call('POST', `/api/admin/agents/${agentId}/restore`)).statusCode, 200);
  assert.equal((await agent('/api/agent/v1/telemetry', { seq: 10, windows: [] }, { authorization: `Bearer ${agentKey}` })).statusCode, 200);
});

test('iptal edilen kurulum anahtarıyla yeni kayıt yapılamaz', async () => {
  const keys = (await admin.call('GET', '/api/admin/agent-keys')).json();
  assert.equal((await admin.call('POST', `/api/admin/agent-keys/${keys[0].id}/revoke`)).statusCode, 200);
  const r = await agent('/api/agent/v1/kayit', { enrollmentKey: enrollKey, machineId: 'yeni-makine', hostname: 'YENI-PC' });
  assert.equal(r.statusCode, 403);
});

test('iptal edilen anahtar listeden hemen kalkar', async () => {
  const id = (await admin.call('POST', '/api/admin/agent-keys', { name: 'Silinecek' })).json().id as number;
  assert.equal((await admin.call('POST', `/api/admin/agent-keys/${id}/revoke`)).statusCode, 200);
  const list = (await admin.call('GET', '/api/admin/agent-keys')).json() as Array<{ id: number; revokedAtUtc: string | null }>;
  assert.equal(list.some((k) => k.id === id), false);
  assert.equal(list.some((k) => k.revokedAtUtc), false);
  assert.equal((await admin.call('POST', `/api/admin/agent-keys/${id}/revoke`)).statusCode, 404);
});

test('IPv4 adresi ::ffff: öneki olmadan gösterilir', async () => {
  const { plainIp } = await import('../backend/src/agents.ts');
  assert.equal(plainIp('::ffff:192.168.10.20'), '192.168.10.20');
  assert.equal(plainIp('fe80::1'), 'fe80::1');
  assert.equal(plainIp('10.0.0.5'), '10.0.0.5');
});

test('ajan IP bildirmezse cihaz IP bağlantının geldiği adrestir; taban çizgisi yoksa öğreniyor', async () => {
  const key = (await admin.call('POST', '/api/admin/agent-keys', { name: 'IP' })).json().key as string;
  const r = await app.inject({ method: 'POST', url: '/api/agent/v1/kayit', remoteAddress: '::ffff:192.168.10.77', headers: { host, 'content-type': 'application/json' },
    payload: { enrollmentKey: key, machineId: 'IP-TEST-0001', hostname: 'URETIM-GUVENLIK', os: 'Windows 11 Pro', agentVersion: '0.2.0', chassis: 'desktop' } });
  assert.equal(r.statusCode, 200, r.body);
  const dev = (await admin.call('GET', '/api/dashboard')).json().devices.find((d: { name: string }) => d.name === 'URETIM-GUVENLIK');
  assert.equal(dev.ip, '192.168.10.77');
  assert.equal(dev.status, 'Öğreniyor');
  assert.equal(dev.zone, 'Tanımsız', 'bölge seçilmeden kurulan cihaz örnek verinin bölgesine düşmez');
});

test('cihaz trafiği: program, hedef, port ve DNS ayrıntısı döner; geçersiz aralık reddedilir', async () => {
  const dev = (await admin.call('GET', '/api/dashboard')).json().devices.find((d: { name: string }) => d.name === 'MUH-PC-01');
  const from = new Date(Date.now() - 3_600_000).toISOString(), to = new Date(Date.now() + 900_000).toISOString();
  const r = await admin.call('GET', `/api/devices/${dev.id}/traffic?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.equal(r.statusCode, 200, r.body);
  const t = r.json();
  assert.equal(t.source, 'detail');
  const chrome = t.flows.find((f: { process: string }) => f.process === 'chrome.exe');
  assert.ok(chrome); assert.equal(chrome.host, 'google.com'); assert.equal(chrome.port, 443); assert.ok(chrome.out > 0);
  assert.ok(t.dns.some((d: { name: string }) => d.name === 'google.com'));
  assert.equal(t.totals.flows, t.flows.length);
  const bad = await admin.call('GET', `/api/devices/${dev.id}/traffic?from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}`);
  assert.equal(bad.statusCode, 400);
  assert.equal((await admin.call('GET', `/api/devices/999999/traffic?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).statusCode, 404);
});

test('alarm kuralına takılan cihaz için olay açılır; kural değişince kararsız olay kalkar, kararlı olay kalır', async () => {
  const key = (await admin.call('POST', '/api/admin/agent-keys', { name: 'Kural' })).json().key as string;
  const reg = await agent('/api/agent/v1/kayit', { enrollmentKey: key, machineId: 'KURAL-TEST-0001', hostname: 'KURAL-PC', os: 'Windows 11 Pro', agentVersion: '0.2.0', chassis: 'desktop' });
  assert.equal(reg.statusCode, 200, reg.body);
  const auth = { authorization: `Bearer ${reg.json().agentKey}` };
  const sent = await agent('/api/agent/v1/telemetry', { seq: 1, windows: [{ t: minute(), flows: [{ p: 'backup.exe', d: '203.0.113.9', port: 443, proto: 'tcp', o: 3_000_000, i: 1000, c: 2 }] }] }, auth);
  assert.equal(sent.statusCode, 200, sent.body);

  const created = await admin.call('POST', '/api/admin/alerts/rules', { name: 'Büyük gönderim', kind: 'high_volume', params: { thresholdMB: 2 }, severity: 'Yüksek' });
  assert.equal(created.statusCode, 200, created.body);
  const ruleId = created.json().find((r: { name: string }) => r.name === 'Büyük gönderim').id as number;
  const board = (await admin.call('GET', '/api/dashboard')).json();
  const dev = board.devices.find((d: { name: string }) => d.name === 'KURAL-PC');
  const ev = board.anomalies.find((a: { deviceId: number }) => a.deviceId === dev.id);
  assert.ok(ev, 'kural olayı olay defterinde olmalı');
  assert.match(ev.code, /^AK-\d+$/);
  assert.equal(ev.rule.name, 'Büyük gönderim'); assert.match(ev.rule.detail, /2 MB eşiğini aştı/);
  assert.equal(ev.priority, 'Yüksek'); assert.equal(ev.status, 'Açık'); assert.equal(ev.observed, 3_000_000);
  assert.ok(ev.k >= 0 && ev.k < 96);
  assert.equal(ev.flows[0].dst, '203.0.113.9');
  assert.equal(dev.status, 'İncelenecek', 'açık olay öğrenme durumunun önüne geçer');

  // Eşik yükselince cihaz artık takılmıyor: kararı olmayan olay kalkar.
  assert.equal((await admin.call('PATCH', `/api/admin/alerts/rules/${ruleId}`, { params: { thresholdMB: 50 } })).statusCode, 200);
  assert.equal((await admin.call('GET', '/api/dashboard')).json().anomalies.some((a: { deviceId: number }) => a.deviceId === dev.id), false);

  // Analist karar verdiyse olay kural değişse de silinmez.
  await admin.call('PATCH', `/api/admin/alerts/rules/${ruleId}`, { params: { thresholdMB: 2 } });
  const again = (await admin.call('GET', '/api/dashboard')).json().anomalies.find((a: { deviceId: number }) => a.deviceId === dev.id);
  assert.equal((await admin.call('POST', `/api/anomalies/${again.id}/decisions`, { decision: 'Planlı işlem', note: 'Yedekleme', expectedVersion: 0 })).statusCode, 200);
  await admin.call('PATCH', `/api/admin/alerts/rules/${ruleId}`, { params: { thresholdMB: 50 } });
  const kept = (await admin.call('GET', '/api/dashboard')).json().anomalies.find((a: { deviceId: number }) => a.deviceId === dev.id);
  assert.equal(kept.status, 'Planlı işlem');
  // Kural silinse de olay ve kural adı kalır.
  assert.equal((await admin.call('DELETE', `/api/admin/alerts/rules/${ruleId}`)).statusCode, 200);
  assert.equal((await admin.call('GET', '/api/dashboard')).json().anomalies.find((a: { id: number }) => a.id === kept.id).rule.name, 'Büyük gönderim');
});

test('cihaz verisi silme: önce iptal gerekir, sonra tüm kayıtlar gider ve ajan tanınmaz', async () => {
  const dev = (db.prepare("SELECT id FROM devices WHERE name='MUH-PC-01'").get() as { id: number }).id;
  assert.equal((await admin.call('POST', `/api/admin/devices/${dev}/delete`, { confirm: 'SİL' })).statusCode, 409);
  assert.equal((await admin.call('POST', `/api/admin/devices/${dev}/delete`, { confirm: 'evet' })).statusCode, 400);
  assert.equal((await admin.call('POST', `/api/admin/agents/${agentId}/revoke`)).statusCode, 200);
  const r = await admin.call('POST', `/api/admin/devices/${dev}/delete`, { confirm: 'SİL' });
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().devices, 1);
  for (const t of ['devices', 'time_intervals', 'flow_details', 'dns_details', 'agents', 'anomalies']) {
    const col = t === 'devices' ? 'id' : 'device_id';
    assert.equal((db.prepare(`SELECT count(*) n FROM ${t} WHERE ${col}=?`).get(dev) as { n: number }).n, 0, t);
  }
  assert.equal((db.prepare('SELECT count(*) n FROM agent_credentials WHERE agent_id=?').get(agentId) as { n: number }).n, 0);
  const t = await agent('/api/agent/v1/telemetry', { seq: 11, windows: [] }, { authorization: `Bearer ${agentKey}` });
  assert.equal(t.statusCode, 401); assert.equal(t.json().code, 'unknown');
  assert.equal((db.prepare("SELECT count(*) n FROM audit_logs WHERE action='device.deleted' AND entity_id=?").get(String(dev)) as { n: number }).n, 1);
  assert.equal((await admin.call('POST', `/api/admin/devices/${dev}/delete`, { confirm: 'SİL' })).statusCode, 404);
});
