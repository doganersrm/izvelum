//! Bilgisayar bilgileri ve süreç adları (Win32).
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
use windows_sys::Win32::System::SystemInformation::{ComputerNameDnsDomain, ComputerNameDnsHostname, GetComputerNameExW, COMPUTER_NAME_FORMAT};
use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }

fn computer_name(kind: COMPUTER_NAME_FORMAT) -> Option<String> {
    let mut len: u32 = 0;
    unsafe { GetComputerNameExW(kind, std::ptr::null_mut(), &mut len) };
    if len == 0 { return None; }
    let mut buf = vec![0u16; len as usize];
    if unsafe { GetComputerNameExW(kind, buf.as_mut_ptr(), &mut len) } == 0 { return None; }
    let s = String::from_utf16_lossy(&buf[..len as usize]);
    (!s.is_empty()).then_some(s)
}

pub fn reg_string(key: &str, value: &str) -> Option<String> {
    let (k, v) = (wide(key), wide(value));
    let mut size: u32 = 0;
    let rc = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, k.as_ptr(), v.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) };
    if rc != ERROR_SUCCESS || size < 2 { return None; }
    let mut buf = vec![0u16; (size as usize).div_ceil(2)];
    let rc = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, k.as_ptr(), v.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
    if rc != ERROR_SUCCESS { return None; }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..end]))
}

pub fn hostname() -> String {
    computer_name(ComputerNameDnsHostname).or_else(|| std::env::var("COMPUTERNAME").ok()).unwrap_or_else(|| "bilinmeyen".into())
}
pub fn domain() -> Option<String> { computer_name(ComputerNameDnsDomain) }
/// Windows kurulumuna özgü kimlik (yeniden kurulumda değişir, ajan yeniden kurulunca değişmez).
pub fn machine_id() -> String {
    reg_string(r"SOFTWARE\Microsoft\Cryptography", "MachineGuid").unwrap_or_else(|| format!("ad-{}", hostname().to_lowercase()))
}
pub fn os_name() -> String {
    let key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
    let mut name = reg_string(key, "ProductName").unwrap_or_else(|| "Windows".into());
    let build: u32 = reg_string(key, "CurrentBuild").and_then(|b| b.parse().ok()).unwrap_or(0);
    // Windows 11 kayıt defterinde hâlâ "Windows 10" yazar; derleme numarasından ayırt edilir.
    if build >= 22000 && name.contains("Windows 10") { name = name.replace("Windows 10", "Windows 11"); }
    match reg_string(key, "DisplayVersion") { Some(v) => format!("{name} {v} ({build})"), None => format!("{name} ({build})") }
}
pub fn chassis() -> &'static str {
    if reg_string(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", "InstallationType").is_some_and(|t| t.eq_ignore_ascii_case("server")) { return "server"; }
    let mut st: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    // BatteryFlag 128: pil yok, 255: bilinmiyor.
    if unsafe { GetSystemPowerStatus(&mut st) } != 0 && st.BatteryFlag != 128 && st.BatteryFlag != 255 { "laptop" } else { "desktop" }
}

fn process_image(pid: u32) -> Option<String> {
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() { return None; }
    let mut buf = vec![0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) };
    unsafe { CloseHandle(h) };
    if ok == 0 { return None; }
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    Some(path.rsplit(['\\', '/']).next().unwrap_or(&path).to_lowercase())
}

/// PID -> süreç adı önbelleği. PID'ler yeniden kullanıldığı için kayıtlar 2 dakikada tazelenir.
#[derive(Default)]
pub struct ProcessNames { map: Mutex<HashMap<u32, (Arc<str>, Instant)>> }
impl ProcessNames {
    pub fn get(&self, pid: u32) -> Arc<str> {
        let mut m = self.map.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((n, t)) = m.get(&pid) && t.elapsed() < Duration::from_secs(120) { return n.clone(); }
        let name: Arc<str> = match pid { 0 => Arc::from("idle"), 4 => Arc::from("system"), _ => Arc::from(process_image(pid).unwrap_or_else(|| format!("pid-{pid}")).as_str()) };
        if m.len() > 10_000 { m.clear(); }
        m.insert(pid, (name.clone(), Instant::now()));
        name
    }
}
