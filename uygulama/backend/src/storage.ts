// Katmanlı saklama ve gece bakımı: veritabanı yıllar geçse de aynı hızda kalsın diye eski veri özetlenip silinir.
//   Ayrıntı (flow_details, dns_details)  -> detailDays (varsayılan 30 gün), sonra silinir.
//   15 dk özet (time_intervals)          -> detailDays sonra akış listesi boşaltılır, summaryDays (395 gün) sonra silinir.
//   Günlük özet (device_days)            -> süresiz.
// Olay kanıtı olan dilimler (anomalies.source_interval_id) hiçbir zaman silinmez ve boşaltılmaz.
import type { DatabaseSync } from 'node:sqlite';
import { statSync } from 'node:fs';
import { getSetting, setSetting } from './settings.ts';
import { demoDeviceCount } from '../../database/src/database.ts';

export type Retention = { detailDays: number; summaryDays: number };
export const DEFAULT_RETENTION: Retention = { detailDays: 30, summaryDays: 395 };
export type MaintenanceReport = {
  atUtc: string; ms: number; rolledDays: number; deletedDetails: number; deletedDns: number;
  compactedIntervals: number; deletedIntervals: number; deletedOther: number; vacuumedBytes: number;
};
export type StorageInfo = {
  retention: Retention; dbBytes: number; freeBytes: number; walBytes: number;
  oldest: { detail: string | null; summary: string | null; daily: string | null };
  counts: { devices: number; agents: number; onlineAgents: number; demoDevices: number };
  lastRun: MaintenanceReport | null;
};

const DAY = 86_400_000, OFFSET = 3 * 3_600_000;   // Yerel gün: Europe/Istanbul (UTC+3, yaz saati yok)
const iso = (ms: number) => new Date(ms).toISOString();
const localDayStart = (ms: number) => Math.floor((ms + OFFSET) / DAY) * DAY - OFFSET;
const num = (v: unknown) => Number(v ?? 0);

export function getRetention(db: DatabaseSync): Retention {
  const r = { ...DEFAULT_RETENTION, ...(getSetting<Partial<Retention>>(db, 'storage.retention') ?? {}) };
  return { detailDays: r.detailDays, summaryDays: r.summaryDays };
}
export function setRetention(db: DatabaseSync, r: Retention): Retention {
  if (!Number.isInteger(r.detailDays) || r.detailDays < 1 || r.detailDays > 400) throw Object.assign(new Error('Ayrıntı süresi 1-400 gün olmalı.'), { statusCode: 400 });
  if (!Number.isInteger(r.summaryDays) || r.summaryDays < 30 || r.summaryDays > 3650) throw Object.assign(new Error('Özet süresi 30-3650 gün olmalı.'), { statusCode: 400 });
  if (r.summaryDays < r.detailDays) throw Object.assign(new Error('Özet süresi ayrıntı süresinden kısa olamaz.'), { statusCode: 400 });
  setSetting(db, 'storage.retention', r);
  return r;
}

function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Tamamlanmış yerel günleri cihaz başına tek satıra indirir (en çok 400 gün geriye, kaldığı yerden devam eder). */
function rollupDays(db: DatabaseSync, now: number): number {
  const today = localDayStart(now);
  const mark = getSetting<string>(db, 'storage.rolledUntil');
  let from = mark ? Date.parse(mark) : NaN;
  if (Number.isNaN(from)) {
    const first = db.prepare('SELECT min((SELECT min(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) v FROM devices d').get() as { v: string | null };
    if (!first.v) { setSetting(db, 'storage.rolledUntil', iso(today)); return 0; }
    from = localDayStart(Date.parse(first.v));
  }
  from = Math.max(from, today - 400 * DAY);
  let days = 0;
  const sum = db.prepare(`INSERT OR REPLACE INTO device_days(device_id,day,bytes_out,active_slots,top_json)
    SELECT device_id, ?, sum(coalesce(bytes_out,0)), sum(coalesce(bytes_out,0)>0), '[]' FROM time_intervals
    WHERE device_id IN (SELECT id FROM devices) AND start_utc>=? AND start_utc<? GROUP BY device_id`);
  const top = db.prepare(`UPDATE device_days SET top_json=coalesce((SELECT json_group_array(json_object('dst',dst,'proto',proto,'port',port,'bytes_out',b))
    FROM (SELECT dst,proto,port,sum(bytes_out) b FROM flow_details WHERE device_id=device_days.device_id AND slot>=? AND slot<? GROUP BY dst,proto,port ORDER BY b DESC LIMIT 5)),'[]')
    WHERE day=?`);
  for (let d = from; d < today; d += DAY) {
    const day = iso(d + OFFSET).slice(0, 10);
    tx(db, () => {
      sum.run(day, iso(d), iso(d + DAY));
      top.run(Math.floor(d / 1000), Math.floor((d + DAY) / 1000), day);
    });
    days += 1;
  }
  setSetting(db, 'storage.rolledUntil', iso(today));
  return days;
}

export function runMaintenance(db: DatabaseSync, now = Date.now()): MaintenanceReport {
  const t0 = performance.now();
  const r = getRetention(db);
  const detailCutMs = localDayStart(now - r.detailDays * DAY), summaryCutMs = localDayStart(now - r.summaryDays * DAY);
  const detailCut = Math.floor(detailCutMs / 1000);
  const rolledDays = rollupDays(db, now);

  // Cihaz başına birincil anahtar (device_id, slot, ...) ile silinir: ayrı indeks tutmaya gerek kalmaz.
  const ids = (db.prepare('SELECT id FROM devices').all() as Array<{ id: number }>).map((d) => d.id);
  const delFlow = db.prepare('DELETE FROM flow_details WHERE device_id=? AND slot<?'), delDns = db.prepare('DELETE FROM dns_details WHERE device_id=? AND slot<?');
  let deletedDetails = 0, deletedDns = 0;
  for (const id of ids) tx(db, () => { deletedDetails += num(delFlow.run(id, detailCut).changes); deletedDns += num(delDns.run(id, detailCut).changes); });

  // Akış listesini boşalt: yalnız son çalıştırmadan bu yana süresi dolan aralık taranır.
  const compactFrom = getSetting<string>(db, 'storage.compactedUntil') ?? '0000';
  const compactedIntervals = tx(db, () => num(db.prepare(`UPDATE time_intervals SET flows_json='[]'
    WHERE device_id IN (SELECT id FROM devices) AND start_utc>=? AND start_utc<? AND flows_json<>'[]' AND id NOT IN (SELECT source_interval_id FROM anomalies)`).run(compactFrom, iso(detailCutMs)).changes));
  setSetting(db, 'storage.compactedUntil', iso(detailCutMs));

  const deletedIntervals = tx(db, () => num(db.prepare(`DELETE FROM time_intervals WHERE device_id IN (SELECT id FROM devices) AND start_utc<?
    AND id NOT IN (SELECT source_interval_id FROM anomalies)`).run(iso(summaryCutMs)).changes));

  // Eski olay tabloları ve ajan sağlık geçmişi: ayrıntı süresi kadar tutulur.
  const deletedOther = tx(db, () => {
    let n = 0;
    for (const t of ['network_flows', 'dns_queries', 'dns_configuration_changes', 'processes']) n += num(db.prepare(`DELETE FROM ${t} WHERE observed_at_utc<?`).run(iso(detailCutMs)).changes);
    n += num(db.prepare('DELETE FROM agent_health WHERE observed_at_utc<?').run(iso(detailCutMs)).changes);
    return n;
  });

  // Silinen sayfaları dosyadan geri ver (auto_vacuum=INCREMENTAL); eski veritabanları bir kez tam VACUUM ile çevrilir.
  const page = num((db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size);
  const freeBefore = num((db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count);
  const mode = num((db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum);
  const pages = num((db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count);
  if (mode !== 2 && pages * page < 2_000_000_000) { db.exec('PRAGMA auto_vacuum=INCREMENTAL'); db.exec('VACUUM'); }
  else if (mode === 2 && freeBefore > 0) db.exec('PRAGMA incremental_vacuum');
  const freeAfter = num((db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count);
  db.exec('PRAGMA optimize');
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* bellek içi veritabanı */ }

  const report: MaintenanceReport = { atUtc: iso(now), ms: Math.round(performance.now() - t0), rolledDays, deletedDetails, deletedDns,
    compactedIntervals, deletedIntervals, deletedOther, vacuumedBytes: Math.max(0, freeBefore - freeAfter) * page };
  setSetting(db, 'storage.lastRun', report);
  return report;
}

export function storageInfo(db: DatabaseSync, dbPath?: string): StorageInfo {
  const pragma = (name: string) => num((db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[name]);
  const page = pragma('page_size');
  let walBytes = 0;
  if (dbPath) try { walBytes = statSync(dbPath + '-wal').size; } catch { /* WAL yok */ }
  const one = (sql: string) => (db.prepare(sql).get() as { v: string | number | null }).v;
  const detail = (db.prepare('SELECT min(m) v FROM (SELECT (SELECT min(slot) FROM flow_details WHERE device_id=d.id) m FROM devices d)').get() as { v: number | null }).v;
  const last = getSetting<MaintenanceReport>(db, 'storage.lastRun');
  const cutoff = iso(Date.now() - 3 * 60_000);
  return {
    retention: getRetention(db),
    dbBytes: pragma('page_count') * page, freeBytes: pragma('freelist_count') * page, walBytes,
    oldest: { detail: detail === null ? null : iso(Number(detail) * 1000), summary: one('SELECT min((SELECT min(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) v FROM devices d') as string | null, daily: one('SELECT min(day) v FROM device_days') as string | null },
    counts: {
      devices: num(one('SELECT count(*) v FROM devices')), demoDevices: demoDeviceCount(db),
      agents: num(one('SELECT count(*) v FROM agent_credentials WHERE revoked_at_utc IS NULL')),
      onlineAgents: num((db.prepare('SELECT count(*) v FROM agent_credentials WHERE revoked_at_utc IS NULL AND last_seen_utc>=?').get(cutoff) as { v: number }).v)
    },
    lastRun: last
  };
}
