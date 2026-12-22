PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS organizations (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sites (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Europe/Istanbul', created_at_utc TEXT NOT NULL,
  UNIQUE(organization_id, name)
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, external_id TEXT NOT NULL, name TEXT NOT NULL,
  ip_address TEXT, kind TEXT NOT NULL, first_seen_utc TEXT NOT NULL, last_seen_utc TEXT NOT NULL,
  UNIQUE(organization_id, external_id)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  external_id TEXT, display_name TEXT NOT NULL, username TEXT, sid TEXT, domain TEXT,
  role TEXT NOT NULL DEFAULT 'analyst' CHECK(role IN ('admin','analyst','viewer')), active INTEGER NOT NULL DEFAULT 1,
  created_at_utc TEXT NOT NULL, UNIQUE(organization_id, external_id)
);
CREATE TABLE IF NOT EXISTS device_users (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT, valid_from_utc TEXT NOT NULL, valid_to_utc TEXT,
  confidence TEXT NOT NULL CHECK(confidence IN ('verified','probable','unknown'))
);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  schema_version TEXT NOT NULL, platform TEXT NOT NULL, status TEXT NOT NULL, enrolled_at_utc TEXT NOT NULL,
  last_sequence INTEGER NOT NULL DEFAULT 0, UNIQUE(organization_id, device_id)
);
CREATE TABLE IF NOT EXISTS agent_health (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  observed_at_utc TEXT NOT NULL, last_connection_utc TEXT NOT NULL, dropped_event_count INTEGER NOT NULL DEFAULT 0,
  missing_sequence_count INTEGER NOT NULL DEFAULT 0, data_completeness TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS network_flows (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, event_id TEXT NOT NULL, observed_at_utc TEXT NOT NULL,
  source_ip TEXT, destination_ip TEXT NOT NULL, source_port INTEGER, destination_port INTEGER NOT NULL,
  protocol TEXT NOT NULL, bytes_sent INTEGER, bytes_received INTEGER, data_completeness TEXT NOT NULL,
  retention_until_utc TEXT NOT NULL, UNIQUE(organization_id, event_id)
);
CREATE TABLE IF NOT EXISTS dns_queries (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, event_id TEXT NOT NULL, observed_at_utc TEXT NOT NULL,
  query TEXT NOT NULL, response TEXT, result_code TEXT, dns_server TEXT, retention_until_utc TEXT NOT NULL,
  UNIQUE(organization_id, event_id)
);
CREATE TABLE IF NOT EXISTS dns_configuration_changes (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, event_id TEXT NOT NULL, observed_at_utc TEXT NOT NULL,
  previous_json TEXT, current_json TEXT NOT NULL, retention_until_utc TEXT NOT NULL, UNIQUE(organization_id, event_id)
);
CREATE TABLE IF NOT EXISTS processes (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, event_id TEXT NOT NULL, observed_at_utc TEXT NOT NULL,
  process_name TEXT NOT NULL, process_id INTEGER NOT NULL, username TEXT, user_sid TEXT, retention_until_utc TEXT NOT NULL,
  UNIQUE(organization_id, event_id)
);
CREATE TABLE IF NOT EXISTS time_intervals (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  source_event_id TEXT NOT NULL, start_utc TEXT NOT NULL, complete INTEGER NOT NULL CHECK(complete IN (0,1)),
  bytes_out INTEGER, flows_json TEXT NOT NULL, sample_count INTEGER NOT NULL DEFAULT 1, retention_until_utc TEXT NOT NULL,
  UNIQUE(organization_id, source_event_id), UNIQUE(device_id, start_utc)
);
CREATE TABLE IF NOT EXISTS baselines (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 0 AND 95), median_bytes INTEGER, sample_count INTEGER NOT NULL,
  range_start_utc TEXT NOT NULL, range_end_utc TEXT NOT NULL, rule_version TEXT NOT NULL,
  UNIQUE(device_id, slot_index, range_end_utc, rule_version)
);
CREATE TABLE IF NOT EXISTS anomalies (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  source_interval_id INTEGER NOT NULL REFERENCES time_intervals(id) ON DELETE RESTRICT, code TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL, score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100), priority TEXT NOT NULL,
  observed_bytes INTEGER NOT NULL, median_bytes INTEGER NOT NULL, facts_json TEXT NOT NULL, flows_json TEXT NOT NULL,
  rule_version TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Açık', created_at_utc TEXT NOT NULL,
  UNIQUE(organization_id, source_interval_id, rule_version), UNIQUE(organization_id, code)
);
CREATE TABLE IF NOT EXISTS analyst_decisions (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, anomaly_id INTEGER NOT NULL REFERENCES anomalies(id) ON DELETE RESTRICT,
  analyst_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, analyst_label TEXT NOT NULL, decision TEXT NOT NULL,
  note TEXT NOT NULL CHECK(length(note) <= 500), version INTEGER NOT NULL DEFAULT 1, decided_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS data_sources (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE RESTRICT, source_key TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  method TEXT NOT NULL, status TEXT NOT NULL, schema_version TEXT, last_success_utc TEXT, last_error_code TEXT,
  cursor_value TEXT, secret_reference TEXT, created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL,
  UNIQUE(organization_id, source_key)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY, organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  site_id INTEGER REFERENCES sites(id) ON DELETE RESTRICT, actor_type TEXT NOT NULL, actor_id TEXT NOT NULL,
  action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, occurred_at_utc TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_devices_scope ON devices(organization_id, site_id, name);
CREATE INDEX IF NOT EXISTS idx_intervals_device_time ON time_intervals(device_id, start_utc);
CREATE INDEX IF NOT EXISTS idx_anomalies_scope_time ON anomalies(organization_id, site_id, observed_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_decisions_anomaly_time ON analyst_decisions(anomaly_id, decided_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_flows_device_time ON network_flows(device_id, observed_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_dns_device_time ON dns_queries(device_id, observed_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_agent_health_agent_time ON agent_health(agent_id, observed_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_audit_scope_time ON audit_logs(organization_id, occurred_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_retention_intervals ON time_intervals(retention_until_utc);
CREATE INDEX IF NOT EXISTS idx_retention_flows ON network_flows(retention_until_utc);
