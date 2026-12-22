// Ajanla gelen cihazların olağan davranışı: son 14 günün her 15 dakikası için medyan gönderim ve puanlı olaylar.
// Örnek verideki analizle aynı motor kullanılır. Farklar:
//  * Cihazın veri gönderdiği bir günde boş geçen 15 dakika 0 bayt sayılır (ajan yalnız trafik olunca yazar).
//    Böylece gece sessiz geçen aralıklar da "olağan: 0" olarak öğrenilir; kapalı günler hesaba girmez.
//  * Hedef alan adıyla karşılaştırılır (yoksa IP): bulut servislerinin değişen IP'leri her seferinde "yeni hedef" sayılmaz.
//  * Tek başına zayıf sinyal (yalnız yeni hedef ya da yalnız alışılmadık saat) olay açmaz; en az 40 puan gerekir.
import type { DatabaseSync } from 'node:sqlite';
import type { Flow, Interval } from '../../shared/contracts.ts';
import { analyse } from '../../analysis/src/engine.ts';

export const AGENT_RULE = 'ajan-v1';
const SLOT_MS = 900_000, OFFSET_MS = 3 * 3_600_000, DAY_MS = 86_400_000, MIN_SCORE = 40;
const iso = (ms: number) => new Date(ms).toISOString();

/** Kuruluşun ajan cihazlarını analiz eder; taban çizgilerini ve bugünün puanlı olaylarını yazar. Yeni olay sayısını döner. */
export function analyseAgents(db: DatabaseSync, organizationId: number, now = Date.now()): number {
  const anchor = Math.floor((now + OFFSET_MS) / DAY_MS), first = anchor - 14;
  const fromMs = first * DAY_MS - OFFSET_MS, todayMs = anchor * DAY_MS - OFFSET_MS;
  const devices = db.prepare("SELECT id,name,site_id FROM devices WHERE organization_id=? AND external_id LIKE 'ajan:%'").all(organizationId) as Array<{ id: number; name: string; site_id: number }>;
  if (!devices.length) return 0;
  const rowsOf = db.prepare('SELECT id,start_utc,complete,bytes_out,flows_json FROM time_intervals WHERE device_id=? AND start_utc>=? AND start_utc<?');
  const dropBase = db.prepare('DELETE FROM baselines WHERE device_id=? AND rule_version=?');
  const addBase = db.prepare('INSERT INTO baselines(organization_id,site_id,device_id,slot_index,median_bytes,sample_count,range_start_utc,range_end_utc,rule_version) VALUES(?,?,?,?,?,?,?,?,?)');
  const existing = db.prepare('SELECT id FROM anomalies WHERE organization_id=? AND source_interval_id=? AND rule_version=?');
  const update = db.prepare('UPDATE anomalies SET score=?,priority=?,observed_bytes=?,median_bytes=?,facts_json=?,flows_json=? WHERE id=?');
  const insert = db.prepare(`INSERT INTO anomalies(organization_id,site_id,device_id,source_interval_id,code,observed_at_utc,score,priority,observed_bytes,median_bytes,facts_json,flows_json,rule_version,created_at_utc)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // Puanlı olay aynı aralıktaki kural olayını kapsar: üzerinde karar verilmemiş kural olayı kaldırılır.
  const dropRuleEvent = db.prepare(`DELETE FROM anomalies WHERE source_interval_id=? AND rule_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM analyst_decisions ad WHERE ad.anomaly_id=anomalies.id)`);
  const stamp = iso(now);
  let created = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const d of devices) {
      const grid: Array<Array<Interval | null>> = Array.from({ length: 15 }, () => Array<Interval | null>(96).fill(null));
      const active = new Set<number>();
      for (const r of rowsOf.all(d.id, iso(fromMs), iso(todayMs + DAY_MS)) as Array<{ id: number; start_utc: string; complete: number; bytes_out: number | null; flows_json: string }>) {
        const local = Date.parse(r.start_utc) + OFFSET_MS, day = Math.floor(local / DAY_MS) - first, k = Math.floor((local % DAY_MS) / SLOT_MS);
        if (day < 0 || day > 14) continue;
        grid[day]![k] = { id: String(r.id), device: d.name, start: r.start_utc, complete: r.complete === 1, flows: JSON.parse(r.flows_json) as Flow[], bytes: Number(r.bytes_out ?? 0) };
        active.add(day);
      }
      // Veri gelen geçmiş günlerde boş aralık = 0 bayt.
      for (const day of active) if (day < 14) grid[day] = grid[day]!.map((x, k) => x ?? { id: '', device: d.name, start: iso(fromMs + day * DAY_MS + k * SLOT_MS), complete: true, flows: [], bytes: 0 });
      const result = analyse(grid, { target: (f) => f.host ?? f.dst, minScore: MIN_SCORE });
      dropBase.run(d.id, AGENT_RULE);
      for (let k = 0; k < 96; k++) addBase.run(organizationId, d.site_id, d.id, k, result.levels[k] === null ? null : Math.round(result.levels[k]!), result.counts[k] ?? 0, iso(fromMs), iso(todayMs), AGENT_RULE);
      for (const e of result.events) {
        const intervalId = Number(e.slot);
        const values = [e.score, e.priority, Math.round(e.observed), Math.round(e.ref), JSON.stringify(e.facts), JSON.stringify(e.flows)] as const;
        dropRuleEvent.run(intervalId);
        const row = existing.get(organizationId, intervalId, AGENT_RULE) as { id: number } | undefined;
        if (row) { update.run(...values, row.id); continue; }
        const id = Number(insert.run(organizationId, d.site_id, d.id, intervalId, `gecici-${intervalId}`, e.start, e.score, e.priority, values[2], values[3], values[4], values[5], AGENT_RULE, stamp).lastInsertRowid);
        db.prepare('UPDATE anomalies SET code=? WHERE id=?').run(`IZ-${2000 + id}`, id);
        created++;
      }
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return created;
}
