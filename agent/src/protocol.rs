//! Sunucuyla konuşulan JSON biçimi (uygulama/backend/src/agents.ts ile aynı).
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Flow {
    /// Süreç adı (ör. chrome.exe)
    pub p: String,
    /// Uzak IP
    pub d: String,
    /// DNS'ten bilinen ad
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub h: Option<String>,
    pub port: u16,
    pub proto: String,
    /// Gönderilen bayt
    pub o: u64,
    /// Alınan bayt
    pub i: u64,
    /// Bağlantı sayısı
    pub c: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DnsCount {
    pub n: String,
    pub c: u64,
}

/// Bir dakikalık özet. `t`: dakikanın başlangıcı (Unix saniye).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Window {
    pub t: u64,
    pub flows: Vec<Flow>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub dns: Vec<DnsCount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryBody {
    pub seq: u64,
    pub dropped: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    pub agent_version: String,
    pub windows: Vec<Window>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollBody {
    pub enrollment_key: String,
    pub machine_id: String,
    pub hostname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    pub os: String,
    pub agent_version: String,
    pub chassis: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollResponse {
    pub agent_id: String,
    pub agent_key: String,
    #[serde(default = "default_interval")]
    pub interval_sec: u64,
}
fn default_interval() -> u64 { 60 }

/// Sunucuya gidecek en fazla pencere sayısı (sunucu sınırı 180).
pub const MAX_WINDOWS_PER_BATCH: usize = 60;
/// Pencere başına en fazla akış (sunucu sınırı 5000); fazlası "(diğer)" satırında toplanır.
pub const MAX_FLOWS_PER_WINDOW: usize = 500;
pub const MAX_DNS_PER_WINDOW: usize = 500;
