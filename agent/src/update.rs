//! Ajanın kendini güncellemesi: dosya değiştirme, deneme süresi ve geri dönüş.
//!
//! Yeni exe eskisinin yerine geçer, eskisi `izvelum-ajan.eski.exe` olarak kalır ve hizmet yeniden başlar.
//! Yeni sürüm deneme süresini sorunsuz geçerse onaylanır. Üst üste `MAX_STARTS` açılışta geçemezse eski exe geri konur
//! ve o dosya (SHA-256 özetiyle) bir daha denenmez. Durum `guncelleme.json` dosyasındadır; kurulum betiği de okur.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::config;

/// Onaylanmamış sürüm en çok bu kadar kez açılır; sonraki açılışta eskisine dönülür.
pub const MAX_STARTS: u32 = 3;
/// Yeni sürümün onaylanması için kesintisiz çalışması gereken süre.
pub const TRIAL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateState {
    /// Kurulan ama henüz onaylanmayan sürüm.
    pub pending: Option<Pending>,
    /// Bir daha denenmeyecek dosyaların SHA-256 özetleri (geri dönülen ya da çalışandan eski).
    pub skipped: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Pending { pub sha: String, pub starts: u32 }

#[derive(Debug, PartialEq, Eq)]
pub enum Start {
    Normal,
    /// Yeni sürüm deneniyor (kaçıncı açılış).
    Trial(u32),
    /// Eski exe geri kondu; hizmet yeniden başlamalı.
    RolledBack,
}

pub struct Files { pub exe: PathBuf, pub new: PathBuf, pub old: PathBuf, pub bad: PathBuf, pub state: PathBuf }

impl Files {
    pub fn new(program_dir: &Path, data_dir: &Path) -> Self {
        let p = |n: &str| program_dir.join(n);
        Self { exe: p("izvelum-ajan.exe"), new: p("izvelum-ajan.yeni.exe"), old: p("izvelum-ajan.eski.exe"), bad: p("izvelum-ajan.bozuk.exe"),
            state: data_dir.join("guncelleme.json") }
    }
    pub fn load(&self) -> UpdateState { config::load(&self.state).unwrap_or_default() }
    fn save(&self, s: &UpdateState) -> io::Result<()> { config::save(&self.state, s) }

    fn clean(&self) { for f in [&self.new, &self.old, &self.bad] { let _ = fs::remove_file(f); } }

    /// Hizmet açılırken çağrılır.
    pub fn on_start(&self) -> io::Result<Start> {
        let mut s = self.load();
        let Some(p) = s.pending.clone() else { self.clean(); return Ok(Start::Normal) };
        // Değişim yarıda kaldıysa ya da exe elle değiştirildiyse denenecek bir şey yok.
        if sha256_file(&self.exe)? != p.sha { s.pending = None; self.save(&s)?; self.clean(); return Ok(Start::Normal); }
        if p.starts >= MAX_STARTS && self.old.exists() {
            swap(&self.exe, &self.old, &self.bad)?;
            s.pending = None;
            skip(&mut s, p.sha);
            self.save(&s)?;
            return Ok(Start::RolledBack);
        }
        s.pending = Some(Pending { starts: p.starts + 1, ..p.clone() });
        self.save(&s)?;
        Ok(Start::Trial(p.starts + 1))
    }

    /// Hizmet durduruldu ya da Windows kapandı: bu açılış başarısız sayılmaz.
    pub fn on_clean_stop(&self) {
        let mut s = self.load();
        if let Some(p) = &mut s.pending { p.starts = p.starts.saturating_sub(1); let _ = self.save(&s); }
    }

    /// Yeni sürüm deneme süresini geçti.
    pub fn confirm(&self) -> io::Result<()> {
        let mut s = self.load();
        s.pending = None;
        self.save(&s)?;
        self.clean();
        Ok(())
    }

    pub fn skip(&self, sha: &str) -> io::Result<()> { let mut s = self.load(); skip(&mut s, sha.into()); self.save(&s) }

    /// `new` dosyasını çalışan exe'nin yerine koyar. Windows çalışan exe'nin adını değiştirmeye izin verir.
    pub fn apply(&self, sha: &str) -> io::Result<()> {
        let mut s = self.load();
        s.pending = Some(Pending { sha: sha.into(), starts: 0 });
        self.save(&s)?;
        swap(&self.exe, &self.new, &self.old).inspect_err(|_| { s.pending = None; let _ = self.save(&s); })
    }

    /// Elle ya da GPO ile kurulum: önceki güncelleme denemesinin izi kalmasın.
    pub fn reset(&self) { let _ = fs::remove_file(&self.state); self.clean(); }
}

fn skip(s: &mut UpdateState, sha: String) {
    s.skipped.retain(|x| *x != sha);
    s.skipped.push(sha);
    if s.skipped.len() > 20 { s.skipped.remove(0); }
}

/// `exe` -> `backup`, `source` -> `exe`. İkinci adım olmazsa ilki geri alınır.
fn swap(exe: &Path, source: &Path, backup: &Path) -> io::Result<()> {
    if backup.exists() { fs::remove_file(backup)?; }
    fs::rename(exe, backup)?;
    fs::rename(source, exe).inspect_err(|_| { let _ = fs::rename(backup, exe); })
}

pub fn sha256(data: &[u8]) -> String { Sha256::digest(data).iter().map(|b| format!("{b:02X}")).collect() }
pub fn sha256_file(p: &Path) -> io::Result<String> { Ok(sha256(&fs::read(p)?)) }

/// "izvelum-ajan 0.3.0" ya da "0.3.0" -> (0, 3, 0)
pub fn parse_version(s: &str) -> Option<(u32, u32, u32)> {
    let mut it = s.split_whitespace().last()?.split('.').map(|p| p.parse::<u32>().ok());
    let v = (it.next()??, it.next()??, it.next()??);
    it.next().is_none().then_some(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(name: &str) -> Files {
        let d = std::env::temp_dir().join(format!("izv-gunc-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let f = Files::new(&d, &d);
        fs::write(&f.exe, b"eski").unwrap();
        fs::write(&f.new, b"yeni").unwrap();
        f
    }
    fn done(f: Files) { let _ = fs::remove_dir_all(f.exe.parent().unwrap()); }

    #[test]
    fn yeni_surum_denenir_ve_onaylanir() {
        let f = setup("onay");
        f.apply(&sha256(b"yeni")).unwrap();
        assert_eq!((fs::read(&f.exe).unwrap(), fs::read(&f.old).unwrap()), (b"yeni".to_vec(), b"eski".to_vec()));
        assert_eq!(f.on_start().unwrap(), Start::Trial(1));
        f.confirm().unwrap();
        assert!(!f.old.exists());
        assert_eq!(f.on_start().unwrap(), Start::Normal);
        assert_eq!(f.load(), UpdateState::default());
        done(f);
    }
    #[test]
    fn tutunamayan_surumden_eskisine_donulur_ve_bir_daha_denenmez() {
        let f = setup("geri");
        let sha = sha256(b"yeni");
        f.apply(&sha).unwrap();
        for n in 1..=MAX_STARTS { assert_eq!(f.on_start().unwrap(), Start::Trial(n)); }
        assert_eq!(f.on_start().unwrap(), Start::RolledBack);
        assert_eq!(fs::read(&f.exe).unwrap(), b"eski");
        assert_eq!(f.load(), UpdateState { pending: None, skipped: vec![sha] });
        assert_eq!(f.on_start().unwrap(), Start::Normal);
        assert!(!f.bad.exists());
        done(f);
    }
    #[test]
    fn duzgun_kapanis_basarisiz_sayilmaz() {
        let f = setup("kapanis");
        f.apply(&sha256(b"yeni")).unwrap();
        for _ in 0..10 { assert_eq!(f.on_start().unwrap(), Start::Trial(1)); f.on_clean_stop(); }
        done(f);
    }
    #[test]
    fn degisim_yarida_kalirsa_eski_surum_calismaya_devam_eder() {
        let f = setup("yarim");
        fs::remove_file(&f.new).unwrap();
        assert!(f.apply(&sha256(b"yeni")).is_err());
        assert_eq!(fs::read(&f.exe).unwrap(), b"eski");
        assert_eq!(f.load().pending, None);
        // Durum yazıldı ama dosya değişmeden elektrik gitti.
        config::save(&f.state, &UpdateState { pending: Some(Pending { sha: sha256(b"yeni"), starts: 0 }), skipped: vec![] }).unwrap();
        assert_eq!(f.on_start().unwrap(), Start::Normal);
        assert_eq!(f.load().pending, None);
        done(f);
    }
    #[test]
    fn surum_okunur_ve_karsilastirilir() {
        assert_eq!(parse_version("izvelum-ajan 0.3.0\r\n"), Some((0, 3, 0)));
        assert!(parse_version("0.10.0") > parse_version("0.9.9"));
        assert_eq!(parse_version("0.3"), None);
        assert_eq!(parse_version("0.3.0.1"), None);
        assert_eq!(parse_version(""), None);
    }
}
