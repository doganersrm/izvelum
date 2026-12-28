//! İzvelum Windows ajanı.
//!
//! - `aggregate`: ağ olaylarını 1 dakikalık özetlere indirir (ham bağlantı gönderilmez).
//! - `queue`: sunucuya ulaşılamazken özetleri diskte tutar (boyut sınırlı).
//! - `protocol`: sunucuyla konuşulan JSON biçimi.
//! - `config`: ayarlar ve ajan kimliği.
//! - `update`: kendini güncelleme, deneme süresi ve geri dönüş.
//! - `windows`: ETW dinleyici, HTTPS istemcisi (sertifika sabitlemeli), Windows hizmeti.
pub mod aggregate;
pub mod config;
pub mod protocol;
pub mod queue;
pub mod update;
#[cfg(windows)]
pub mod win;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
