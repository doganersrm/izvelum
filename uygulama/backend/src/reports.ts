// Raporlar: son 7 ya da 30 yerel günün özeti. Kullanıcı yalnız görebildiği cihazların verisini görür.
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { ReportResponse } from '../../shared/contracts.ts';
import { visibleDevices } from './accounts.ts';

const OFFSET_MS = 3 * 3_600_000, DAY_MS = 86_400_000;
const FACT_TITLE: Record<string, string> = { volume: 'Gönderim hacmi arttı', time: 'Alışılmadık saatte bağlantı', destination: 'İlk kez görülen hedef', program: 'Yeni program', service: 'Yeni servis kullanıldı' };

export function buildReport(db: DatabaseSync, organizationId: number, visible: Set<number> | null, days: number): ReportResponse {
  // Dönem son verinin günüyle biter (örnek veride geçmiş bir gün, canlı kurulumda bugün).
  const last = db.prepare('SELECT max(t.start_utc) v FROM time_intervals t JOIN devices d ON d.id=t.device_id WHERE d.organization_id=?').get(organizationId) as { v: string | null };
  const anchor = Math.floor(((last.v ? Date.parse(last.v) : Date.now()) + OFFSET_MS) / DAY_MS), first = anchor - days + 1;
  const fromMs = first * DAY_MS - OFFSET_MS, toMs = (anchor + 1) * DAY_MS - OFFSET_MS, from = new Date(fromMs).toISOString(), to = new Date(toMs).toISOString();
  const dayKey = (iso: string) => Math.floor((Date.parse(iso) + OFFSET_MS) / DAY_MS) - first;
  const devices = (db.prepare(`SELECT d.id,d.name,COALESCE((SELECT g.name FROM device_group_members m JOIN device_groups g ON g.id=m.group_id WHERE m.device_id=d.id ORDER BY g.name LIMIT 1),s.name) zone
    FROM devices d JOIN sites s ON s.id=d.site_id WHERE d.organization_id=?`).all(organizationId) as Array<{ id: number; name: string; zone: string }>).filter((d) => !visible || visible.has(d.id));
  const ids = new Set(devices.map((d) => d.id)), byId = new Map(devices.map((d) => [d.id, d]));
  const daily = Array.from({ length: days }, (_, i) => ({ day: new Date((first + i) * DAY_MS).toISOString().slice(0, 10), bytes: 0, events: 0, devices: 0, top: [] as Array<{ id: number; name: string; bytes: number }> }));
  const hours = Array.from({ length: days }, () => new Array<number>(24).fill(0));
  const dayDev = Array.from({ length: days }, () => new Map<number, number>());
  const perDevice = new Map<number, { bytes: number; events: number }>();
  const dev = (id: number) => { let x = perDevice.get(id); if (!x) { x = { bytes: 0, events: 0 }; perDevice.set(id, x); } return x; };
  for (const r of db.prepare('SELECT t.device_id,t.start_utc,t.bytes_out FROM time_intervals t JOIN devices d ON d.id=t.device_id WHERE d.organization_id=? AND t.start_utc>=? AND t.start_utc<? AND t.bytes_out IS NOT NULL').all(organizationId, from, to) as Array<{ device_id: number; start_utc: string; bytes_out: number }>) {
    if (!ids.has(r.device_id)) continue;
    const b = Number(r.bytes_out), i = dayKey(r.start_utc);
    if (daily[i]) {
      daily[i]!.bytes += b;
      hours[i]![Math.floor(((Date.parse(r.start_utc) + OFFSET_MS) % DAY_MS) / 3_600_000)]! += b;
      dayDev[i]!.set(r.device_id, (dayDev[i]!.get(r.device_id) ?? 0) + b);
    }
    dev(r.device_id).bytes += b;
  }
  daily.forEach((d, i) => {
    const list = [...dayDev[i]!].filter(([, b]) => b > 0).sort((a, b) => b[1] - a[1]);
    d.devices = list.length; d.top = list.slice(0, 3).map(([id, bytes]) => ({ id, name: byId.get(id)!.name, bytes }));
  });
  // Önceki dönem: aynı uzunlukta, hemen öncesi.
  const prevFrom = new Date(fromMs - days * DAY_MS).toISOString();
  let prevBytes = 0;
  for (const r of db.prepare('SELECT t.device_id,t.bytes_out FROM time_intervals t JOIN devices d ON d.id=t.device_id WHERE d.organization_id=? AND t.start_utc>=? AND t.start_utc<? AND t.bytes_out IS NOT NULL').all(organizationId, prevFrom, from) as Array<{ device_id: number; bytes_out: number }>)
    if (ids.has(r.device_id)) prevBytes += Number(r.bytes_out);
  const prevEvents = (db.prepare('SELECT device_id FROM anomalies WHERE organization_id=? AND observed_at_utc>=? AND observed_at_utc<?').all(organizationId, prevFrom, from) as Array<{ device_id: number }>).filter((e) => ids.has(e.device_id)).length;
  const events = (db.prepare(`SELECT a.id,a.code,a.device_id,a.observed_at_utc,a.score,a.priority,a.facts_json,a.rule_name,
      COALESCE((SELECT decision FROM analyst_decisions ad WHERE ad.anomaly_id=a.id ORDER BY ad.id DESC LIMIT 1),a.status) status
      FROM anomalies a WHERE a.organization_id=? AND a.observed_at_utc>=? AND a.observed_at_utc<?`).all(organizationId, from, to) as Array<{ id: number; code: string; device_id: number; observed_at_utc: string; score: number; priority: string; facts_json: string; rule_name: string | null; status: string }>)
    .filter((e) => ids.has(e.device_id));
  const prio = new Map<string, number>(), stat = new Map<string, number>();
  for (const e of events) {
    const i = dayKey(e.observed_at_utc); if (daily[i]) daily[i]!.events++;
    dev(e.device_id).events++;
    prio.set(e.priority, (prio.get(e.priority) ?? 0) + 1); stat.set(e.status, (stat.get(e.status) ?? 0) + 1);
  }
  const title = (e: (typeof events)[number]) => e.rule_name ?? FACT_TITLE[(JSON.parse(e.facts_json) as Array<[string, number]>)[0]?.[0] ?? ''] ?? 'Olay';
  const decisions = (db.prepare(`SELECT ad.anomaly_id FROM analyst_decisions ad WHERE ad.organization_id=? AND ad.decided_at_utc>=? AND ad.decided_at_utc<?`).all(organizationId, from, to) as Array<{ anomaly_id: number }>);
  const anomalyDevice = db.prepare('SELECT device_id FROM anomalies WHERE id=?');
  const decisionCount = decisions.filter((x) => ids.has(Number((anomalyDevice.get(x.anomaly_id) as { device_id: number } | undefined)?.device_id))).length;
  const notifications = (db.prepare('SELECT device_id FROM notifications WHERE organization_id=? AND created_at_utc>=? AND created_at_utc<?').all(organizationId, from, to) as Array<{ device_id: number }>).filter((n) => ids.has(n.device_id)).length;
  // Program ve alan adı: ajan ayrıntısı (slot = UNIX saniye).
  const fromSec = Math.floor(fromMs / 1000), toSec = Math.floor(toMs / 1000);
  const agg = (sql: string) => {
    const m = new Map<string, { bytes: number; devices: Set<number> }>();
    for (const r of db.prepare(sql).all(organizationId, fromSec, toSec) as Array<{ device_id: number; name: string; bytes: number }>) {
      if (!ids.has(r.device_id)) continue;
      const x = m.get(r.name) ?? { bytes: 0, devices: new Set<number>() }; x.bytes += Number(r.bytes); x.devices.add(r.device_id); m.set(r.name, x);
    }
    return [...m].map(([name, x]) => ({ name, bytes: x.bytes, devices: x.devices.size })).sort((a, b) => b.bytes - a.bytes).slice(0, 8);
  };
  const scope = 'FROM flow_details f JOIN devices d ON d.id=f.device_id WHERE d.organization_id=? AND f.slot>=? AND f.slot<?';
  const programs = agg(`SELECT f.device_id,f.process name,sum(f.bytes_out) bytes ${scope} GROUP BY f.device_id,f.process`);
  const domains = agg(`SELECT f.device_id,f.host name,sum(f.bytes_out) bytes ${scope} AND f.host IS NOT NULL GROUP BY f.device_id,f.host`);
  // Pilot ölçümleri: dönemde açılan olayların son kararı ve ilk karara kadar geçen süre.
  const firstDecision = db.prepare("SELECT min(decided_at_utc) t FROM analyst_decisions WHERE anomaly_id=? AND decision<>'Açık'");
  const created = db.prepare('SELECT created_at_utc c FROM anomalies WHERE id=?');
  const CLOSED = new Set(['Planlı işlem', 'Şüpheli', 'Yanlış alarm']);
  const waits: number[] = [];
  for (const e of events) {
    const t = (firstDecision.get(e.id) as { t: string | null }).t;
    if (!t) continue;
    const c = String((created.get(e.id) as { c: string }).c), start = Math.max(Date.parse(c), Date.parse(e.observed_at_utc));
    waits.push(Math.max(0, (Date.parse(t) - start) / 60_000));
  }
  waits.sort((a, b) => a - b);
  const median = waits.length ? (waits.length % 2 ? waits[(waits.length - 1) / 2]! : (waits[waits.length / 2 - 1]! + waits[waits.length / 2]!) / 2) : null;
  const count = (st: string) => events.filter((e) => e.status === st).length;
  const closed = events.filter((e) => CLOSED.has(e.status)).length, falseAlarms = count('Yanlış alarm');
  const pilot = { events: events.length, closed, falseAlarms, planned: count('Planlı işlem'), suspicious: count('Şüpheli'), open: events.length - closed,
    falseAlarmRate: closed ? falseAlarms / closed : null, medianDecisionMin: median === null ? null : Math.round(median) };
  const topDevices = [...perDevice].map(([id, x]) => ({ id, name: byId.get(id)!.name, zone: byId.get(id)!.zone, ...x })).sort((a, b) => b.bytes - a.bytes).slice(0, 8);
  return {
    days, from, to,
    totals: { bytesOut: daily.reduce((s, d) => s + d.bytes, 0), devices: devices.length, activeDevices: [...perDevice.values()].filter((x) => x.bytes > 0).length, events: events.length, decisions: decisionCount, notifications },
    daily, hours, previous: { bytesOut: prevBytes, events: prevEvents }, topDevices,
    priorities: (['Yüksek', 'Orta', 'Düşük'] as const).map((p) => ({ priority: p, count: prio.get(p) ?? 0 })),
    statuses: [...stat].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    topEvents: [...events].sort((a, b) => b.score - a.score || b.observed_at_utc.localeCompare(a.observed_at_utc)).slice(0, 6)
      .map((e) => ({ id: e.id, code: e.code, device: byId.get(e.device_id)!.name, title: title(e), score: Number(e.score), priority: e.priority, status: e.status, start: e.observed_at_utc })),
    programs, domains, pilot
  };
}

export function registerReportRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/reports', { schema: { querystring: { type: 'object', properties: { days: { type: 'integer', enum: [7, 30] } } } } }, async (req) => {
    const s = req.session!;
    return buildReport(db, s.organizationId, visibleDevices(db, s), Number((req.query as { days?: number }).days ?? 7));
  });
}
