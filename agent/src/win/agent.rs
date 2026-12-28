//! Ajanın ana döngüsü: ETW'den özet topla, dakikada bir kuyruğa yaz, kuyruğu sunucuya gönder.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::aggregate::Aggregator;
use crate::config::{self, parse_fingerprint, parse_server, Paths, Settings, State};
use crate::protocol::{EnrollBody, EnrollResponse, TelemetryBody, MAX_WINDOWS_PER_BATCH};
use crate::queue::{gzip, DiskQueue};
use super::etw::Etw;
use super::http::Client;
use crate::update::{Files, TRIAL};
use super::sys::{self, ProcessNames};
use super::update::{self, Outcome};

const QUEUE_LIMIT: u64 = 50 * 1024 * 1024;

/// Basit kayıt dosyası: 2 MB'ı geçince bir kez yedeklenir.
pub struct Log { path: std::path::PathBuf, echo: bool }
impl Log {
    pub fn new(path: std::path::PathBuf, echo: bool) -> Self { Self { path, echo } }
    pub fn info(&self, msg: &str) {
        let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let line = format!("{ts} {msg}\n");
        if self.echo { print!("{line}"); }
        if fs::metadata(&self.path).map(|m| m.len() > 2 * 1024 * 1024).unwrap_or(false) { let _ = fs::rename(&self.path, self.path.with_extension("log.1")); }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.path) { let _ = f.write_all(line.as_bytes()); }
    }
}

fn unix() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

pub fn client(s: &Settings) -> Result<Client, String> {
    let (host, port) = parse_server(&s.server).ok_or("Sunucu adresi https://ad:port biçiminde olmalı.")?;
    let pin = parse_fingerprint(&s.ca_fingerprint).ok_or("Kök sertifika parmak izi 64 onaltılık karakter olmalı.")?;
    Ok(Client::new(host, port, pin))
}

/// Kurulum anahtarıyla sunucuya kaydolur ve ajan anahtarını kaydeder.
pub fn enroll(paths: &Paths, s: &mut Settings, st: &mut State, log: &Log) -> Result<(), String> {
    let key = s.enrollment_key.clone().ok_or("Kurulum anahtarı yok; 'kur' komutuyla verilmeli.")?;
    let body = EnrollBody { enrollment_key: key, machine_id: sys::machine_id(), hostname: sys::hostname(), domain: sys::domain(),
        os: sys::os_name(), agent_version: crate::VERSION.into(), chassis: sys::chassis().into() };
    let r = client(s)?.post("/api/agent/v1/kayit", &serde_json::to_vec(&body).map_err(|e| e.to_string())?, false, None).map_err(|e| format!("Sunucuya bağlanılamadı: {e}"))?;
    if r.status != 200 { return Err(format!("Kayıt reddedildi (HTTP {}): {}", r.status, String::from_utf8_lossy(&r.body))); }
    let er: EnrollResponse = serde_json::from_slice(&r.body).map_err(|e| e.to_string())?;
    st.agent_key = Some(er.agent_key); st.seq = 0; st.revoked = false;
    config::save(&paths.state(), st).map_err(|e| e.to_string())?;
    // Kurulum anahtarı artık gerekmez: diskte bırakılmaz.
    s.enrollment_key = None;
    config::save(&paths.settings(), s).map_err(|e| e.to_string())?;
    log.info(&format!("Sunucuya kaydolundu (ajan {}).", er.agent_id));
    Ok(())
}

/// `Updated`: exe değişti, hizmet yeni sürümle yeniden başlamalı.
#[derive(Debug, PartialEq, Eq)]
pub enum Exit { Stopped, Updated }

/// İlk denetim ve aralık. Bütün bilgisayarlar aynı anda indirmesin diye ilk denetim makineye göre 5-35 dakikaya yayılır.
fn update_schedule(setting: Option<u64>, machine: &str) -> Option<(Duration, Duration)> {
    match setting {
        Some(0) => None,
        Some(n) => { let d = Duration::from_secs(n.max(10)); Some((d, d)) }
        None => { let spread = machine.bytes().fold(0u64, |h, b| h.wrapping_mul(31).wrapping_add(b.into())) % 1800; Some((Duration::from_secs(300 + spread), Duration::from_secs(3600))) }
    }
}

enum Sent { Ok, Empty, Revoked, Retry(String) }

fn send_batch(paths: &Paths, s: &Settings, st: &mut State, q: &DiskQueue, host: &str, os: &str) -> Sent {
    let Some(key) = st.agent_key.clone() else { return Sent::Retry("kayıtlı değil".into()) };
    let batch = match q.take_batch(MAX_WINDOWS_PER_BATCH) { Ok(Some(b)) => b, Ok(None) => return Sent::Empty, Err(e) => return Sent::Retry(e.to_string()) };
    let body = TelemetryBody { seq: st.seq + 1, dropped: st.dropped, hostname: Some(host.into()), os: Some(os.into()), agent_version: crate::VERSION.into(), windows: batch.1 };
    let json = match serde_json::to_vec(&body) { Ok(j) => j, Err(e) => return Sent::Retry(e.to_string()) };
    let data = gzip(&json).unwrap_or(json.clone());
    let c = match client(s) { Ok(c) => c, Err(e) => return Sent::Retry(e) };
    match c.post("/api/agent/v1/telemetry", &data, true, Some(&key)) {
        Ok(r) if r.status == 200 => {
            st.seq += 1; st.dropped = 0;
            let _ = config::save(&paths.state(), st);
            for id in batch.0 { let _ = q.remove(id); }
            Sent::Ok
        }
        // İptal edilen ya da sunucuda verisi silinen ajan: toplama durur, saatte bir sorulur.
        Ok(r) if r.status == 401 && { let b = String::from_utf8_lossy(&r.body); b.contains("revoked") || b.contains("unknown") } => Sent::Revoked,
        Ok(r) if r.status == 400 => {
            // Sunucunun kabul etmediği parti: tekrar tekrar denenmesin.
            for id in batch.0 { let _ = q.remove(id); }
            Sent::Retry(format!("parti reddedildi (HTTP 400): {}", String::from_utf8_lossy(&r.body)))
        }
        Ok(r) => Sent::Retry(format!("HTTP {}: {}", r.status, String::from_utf8_lossy(&r.body).chars().take(200).collect::<String>())),
        Err(e) => Sent::Retry(e.to_string()),
    }
}

/// İptal edilmiş ajan: boş bir partiyle sunucunun ajanı geri alıp almadığını sorar.
fn probe(s: &Settings, st: &mut State) -> bool {
    let (Some(key), Ok(c)) = (st.agent_key.clone(), client(s)) else { return false };
    let body = TelemetryBody { seq: st.seq + 1, dropped: 0, hostname: None, os: None, agent_version: crate::VERSION.into(), windows: vec![] };
    let Ok(json) = serde_json::to_vec(&body) else { return false };
    matches!(c.post("/api/agent/v1/telemetry", &json, false, Some(&key)), Ok(r) if r.status == 200) && { st.seq += 1; true }
}

/// Hizmet döngüsü. `stop` true dönünce temiz kapanır. `trial`: yeni kurulan sürüm deneniyor; ETW açılmazsa beklemeden
/// hata döner (hizmet yeniden başlar, tekrarlarsa eski sürüme dönülür).
pub fn run(paths: &Paths, files: &Files, mut trial: bool, stop: &dyn Fn(Duration) -> bool, log: &Log) -> Result<Exit, String> {
    let mut s: Settings = config::load(&paths.settings()).map_err(|e| format!("Ayar dosyası okunamadı ({}): {e}", paths.settings().display()))?;
    let mut st: State = config::load(&paths.state()).unwrap_or_default();
    let q = DiskQueue::open(paths.queue(), QUEUE_LIMIT).map_err(|e| e.to_string())?;
    let agg = Arc::new(Mutex::new(Aggregator::new()));
    let names = Arc::new(ProcessNames::default());
    let (host, os) = (sys::hostname(), sys::os_name());
    log.info(&format!("İzvelum ajanı {} başladı: {} -> {}", crate::VERSION, host, s.server));

    let mut etw: Option<Etw> = None;
    let mut next_enroll = Instant::now();
    let mut next_send = Instant::now() + Duration::from_secs(60);
    let mut backoff = Duration::from_secs(60);
    let mut last_err = String::new();
    let schedule = update_schedule(s.update_sec, &sys::machine_id());
    let confirm_at = Instant::now() + schedule.map_or(TRIAL, |(_, every)| every.min(TRIAL));
    let mut next_update = schedule.map(|(first, _)| Instant::now() + first);
    let mut last_update_err = String::new();
    let mut exit = Exit::Stopped;
    loop {
        // ETW'den önce: ETW'si açılmayan bir sürüm de yenisine geçebilsin. Deneme bitmeden yeni sürüme bakılmaz.
        if !trial && next_update.is_some_and(|t| Instant::now() >= t) {
            next_update = schedule.map(|(_, every)| Instant::now() + every);
            match client(&s).and_then(|c| update::check(files, &c, &paths.settings())) {
                Ok(Outcome::Current) => last_update_err.clear(),
                Ok(Outcome::Older(v)) => log.info(&format!("Sunucudaki ajan ({v}) çalışandan eski; geçilmedi.")),
                Ok(Outcome::Installed(v)) => { log.info(&format!("Yeni sürüm kuruldu ({v}); hizmet yeniden başlıyor.")); exit = Exit::Updated; break; }
                Err(e) => if e != last_update_err { log.info(&format!("Güncelleme denetlenemedi, sonra denenecek: {e}")); last_update_err = e; }
            }
        }
        if trial && Instant::now() >= confirm_at && (etw.is_some() || st.revoked) {
            match files.confirm() { Ok(()) => log.info(&format!("Sürüm {} onaylandı.", crate::VERSION)), Err(e) => log.info(&format!("Güncelleme durumu yazılamadı: {e}")) }
            trial = false;
        }
        if st.agent_key.is_none() && Instant::now() >= next_enroll {
            match enroll(paths, &mut s, &mut st, log) {
                Ok(()) => backoff = Duration::from_secs(60),
                Err(e) => { log.info(&format!("Kayıt olunamadı: {e}")); next_enroll = Instant::now() + Duration::from_secs(600); }
            }
        }
        // İptal edilmiş ajan veri toplamaz; saatte bir sunucuya tekrar sorar.
        if !st.revoked && etw.is_none() {
            match Etw::start(agg.clone(), names.clone()) {
                Ok(e) => { log.info("ETW dinleyicisi çalışıyor."); etw = Some(e); }
                Err(e) if trial => return Err(e),
                Err(e) => { log.info(&e); if stop(Duration::from_secs(30)) { break; } continue; }
            }
        }
        if Instant::now() >= next_send {
            let windows = agg.lock().unwrap_or_else(|e| e.into_inner()).drain(unix());
            if !st.revoked {
                match q.push(&windows) { Ok(d) => if d > 0 { st.dropped += d; log.info(&format!("Kuyruk dolu: en eski {d} dakika silindi.")); }, Err(e) => log.info(&format!("Kuyruğa yazılamadı: {e}")) }
            }
            next_send = Instant::now() + Duration::from_secs(60);
            if st.agent_key.is_some() {
                loop {
                    match send_batch(paths, &s, &mut st, &q, &host, &os) {
                        Sent::Ok => { if st.revoked { st.revoked = false; let _ = config::save(&paths.state(), &st); log.info("Ajan yeniden etkinleştirildi."); } backoff = Duration::from_secs(60); last_err.clear(); continue; }
                        Sent::Empty => {
                            if st.revoked && probe(&s, &mut st) { st.revoked = false; let _ = config::save(&paths.state(), &st); log.info("Ajan yeniden etkinleştirildi."); next_send = Instant::now(); }
                            else if st.revoked { next_send = Instant::now() + Duration::from_secs(3600); }
                            break;
                        }
                        Sent::Revoked => {
                            if !st.revoked { log.info("Sunucu bu ajanı iptal etti; veri toplama durdu."); st.revoked = true; let _ = config::save(&paths.state(), &st); }
                            etw = None; agg.lock().unwrap_or_else(|e| e.into_inner()).drain_all();
                            next_send = Instant::now() + Duration::from_secs(3600); break;
                        }
                        Sent::Retry(e) => {
                            if e != last_err { log.info(&format!("Gönderilemedi, sonra denenecek: {e}")); last_err = e; }
                            backoff = (backoff * 2).min(Duration::from_secs(900));
                            next_send = Instant::now() + backoff.max(Duration::from_secs(60)); break;
                        }
                    }
                }
            }
        }
        if stop(Duration::from_secs(1)) { break; }
    }
    drop(etw);
    let rest = agg.lock().unwrap_or_else(|e| e.into_inner()).drain_all();
    let _ = q.push(&rest);
    let _ = config::save(&paths.state(), &st);
    log.info("İzvelum ajanı durdu.");
    Ok(exit)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guncelleme_araligi() {
        assert_eq!(update_schedule(Some(0), "x"), None);
        assert_eq!(update_schedule(Some(20), "x"), Some((Duration::from_secs(20), Duration::from_secs(20))));
        for m in ["a", "6f9619ff-8b86-d011-b42d-00c04fc964ff", ""] {
            let (first, every) = update_schedule(None, m).unwrap();
            assert!((300..2100).contains(&first.as_secs()) && every.as_secs() == 3600);
        }
    }
}
