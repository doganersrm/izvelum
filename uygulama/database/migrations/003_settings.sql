-- Sunucu ayarları (ağ adresi, portlar, ek alan adları) ve tek kullanımlık kurulum şifresinin özeti.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
