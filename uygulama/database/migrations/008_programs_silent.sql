-- Yeni kural türleri: ilk kez görülen program (new_program) ve veri göndermeyi bırakan ajan (agent_silent).
-- CHECK kısıtı değiştiği için tablo yeniden kurulur (migrate() yabancı anahtar denetimini kapatıp sonunda doğrular).
CREATE TABLE alert_rules_yeni (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK(kind IN ('passive_hours','high_volume','high_usage','daily_total','new_destination','anomaly_score','new_program','agent_silent')),
  params_json TEXT NOT NULL DEFAULT '{}',
  group_id INTEGER REFERENCES device_groups(id) ON DELETE SET NULL,
  severity TEXT NOT NULL CHECK(severity IN ('Düşük','Orta','Yüksek')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
INSERT INTO alert_rules_yeni SELECT id,organization_id,name,kind,params_json,group_id,severity,enabled,created_at_utc,updated_at_utc FROM alert_rules;
DROP TABLE alert_rules;
ALTER TABLE alert_rules_yeni RENAME TO alert_rules;

-- Cihaz başına görülen programlar: ilk ve son görülme. Yeni program kuralı buna bakar (30 günlük ayrıntıyı taramadan).
CREATE TABLE device_programs (
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE, process TEXT NOT NULL,
  first_slot INTEGER NOT NULL, last_slot INTEGER NOT NULL,
  PRIMARY KEY(device_id, process)
) WITHOUT ROWID;
INSERT INTO device_programs(device_id,process,first_slot,last_slot)
  SELECT device_id,process,min(slot),max(slot) FROM flow_details GROUP BY device_id,process;

-- Kuralları kurulmuş kuruluşlara iki yeni varsayılan kural.
INSERT INTO alert_rules(organization_id,name,kind,params_json,group_id,severity,enabled,created_at_utc,updated_at_utc)
  SELECT DISTINCT organization_id,'Yeni program','new_program','{}',NULL,'Orta',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM alert_rules;
INSERT INTO alert_rules(organization_id,name,kind,params_json,group_id,severity,enabled,created_at_utc,updated_at_utc)
  SELECT DISTINCT organization_id,'Sessizleşen ajan','agent_silent','{"minutes":60}',NULL,'Orta',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM alert_rules WHERE kind<>'new_program';
