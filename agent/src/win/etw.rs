//! ETW (Windows olay izleme) dinleyicisi. Windows'un kendi ürettiği ağ ve DNS olaylarını okur; ağı taramaz,
//! paket içeriğine bakmaz. Yönetici (SYSTEM) yetkisi gerekir.
//!   Microsoft-Windows-Kernel-Network  7dd42a49-5329-4832-8dfd-43d979153a88  (TCP/UDP gönderme, alma, bağlantı)
//!   Microsoft-Windows-DNS-Client      1c95126e-7eea-49a9-a3fe-a378b03ddb4d  (tamamlanan DNS sorguları)
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use ferrisetw::parser::Parser;
use ferrisetw::provider::Provider;
use ferrisetw::schema_locator::SchemaLocator;
use ferrisetw::trace::{stop_trace_by_name, UserTrace};
use ferrisetw::EventRecord;

use crate::aggregate::{Aggregator, Direction, Proto};
use super::sys::ProcessNames;

pub const SESSION: &str = "IzvelumAjan";
const KERNEL_NETWORK: &str = "7dd42a49-5329-4832-8dfd-43d979153a88";
const DNS_CLIENT: &str = "1c95126e-7eea-49a9-a3fe-a378b03ddb4d";

/// Okunan ve çözülemeyen olay sayıları (durum ekranı ve testler için).
#[derive(Default)]
pub struct Counters { pub network: AtomicU64, pub dns: AtomicU64, pub errors: AtomicU64 }

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// Ağ olayı türü: olay kimliğinden (IPv4 ve IPv6 sürümleri).
fn kind(id: u16) -> Option<(Proto, Option<Direction>)> {
    Some(match id {
        10 | 26 => (Proto::Tcp, Some(Direction::Out)),
        11 | 27 => (Proto::Tcp, Some(Direction::In)),
        12 | 28 | 15 | 31 => (Proto::Tcp, None),   // bağlantı kuruldu / kabul edildi
        42 | 58 => (Proto::Udp, Some(Direction::Out)),
        43 | 59 => (Proto::Udp, Some(Direction::In)),
        _ => return None,
    })
}

/// Bu sağlayıcıda portlar ağ bayt sırasıyla (big-endian) gelir.
fn port(p: &Parser, name: &str) -> Option<u16> { p.try_parse::<u16>(name).ok().map(u16::from_be) }

pub struct Etw { trace: Option<UserTrace>, pub counters: Arc<Counters> }

impl Etw {
    pub fn start(agg: Arc<Mutex<Aggregator>>, names: Arc<ProcessNames>) -> Result<Self, String> {
        let _ = stop_trace_by_name(SESSION);   // Önceki çökmeden kalan oturum
        let counters = Arc::new(Counters::default());
        let (a1, n1, c1) = (agg.clone(), names, counters.clone());
        let net = Provider::by_guid(KERNEL_NETWORK).add_callback(move |r: &EventRecord, sl: &SchemaLocator| {
            let Some((proto, dir)) = kind(r.event_id()) else { return };
            let Ok(schema) = sl.event_schema(r) else { c1.errors.fetch_add(1, Ordering::Relaxed); return };
            let p = Parser::create(r, &schema);
            let (Ok(pid), Ok(remote)) = (p.try_parse::<u32>("PID"), p.try_parse::<IpAddr>("daddr")) else { c1.errors.fetch_add(1, Ordering::Relaxed); return };
            let (Some(rport), Some(lport)) = (port(&p, "dport"), port(&p, "sport")) else { c1.errors.fetch_add(1, Ordering::Relaxed); return };
            c1.network.fetch_add(1, Ordering::Relaxed);
            let process = n1.get(pid);
            let mut g = a1.lock().unwrap_or_else(|e| e.into_inner());
            match dir {
                Some(d) => { let size = p.try_parse::<u32>("size").unwrap_or(0) as u64; g.traffic(now(), process, remote, lport, rport, proto, d, size); }
                None => g.connect(now(), process, remote, lport, rport),
            }
        }).build();
        let (a2, c2) = (agg, counters.clone());
        let dns = Provider::by_guid(DNS_CLIENT).add_callback(move |r: &EventRecord, sl: &SchemaLocator| {
            if r.event_id() != 3008 { return; }
            let Ok(schema) = sl.event_schema(r) else { return };
            let p = Parser::create(r, &schema);
            let status = p.try_parse::<u32>("QueryStatus").or_else(|_| p.try_parse::<u32>("Status")).unwrap_or(1);
            let Ok(name) = p.try_parse::<String>("QueryName") else { return };
            if status != 0 { return; }
            let results = p.try_parse::<String>("QueryResults").unwrap_or_default();
            let answers: Vec<IpAddr> = results.split(';').filter_map(|s| s.trim().parse().ok()).collect();
            c2.dns.fetch_add(1, Ordering::Relaxed);
            a2.lock().unwrap_or_else(|e| e.into_inner()).dns(now(), &name, &answers);
        }).build();
        let trace = UserTrace::new().named(SESSION.to_string()).enable(net).enable(dns).start_and_process()
            .map_err(|e| format!("ETW oturumu başlatılamadı (yönetici yetkisi gerekir): {e:?}"))?;
        Ok(Self { trace: Some(trace), counters })
    }
}

impl Drop for Etw {
    fn drop(&mut self) { if let Some(t) = self.trace.take() { let _ = t.stop(); } }
}
