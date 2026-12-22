//! "dene" komutu: ETW'yi önde çalıştırıp toplanan özetleri ekrana yazar, sunucu bağlantısını sınar.
//! Kurulumdan önce bir bilgisayarda doğru veri toplandığını görmek için (yönetici komut isteminde).
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::aggregate::Aggregator;
use crate::config::{self, Paths, Settings};
use super::etw::Etw;
use super::sys::{self, ProcessNames};

pub fn run(seconds: u64) -> Result<String, String> {
    println!("Bilgisayar : {} ({}), {}, {}", sys::hostname(), sys::domain().unwrap_or_else(|| "etki alanı yok".into()), sys::os_name(), sys::chassis());
    let paths = Paths::new(super::service::data_dir());
    if let Ok(s) = config::load::<Settings>(&paths.settings()) {
        match super::agent::client(&s).and_then(|c| c.post("/api/agent/v1/telemetry", b"{}", false, None).map_err(|e| e.to_string())) {
            Ok(r) => println!("Sunucu     : {} bağlantı ve sertifika doğru (HTTP {})", s.server, r.status),
            Err(e) => println!("Sunucu     : {} BAĞLANILAMADI: {e}", s.server),
        }
    }
    let agg = Arc::new(Mutex::new(Aggregator::new()));
    let etw = Etw::start(agg.clone(), Arc::new(ProcessNames::default()))?;
    println!("ETW dinleniyor, {seconds} saniye bekleniyor...");
    std::thread::sleep(Duration::from_secs(seconds));
    let c = etw.counters.clone();
    drop(etw);
    println!("Olaylar    : ağ {}, DNS {}, çözülemeyen {}", c.network.load(Ordering::Relaxed), c.dns.load(Ordering::Relaxed), c.errors.load(Ordering::Relaxed));
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut windows = agg.lock().unwrap_or_else(|e| e.into_inner()).drain(now);
    windows.extend(agg.lock().unwrap_or_else(|e| e.into_inner()).drain_all());
    // Dakikalık pencereleri tek tabloda birleştir (sunucu da 15 dakikalık dilimde toplar).
    let mut merged: std::collections::HashMap<(&str, &str, u16, &str), crate::protocol::Flow> = std::collections::HashMap::new();
    for f in windows.iter().flat_map(|w| w.flows.iter()) {
        let e = merged.entry((f.p.as_str(), f.d.as_str(), f.port, f.proto.as_str())).or_insert_with(|| crate::protocol::Flow { o: 0, i: 0, c: 0, ..f.clone() });
        e.o += f.o; e.i += f.i; e.c += f.c;
        if e.h.is_none() { e.h = f.h.clone(); }
    }
    let mut flows: Vec<_> = merged.into_values().collect();
    flows.sort_by(|a, b| (b.o + b.i).cmp(&(a.o + a.i)));
    println!("\n{:<24} {:<40} {:>6} {:>4} {:>12} {:>12} {:>5}", "Süreç", "Hedef", "Port", "Prt", "Gönderilen", "Alınan", "Bağl.");
    for f in flows.iter().take(25) {
        let target = match &f.h { Some(h) => format!("{h} ({})", f.d), None => f.d.clone() };
        println!("{:<24} {:<40} {:>6} {:>4} {:>12} {:>12} {:>5}", f.p.chars().take(24).collect::<String>(), target.chars().take(40).collect::<String>(), f.port, f.proto, f.o, f.i, f.c);
    }
    let dns: usize = windows.iter().map(|w| w.dns.len()).sum();
    let json = serde_json::to_vec(&windows).map(|v| v.len()).unwrap_or(0);
    let gz = serde_json::to_vec(&windows).ok().and_then(|v| crate::queue::gzip(&v).ok()).map(|v| v.len()).unwrap_or(0);
    Ok(format!("\n{} dakika, {} akış satırı, {} DNS adı. Sunucuya gidecek boyut: {} bayt (sıkıştırılmış {} bayt).", windows.len(), flows.len(), dns, json, gz))
}
