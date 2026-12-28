//! Güncelleme denetimi: sunucudaki ajan dosyasını indirir, doğrular, sınar ve çalışanın yerine koyar.
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::config::{self, Settings};
use crate::update::{parse_version, sha256, sha256_file, Files};
use super::http::Client;

const MAX_EXE: usize = 64 * 1024 * 1024;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug)]
pub enum Outcome { Current, Older(String), Installed(String) }

fn server_sha(c: &Client) -> Result<Option<String>, String> {
    let r = c.get("/api/agent/v1/ajan.sha256", 64 * 1024).map_err(|e| e.to_string())?;
    if r.status == 404 { return Ok(None); }   // Sunucuda dağıtılacak dosya yok.
    let sha = String::from_utf8_lossy(&r.body).trim().to_ascii_uppercase();
    if r.status != 200 || sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) { return Err(format!("özet alınamadı (HTTP {})", r.status)); }
    Ok(Some(sha))
}

/// Komutu çalıştırır, süresi dolarsa sonlandırır; başarılıysa çıktısını döndürür.
fn output(exe: &Path, args: &[&std::ffi::OsStr], limit: Duration) -> Result<String, String> {
    let mut child = Command::new(exe).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW).spawn().map_err(|e| format!("yeni sürüm çalıştırılamadı: {e}"))?;
    let end = Instant::now() + limit;
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if Instant::now() >= end { let _ = child.kill(); let _ = child.wait(); return Err("yeni sürüm yanıt vermedi".into()); }
        std::thread::sleep(Duration::from_millis(100));
    }
    let o = child.wait_with_output().map_err(|e| e.to_string())?;
    if !o.status.success() { return Err(format!("yeni sürüm sınamayı geçemedi: {}", String::from_utf8_lossy(&o.stderr).trim())); }
    Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// `settings` ayar.json yoludur; yeni sürüm sunucuya aynı ayarlarla bağlanabildiğini gösterir.
pub fn check(f: &Files, c: &Client, settings: &Path) -> Result<Outcome, String> {
    let Some(want) = server_sha(c)? else { return Ok(Outcome::Current) };
    if sha256_file(&f.exe).map_err(|e| e.to_string())? == want || f.load().skipped.contains(&want) { return Ok(Outcome::Current); }
    let r = install(f, c, settings, &want);
    if !matches!(r, Ok(Outcome::Installed(_))) { let _ = fs::remove_file(&f.new); }
    r
}

fn install(f: &Files, c: &Client, settings: &Path, want: &str) -> Result<Outcome, String> {
    let r = c.get("/api/agent/v1/ajan.exe", MAX_EXE).map_err(|e| format!("indirilemedi: {e}"))?;
    if r.status != 200 { return Err(format!("indirilemedi (HTTP {})", r.status)); }
    if sha256(&r.body) != want { return Err("indirilen dosyanın SHA-256 özeti tutmadı".into()); }
    fs::write(&f.new, &r.body).map_err(|e| format!("dosya yazılamadı: {e}"))?;
    let version = output(&f.new, &["surum".as_ref()], Duration::from_secs(60))?;
    let (new, own) = (parse_version(&version).ok_or("yeni dosyanın sürümü okunamadı")?, parse_version(crate::VERSION));
    if Some(new) < own { f.skip(want).map_err(|e| e.to_string())?; return Ok(Outcome::Older(version)); }
    output(&f.new, &["sina".as_ref(), "--ayar".as_ref(), settings.as_os_str()], Duration::from_secs(120))?;
    f.apply(want).map_err(|e| format!("dosya değiştirilemedi: {e}"))?;
    Ok(Outcome::Installed(version))
}

/// "sina" komutu: bu exe verilen ayarlarla sunucuya güvenli bağlanabiliyor mu? Çalışan ajan yeni sürüme geçmeden çağırır.
pub fn self_test(settings: &Path) -> Result<String, String> {
    let s: Settings = config::load(settings).map_err(|e| format!("Ayar dosyası okunamadı: {e}"))?;
    server_sha(&super::agent::client(&s)?)?;
    Ok("tamam".into())
}
