import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { analyse } from '../../analysis/src/engine.ts';
import { groupForAnalysis, importJsonl } from '../../analysis/src/importer.ts';
import type { Interval } from '../../shared/contracts.ts';

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const defaultDbPath = resolve(moduleDir, '../../data/izvelum.sqlite');
const migrationDir = resolve(moduleDir, '../migrations');
const projectRoot = resolve(moduleDir, '../../..');
const nowUtc = () => new Date().toISOString();
const retentionUtc = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const required = <K>(map: Map<string, K>, key: string): K => {
  const value = map.get(key); if (value === undefined) throw new Error(`Seed eşlemesi bulunamadı: ${key}`); return value;
};

export function openDatabase(path = defaultDbPath): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // auto_vacuum yalnız boş veritabanında hemen etkilidir; eskiler gece bakımında bir kez çevrilir.
  db.exec('PRAGMA auto_vacuum = INCREMENTAL; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return db;
}
export function migrate(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at_utc TEXT NOT NULL)');
  const applied = new Set((db.prepare('SELECT version FROM schema_migrations').all() as Array<{version:number}>).map((row) => row.version));
  for (const file of readdirSync(migrationDir).filter((name) => /^\d+.*\.sql$/.test(name)).sort()) {
    const version = Number.parseInt(file, 10); if (applied.has(version)) continue;
    const sql = readFileSync(resolve(migrationDir, file), 'utf8');
    // Tablo yeniden oluşturan göçler için yabancı anahtarlar işlem dışında kapatılır, işlem sonunda doğrulanır.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`Göç ${file} yabancı anahtar bütünlüğünü bozdu (${broken.length} satır).`);
      db.prepare('INSERT INTO schema_migrations(version,name,applied_at_utc) VALUES(?,?,?)').run(version, file, nowUtc()); db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
}

type Inventory = { device: string; zone: string; ip: string; kind: string };
export async function seedDemo(db: DatabaseSync): Promise<void> {
  migrate(db);
  const hasDemo = Number((db.prepare('SELECT count(*) AS n FROM organizations').get() as {n:number}).n) > 0;
  if (hasDemo) return;
  const inventory = JSON.parse(readFileSync(resolve(projectRoot, 'ornek/cihazlar.json'), 'utf8')) as Inventory[];
  const imported = await importJsonl(resolve(projectRoot, 'ornek/araliklar.jsonl.gz'));
  if (imported.issues.length) throw new Error(`Sentetik veri doğrulanamadı: ${imported.issues.length} satır.`);
  const grouped = groupForAnalysis(imported.records);
  db.exec('BEGIN IMMEDIATE');
  try {
    const stamp = nowUtc();
    const org = Number(db.prepare('INSERT INTO organizations(name,created_at_utc) VALUES(?,?)').run('İzvelum Demo', stamp).lastInsertRowid);
    const siteIds = new Map<string, number>();
    const siteInsert = db.prepare('INSERT INTO sites(organization_id,name,timezone,created_at_utc) VALUES(?,?,?,?)');
    for (const zone of [...new Set(inventory.map((item) => item.zone))]) siteIds.set(zone, Number(siteInsert.run(org, zone, 'Europe/Istanbul', stamp).lastInsertRowid));
    const userId = Number(db.prepare('INSERT INTO users(organization_id,external_id,display_name,role,created_at_utc) VALUES(?,?,?,?,?)').run(org, 'local-demo', 'Yerel analist', 'admin', stamp).lastInsertRowid);
    const deviceIds = new Map<string, number>();
    const deviceInsert = db.prepare('INSERT INTO devices(organization_id,site_id,external_id,name,ip_address,kind,first_seen_utc,last_seen_utc) VALUES(?,?,?,?,?,?,?,?)');
    for (const item of inventory) deviceIds.set(item.device, Number(deviceInsert.run(org, required(siteIds,item.zone), item.device, item.device, item.ip, item.kind, '2026-12-03T21:00:00.000Z', '2026-12-18T20:45:00.000Z').lastInsertRowid));
    const intervalInsert = db.prepare('INSERT OR IGNORE INTO time_intervals(organization_id,site_id,device_id,source_event_id,start_utc,complete,bytes_out,flows_json,retention_until_utc) VALUES(?,?,?,?,?,?,?,?,?)');
    const intervalIdBySource = new Map<string, number>();
    for (const row of imported.records) {
      const item = inventory.find((entry) => entry.device === row.device); if (!item) continue;
      const bytes = row.complete ? row.flows.reduce((sum, flow) => sum + flow.bytes_out, 0) : null;
      intervalInsert.run(org, required(siteIds,item.zone), required(deviceIds,row.device), row.id, new Date(row.start).toISOString(), row.complete ? 1 : 0, bytes, JSON.stringify(row.flows), retentionUtc(90));
    }
    for (const row of db.prepare('SELECT id,source_event_id FROM time_intervals').all() as Array<{id:number;source_event_id:string}>) intervalIdBySource.set(row.source_event_id, row.id);
    const baselineInsert = db.prepare('INSERT INTO baselines(organization_id,site_id,device_id,slot_index,median_bytes,sample_count,range_start_utc,range_end_utc,rule_version) VALUES(?,?,?,?,?,?,?,?,?)');
    const anomalyInsert = db.prepare('INSERT INTO anomalies(organization_id,site_id,device_id,source_interval_id,code,observed_at_utc,score,priority,observed_bytes,median_bytes,facts_json,flows_json,rule_version,created_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    let eventNo = 1042;
    for (const item of inventory) {
      const grid = grouped.get(item.device); if (!grid) continue;
      const result = analyse(grid);
      for (let slot = 0; slot < 96; slot += 1) baselineInsert.run(org, required(siteIds,item.zone), required(deviceIds,item.device), slot, result.levels[slot] ?? null, result.counts[slot] ?? 0, '2026-12-03T21:00:00.000Z', '2026-12-17T21:00:00.000Z', 'demo-v1');
      for (const event of result.events) anomalyInsert.run(org, required(siteIds,item.zone), required(deviceIds,item.device), required(intervalIdBySource,event.slot), `IZ-${eventNo--}`, new Date(event.start).toISOString(), event.score, event.priority, event.observed, event.ref, JSON.stringify(event.facts), JSON.stringify(event.flows), 'demo-v1', stamp);
    }
    db.prepare('INSERT INTO data_sources(organization_id,site_id,source_key,name,type,method,status,schema_version,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)').run(org, required(siteIds,inventory[0]!.zone), 'synthetic-demo', 'Sentetik veri', 'JSONL', 'Dosya', 'çalışıyor', '1', stamp, stamp);
    db.prepare('INSERT INTO audit_logs(organization_id,actor_type,actor_id,action,entity_type,entity_id,occurred_at_utc,metadata_json) VALUES(?,?,?,?,?,?,?,?)').run(org, 'system', String(userId), 'demo.seeded', 'organization', String(org), stamp, JSON.stringify({ records: imported.records.length }));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function purgeExpiredTelemetry(db: DatabaseSync, atUtc = nowUtc()): number {
  db.exec('BEGIN IMMEDIATE'); let removed = 0;
  try {
    for (const table of ['network_flows','dns_queries','dns_configuration_changes','processes','time_intervals']) removed += Number(db.prepare(`DELETE FROM ${table} WHERE retention_until_utc < ?`).run(atUtc).changes);
    db.exec('COMMIT'); return removed;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Sentetik (örnek) cihazlar: ornek/cihazlar.json'daki adlar; ajanla gelen gerçek cihazlar (ajan:...) hariç. */
function demoDeviceIds(db: DatabaseSync): number[] {
  const names = (JSON.parse(readFileSync(resolve(projectRoot, 'ornek/cihazlar.json'), 'utf8')) as Inventory[]).map((i) => i.device);
  if (!names.length) return [];
  return (db.prepare(`SELECT id FROM devices WHERE external_id IN (${names.map(() => '?').join(',')}) AND external_id NOT LIKE 'ajan:%'`).all(...names) as Array<{ id: number }>).map((r) => r.id);
}
export const demoDeviceCount = (db: DatabaseSync): number => demoDeviceIds(db).length;

/**
 * Örnek verileri kalıcı olarak siler: 24 sentetik cihaz, aralıkları, olayları, kararları, taban çizgileri ve bildirimleri.
 * Hesaplar, gruplar, kurallar, ayarlar ve ajanlarla gelen gerçek cihazlar kalır. Tek işlemde yapılır; hata olursa hiçbir şey silinmez.
 */
export function removeDemo(db: DatabaseSync): { devices: number; intervals: number; anomalies: number } {
  const ids = demoDeviceIds(db);
  if (!ids.length) return { devices: 0, intervals: 0, anomalies: 0 };
  const r = removeDevices(db, ids);
  db.exec("DELETE FROM data_sources WHERE source_key='synthetic-demo'");
  return r;
}

/**
 * Verilen cihazları ve onlara bağlı tüm kayıtları (aralıklar, olaylar, kararlar, akış/DNS ayrıntıları, ajan kaydı ve
 * kimlik bilgisi) kalıcı olarak siler. KVKK silme talebi ve örnek veri temizliği bunu kullanır. Tek işlemde yapılır.
 */
export function removeDevices(db: DatabaseSync, ids: number[]): { devices: number; intervals: number; anomalies: number } {
  const clean = ids.filter((n) => Number.isInteger(n) && n > 0);
  if (!clean.length) return { devices: 0, intervals: 0, anomalies: 0 };
  const list = clean.join(',');   // Yalnız pozitif tamsayılar; metin birleştirme güvenli.
  const inDev = `device_id IN (${list})`;
  db.exec('BEGIN IMMEDIATE');
  try {
    const devices = Number((db.prepare(`SELECT count(*) n FROM devices WHERE id IN (${list})`).get() as { n: number }).n);
    const anomalies = Number((db.prepare(`SELECT count(*) n FROM anomalies WHERE ${inDev}`).get() as { n: number }).n);
    const intervals = Number((db.prepare(`SELECT count(*) n FROM time_intervals WHERE ${inDev}`).get() as { n: number }).n);
    db.exec(`DELETE FROM analyst_decisions WHERE anomaly_id IN (SELECT id FROM anomalies WHERE ${inDev})`);
    for (const t of ['anomalies', 'baselines', 'network_flows', 'dns_queries', 'dns_configuration_changes', 'processes', 'device_users']) db.exec(`DELETE FROM ${t} WHERE ${inDev}`);
    db.exec(`DELETE FROM agents WHERE ${inDev}`);   // Sağlık ve kimlik bilgisi CASCADE; ajan bir sonraki istekte tanınmaz.
    db.exec(`DELETE FROM time_intervals WHERE ${inDev}`);
    db.exec(`DELETE FROM devices WHERE id IN (${list})`);   // Bildirimler, grup ve hesap atamaları, ayrıntılar CASCADE ile gider.
    db.exec('COMMIT');
    return { devices, intervals, anomalies };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
