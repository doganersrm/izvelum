//! Güncelleme denetimini hizmet olmadan bir kez çalıştırır (yönetici gerekmez).
//! cargo run --example guncelleme -- <program-klasörü> <veri-klasörü>   (veri klasöründe ayar.json olmalı)
#[cfg(windows)]
fn main() {
    use izvelum_agent::{config::{self, Paths}, update::Files, win};
    let a: Vec<String> = std::env::args().skip(1).collect();
    let (paths, files) = (Paths::new(&a[1]), Files::new(a[0].as_ref(), a[1].as_ref()));
    let s = config::load(&paths.settings()).expect("ayar.json");
    match win::agent::client(&s).and_then(|c| win::update::check(&files, &c, &paths.settings())) {
        Ok(o) => println!("{o:?}"),
        Err(e) => println!("HATA {e}"),
    }
}
#[cfg(not(windows))]
fn main() {}
