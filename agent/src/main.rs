//! izvelum-ajan.exe
//!   kur --sunucu https://192.168.10.20:4310 --parmakizi 8B:F6:... --anahtar izv_...   Kurar ya da günceller (yönetici)
//!   kaldir [--veriyi-sil]                                                         Kaldırır (yönetici)
//!   durum                                                                         Durumu gösterir
//!   dene [--sure 70]                                                              ETW'yi önde çalıştırıp özetleri yazar (yönetici)
//!   sina --ayar C:\...\ayar.json                                                   Sunucu bağlantısını sınar (güncellemeden önce ajan çağırır)
//!   servis                                                                        Hizmet giriş noktası (Windows çağırır)
#[cfg(windows)]
fn main() {
    use izvelum_agent::win;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opt = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str);
    let flag = |name: &str| args.iter().any(|a| a == name);
    let result = match args.first().map(String::as_str) {
        Some("servis") => win::service::dispatch().map(|_| String::new()),
        Some("kur") => match (opt("--sunucu"), opt("--parmakizi")) {
            (Some(s), Some(f)) => win::service::install(s, f, opt("--anahtar")),
            _ => Err("Kullanım: izvelum-ajan kur --sunucu https://SUNUCU:4310 --parmakizi KÖK_SERTİFİKA_PARMAK_İZİ --anahtar KURULUM_ANAHTARI".into()),
        },
        Some("kaldir") => win::service::uninstall(flag("--veriyi-sil")),
        Some("durum") => Ok(win::service::status_text()),
        Some("dene") => win::trial::run(opt("--sure").and_then(|s| s.parse().ok()).unwrap_or(70)),
        Some("sina") => opt("--ayar").ok_or_else(|| "Kullanım: izvelum-ajan sina --ayar AYAR_DOSYASI".into()).and_then(|p| win::update::self_test(p.as_ref())),
        Some("--version") | Some("surum") => Ok(format!("izvelum-ajan {}", izvelum_agent::VERSION)),
        _ => Err(format!("İzvelum ajanı {}\n\nKomutlar:\n  kur --sunucu https://SUNUCU:4310 --parmakizi PARMAK_İZİ --anahtar KURULUM_ANAHTARI\n  kaldir [--veriyi-sil]\n  durum\n  dene [--sure 70]", izvelum_agent::VERSION)),
    };
    match result {
        Ok(msg) => { if !msg.is_empty() { println!("{msg}"); } }
        Err(e) => { eprintln!("{e}"); std::process::exit(1); }
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("İzvelum ajanı yalnız Windows'ta çalışır.");
    std::process::exit(1);
}
