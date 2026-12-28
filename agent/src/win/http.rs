//! Küçük HTTPS istemcisi (Windows Schannel). Sunucu sertifikası, zincirin kökü İzvelum kök sertifikasının
//! sabitlenmiş SHA-256 parmak iziyle aynıysa kabul edilir; Windows sertifika deposuna ekleme gerekmez.
use std::io::{self, Read, Write};
use std::net::{IpAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

use schannel::cert_context::HashAlgorithm;
use schannel::schannel_cred::{Direction, Protocol, SchannelCred};
use schannel::tls_stream::{Builder, CertValidationResult, HandshakeError};

// Sabitleme yapıldığında kabul edilen zincir hataları: kök güvenilir listede değil, iptal listesine bakılamadı.
const CERT_E_UNTRUSTEDROOT: i32 = 0x800B0109u32 as i32;
const CERT_E_CN_NO_MATCH: i32 = 0x800B010Fu32 as i32;
const CRYPT_E_NO_REVOCATION_CHECK: i32 = 0x80092012u32 as i32;
const CRYPT_E_REVOCATION_OFFLINE: i32 = 0x80092013u32 as i32;

pub struct Response { pub status: u16, pub body: Vec<u8> }

pub struct Client { host: String, port: u16, pin: [u8; 32] }

fn pinned(pin: [u8; 32], r: CertValidationResult) -> io::Result<()> {
    let chain = r.chain().ok_or_else(|| io::Error::other("sertifika zinciri kurulamadı"))?;
    let root = chain.certificates().last().ok_or_else(|| io::Error::other("sertifika zinciri boş"))?;
    if root.fingerprint(HashAlgorithm::sha256())?.as_slice() != pin {
        return Err(io::Error::other("sunucu sertifikası İzvelum kök sertifikasına bağlı değil (parmak izi tutmadı)"));
    }
    match r.result() {
        Ok(()) => Ok(()),
        Err(e) if matches!(e.raw_os_error(), Some(CERT_E_UNTRUSTEDROOT | CERT_E_CN_NO_MATCH | CRYPT_E_NO_REVOCATION_CHECK | CRYPT_E_REVOCATION_OFFLINE)) => Ok(()),
        Err(e) => Err(e),
    }
}

impl Client {
    pub fn new(host: String, port: u16, pin: [u8; 32]) -> Self { Self { host, port, pin } }

    fn host_header(&self) -> String {
        match self.host.parse::<IpAddr>() { Ok(IpAddr::V6(_)) => format!("[{}]:{}", self.host, self.port), _ => format!("{}:{}", self.host, self.port) }
    }

    pub fn post(&self, path: &str, body: &[u8], gzip: bool, auth: Option<&str>) -> io::Result<Response> {
        let mut extra = format!("Content-Type: application/json\r\nContent-Length: {}\r\n", body.len());
        if gzip { extra.push_str("Content-Encoding: gzip\r\n"); }
        if let Some(a) = auth { extra.push_str(&format!("Authorization: Bearer {a}\r\n")); }
        self.send("POST", path, &extra, body, 2 * 1024 * 1024)
    }
    /// `limit`: kabul edilen en büyük yanıt (bayt).
    pub fn get(&self, path: &str, limit: usize) -> io::Result<Response> { self.send("GET", path, "", &[], limit) }

    fn send(&self, method: &str, path: &str, extra: &str, body: &[u8], limit: usize) -> io::Result<Response> {
        let addr = (self.host.as_str(), self.port).to_socket_addrs()?.next().ok_or_else(|| io::Error::other("sunucu adresi çözülemedi"))?;
        let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10))?;
        tcp.set_read_timeout(Some(Duration::from_secs(60)))?;
        tcp.set_write_timeout(Some(Duration::from_secs(60)))?;
        let cred = SchannelCred::builder().enabled_protocols(&[Protocol::Tls12, Protocol::Tls13]).acquire(Direction::Outbound)?;
        let pin = self.pin;
        let mut b = Builder::new();
        b.domain(&self.host).accept_invalid_hostnames(true).verify_callback(move |r| pinned(pin, r));
        if self.host.parse::<IpAddr>().is_ok() { b.use_sni(false); }
        let mut tls = b.connect(cred, tcp).map_err(|e| match e {
            HandshakeError::Failure(e) => e,
            HandshakeError::Interrupted(_) => io::Error::other("TLS el sıkışması yarıda kaldı"),
        })?;
        let head = format!("{method} {path} HTTP/1.1\r\nHost: {}\r\nUser-Agent: izvelum-ajan/{}\r\n{extra}Connection: close\r\n\r\n",
            self.host_header(), crate::VERSION);
        tls.write_all(head.as_bytes())?;
        tls.write_all(body)?;
        tls.flush()?;
        let mut raw = Vec::new();
        let mut buf = [0u8; 16 * 1024];
        loop {
            match tls.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => { raw.extend_from_slice(&buf[..n]); if raw.len() > limit + 64 * 1024 { return Err(io::Error::other("yanıt çok büyük")); } }
                Err(e) if e.kind() == io::ErrorKind::ConnectionAborted || e.kind() == io::ErrorKind::UnexpectedEof => break,
                Err(e) => return Err(e),
            }
        }
        parse_response(&raw)
    }
}

pub fn parse_response(raw: &[u8]) -> io::Result<Response> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or_else(|| io::Error::other("eksik HTTP yanıtı"))?;
    let head = String::from_utf8_lossy(&raw[..split]);
    let status: u16 = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).ok_or_else(|| io::Error::other("HTTP durum kodu okunamadı"))?;
    let mut body = raw[split + 4..].to_vec();
    if head.lines().any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:") && l.to_ascii_lowercase().contains("chunked")) {
        let mut out = Vec::new(); let mut rest = &body[..];
        while let Some(p) = rest.windows(2).position(|w| w == b"\r\n") {
            let size = usize::from_str_radix(String::from_utf8_lossy(&rest[..p]).split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
            if size == 0 || rest.len() < p + 2 + size { break; }
            out.extend_from_slice(&rest[p + 2..p + 2 + size]);
            rest = &rest[(p + 4 + size).min(rest.len())..];
        }
        body = out;
    }
    Ok(Response { status, body })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn yanit_ayristirilir() {
        let r = parse_response(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}").unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"{}"[..]));
        let c = parse_response(b"HTTP/1.1 401 Unauthorized\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n2\r\n:1\r\n0\r\n\r\n").unwrap();
        assert_eq!((c.status, String::from_utf8(c.body).unwrap()), (401, "{\"a\":1".to_string()));
    }
}
