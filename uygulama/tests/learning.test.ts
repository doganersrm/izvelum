// Ajan verisinden olağan davranış, puanlı olay, yeni program ve sessiz ajan kuralları, raporlar ve grup adının bölge olarak görünmesi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { issueSetupToken } from '../backend/src/settings.ts';
import { analyseAgents } from '../backend/src/learning.ts';
import { evaluateAlerts } from '../backend/src/alerts.ts';
import { client, ADMIN, host } from './helpers.ts';

const db = openDatabase(':memory:');
await seedDemo(db);
const app = await buildApp(db, { serveUi: false });
const admin = await client(app);
assert.equal((await admin.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: issueSetupToken(db) })).statusCode, 200);
test.after(async () => { await app.close(); db.close(); });

const OFFSET = 3 * 3_600_000, DAY = 86_400_000, SLOT = 900_000, MB = 1_000_000;
const enroll = async (machineId: string, hostname: string) => {
  const key = (await admin.call('POST', '/api/admin/agent-keys', { name: hostname })).json().key as string;
  const r = await app.inject({ method: 'POST', url: '/api/agent/v1/kayit', headers: { host, 'content-type': 'application/json' },
    payload: { enrollmentKey: key, machineId, hostname, os: 'Windows 11 Pro', agentVersion: '0.2.0', chassis: 'desktop' } });
  assert.equal(r.statusCode, 200, r.body);
  const dev = db.prepare('SELECT id,organization_id org,site_id site FROM devices WHERE name=?').get(hostname) as { id: number; org: number; site: number };
  return { ...dev, agentKey: r.json().agentKey as string, agentId: r.json().agentId as string };
};

test('ajan verisi: 12 günlük geçmişten olağan öğrenilir; yeni alan adına, yeni programla büyük gönderim puanlı olay açar', async () => {
  const pc = await enroll('OGRENME-0001', 'MUH-OGRENME');
  // Geçmiş 12 gün: mesai saatinde (09:00–17:00) her 15 dakikada 1 MB, aynı alan adına; geceleri trafik yok.
  const anchor = Math.floor((Date.now() + OFFSET) / DAY);
  const ins = db.prepare('INSERT INTO time_intervals(organization_id,site_id,device_id,start_utc,complete,bytes_out,flows_json) VALUES(?,?,?,?,1,?,?)');
  const flows = JSON.stringify([{ dst: '10.0.0.5', proto: 'tcp', port: 443, bytes_out: MB, host: 'ofis.example' }]);
  for (let d = 1; d <= 12; d++) for (let k = 36; k < 68; k++) ins.run(pc.org, pc.site, pc.id, new Date((anchor - d) * DAY - OFFSET + k * SLOT).toISOString(), MB, flows);
  db.prepare('INSERT INTO device_programs(device_id,process,first_slot,last_slot) VALUES(?,?,?,?)').run(pc.id, 'outlook.exe', Math.floor(((anchor - 12) * DAY - OFFSET) / 1000), Math.floor(((anchor - 1) * DAY - OFFSET) / 1000));

  const t = Math.floor(Date.now() / 60_000) * 60;
  const sent = await app.inject({ method: 'POST', url: '/api/agent/v1/telemetry', headers: { host, 'content-type': 'application/json', authorization: `Bearer ${pc.agentKey}` },
    payload: { seq: 1, windows: [{ t, flows: [{ p: 'Rclone.exe', d: '198.51.100.7', h: 'cikis.example', port: 8443, proto: 'tcp', o: 300 * MB, i: 1000, c: 4 }] }] } });
  assert.equal(sent.statusCode, 200, sent.body);
  analyseAgents(db, pc.org); evaluateAlerts(db, pc.org);

  const board = (await admin.call('GET', '/api/dashboard')).json();
  const dev = board.devices.find((d: { id: number }) => d.id === pc.id);
  assert.equal(dev.learning, false, '10 günden fazla geçmiş varsa öğrenme biter');
  assert.equal(dev.status, 'İncelenecek');
  const events = board.anomalies.filter((a: { deviceId: number }) => a.deviceId === pc.id);
  const scored = events.find((a: { rule?: unknown }) => !a.rule);
  assert.ok(scored, 'puanlı olay açılmalı');
  assert.match(scored.code, /^IZ-\d+$/);
  const facts = scored.facts.map(([f]: [string]) => f);
  assert.ok(facts.includes('destination') && facts.includes('service'), JSON.stringify(facts));
  assert.equal(scored.flows[0].host, 'cikis.example');
  assert.equal(scored.observed, 300 * MB);
  // Aynı aralık için ikinci (kural) olay açılmaz; yeni program kuralı ise bildirimini ve olayını yazar.
  assert.equal(events.filter((a: { k: number; rule?: { name: string } }) => a.k === scored.k && a.rule?.name === 'Yüksek boyut').length, 0);
  const notes = (await admin.call('GET', '/api/notifications')).json().items.filter((n: { deviceId: number }) => n.deviceId === pc.id);
  const prog = notes.find((n: { title: string }) => n.title.endsWith('Yeni program'));
  assert.ok(prog, JSON.stringify(notes.map((n: { title: string }) => n.title)));
  assert.match(prog.body, /rclone\.exe/);
  assert.doesNotMatch(prog.body, /outlook/);

  // Analiz tekrar çalışınca olay çoğalmaz.
  analyseAgents(db, pc.org);
  const again = (await admin.call('GET', '/api/dashboard')).json().anomalies.filter((a: { deviceId: number; rule?: unknown }) => a.deviceId === pc.id && !a.rule);
  assert.equal(again.length, 1);
});

test('sessizleşen ajan: süre aşılınca bildirim gelir; iptal edilmiş ajan için gelmez', async () => {
  const pc = await enroll('SESSIZ-0001', 'DEPO-SESSIZ');
  db.prepare('UPDATE agent_credentials SET last_seen_utc=? WHERE agent_id=?').run(new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString(), pc.agentId);
  evaluateAlerts(db, pc.org);
  const note = (await admin.call('GET', '/api/notifications')).json().items.find((n: { deviceId: number; title: string }) => n.deviceId === pc.id && n.title.endsWith('Sessizleşen ajan'));
  assert.ok(note); assert.match(note.body, /3 saat 1 dakikadır veri göndermiyor/);
  const quiet = await enroll('SESSIZ-0002', 'IPTAL-SESSIZ');
  db.prepare('UPDATE agent_credentials SET last_seen_utc=?,revoked_at_utc=? WHERE agent_id=?').run(new Date(Date.now() - 5 * 3_600_000).toISOString(), new Date().toISOString(), quiet.agentId);
  evaluateAlerts(db, pc.org);
  assert.equal((await admin.call('GET', '/api/notifications')).json().items.some((n: { deviceId: number }) => n.deviceId === quiet.id), false);
  // Kural süresi doğrulanır.
  assert.equal((await admin.call('POST', '/api/admin/alerts/rules', { name: 'Kısa', kind: 'agent_silent', params: { minutes: 5 }, severity: 'Düşük' })).statusCode, 400);
});

test('rapor: dönem toplamları, en çok gönderen cihaz, program ve alan adı', async () => {
  const r = await admin.call('GET', '/api/reports?days=7');
  assert.equal(r.statusCode, 200, r.body);
  const rep = r.json();
  assert.equal(rep.daily.length, 7);
  assert.ok(rep.totals.bytesOut >= 300 * MB);
  assert.ok(rep.totals.events >= 1);
  const today = rep.daily[6];
  assert.ok(today.events >= 1 && today.bytes >= 300 * MB, JSON.stringify(today));
  // Saatlik yoğunluk günlük toplamla tutarlı; günün en çok göndereni ve önceki dönem var.
  assert.equal(rep.hours.length, 7); assert.equal(rep.hours[6].length, 24);
  assert.equal(rep.hours[6].reduce((a: number, b: number) => a + b, 0), today.bytes);
  assert.ok(today.devices >= 1 && today.top[0].bytes > 0, JSON.stringify(today.top));
  assert.equal(typeof rep.previous.bytesOut, 'number'); assert.equal(typeof rep.previous.events, 'number');
  assert.equal(rep.programs[0].name, 'rclone.exe');
  assert.equal(rep.domains[0].name, 'cikis.example');
  assert.equal((await admin.call('GET', '/api/reports?days=30')).json().daily.length, 30);
  assert.equal((await admin.call('GET', '/api/reports?days=5')).statusCode, 400);
  // Pilot ölçümleri: bir olay yanlış alarm olarak kapatılınca oran ve karar süresi hesaplanır.
  assert.equal(rep.pilot.events, rep.totals.events); assert.equal(rep.pilot.closed + rep.pilot.open, rep.pilot.events);
  const ev = (await admin.call('GET', '/api/dashboard')).json().anomalies.find((a: { id: number }) => a.id === rep.topEvents[0].id);
  assert.equal((await admin.call('POST', `/api/anomalies/${ev.id}/decisions`, { decision: 'Yanlış alarm', note: 'pilot testi', expectedVersion: ev.decisionVersion })).statusCode, 200);
  const p = (await admin.call('GET', '/api/reports?days=7')).json().pilot;
  assert.ok(p.falseAlarms >= 1 && p.closed >= p.falseAlarms, JSON.stringify(p));
  assert.equal(p.falseAlarmRate, p.falseAlarms / p.closed);
  assert.equal(typeof p.medianDecisionMin, 'number'); assert.ok(p.medianDecisionMin >= 0);
});

test('grup = bölge: gruba eklenen cihaz grup adıyla görünür; grupsuz ajan cihazı Tanımsız', async () => {
  const board = (await admin.call('GET', '/api/dashboard')).json();
  const pc = board.devices.find((d: { name: string }) => d.name === 'DEPO-SESSIZ');
  assert.equal(pc.zone, 'Tanımsız');
  assert.equal((await admin.call('POST', '/api/admin/groups', { name: 'BT', devices: [pc.id] })).statusCode, 200);
  assert.equal((await admin.call('GET', '/api/dashboard')).json().devices.find((d: { id: number }) => d.id === pc.id).zone, 'BT');
});
