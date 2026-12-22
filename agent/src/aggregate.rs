//! Ağ olaylarını bilgisayarda 1 dakikalık özetlere indirir. Ham bağlantı sunucuya gitmez:
//! aynı süreç + uzak IP + port + protokol için baytlar toplanır.
use crate::protocol::{DnsCount, Flow, Window, MAX_DNS_PER_WINDOW, MAX_FLOWS_PER_WINDOW};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Proto { Tcp, Udp }
impl Proto { fn as_str(self) -> &'static str { match self { Proto::Tcp => "tcp", Proto::Udp => "udp" } } }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction { Out, In }

#[derive(Clone, PartialEq, Eq, Hash)]
struct Key { process: Arc<str>, remote: IpAddr, port: u16, proto: Proto }

#[derive(Default, Clone, Copy)]
struct Stat { out: u64, inb: u64, conns: u64 }

#[derive(Default)]
struct Minute { flows: HashMap<Key, Stat>, dns: HashMap<String, u64> }

/// Dinamik (geçici) port aralığı: Windows 49152-65535. Hizmet portu bunun dışındaki taraftır.
const EPHEMERAL: u16 = 49152;
const OTHER: &str = "(diğer)";

/// Yerel ağ dışı ve anlamlı trafik mi? Döngü, link-local, çoklu yayın ve yayın adresleri sayılmaz.
pub fn interesting(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => !(v.is_loopback() || v.is_link_local() || v.is_multicast() || v.is_broadcast() || v.is_unspecified()),
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() { return interesting(&IpAddr::V4(m)); }
            let seg = v.segments()[0];
            !(v.is_loopback() || v.is_multicast() || v.is_unspecified() || (seg & 0xffc0) == 0xfe80)
        }
    }
}
/// IPv4 eşlenmiş IPv6 adresini düz IPv4'e çevirir (::ffff:1.2.3.4 -> 1.2.3.4).
pub fn canonical(ip: IpAddr) -> IpAddr {
    match ip { IpAddr::V6(v) => v.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(IpAddr::V6(v)), x => x }
}
/// Hizmet portu: bağlantının geçici olmayan tarafı. Gelen bağlantıda yerel port (ör. 445), giden bağlantıda uzak port (ör. 443).
pub fn service_port(local: u16, remote: u16) -> u16 {
    if remote >= EPHEMERAL && local < EPHEMERAL { local } else { remote }
}

pub struct Aggregator {
    minutes: std::collections::BTreeMap<u64, Minute>,
    names: HashMap<IpAddr, Arc<str>>,
}

impl Default for Aggregator { fn default() -> Self { Self::new() } }

impl Aggregator {
    pub fn new() -> Self { Self { minutes: Default::default(), names: HashMap::new() } }

    fn minute(&mut self, ts: u64) -> &mut Minute { self.minutes.entry(ts - ts % 60).or_default() }

    /// Gönderilen ya da alınan veri.
    #[allow(clippy::too_many_arguments)]
    pub fn traffic(&mut self, ts: u64, process: Arc<str>, remote: IpAddr, local_port: u16, remote_port: u16, proto: Proto, dir: Direction, bytes: u64) {
        let remote = canonical(remote);
        if !interesting(&remote) { return; }
        let key = Key { process, remote, port: service_port(local_port, remote_port), proto };
        let s = self.minute(ts).flows.entry(key).or_default();
        match dir { Direction::Out => s.out += bytes, Direction::In => s.inb += bytes }
    }
    /// Yeni TCP bağlantısı (bağlantı sayısı için).
    pub fn connect(&mut self, ts: u64, process: Arc<str>, remote: IpAddr, local_port: u16, remote_port: u16) {
        let remote = canonical(remote);
        if !interesting(&remote) { return; }
        let key = Key { process, remote, port: service_port(local_port, remote_port), proto: Proto::Tcp };
        self.minute(ts).flows.entry(key).or_default().conns += 1;
    }
    /// Tamamlanan DNS sorgusu; yanıttaki adresler sonraki trafiğe ad olarak eklenir.
    pub fn dns(&mut self, ts: u64, name: &str, answers: &[IpAddr]) {
        let name = name.trim_end_matches('.').to_ascii_lowercase();
        if name.is_empty() || name.len() > 255 { return; }
        *self.minute(ts).dns.entry(name.clone()).or_default() += 1;
        if self.names.len() > 20_000 { self.names.clear(); }
        let shared: Arc<str> = Arc::from(name.as_str());
        for ip in answers { self.names.insert(canonical(*ip), shared.clone()); }
    }

    /// `now` anına göre biten dakikaları (now'dan önceki) özet olarak verir.
    pub fn drain(&mut self, now: u64) -> Vec<Window> {
        let current = now - now % 60;
        let done: Vec<u64> = self.minutes.range(..current).map(|(k, _)| *k).collect();
        done.into_iter().filter_map(|t| self.minutes.remove(&t).map(|m| self.window(t, m))).collect()
    }
    /// Kapanışta: hepsini ver.
    pub fn drain_all(&mut self) -> Vec<Window> { self.drain(u64::MAX - 59) }

    fn window(&self, t: u64, m: Minute) -> Window {
        let mut flows: Vec<(Key, Stat)> = m.flows.into_iter().filter(|(_, s)| s.out + s.inb + s.conns > 0).collect();
        flows.sort_unstable_by(|a, b| (b.1.out + b.1.inb).cmp(&(a.1.out + a.1.inb)));
        let mut out: Vec<Flow> = Vec::with_capacity(flows.len().min(MAX_FLOWS_PER_WINDOW));
        let mut rest = Stat::default();
        for (i, (k, s)) in flows.into_iter().enumerate() {
            if i >= MAX_FLOWS_PER_WINDOW - 1 { rest.out += s.out; rest.inb += s.inb; rest.conns += s.conns; continue; }
            out.push(Flow { p: k.process.to_string(), d: k.remote.to_string(), h: self.names.get(&k.remote).map(|n| n.to_string()),
                port: k.port, proto: k.proto.as_str().into(), o: s.out, i: s.inb, c: s.conns });
        }
        if rest.out + rest.inb + rest.conns > 0 {
            out.push(Flow { p: OTHER.into(), d: "0.0.0.0".into(), h: None, port: 0, proto: "tcp".into(), o: rest.out, i: rest.inb, c: rest.conns });
        }
        let mut dns: Vec<DnsCount> = m.dns.into_iter().map(|(n, c)| DnsCount { n, c }).collect();
        dns.sort_unstable_by(|a, b| b.c.cmp(&a.c).then_with(|| a.n.cmp(&b.n)));
        dns.truncate(MAX_DNS_PER_WINDOW);
        Window { t, flows: out, dns }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ip(s: &str) -> IpAddr { s.parse().unwrap() }

    #[test]
    fn ayni_surec_hedef_port_toplanir_ve_dakikalara_ayrilir() {
        let mut a = Aggregator::new();
        let chrome: Arc<str> = Arc::from("chrome.exe");
        a.dns(1000, "Google.com.", &[ip("142.250.187.110")]);
        a.connect(1000, chrome.clone(), ip("142.250.187.110"), 50001, 443);
        a.traffic(1001, chrome.clone(), ip("142.250.187.110"), 50001, 443, Proto::Tcp, Direction::Out, 500);
        a.traffic(1010, chrome.clone(), ip("::ffff:142.250.187.110"), 50002, 443, Proto::Tcp, Direction::Out, 700);
        a.traffic(1015, chrome.clone(), ip("142.250.187.110"), 50001, 443, Proto::Tcp, Direction::In, 9000);
        a.traffic(1065, chrome.clone(), ip("142.250.187.110"), 50001, 443, Proto::Tcp, Direction::Out, 1);
        a.traffic(1001, chrome.clone(), ip("127.0.0.1"), 50001, 4310, Proto::Tcp, Direction::Out, 99);
        assert!(a.drain(1019).is_empty(), "dakika bitmeden verilmez");
        let w = a.drain(1079);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].t, 960);
        assert_eq!(w[0].flows.len(), 1, "döngü adresi sayılmaz, IPv4 eşlemeli adres birleşir");
        let f = &w[0].flows[0];
        assert_eq!((f.o, f.i, f.c, f.port, f.h.as_deref()), (1200, 9000, 1, 443, Some("google.com")));
        assert_eq!(w[0].dns, vec![DnsCount { n: "google.com".into(), c: 1 }]);
        assert_eq!(a.drain_all().len(), 1);
    }

    #[test]
    fn gelen_baglantida_hizmet_portu_yerel_porttur() {
        assert_eq!(service_port(445, 51000), 445);
        assert_eq!(service_port(51000, 443), 443);
        assert_eq!(service_port(51000, 52000), 52000);
    }

    #[test]
    fn pencere_siniri_asilinca_kalan_digerde_toplanir() {
        let mut a = Aggregator::new();
        let p: Arc<str> = Arc::from("x.exe");
        for i in 0..(MAX_FLOWS_PER_WINDOW as u32 + 100) {
            let ip = std::net::Ipv4Addr::from(0x0a00_0000 + i);
            a.traffic(60, p.clone(), IpAddr::V4(ip), 50000, 443, Proto::Tcp, Direction::Out, 1000 + i as u64);
        }
        let w = a.drain(200);
        assert_eq!(w[0].flows.len(), MAX_FLOWS_PER_WINDOW);
        let total: u64 = w[0].flows.iter().map(|f| f.o).sum();
        let expected: u64 = (0..(MAX_FLOWS_PER_WINDOW as u64 + 100)).map(|i| 1000 + i).sum();
        assert_eq!(total, expected, "bayt kaybolmaz");
        assert_eq!(w[0].flows.last().unwrap().p, OTHER);
    }

    #[test]
    fn ozel_adresler_suzulur() {
        for s in ["127.0.0.1", "169.254.1.1", "224.0.0.251", "255.255.255.255", "::1", "fe80::1", "ff02::fb"] { assert!(!interesting(&ip(s)), "{s}"); }
        for s in ["10.0.0.5", "8.8.8.8", "2a00:1450::1"] { assert!(interesting(&ip(s)), "{s}"); }
    }
}
