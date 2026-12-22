-- Ajanla gelen cihazlar örnek verinin ilk bölgesine ("Depo") düşüyordu. Bölgesi belirlenmemiş cihazlar "Tanımsız" bölgesinde durur.
INSERT INTO sites(organization_id,name,timezone,created_at_utc)
  SELECT o.id,'Tanımsız','Europe/Istanbul',strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM organizations o
  WHERE EXISTS(SELECT 1 FROM devices d WHERE d.organization_id=o.id AND d.external_id LIKE 'ajan:%')
    AND NOT EXISTS(SELECT 1 FROM sites s WHERE s.organization_id=o.id AND s.name='Tanımsız');
CREATE TEMP TABLE tasinan AS
  SELECT d.id device_id,(SELECT s.id FROM sites s WHERE s.organization_id=d.organization_id AND s.name='Tanımsız') site_id
  FROM devices d WHERE d.external_id LIKE 'ajan:%';
UPDATE devices SET site_id=(SELECT site_id FROM tasinan WHERE device_id=devices.id) WHERE id IN (SELECT device_id FROM tasinan);
UPDATE agents SET site_id=(SELECT site_id FROM tasinan WHERE device_id=agents.device_id) WHERE device_id IN (SELECT device_id FROM tasinan);
UPDATE agent_health SET site_id=(SELECT a.site_id FROM agents a WHERE a.id=agent_health.agent_id) WHERE agent_id IN (SELECT id FROM agents WHERE device_id IN (SELECT device_id FROM tasinan));
UPDATE time_intervals SET site_id=(SELECT site_id FROM tasinan WHERE device_id=time_intervals.device_id) WHERE device_id IN (SELECT device_id FROM tasinan);
UPDATE baselines SET site_id=(SELECT site_id FROM tasinan WHERE device_id=baselines.device_id) WHERE device_id IN (SELECT device_id FROM tasinan);
UPDATE anomalies SET site_id=(SELECT site_id FROM tasinan WHERE device_id=anomalies.device_id) WHERE device_id IN (SELECT device_id FROM tasinan);
UPDATE analyst_decisions SET site_id=(SELECT site_id FROM anomalies a WHERE a.id=analyst_decisions.anomaly_id) WHERE anomaly_id IN (SELECT id FROM anomalies WHERE device_id IN (SELECT device_id FROM tasinan));
-- Bölge seçilmeden oluşturulmuş kurulum anahtarları da yeni cihazları "Tanımsız"a ekler.
UPDATE agent_enrollment_keys SET site_id=(SELECT s.id FROM sites s WHERE s.organization_id=agent_enrollment_keys.organization_id AND s.name='Tanımsız')
  WHERE EXISTS(SELECT 1 FROM sites s WHERE s.organization_id=agent_enrollment_keys.organization_id AND s.name='Tanımsız');
DROP TABLE tasinan;
