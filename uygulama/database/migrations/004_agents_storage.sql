-- Gerçek ajanlar ve katmanlı saklama.
-- Ayrıntı (flow_details, dns_details): 15 dakikalık dilimde süreç + hedef bazında, varsayılan 30 gün.
-- Özet (time_intervals): cihaz başına 15 dakikalık toplam, 13 ay; 30 günden eskilerin akış listesi boşaltılır.
-- Günlük (device_days): cihaz başına gün toplamı, süresiz (100 cihaz için yılda ~36 bin satır).

-- GPO ile dağıtılan kurulum anahtarı. Yalnız SHA-256 özeti saklanır.
CREATE TABLE IF NOT EXISTS agent_enrollment_keys (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL, created_by INTEGER, created_at_utc TEXT NOT NULL, expires_at_utc TEXT, revoked_at_utc TEXT,
  use_count INTEGER NOT NULL DEFAULT 0, last_used_utc TEXT
);
-- Her ajanın kendi anahtarı (kayıtta üretilir, yalnız özeti saklanır) ve son durumu.
CREATE TABLE IF NOT EXISTS agent_credentials (
  agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE, key_hash TEXT NOT NULL,
  enrollment_key_id INTEGER REFERENCES agent_enrollment_keys(id) ON DELETE SET NULL,
  created_at_utc TEXT NOT NULL, revoked_at_utc TEXT, last_seen_utc TEXT, last_ip TEXT, last_seq INTEGER NOT NULL DEFAULT 0,
  agent_version TEXT, os TEXT, hostname TEXT, dropped_total INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS flow_details (
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE, slot INTEGER NOT NULL,
  process TEXT NOT NULL, dst TEXT NOT NULL, port INTEGER NOT NULL, proto TEXT NOT NULL, host TEXT,
  bytes_out INTEGER NOT NULL, bytes_in INTEGER NOT NULL, conns INTEGER NOT NULL,
  PRIMARY KEY(device_id, slot, process, dst, port, proto)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_flow_details_slot ON flow_details(slot);
CREATE TABLE IF NOT EXISTS dns_details (
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE, slot INTEGER NOT NULL, name TEXT NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY(device_id, slot, name)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_dns_details_slot ON dns_details(slot);
CREATE TABLE IF NOT EXISTS device_days (
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE, day TEXT NOT NULL,
  bytes_out INTEGER NOT NULL, active_slots INTEGER NOT NULL, top_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY(device_id, day)
) WITHOUT ROWID;
-- (idx_intervals_start 005 ile kaldırıldı)
CREATE INDEX IF NOT EXISTS idx_anomalies_interval ON anomalies(source_interval_id);
CREATE INDEX IF NOT EXISTS idx_agent_health_agent ON agent_health(agent_id, id);
