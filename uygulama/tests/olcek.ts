// Ölçek verisi üretici: N cihazın 1 yıllık verisini, ajanların göndereceği biçimde ve katmanlı saklamanın
// bırakacağı durumda (son günler ayrıntılı, öncesi yalnız özet) doğrudan SQL ile üretir.
// Test: tests/olcek.test.ts. Elle: node tests/olcek.ts <cihaz> <dosya>
import type { DatabaseSync } from 'node:sqlite';
import { migrate } from '../database/src/database.ts';

export type ScaleOptions = { devices: number; days: number; detailDays: number; flowsPerSlot: number; dnsPerSlot: number; now: number };
const SLOT = 900;

export function generateScale(db: DatabaseSync, o: ScaleOptions): { intervals: number; details: number } {
  migrate(db);
  db.exec('PRAGMA synchronous = OFF; PRAGMA cache_size = -262144');   // Yalnız üretim sırasında: hız için
  const stamp = new Date(o.now).toISOString();
  db.exec('BEGIN');
  const org = Number(db.prepare('INSERT INTO organizations(name,created_at_utc) VALUES(?,?)').run('Ölçek', stamp).lastInsertRowid);
  const site = Number(db.prepare('INSERT INTO sites(organization_id,name,created_at_utc) VALUES(?,?,?)').run(org, 'Ofis', stamp).lastInsertRowid);
  const dev = db.prepare("INSERT INTO devices(organization_id,site_id,external_id,name,ip_address,kind,first_seen_utc,last_seen_utc) VALUES(?,?,?,?,?,'İş istasyonu',?,?)");
  for (let i = 1; i <= o.devices; i++) dev.run(org, site, `ajan:olcek-${i}`, `PC-${String(i).padStart(3, '0')}`, `10.0.${i >> 8}.${i & 255}`, stamp, stamp);
  db.exec('COMMIT');

  const end = Math.floor(o.now / 1000 / SLOT) * SLOT, start = end - o.days * 86_400, detailStart = end - o.detailDays * 86_400;
  // Mesai saatlerinde trafik, gece az: (saat 6-18 arası) büyük, dışı küçük; cihaz ve dilime göre değişken.
  const vol = `(CASE WHEN ((s/3600)+3)%24 BETWEEN 8 AND 18 THEN 2000000 ELSE 50000 END + ((d*7919 + s/900*104729) % 1000000))`;
  db.exec('BEGIN');
  // 15 dakikalık özetler: ayrıntı süresinden eskiler akış listesi boş (bakımın bıraktığı hal).
  db.prepare(`WITH RECURSIVE sl(s) AS (SELECT ? UNION ALL SELECT s+${SLOT} FROM sl WHERE s+${SLOT}<?),
    dv(d) AS (SELECT id FROM devices WHERE organization_id=?)
    INSERT INTO time_intervals(organization_id,site_id,device_id,start_utc,complete,bytes_out,flows_json)
    SELECT ?, ?, d, strftime('%Y-%m-%dT%H:%M:%S.000Z', s, 'unixepoch'), 1, ${vol},
      CASE WHEN s>=? THEN json_array(
        json_object('dst','142.250.187.'||(d%200),'proto','tcp','port',443,'bytes_out',${vol}/2),
        json_object('dst','52.112.0.'||(s/900%50),'proto','udp','port',3478,'bytes_out',${vol}/4),
        json_object('dst','20.42.73.'||(d%30),'proto','tcp','port',443,'bytes_out',${vol}/8),
        json_object('dst','10.0.0.5','proto','tcp','port',445,'bytes_out',${vol}/16),
        json_object('dst','8.8.8.8','proto','udp','port',53,'bytes_out',800)) ELSE '[]' END
    FROM dv, sl`).run(start, end, org, org, site, detailStart);
  // Ayrıntı: dilim başına flowsPerSlot süreç+hedef satırı.
  db.prepare(`WITH RECURSIVE sl(s) AS (SELECT ? UNION ALL SELECT s+${SLOT} FROM sl WHERE s+${SLOT}<?),
    fl(f) AS (SELECT 0 UNION ALL SELECT f+1 FROM fl WHERE f+1<?),
    dv(d) AS (SELECT id FROM devices WHERE organization_id=?)
    INSERT INTO flow_details(device_id,slot,process,dst,port,proto,host,bytes_out,bytes_in,conns)
    SELECT d, s, CASE f%5 WHEN 0 THEN 'chrome.exe' WHEN 1 THEN 'teams.exe' WHEN 2 THEN 'outlook.exe' WHEN 3 THEN 'svchost.exe' ELSE 'onedrive.exe' END,
      '142.250.'||(f%7)||'.'||((d+f)%250), CASE WHEN f%3=0 THEN 443 ELSE 80+f END, 'tcp', 'site'||f||'.example.com',
      ${vol}/(f+2), ${vol}/(f+1), 1+f%4
    FROM dv, sl, fl`).run(detailStart, end, o.flowsPerSlot, org);
  db.prepare(`WITH RECURSIVE sl(s) AS (SELECT ? UNION ALL SELECT s+${SLOT} FROM sl WHERE s+${SLOT}<?),
    nm(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM nm WHERE n+1<?),
    dv(d) AS (SELECT id FROM devices WHERE organization_id=?)
    INSERT INTO dns_details(device_id,slot,name,count) SELECT d, s, 'alan'||n||'.example.com', 1+(s/900+n)%9 FROM dv, sl, nm`).run(detailStart, end, o.dnsPerSlot, org);
  db.exec('COMMIT');
  // Kararlı durum: önceki gecelerin bakımı yapılmış say (günlük özetler var, eski akış listeleri boş).
  db.exec('BEGIN');
  db.prepare(`INSERT INTO device_days(device_id,day,bytes_out,active_slots) SELECT device_id, date(start_utc,'+3 hours') dy, sum(bytes_out), count(*)
    FROM time_intervals WHERE start_utc<? GROUP BY device_id, dy`).run(new Date((end - 86_400) * 1000).toISOString());
  const set = db.prepare("INSERT OR REPLACE INTO settings(key,value,updated_at_utc) VALUES(?,?,?)");
  const localDay = (sec: number) => new Date((Math.floor((sec * 1000 + 3 * 3_600_000) / 86_400_000) * 86_400_000) - 3 * 3_600_000);
  set.run('storage.rolledUntil', JSON.stringify(localDay(end - 86_400).toISOString()), stamp);
  set.run('storage.compactedUntil', JSON.stringify(localDay(detailStart).toISOString()), stamp);
  db.exec('COMMIT');
  db.exec('PRAGMA synchronous = NORMAL; PRAGMA wal_checkpoint(TRUNCATE)');
  const n = (t: string) => Number((db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n);
  return { intervals: n('time_intervals'), details: n('flow_details') };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('olcek.ts')) {
  const { openDatabase } = await import('../database/src/database.ts');
  const { runMaintenance, storageInfo } = await import('../backend/src/storage.ts');
  const devices = Number(process.argv[2] ?? 100), file = process.argv[3] ?? 'olcek.sqlite';
  const db = openDatabase(file); const t = performance.now();
  const r = generateScale(db, { devices, days: 395, detailDays: 31, flowsPerSlot: 15, dnsPerSlot: 5, now: Date.now() });
  console.log('üretim', Math.round(performance.now() - t), 'ms', r);
  console.log('bakım', runMaintenance(db));
  const s = storageInfo(db, file); console.log('boyut MB', Math.round(s.dbBytes / 1e6), 'boş MB', Math.round(s.freeBytes / 1e6));
  db.close();
}
