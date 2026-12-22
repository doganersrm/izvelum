-- time_intervals sadeleştirme (1 yıllık ölçek testinde tablonun 3 katı yer indekslere gidiyordu):
--  * Ajan satırlarında source_event_id ve retention_until_utc boş kalır (saklama bakım işinde, tarihe göre yapılır).
--  * Aynı işi gören idx_intervals_device_time, kullanılmayan idx_retention_intervals ve idx_intervals_start kaldırılır;
--    tarih aralığı sorguları "device_id IN (...) AND start_utc ..." biçimiyle (device_id, start_utc) indeksini kullanır.
-- SQLite'ın önerdiği yeniden oluşturma yöntemi; migrate() bu sırada yabancı anahtar denetimini kapatıp sonunda doğrular.
CREATE TABLE time_intervals_yeni (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  source_event_id TEXT, start_utc TEXT NOT NULL, complete INTEGER NOT NULL CHECK(complete IN (0,1)),
  bytes_out INTEGER, flows_json TEXT NOT NULL, sample_count INTEGER NOT NULL DEFAULT 1, retention_until_utc TEXT,
  UNIQUE(device_id, start_utc)
);
INSERT INTO time_intervals_yeni(id,organization_id,site_id,device_id,source_event_id,start_utc,complete,bytes_out,flows_json,sample_count,retention_until_utc)
  SELECT id,organization_id,site_id,device_id,CASE WHEN source_event_id LIKE 'ajan-%' THEN NULL ELSE source_event_id END,start_utc,complete,bytes_out,flows_json,sample_count,
    CASE WHEN source_event_id LIKE 'ajan-%' THEN NULL ELSE retention_until_utc END FROM time_intervals;
DROP TABLE time_intervals;
ALTER TABLE time_intervals_yeni RENAME TO time_intervals;
CREATE UNIQUE INDEX idx_intervals_source ON time_intervals(organization_id, source_event_id) WHERE source_event_id IS NOT NULL;
-- Ayrıntı tablolarında silme cihaz başına birincil anahtarla yapılır; ayrı dilim indeksi gereksiz.
DROP INDEX IF EXISTS idx_flow_details_slot;
DROP INDEX IF EXISTS idx_dns_details_slot;
