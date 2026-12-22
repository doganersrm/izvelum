-- Uygulama hesapları, oturumlar, cihaz grupları, atamalar, alarm kuralları ve bildirimler.
-- Not: 001'deki users tablosu agent'ın cihazlarda gördüğü kullanıcılardır; uygulama hesabı değildir.

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 64),
  email TEXT CHECK(email IS NULL OR length(email) <= 120),
  role TEXT NOT NULL CHECK(role IN ('admin','analyst')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK(must_change_password IN (0,1)),
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK(totp_enabled IN (0,1)),
  totp_pending TEXT,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  avatar TEXT CHECK(avatar IS NULL OR length(avatar) <= 200000),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until_utc TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  last_login_utc TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mfa_pending INTEGER NOT NULL DEFAULT 0 CHECK(mfa_pending IN (0,1)),
  created_at_utc TEXT NOT NULL,
  expires_at_utc TEXT NOT NULL,
  last_seen_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_groups (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 48),
  description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 200),
  created_at_utc TEXT NOT NULL,
  UNIQUE(organization_id, name)
);
CREATE TABLE IF NOT EXISTS device_group_members (
  group_id INTEGER NOT NULL REFERENCES device_groups(id) ON DELETE CASCADE,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  PRIMARY KEY(group_id, device_id)
);
CREATE TABLE IF NOT EXISTS account_groups (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES device_groups(id) ON DELETE CASCADE,
  PRIMARY KEY(account_id, group_id)
);
CREATE TABLE IF NOT EXISTS account_devices (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  PRIMARY KEY(account_id, device_id)
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK(kind IN ('passive_hours','high_volume','high_usage','daily_total','new_destination','anomaly_score')),
  params_json TEXT NOT NULL DEFAULT '{}',
  group_id INTEGER REFERENCES device_groups(id) ON DELETE SET NULL,
  severity TEXT NOT NULL CHECK(severity IN ('Düşük','Orta','Yüksek')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  rule_id INTEGER NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  local_day TEXT NOT NULL,
  slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 0 AND 95),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('Düşük','Orta','Yüksek')),
  created_at_utc TEXT NOT NULL,
  UNIQUE(rule_id, device_id, local_day)
);
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  read_at_utc TEXT NOT NULL,
  PRIMARY KEY(notification_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS idx_group_members_device ON device_group_members(device_id);
CREATE INDEX IF NOT EXISTS idx_notifications_day ON notifications(organization_id, local_day DESC);
