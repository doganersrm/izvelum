// Geçmiş günler, takvim, karar bilgisi ve toplu karar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { issueSetupToken } from '../backend/src/settings.ts';
import { median } from '../analysis/src/engine.ts';
import { buildModel, dayOf, eventMatches, homeEvents, inTab, isActive, shiftDay } from '../frontend/src/model.ts';
import type { AnomalySummary, CalendarResponse, DashboardResponse, IntervalsResponse } from '../shared/contracts.ts';
import { client, ADMIN } from './helpers.ts';

const db = openDatabase(':memory:');
await seedDemo(db);
const app = await buildApp(db, { serveUi: false }), admin = await client(app);
assert.equal((await admin.call('POST', '/api/auth/setup', { ...ADMIN, setupToken: issueSetupToken(db) })).statusCode, 200);
test.after(async () => { await app.close(); db.close(); });
const get = async <T>(url: string): Promise<T> => { const r = await admin.call('GET', url); assert.equal(r.statusCode, 200, r.body); return r.json() as T; };
const dash = () => get<DashboardResponse>('/api/dashboard'), series = (day?: string) => get<IntervalsResponse>('/api/intervals' + (day ? `?day=${day}` : ''));

test('geçmiş gün istenince seri o günle biter; medyan yalnız önceki 14 günden gelir', async () => {
  const now = await series(), day = now.days[13]!, past = await series(day);
  assert.equal(past.days[14], day); assert.equal(past.latest, now.latest); assert.equal(past.days.length, 15);
  const a = now.devices[0]!, b = past.devices.find((x) => x.deviceId === a.deviceId)!;
  assert.deepEqual(b.rows[14], a.rows[13]);
  const k = 40, before = b.rows.slice(0, 14).map((r) => r[k]).filter((x): x is number => x != null);
  assert.equal(b.counts[k], before.length); assert.equal(b.median[k], median(before));
});
test('ileri tarih son güne çekilir, bozuk tarih reddedilir', async () => {
  const now = await series();
  assert.equal((await series(shiftDay(now.latest, 30))).days[14], now.latest);
  for (const bad of ['2026-13-40', '2026-02-30', 'dun', '']) assert.equal((await admin.call('GET', `/api/intervals?day=${bad}`)).statusCode, 400, bad);
});
test('takvim verisi olan günleri ve olay sayılarını verir', async () => {
  const s = await series(), es = (await dash()).anomalies, day = dayOf(es[0]!), c = await get<CalendarResponse>(`/api/calendar?month=${day.slice(0, 7)}`);
  assert.equal(c.first, s.first); assert.equal(c.latest, s.latest);
  assert.ok(c.days.every((d) => d.day >= s.first && d.day <= s.latest));
  const mine = es.filter((e) => dayOf(e) === day);
  assert.deepEqual(c.days.find((d) => d.day === day), { day, events: mine.length, open: mine.filter(isActive).length });
  assert.equal((await admin.call('GET', '/api/calendar?month=2026-13')).statusCode, 400);
});
test('eski günün olayı bugünün çizgisine işaretlenmez', async () => {
  const [d, s] = [await dash(), await series()], today = s.latest, e = d.anomalies[0]!;
  const old: AnomalySummary = { ...e, start: new Date(Date.parse(e.start) - 3 * 86_400_000).toISOString() };
  const m = buildModel({ ...d, anomalies: [old] }, s), dev = m.devices.find((x) => x.id === e.deviceId)!, h = homeEvents(m, m.events);
  assert.equal(dayOf(e), today); assert.equal(m.live, true);
  assert.equal(dev.dayEvents.length, 0); assert.equal(dev.events.length, 1);   // Durum yine "İncelenecek"
  assert.equal(h.top, undefined); assert.equal(h.older, 1); assert.equal(h.list.length, 1);
  const p = buildModel({ ...d, anomalies: [old] }, await series(dayOf(old)));
  assert.equal(p.live, false); assert.equal(homeEvents(p, p.events).top?.id, e.id);
});
test('toplu karar hepsine yazılır; biri değişmişse hiçbiri yazılmaz; karar bilgisi listede görünür', async () => {
  const [a, b] = (await dash()).anomalies.filter((e) => e.status === 'Açık') as [AnomalySummary, AnomalySummary];
  const items = [a, b].map((e) => ({ id: e.id, expectedVersion: e.decisionVersion })), post = (list: unknown) => admin.call('POST', '/api/anomalies/decisions', { items: list, decision: 'Planlı işlem', note: 'Yedekleme' });
  assert.equal((await post([items[0], { ...items[1]!, expectedVersion: 9 }])).statusCode, 409);
  assert.equal((await post([items[0], { id: 999_999, expectedVersion: 0 }])).statusCode, 404);
  assert.equal((await post([])).statusCode, 400);
  assert.equal((await dash()).anomalies.find((e) => e.id === a.id)!.status, 'Açık');
  const r = await post(items); assert.equal(r.statusCode, 200, r.body);
  const after = (await dash()).anomalies.filter((e) => e.id === a.id || e.id === b.id);
  for (const e of after) { assert.equal(e.status, 'Planlı işlem'); assert.equal(e.decision?.by, ADMIN.displayName); assert.equal(e.decision?.note, 'Yedekleme'); assert.ok(Date.parse(e.decision!.at)); }
  assert.equal(after.filter((e) => inTab(e, 'Açık')).length, 0); assert.equal(after.filter((e) => inTab(e, 'Tümü')).length, 2);
});
test('olay araması kod, cihaz, hedef ve kararda arar; büyük-küçük ve Türkçe harf ayırmaz', async () => {
  const e = (await dash()).anomalies.find((x) => x.decision)!;
  for (const q of ['', e.code.toLowerCase(), e.device.toUpperCase(), e.flows[0]!.dst, 'YEDEKLEME', 'planli', String(e.flows[0]!.port)]) assert.ok(eventMatches(e, q), q);
  assert.ok(!eventMatches(e, 'olmayan-kayit'));
});
