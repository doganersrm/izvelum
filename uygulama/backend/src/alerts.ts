// Alarm kuralları: güncel yerel günün 15 dakikalık gönderimlerine uygulanır.
// Her kural her cihaz için günde en çok bir bildirim üretir; metin hangi aralıkların eşleştiğini açıklar.
import type { DatabaseSync } from 'node:sqlite';
import type { AlertKind, AlertParams, AlertRule, Severity } from '../../shared/contracts.ts';
import { analyseAgents } from './learning.ts';

export const MB = 1_000_000;
const SLOT_MS = 900_000, OFFSET_MS = 3 * 3_600_000, DAY_MS = 86_400_000;
const clock = (k: number) => String(Math.floor(k / 4) % 24).padStart(2, '0') + ':' + String((k % 4) * 15).padStart(2, '0');
const vol = (bytes: number) => (bytes / MB).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB';
const hhmm = /^([01]\d|2[0-3]):(00|15|30|45)$/;

const fail = (message: string): never => { throw Object.assign(new Error(message), { statusCode: 400 }); };
const num = (raw: unknown, name: string, lo: number, hi: number, fallback: number): number => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < lo || n > hi) fail(`${name} ${lo} ile ${hi} arasında olmalı.`);
  return Math.round(n * 100) / 100;
};

export const KINDS: Record<AlertKind, string> = {
  passive_hours: 'Pasif saatte trafik', high_volume: 'Yüksek boyut', high_usage: 'Yüksek kullanım',
  daily_total: 'Günlük toplam', new_destination: 'Yeni hedef', anomaly_score: 'Olay puanı',
  new_program: 'Yeni program', agent_silent: 'Sessizleşen ajan'
};

/** Kural parametrelerini doğrula ve varsayılanlarla tamamla. */
export function normalizeParams(kind: AlertKind, raw: Record<string, unknown> = {}): AlertParams {
  switch (kind) {
    case 'passive_hours': {
      const from = String(raw.from ?? '22:00'), to = String(raw.to ?? '07:00');
      if (!hhmm.test(from) || !hhmm.test(to)) fail('Saatler SS:DD biçiminde ve çeyrek saat olmalı.');
      if (from === to) fail('Başlangıç ve bitiş saati farklı olmalı.');
      return { from, to, minMB: num(raw.minMB, 'En az gönderim', 0.1, 100_000, 5) };
    }
    case 'high_volume': return { thresholdMB: num(raw.thresholdMB, 'Eşik', 1, 1_000_000, 200) };
    case 'high_usage': return { ratio: num(raw.ratio, 'Kat', 1.5, 1000, 5), minMB: num(raw.minMB, 'En az gönderim', 0.1, 100_000, 20) };
    case 'daily_total': return { thresholdMB: num(raw.thresholdMB, 'Eşik', 1, 10_000_000, 2000) };
    case 'new_destination': return {};
    case 'anomaly_score': return { minScore: num(raw.minScore, 'Puan', 1, 100, 70) };
    case 'new_program': return {};
    case 'agent_silent': return { minutes: Math.round(num(raw.minutes, 'Süre', 15, 10_080, 60)) };
    default: return fail('Bilinmeyen kural türü.');
  }
}

export type DeviceDay = {
  id: number; name: string;
  /** Güncel günün 96 aralığı, bayt; eksik aralık null. */
  slots: Array<number | null>;
  median: Array<number | null>;
  anomalies: Array<{ code: string; k: number; score: number; facts: string[]; dst: string | null }>;
  /** Bugün ilk kez görülen programlar (cihazın en az 3 günlük geçmişi varsa). */
  programs?: Array<{ k: number; name: string }>;
  /** Ajanlı cihaz: son veriden bu yana geçen dakika ve son verinin aralığı. Ajansız ya da 7 günden uzun sessizse null. */
  silent?: { minutes: number; k: number } | null;
};
export type Hit = { deviceId: number; slot: number; title: string; body: string };

const slotOf = (t: string) => Math.floor(((t.split(':').map(Number) as [number, number])[0] * 60 + Number(t.split(':')[1])) / 15);
/** Pasif aralıkta mı: gece yarısını aşan aralıkları da destekler (22:00–07:00). */
export function inWindow(k: number, from: string, to: string): boolean {
  const a = slotOf(from), b = slotOf(to);
  return a < b ? k >= a && k < b : k >= a || k < b;
}

export function evaluateRule(rule: Pick<AlertRule, 'kind' | 'params' | 'name'>, d: DeviceDay): Hit | null {
  const p = rule.params, title = `${d.name} · ${rule.name}`;
  const peakOf = (ks: number[]) => ks.reduce((best, k) => ((d.slots[k] ?? 0) > (d.slots[best] ?? 0) ? k : best), ks[0]!);
  switch (rule.kind) {
    case 'passive_hours': {
      const ks = d.slots.flatMap((v, k) => (v !== null && v >= (p.minMB ?? 5) * MB && inWindow(k, p.from!, p.to!) ? [k] : []));
      if (!ks.length) return null;
      const sum = ks.reduce((s, k) => s + d.slots[k]!, 0), top = peakOf(ks);
      return { deviceId: d.id, slot: top, title, body: `${p.from}–${p.to} arasında ${ks.length} aralıkta toplam ${vol(sum)} gönderdi. En yüksek ${clock(top)}: ${vol(d.slots[top]!)}.` };
    }
    case 'high_volume': {
      const ks = d.slots.flatMap((v, k) => (v !== null && v >= p.thresholdMB! * MB ? [k] : []));
      if (!ks.length) return null;
      const top = peakOf(ks);
      return { deviceId: d.id, slot: top, title, body: `${ks.length} aralıkta 15 dakikalık gönderim ${p.thresholdMB} MB eşiğini aştı. En yüksek ${clock(top)}: ${vol(d.slots[top]!)}.` };
    }
    case 'high_usage': {
      let top = -1, best = 0, count = 0;
      d.slots.forEach((v, k) => {
        const m = d.median[k];
        if (v === null || !m || v < p.minMB! * MB || v < p.ratio! * m) return;
        count++; if (v / m > best) { best = v / m; top = k; }
      });
      if (top < 0) return null;
      const ratio = best.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
      return { deviceId: d.id, slot: top, title, body: `${count} aralıkta gönderim olağanın ${p.ratio}× üstüne çıktı. En belirgin ${clock(top)}: ${vol(d.slots[top]!)} (olağan ${vol(d.median[top]!)}, ${ratio}×).` };
    }
    case 'daily_total': {
      const sum = d.slots.reduce<number>((s, v) => s + (v ?? 0), 0);
      if (sum < p.thresholdMB! * MB) return null;
      const top = peakOf(d.slots.map((_, k) => k));
      return { deviceId: d.id, slot: top, title, body: `Gün içinde toplam ${vol(sum)} gönderdi; eşik ${p.thresholdMB} MB. En yoğun ${clock(top)}.` };
    }
    case 'new_destination': {
      const a = d.anomalies.find((x) => x.facts.includes('destination'));
      return a ? { deviceId: d.id, slot: a.k, title, body: `${clock(a.k)}: önceki 14 günde görülmeyen ${a.dst ?? 'bir'} hedefine bağlandı (${a.code}).` } : null;
    }
    case 'anomaly_score': {
      const a = [...d.anomalies].sort((x, y) => y.score - x.score)[0];
      return a && a.score >= p.minScore! ? { deviceId: d.id, slot: a.k, title, body: `${clock(a.k)}: ${a.code} olayı ${a.score} puan aldı (eşik ${p.minScore}).` } : null;
    }
    case 'new_program': {
      const list = d.programs ?? [];
      if (!list.length) return null;
      const firstK = Math.min(...list.map((x) => x.k)), names = list.map((x) => x.name);
      return { deviceId: d.id, slot: firstK, title, body: `İlk kez ağa çıkan ${names.length > 1 ? `${names.length} program` : 'program'}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4}` : ''}. İlki ${clock(firstK)}.` };
    }
    case 'agent_silent': {
      if (!d.silent || d.silent.minutes < (p.minutes ?? 60)) return null;
      const h = Math.floor(d.silent.minutes / 60), m = d.silent.minutes % 60;
      const span = m ? `${h ? `${h} saat ` : ''}${m} dakikadır` : `${h} saattir`;
      return { deviceId: d.id, slot: d.silent.k, title, body: `Ajan ${span} veri göndermiyor. Son veri ${clock(d.silent.k)} aralığında geldi.` };
    }
  }
}

/** Güncel yerel gün ve cihaz başına o günün verisi. */
export function loadDay(db: DatabaseSync, organizationId: number): { day: string; devices: DeviceDay[] } {
  const last = db.prepare('SELECT max((SELECT max(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) v FROM devices d WHERE d.organization_id=?').get(organizationId) as { v: string | null };
  const anchor = Math.floor(((last.v ? Date.parse(last.v) : Date.now()) + OFFSET_MS) / DAY_MS);
  const from = new Date(anchor * DAY_MS - OFFSET_MS).toISOString(), to = new Date((anchor + 1) * DAY_MS - OFFSET_MS).toISOString();
  const devices = new Map<number, DeviceDay>();
  for (const r of db.prepare('SELECT id,name FROM devices WHERE organization_id=? ORDER BY id').all(organizationId) as Array<{ id: number; name: string }>)
    devices.set(r.id, { id: r.id, name: r.name, slots: Array(96).fill(null), median: Array(96).fill(null), anomalies: [] });
  const slot = (utc: string) => Math.floor(((Date.parse(utc) + OFFSET_MS) % DAY_MS) / SLOT_MS);
  for (const r of db.prepare('SELECT device_id,start_utc,complete,bytes_out FROM time_intervals WHERE device_id IN (SELECT id FROM devices WHERE organization_id=?) AND start_utc>=? AND start_utc<?').all(organizationId, from, to) as Array<{ device_id: number; start_utc: string; complete: number; bytes_out: number | null }>) {
    const d = devices.get(r.device_id); if (d && r.complete === 1 && r.bytes_out !== null) d.slots[slot(r.start_utc)] = Number(r.bytes_out);
  }
  for (const r of db.prepare(`SELECT b.device_id,b.slot_index,b.median_bytes FROM baselines b WHERE b.organization_id=?
      AND b.range_end_utc=(SELECT max(x.range_end_utc) FROM baselines x WHERE x.device_id=b.device_id)`).all(organizationId) as Array<{ device_id: number; slot_index: number; median_bytes: number | null }>) {
    const d = devices.get(r.device_id); if (d) d.median[r.slot_index] = r.median_bytes === null ? null : Number(r.median_bytes);
  }
  for (const r of db.prepare('SELECT device_id,code,observed_at_utc,score,facts_json,flows_json FROM anomalies WHERE organization_id=? AND observed_at_utc>=? AND observed_at_utc<?').all(organizationId, from, to) as Array<{ device_id: number; code: string; observed_at_utc: string; score: number; facts_json: string; flows_json: string }>) {
    const d = devices.get(r.device_id); if (!d) continue;
    const flows = JSON.parse(r.flows_json) as Array<{ dst?: string }>;
    d.anomalies.push({ code: r.code, k: slot(r.observed_at_utc), score: Number(r.score), facts: (JSON.parse(r.facts_json) as Array<[string, number]>).map(([f]) => f), dst: flows[0]?.dst ?? null });
  }
  // Yeni programlar: bugün ilk kez görülen ve cihazın en az 3 gün önceden başlayan program geçmişi varsa.
  const dayStartSec = Math.floor((anchor * DAY_MS - OFFSET_MS) / 1000);
  for (const r of db.prepare(`SELECT p.device_id,p.process,p.first_slot FROM device_programs p JOIN devices d ON d.id=p.device_id
      WHERE d.organization_id=? AND p.first_slot>=? AND p.first_slot<? AND (SELECT min(x.first_slot) FROM device_programs x WHERE x.device_id=p.device_id)<=?
      ORDER BY p.first_slot`).all(organizationId, dayStartSec, dayStartSec + 86_400, dayStartSec - 3 * 86_400) as Array<{ device_id: number; process: string; first_slot: number }>) {
    const d = devices.get(r.device_id); if (!d) continue;
    (d.programs ??= []).push({ k: slot(new Date(r.first_slot * 1000).toISOString()), name: r.process });
  }
  // Sessiz ajanlar: iptal edilmemiş, son 7 gün içinde veri göndermiş.
  const now = Date.now();
  for (const r of db.prepare(`SELECT a.device_id,max(c.last_seen_utc) seen FROM agents a JOIN agent_credentials c ON c.agent_id=a.id
      WHERE a.organization_id=? AND c.revoked_at_utc IS NULL AND c.last_seen_utc IS NOT NULL GROUP BY a.device_id`).all(organizationId) as Array<{ device_id: number; seen: string }>) {
    const d = devices.get(r.device_id), ms = Date.parse(r.seen); if (!d) continue;
    d.silent = now - ms <= 7 * DAY_MS ? { minutes: Math.floor((now - ms) / 60_000), k: slot(r.seen) } : null;
  }
  return { day: new Date(anchor * DAY_MS).toISOString().slice(0, 10), devices: [...devices.values()] };
}

type RuleRow = { id: number; organization_id: number; name: string; kind: AlertKind; params_json: string; group_id: number | null; severity: Severity; enabled: number; created_at_utc: string; updated_at_utc: string };
export const toRule = (r: RuleRow): AlertRule => ({ id: r.id, name: r.name, kind: r.kind, params: JSON.parse(r.params_json) as AlertParams, groupId: r.group_id, severity: r.severity, enabled: r.enabled === 1, updatedAt: r.updated_at_utc });

/** Trafik kurallarına takılan cihaz için olay da açılır. Olay puanı ve yeni hedef kuralları zaten var olan olaylardan türer. */
const EVENT_KINDS = new Set<AlertKind>(['passive_hours', 'high_volume', 'high_usage', 'daily_total', 'new_program']);
const SCORE: Record<Severity, number> = { 'Yüksek': 85, 'Orta': 60, 'Düşük': 35 };

/** Kuralları değerlendirip bildirimleri ve kural olaylarını yazar. ruleId verilirse yalnız o kural baştan kurulur. Yeni bildirim sayısını döner. */
export function evaluateAlerts(db: DatabaseSync, organizationId: number, ruleId?: number): number {
  const rows = db.prepare(`SELECT * FROM alert_rules WHERE organization_id=? AND enabled=1${ruleId ? ' AND id=?' : ''}`).all(...(ruleId ? [organizationId, ruleId] : [organizationId])) as RuleRow[];
  const rules = rows.map((r) => ({ ...toRule(r), createdAt: r.created_at_utc }));
  if (!rules.length) return 0;
  const { day, devices } = loadDay(db, organizationId), stamp = new Date().toISOString();
  const members = db.prepare('SELECT device_id FROM device_group_members WHERE group_id=?');
  const upsert = db.prepare(`INSERT INTO notifications(organization_id,rule_id,device_id,local_day,slot_index,title,body,severity,created_at_utc) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(rule_id,device_id,local_day) DO UPDATE SET slot_index=excluded.slot_index,title=excluded.title,body=excluded.body,severity=excluded.severity`);
  const dayStart = Date.parse(day + 'T00:00:00Z') - OFFSET_MS;
  const interval = db.prepare('SELECT id,site_id,bytes_out,flows_json FROM time_intervals WHERE device_id=? AND start_utc=?');
  const covered = db.prepare('SELECT 1 FROM anomalies WHERE device_id=? AND source_interval_id=? AND (rule_id IS NULL OR rule_id<>?)');
  const existing = db.prepare('SELECT id FROM anomalies WHERE rule_id=? AND device_id=? AND local_day=?');
  const insertEvent = db.prepare(`INSERT INTO anomalies(organization_id,site_id,device_id,source_interval_id,code,observed_at_utc,score,priority,observed_bytes,median_bytes,
    facts_json,flows_json,rule_version,created_at_utc,rule_id,local_day,rule_name,detail) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const updateEvent = db.prepare(`UPDATE anomalies SET source_interval_id=?,observed_at_utc=?,score=?,priority=?,observed_bytes=?,median_bytes=?,facts_json=?,flows_json=?,
    rule_version=?,rule_name=?,detail=? WHERE id=?`);
  // Kural değiştiyse ve cihaz artık takılmıyorsa, üzerinde karar verilmemiş bugünkü olay kaldırılır.
  const dropEvent = db.prepare(`DELETE FROM anomalies WHERE rule_id=? AND device_id=? AND local_day=? AND NOT EXISTS(SELECT 1 FROM analyst_decisions ad WHERE ad.anomaly_id=anomalies.id)`);
  const writeEvent = (rule: (typeof rules)[number], d: DeviceDay, hit: Hit) => {
    const start = new Date(dayStart + hit.slot * SLOT_MS).toISOString();
    const t = interval.get(d.id, start) as { id: number; site_id: number; bytes_out: number | null; flows_json: string } | undefined;
    // Aynı aralık için olay zaten varsa (puanlı olay ya da başka bir kural) ikinci olay açılmaz; bildirim yine yazılır.
    if (!t || covered.get(d.id, t.id, rule.id)) return;
    const score = SCORE[rule.severity], facts = JSON.stringify([[rule.kind === 'passive_hours' ? 'time' : rule.kind === 'new_program' ? 'program' : 'volume', score]]);
    const values = [t.id, start, score, rule.severity, Number(t.bytes_out ?? 0), Math.round(d.median[hit.slot] ?? 0), facts, t.flows_json, `kural:${rule.id}:${rule.createdAt}`, rule.name, hit.body] as const;
    const row = existing.get(rule.id, d.id, day) as { id: number } | undefined;
    if (row) { updateEvent.run(...values, row.id); return; }
    const id = Number(insertEvent.run(organizationId, t.site_id, d.id, t.id, `gecici-${rule.id}-${d.id}-${day}`, start, score, rule.severity, values[4], values[5], facts, t.flows_json, values[8], stamp, rule.id, day, rule.name, hit.body).lastInsertRowid);
    db.prepare('UPDATE anomalies SET code=? WHERE id=?').run(`AK-${1000 + id}`, id);
  };
  let created = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const rule of rules) {
      const scope = rule.groupId === null ? null : new Set((members.all(rule.groupId) as Array<{ device_id: number }>).map((m) => m.device_id));
      for (const d of devices) {
        if (scope && !scope.has(d.id)) continue;
        const hit = evaluateRule(rule, d);
        if (hit) created += Number(upsert.run(organizationId, rule.id, d.id, day, hit.slot, hit.title, hit.body, rule.severity, stamp).changes);
        if (!EVENT_KINDS.has(rule.kind)) continue;
        if (hit) writeEvent(rule, d, hit); else dropEvent.run(rule.id, d.id, day);
      }
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return created;
}

/** Ajan verisi geldikçe kurallar kısa bir gecikmeyle bir kez değerlendirilir (her pencerede değil). */
const pending = new Set<number>();
export function scheduleAlerts(db: DatabaseSync, organizationId: number, delayMs = 15_000): void {
  if (pending.has(organizationId)) return;
  pending.add(organizationId);
  setTimeout(() => {
    pending.delete(organizationId);
    try { analyseAgents(db, organizationId); evaluateAlerts(db, organizationId); } catch { /* Veritabanı kapanmış olabilir; bir sonraki gönderimde yeniden denenir. */ }
  }, delayMs).unref();
}

/** İlk yönetici oluşturulduğunda eklenen başlangıç kuralları. */
export const DEFAULT_RULES: Array<{ name: string; kind: AlertKind; params: Record<string, unknown>; severity: Severity }> = [
  { name: 'Pasif saatte trafik', kind: 'passive_hours', params: { from: '22:00', to: '07:00', minMB: 5 }, severity: 'Orta' },
  { name: 'Yüksek boyut', kind: 'high_volume', params: { thresholdMB: 200 }, severity: 'Yüksek' },
  { name: 'Yüksek kullanım', kind: 'high_usage', params: { ratio: 5, minMB: 20 }, severity: 'Orta' },
  { name: 'Yüksek öncelikli olay', kind: 'anomaly_score', params: { minScore: 70 }, severity: 'Yüksek' },
  { name: 'Yeni program', kind: 'new_program', params: {}, severity: 'Orta' },
  { name: 'Sessizleşen ajan', kind: 'agent_silent', params: { minutes: 60 }, severity: 'Orta' }
];
