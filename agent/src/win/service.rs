//! Windows hizmeti: kurma, kaldırma, hizmet giriş noktası.
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use windows_service::service::{
    ServiceAccess, ServiceAction, ServiceActionType, ServiceControl, ServiceControlAccept, ServiceErrorControl, ServiceExitCode,
    ServiceFailureActions, ServiceFailureResetPeriod, ServiceInfo, ServiceStartType, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};
use windows_service::{define_windows_service, service_dispatcher};

use crate::config::{self, parse_fingerprint, parse_server, Paths, Settings, State};
use crate::update::{Files, Start};
use super::agent::{self, Exit, Log};

pub const NAME: &str = "IzvelumAjan";
const DISPLAY: &str = "İzvelum Ajanı";

pub fn program_dir() -> PathBuf { PathBuf::from(std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into())).join("IzvelumAjan") }
pub fn data_dir() -> PathBuf { PathBuf::from(std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".into())).join("IzvelumAjan") }
pub fn installed_exe() -> PathBuf { program_dir().join("izvelum-ajan.exe") }
fn update_files() -> Files { Files::new(&program_dir(), &data_dir()) }

define_windows_service!(ffi_service_main, service_main);

pub fn dispatch() -> Result<(), String> { service_dispatcher::start(NAME, ffi_service_main).map_err(|e| format!("Hizmet olarak başlatılamadı: {e}")) }

fn service_main(_args: Vec<OsString>) {
    let paths = Paths::new(data_dir());
    let log = Log::new(paths.log(), false);
    let (tx, rx) = mpsc::channel::<()>();
    let handler = move |c| match c {
        ServiceControl::Stop | ServiceControl::Shutdown => { let _ = tx.send(()); ServiceControlHandlerResult::NoError }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    };
    let Ok(status) = service_control_handler::register(NAME, handler) else { return };
    let set = |state, accept| { let _ = status.set_service_status(ServiceStatus { service_type: ServiceType::OWN_PROCESS, current_state: state,
        controls_accepted: accept, exit_code: ServiceExitCode::Win32(0), checkpoint: 0, wait_hint: Duration::from_secs(10), process_id: None }); };
    set(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN);
    let stop = |d: Duration| !matches!(rx.recv_timeout(d), Err(mpsc::RecvTimeoutError::Timeout));
    // Sıfırdan farklı çıkış kodunda Windows hizmeti 1 dakika sonra yeniden başlatır (kurulumdaki kurtarma ayarı).
    let restart = |code| { let _ = status.set_service_status(ServiceStatus { service_type: ServiceType::OWN_PROCESS, current_state: ServiceState::Stopped,
        controls_accepted: ServiceControlAccept::empty(), exit_code: ServiceExitCode::ServiceSpecific(code), checkpoint: 0, wait_hint: Duration::ZERO, process_id: None }); };
    let files = update_files();
    let trial = match files.on_start() {
        Ok(Start::Normal) => false,
        Ok(Start::Trial(n)) => { log.info(&format!("Yeni sürüm {} deneniyor ({n}. açılış).", crate::VERSION)); true }
        Ok(Start::RolledBack) => { log.info(&format!("Sürüm {} tutunamadı; önceki sürüme dönülüyor.", crate::VERSION)); return restart(2); }
        Err(e) => { log.info(&format!("Güncelleme durumu okunamadı: {e}")); false }
    };
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| agent::run(&paths, &files, trial, &stop, &log))).unwrap_or_else(|_| Err("beklenmeyen hata (panic)".into())) {
        Ok(Exit::Stopped) => { files.on_clean_stop(); set(ServiceState::Stopped, ServiceControlAccept::empty()); }
        Ok(Exit::Updated) => restart(3),
        Err(e) => { log.info(&format!("Ajan hata ile durdu: {e}")); restart(1); }
    }
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::read(a), std::fs::read(b)) { (Ok(x), Ok(y)) => x == y, _ => false }
}
fn lock_down(dir: &Path) {
    // Yalnız SYSTEM ve Yöneticiler: ajan anahtarı başka kullanıcıların eline geçmesin.
    let _ = std::process::Command::new("icacls").arg(dir).args(["/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", "/Q"]).output();
}
fn wait_state(svc: &windows_service::service::Service, want: ServiceState) {
    for _ in 0..60 { if svc.query_status().map(|s| s.current_state == want).unwrap_or(true) { return; } std::thread::sleep(Duration::from_millis(500)); }
}

/// Kurar ya da günceller. Tekrar çalıştırmak güvenlidir (GPO her açılışta çalıştırabilir):
/// aynı ayarlar ve aynı sürümde hiçbir şey değişmez; paylaşımdaki exe daha yeniyse ajan güncellenir.
pub fn install(server: &str, fingerprint: &str, enrollment_key: Option<&str>) -> Result<String, String> {
    parse_server(server).ok_or("--sunucu https://ad:port biçiminde olmalı (ör. https://192.168.10.20:4310).")?;
    parse_fingerprint(fingerprint).ok_or("--parmakizi İzvelum kök sertifikasının SHA-256 parmak izi olmalı (Ayarlar > Ağ ve sertifika).")?;
    let mgr = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE)
        .map_err(|_| "Yönetici yetkisi gerekiyor (komut istemini 'Yönetici olarak çalıştır' ile aç).".to_string())?;
    let paths = Paths::new(data_dir());
    std::fs::create_dir_all(&paths.root).map_err(|e| e.to_string())?;
    lock_down(&paths.root);

    let old: Option<Settings> = config::load(&paths.settings()).ok();
    let mut state: State = config::load(&paths.state()).unwrap_or_default();
    let server_changed = old.as_ref().is_none_or(|o| o.server != server || o.ca_fingerprint != fingerprint);
    let mut notes = Vec::new();
    if server_changed || state.agent_key.is_none() {
        let key = enrollment_key.map(str::to_string).or_else(|| old.as_ref().and_then(|o| o.enrollment_key.clone()))
            .ok_or("İlk kurulumda --anahtar (İzvelum'da üretilen kurulum anahtarı) gerekli.")?;
        if server_changed && state.agent_key.is_some() { state = State::default(); config::save(&paths.state(), &state).map_err(|e| e.to_string())?; notes.push("sunucu değişti, yeniden kaydolunacak"); }
        config::save(&paths.settings(), &Settings { server: server.trim_end_matches('/').into(), ca_fingerprint: fingerprint.into(), enrollment_key: Some(key), update_sec: old.as_ref().and_then(|o| o.update_sec) }).map_err(|e| e.to_string())?;
        notes.push("ayarlar yazıldı");
    }

    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let target = installed_exe();
    let existing = mgr.open_service(NAME, ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::START | ServiceAccess::CHANGE_CONFIG | ServiceAccess::DELETE).ok();
    let needs_copy = me != target && !same_file(&me, &target);
    if needs_copy {
        if let Some(s) = &existing { let _ = s.stop(); wait_state(s, ServiceState::Stopped); }
        std::fs::create_dir_all(program_dir()).map_err(|e| e.to_string())?;
        std::fs::copy(&me, &target).map_err(|e| format!("Program kopyalanamadı: {e}"))?;
        update_files().reset();
        notes.push("program kopyalandı");
    }
    let info = ServiceInfo { name: NAME.into(), display_name: DISPLAY.into(), service_type: ServiceType::OWN_PROCESS, start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal, executable_path: target.clone(), launch_arguments: vec!["servis".into()], dependencies: vec![], account_name: None, account_password: None };
    let svc = match existing {
        Some(s) => { s.change_config(&info).map_err(|e| e.to_string())?; s }
        None => { notes.push("hizmet oluşturuldu"); mgr.create_service(&info, ServiceAccess::QUERY_STATUS | ServiceAccess::START | ServiceAccess::STOP | ServiceAccess::CHANGE_CONFIG).map_err(|e| format!("Hizmet oluşturulamadı: {e}"))? }
    };
    let _ = svc.set_description("İzvelum için ağ özetlerini toplar (yalnız kim, nereye, ne kadar; içerik okumaz).");
    let restart = ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(60) };
    let _ = svc.update_failure_actions(ServiceFailureActions { reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(86_400)), reboot_msg: None, command: None, actions: Some(vec![restart.clone(), restart.clone(), restart]) });
    let _ = svc.set_failure_actions_on_non_crash_failures(true);
    let running = svc.query_status().map(|s| s.current_state == ServiceState::Running).unwrap_or(false);
    if running && server_changed { let _ = svc.stop(); wait_state(&svc, ServiceState::Stopped); }
    if !running || server_changed || needs_copy { svc.start::<&str>(&[]).map_err(|e| format!("Hizmet başlatılamadı: {e}"))?; notes.push("hizmet başlatıldı"); }
    Ok(if notes.is_empty() { "Zaten kurulu ve çalışıyor; değişiklik yok.".into() } else { format!("Tamam: {}.", notes.join(", ")) })
}

pub fn uninstall(remove_data: bool) -> Result<String, String> {
    let mgr = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT).map_err(|_| "Yönetici yetkisi gerekiyor.".to_string())?;
    if let Ok(s) = mgr.open_service(NAME, ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::DELETE) {
        let _ = s.stop(); wait_state(&s, ServiceState::Stopped);
        s.delete().map_err(|e| format!("Hizmet silinemedi: {e}"))?;
    }
    let me = std::env::current_exe().ok();
    if me.as_deref() != Some(installed_exe().as_path()) { let _ = std::fs::remove_dir_all(program_dir()); }
    if remove_data { let _ = std::fs::remove_dir_all(data_dir()); }
    Ok(format!("İzvelum ajanı kaldırıldı{}.", if remove_data { " (veriler de silindi)" } else { "; ayarlar ve kuyruk C:\\ProgramData\\IzvelumAjan altında duruyor" }))
}

pub fn status_text() -> String {
    let mut out = String::new();
    let state = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT).ok()
        .and_then(|m| m.open_service(NAME, ServiceAccess::QUERY_STATUS).ok()).and_then(|s| s.query_status().ok()).map(|s| format!("{:?}", s.current_state));
    out.push_str(&format!("Hizmet      : {}\n", state.unwrap_or_else(|| "kurulu değil".into())));
    let paths = Paths::new(data_dir());
    match config::load::<Settings>(&paths.settings()) { Ok(s) => out.push_str(&format!("Sunucu      : {}\n", s.server)), Err(_) => out.push_str("Sunucu      : ayar yok (yönetici olarak çalıştır)\n") }
    if let Ok(st) = config::load::<State>(&paths.state()) {
        out.push_str(&format!("Kayıt       : {}\nGönderilen  : {} parti\n", if st.revoked { "İPTAL EDİLDİ" } else if st.agent_key.is_some() { "kayıtlı" } else { "henüz kaydolmadı" }, st.seq));
    }
    if let Ok(q) = crate::queue::DiskQueue::open(paths.queue(), u64::MAX) { out.push_str(&format!("Bekleyen    : {} dosya\n", q.len().unwrap_or(0))); }
    if let Ok(log) = std::fs::read_to_string(paths.log()) {
        out.push_str("Son kayıtlar:\n");
        for l in log.lines().rev().take(8).collect::<Vec<_>>().into_iter().rev() { out.push_str("  "); out.push_str(l); out.push('\n'); }
    }
    out
}
