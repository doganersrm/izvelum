-- Alarm kuralına takılan cihaz için olay kaydı: kural, cihaz ve yerel gün başına bir olay.
-- Kural silinse de olay ve analist kararları kalır (rule_id boşalır, kural adı olayda saklanır).
ALTER TABLE anomalies ADD COLUMN rule_id INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL;
ALTER TABLE anomalies ADD COLUMN local_day TEXT;
ALTER TABLE anomalies ADD COLUMN rule_name TEXT;
ALTER TABLE anomalies ADD COLUMN detail TEXT;
CREATE UNIQUE INDEX idx_anomalies_rule_day ON anomalies(rule_id, device_id, local_day) WHERE rule_id IS NOT NULL;
