//! Ajan ayarları ve kimliği. Windows'ta C:\ProgramData\IzvelumAjan altında, yalnız SYSTEM ve yöneticilerin
//! okuyabildiği klasörde durur.
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// https://sunucu:4310
    pub server: String,
    /// İzvelum kök sertifikasının SHA-256 parmak izi (AA:BB:... biçiminde).
    pub ca_fingerprint: String,
    /// Yalnız ilk kayıt için; kayıttan sonra silinir.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub enrollment_key: Option<String>,
    /// Güncelleme denetimi aralığı (saniye). Yoksa saatte bir; 0 kapatır.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub update_sec: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// "ajanId.anahtar"
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub agent_key: Option<String>,
    pub seq: u64,
    /// Henüz bildirilmemiş kayıp pencere sayısı.
    pub dropped: u64,
    /// Sunucu ajanı iptal ettiyse: veri toplanmaz, saatte bir yeniden denenir.
    #[serde(default)]
    pub revoked: bool,
}

pub struct Paths { pub root: PathBuf }
impl Paths {
    pub fn new(root: impl Into<PathBuf>) -> Self { Self { root: root.into() } }
    pub fn settings(&self) -> PathBuf { self.root.join("ayar.json") }
    pub fn state(&self) -> PathBuf { self.root.join("durum.json") }
    pub fn queue(&self) -> PathBuf { self.root.join("kuyruk") }
    pub fn log(&self) -> PathBuf { self.root.join("ajan.log") }
}

fn write_atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(&tmp, path)
}
pub fn load<T: for<'a> Deserialize<'a>>(path: &Path) -> io::Result<T> {
    serde_json::from_slice(&fs::read(path)?).map_err(io::Error::other)
}
pub fn save<T: Serialize>(path: &Path, v: &T) -> io::Result<()> {
    write_atomic(path, &serde_json::to_vec_pretty(v).map_err(io::Error::other)?)
}

/// "8B:F6:7d..." ya da "8bf67d..." biçimini 32 baytlık diziye çevirir.
pub fn parse_fingerprint(s: &str) -> Option<[u8; 32]> {
    let hex: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 64 || s.chars().any(|c| !(c.is_ascii_hexdigit() || c == ':' || c == ' ')) { return None; }
    let mut out = [0u8; 32];
    for (i, b) in out.iter_mut().enumerate() { *b = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()?; }
    Some(out)
}

/// "https://host:port" -> (host, port). Yalnız https kabul edilir.
pub fn parse_server(url: &str) -> Option<(String, u16)> {
    let rest = url.trim().trim_end_matches('/').strip_prefix("https://")?;
    if rest.contains('/') || rest.is_empty() { return None; }
    let (host, port) = if let Some(r) = rest.strip_prefix('[') {
        let (h, p) = r.split_once(']')?; (h.to_string(), p.strip_prefix(':').map(|p| p.parse().ok()).unwrap_or(Some(443))?)
    } else if let Some((h, p)) = rest.rsplit_once(':') { (h.to_string(), p.parse().ok()?) } else { (rest.to_string(), 443) };
    if host.is_empty() || port == 0 { return None; }
    Some((host, port))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parmak_izi_iki_bicimde_okunur() {
        let a = "8B:F6:7D:4C:85:AD:F9:CA:9B:DD:E4:5B:B7:AA:06:C0:3E:54:8D:AE:23:7B:48:6B:DA:70:6F:C8:D6:E4:43:A7";
        let b = a.replace(':', "").to_lowercase();
        assert_eq!(parse_fingerprint(a), parse_fingerprint(&b));
        assert_eq!(parse_fingerprint(a).unwrap()[0], 0x8b);
        assert!(parse_fingerprint("8B:F6").is_none());
        assert!(parse_fingerprint(&format!("{a}Z")).is_none());
    }
    #[test]
    fn sunucu_adresi_okunur() {
        assert_eq!(parse_server("https://192.168.10.20:4310"), Some(("192.168.10.20".into(), 4310)));
        assert_eq!(parse_server("https://izvelum.sirket.local/"), Some(("izvelum.sirket.local".into(), 443)));
        assert_eq!(parse_server("https://[fd00::1]:4310"), Some(("fd00::1".into(), 4310)));
        assert!(parse_server("http://x:4310").is_none());
        assert!(parse_server("https://x:4310/api").is_none());
    }
}
