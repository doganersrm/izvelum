//! Uçtan uca deneme (yönetici gerekmez): kayıt + sıkıştırılmış özet gönderimi + yanlış parmak izinin reddi.
//! cargo run --example uctan_uca -- <sunucu> <parmakizi> <kurulum-anahtarı> <geçici-klasör>
#[cfg(windows)]
fn main() {
    use izvelum_agent::config::{Paths, Settings, State};
    use izvelum_agent::protocol::{Flow, TelemetryBody, Window};
    use izvelum_agent::win::agent::{client, enroll, Log};
    let a: Vec<String> = std::env::args().skip(1).collect();
    let paths = Paths::new(&a[3]);
    std::fs::create_dir_all(&paths.root).unwrap();
    let log = Log::new(paths.log(), true);
    let mut s = Settings { server: a[0].clone(), ca_fingerprint: a[1].clone(), enrollment_key: Some(a[2].clone()), update_sec: None };
    let mut st = State::default();
    enroll(&paths, &mut s, &mut st, &log).expect("kayıt");
    assert!(s.enrollment_key.is_none(), "kurulum anahtarı silinmeli");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let w = Window { t: now - now % 60 - 60, flows: vec![Flow { p: "chrome.exe".into(), d: "142.250.187.110".into(), h: Some("google.com".into()), port: 443, proto: "tcp".into(), o: 123_456, i: 999, c: 2 }], dns: vec![] };
    let body = TelemetryBody { seq: 1, dropped: 0, hostname: None, os: None, agent_version: "deneme".into(), windows: vec![w] };
    let gz = izvelum_agent::queue::gzip(&serde_json::to_vec(&body).unwrap()).unwrap();
    let r = client(&s).unwrap().post("/api/agent/v1/telemetry", &gz, true, st.agent_key.as_deref()).unwrap();
    println!("gönderim: HTTP {} {}", r.status, String::from_utf8_lossy(&r.body));
    assert_eq!(r.status, 200);
    let mut bad = s.clone(); bad.ca_fingerprint = "00".repeat(32);
    let e = client(&bad).unwrap().post("/api/agent/v1/telemetry", b"{}", false, None).err().expect("yanlış parmak izi reddedilmeli");
    println!("yanlış parmak izi: {e}");
    println!("UÇTAN UCA TAMAM");
}
#[cfg(not(windows))]
fn main() {}
