//! Sunucuya ulaşılamazken özetler diskte bekler. Toplam boyut sınırı aşılırsa en eski silinir ve kayıp sayılır.
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use flate2::{read::GzDecoder, write::GzEncoder, Compression};

use crate::protocol::Window;

pub struct DiskQueue { dir: PathBuf, max_bytes: u64 }

impl DiskQueue {
    pub fn open(dir: impl Into<PathBuf>, max_bytes: u64) -> io::Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir)?;
        Ok(Self { dir, max_bytes })
    }
    fn files(&self) -> io::Result<Vec<(u64, PathBuf, u64)>> {
        let mut v = Vec::new();
        for e in fs::read_dir(&self.dir)? {
            let e = e?; let p = e.path();
            let Some(id) = p.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".json.gz")).and_then(|n| n.parse::<u64>().ok()) else { continue };
            v.push((id, p, e.metadata()?.len()));
        }
        v.sort_by_key(|x| x.0);
        Ok(v)
    }
    /// Pencereleri sıkıştırıp kuyruğa ekler. Sınır aşılırsa en eskileri siler; silinen pencere sayısını döner.
    pub fn push(&self, windows: &[Window]) -> io::Result<u64> {
        if windows.is_empty() { return Ok(0); }
        let files = self.files()?;
        let id = files.last().map(|f| f.0 + 1).unwrap_or(1);
        let tmp = self.dir.join(format!("{id}.tmp"));
        {
            let mut gz = GzEncoder::new(fs::File::create(&tmp)?, Compression::default());
            serde_json::to_writer(&mut gz, windows)?;
            gz.finish()?.sync_all()?;
        }
        fs::rename(&tmp, self.dir.join(format!("{id}.json.gz")))?;
        let mut files = self.files()?;
        let mut total: u64 = files.iter().map(|f| f.2).sum();
        let mut dropped = 0;
        while total > self.max_bytes && files.len() > 1 {
            let (_, p, len) = files.remove(0);
            dropped += self.read_file(&p).map(|w| w.len() as u64).unwrap_or(0);
            fs::remove_file(&p)?; total -= len;
        }
        Ok(dropped)
    }
    fn read_file(&self, p: &Path) -> io::Result<Vec<Window>> {
        let mut s = String::new();
        GzDecoder::new(fs::File::open(p)?).read_to_string(&mut s)?;
        serde_json::from_str(&s).map_err(io::Error::other)
    }
    /// En eski kayıt: (kimlik, pencereler). Bozuk dosya silinir.
    pub fn peek(&self) -> io::Result<Option<(u64, Vec<Window>)>> {
        for (id, p, _) in self.files()? {
            match self.read_file(&p) {
                Ok(w) => return Ok(Some((id, w))),
                Err(_) => { let _ = fs::remove_file(&p); }
            }
        }
        Ok(None)
    }
    /// En eski kayıtlardan en çok `max_windows` pencerelik bir parti: (kimlikler, pencereler).
    pub fn take_batch(&self, max_windows: usize) -> io::Result<Option<(Vec<u64>, Vec<Window>)>> {
        let (mut ids, mut out) = (Vec::new(), Vec::new());
        for (id, p, _) in self.files()? {
            match self.read_file(&p) {
                Ok(w) => {
                    if !out.is_empty() && out.len() + w.len() > max_windows { break; }
                    ids.push(id); out.extend(w);
                }
                Err(_) => { let _ = fs::remove_file(&p); }
            }
        }
        Ok((!ids.is_empty()).then_some((ids, out)))
    }
    pub fn remove(&self, id: u64) -> io::Result<()> {
        match fs::remove_file(self.dir.join(format!("{id}.json.gz"))) { Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e), _ => Ok(()) }
    }
    pub fn len(&self) -> io::Result<usize> { Ok(self.files()?.len()) }
    pub fn is_empty(&self) -> io::Result<bool> { Ok(self.len()? == 0) }
}

/// JSON gövdeyi gzip ile sıkıştırır.
pub fn gzip(data: &[u8]) -> io::Result<Vec<u8>> {
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    gz.write_all(data)?;
    gz.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Flow;

    fn win(t: u64, n: usize) -> Window {
        Window { t, flows: (0..n).map(|i| Flow { p: format!("uygulama{i}.exe"), d: format!("20.0.{}.{}", i / 250, i % 250), h: None, port: 443, proto: "tcp".into(), o: i as u64 * 977, i: 1, c: 1 }).collect(), dns: vec![] }
    }
    fn tmpdir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("izvelum-kuyruk-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d); d
    }

    #[test]
    fn sirayla_okunur_ve_silinir() {
        let d = tmpdir("sira"); let q = DiskQueue::open(&d, 10_000_000).unwrap();
        q.push(&[win(60, 3)]).unwrap(); q.push(&[win(120, 2), win(180, 1)]).unwrap();
        let (id, w) = q.peek().unwrap().unwrap();
        assert_eq!((w.len(), w[0].t), (1, 60));
        q.remove(id).unwrap();
        assert_eq!(q.peek().unwrap().unwrap().1.len(), 2);
        assert_eq!(q.len().unwrap(), 1);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn boyut_siniri_asilinca_en_eski_silinir_ve_sayilir() {
        let d = tmpdir("sinir"); let q = DiskQueue::open(&d, 30_000).unwrap();
        let mut dropped = 0;
        for i in 0..20 { dropped += q.push(&[win(60 * (i + 1), 400)]).unwrap(); }
        assert!(dropped > 0);
        let total: u64 = fs::read_dir(&d).unwrap().map(|e| e.unwrap().metadata().unwrap().len()).sum();
        assert!(total <= 30_000 + 20_000, "toplam {total}");
        assert!(q.peek().unwrap().unwrap().1[0].t > 60, "en eski silinmiş olmalı");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn parti_siniri_uygulanir() {
        let d = tmpdir("parti"); let q = DiskQueue::open(&d, 10_000_000).unwrap();
        for i in 0..5 { q.push(&[win(60 * (i + 1), 1), win(60 * (i + 1) + 30, 1)]).unwrap(); }
        let (ids, w) = q.take_batch(5).unwrap().unwrap();
        assert_eq!((ids.len(), w.len()), (2, 4));
        for id in ids { q.remove(id).unwrap(); }
        assert_eq!(q.len().unwrap(), 3);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn bozuk_dosya_atlanir() {
        let d = tmpdir("bozuk"); let q = DiskQueue::open(&d, 1_000_000).unwrap();
        fs::write(d.join("1.json.gz"), b"bozuk").unwrap();
        q.push(&[win(60, 1)]).unwrap();
        assert_eq!(q.peek().unwrap().unwrap().1[0].t, 60);
        fs::remove_dir_all(d).unwrap();
    }
}
