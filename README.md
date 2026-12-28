# İzvelum

**Ağın ritmini tanı. Değişeni gör.**

[English](README.en.md) · Türkçe

İzvelum, küçük BT ve güvenlik ekipleri için yerel çalışan bir ağ davranış analizi uygulamasıdır. Her bilgisayarın ağ trafiğini kendi geçmişiyle karşılaştırır, sapmaları açıklanabilir bir puanla gösterir. Veriler kurumun kendi sunucusunda kalır; dışarıya telemetri gönderilmez.

> **Pilot sürüm.** Gerçek kurumlarda deneniyor; hatalar olabilir, garanti verilmez.

![Genel bakış](docs/images/home-dark.png)

## Özellikler

- **Cihaz başına davranış izi:** her bilgisayar 14 günlük kendi olağanıyla karşılaştırılır. Hacim artışı, yeni hedef, alışılmadık saat ve yeni servis puanı oluşturur.
- **Olay inceleme:** o 15 dakikanın gerçek bağlantıları sürüklenebilir bir harita olarak görünür; bir düğüme tıklamak bağlantıları o hedefe süzer.
- **Geçmişe dönme:** oklarla ya da takvimden istediğin güne git; grafikler, sayılar ve listeler o güne döner. Olaylı günler takvimde işaretlidir.
- **Hızlı karar:** liste açık olaylarla gelir; kaydedince sıradakine geçilir, birden çok olaya birlikte karar verilir. Kapanan olayda kararı, vereni ve notu görmek için üzerine gelmek yeter.
- **Alarm kuralları:** pasif saat, yüksek boyut, yüksek kullanım, günlük toplam, yeni hedef, yeni program, sessizleşen ajan.
- **Raporlar:** 7 ve 30 günlük etkileşimli rapor, pilot ölçümleri (yanlış alarm oranı, karar süresi) ve A4 PDF.
- **Windows ajanı:** tek satırlık PowerShell ya da GPO ile kurulum. Paket içeriği okumaz.
- **Hesaplar:** roller, cihaz grupları, gruba göre yetki, TOTP ile iki adımlı doğrulama, denetim kaydı.
- **Kurulum ve güncelleme:** tek tıkla Windows kurulumu, HTTPS ve kendi kök sertifikası, test edilip geri alınabilen otomatik güncelleme.

![Olay defteri: açık ve kapanmış olaylar](docs/images/events.png)

<p>
  <img src="docs/images/incident.png" width="49%" alt="Olay sayfası ve bağlantı haritası">
  <img src="docs/images/traffic.png" width="49%" alt="Bağlantılar penceresi">
</p>
<p>
  <img src="docs/images/reports.png" width="49%" alt="Raporlar">
  <img src="docs/images/reports-pilot.png" width="49%" alt="Pilot ölçümleri ve öne çıkan olaylar">
</p>
<p>
  <img src="docs/images/report-pdf.png" width="49%" alt="İndirilen PDF raporu">
  <img src="docs/images/agents.png" width="49%" alt="Ajanlar ve depolama">
</p>

## Kurulum (Windows sunucu)

1. Depoyu indir ve klasördeki **Kur.cmd** dosyasına çift tıkla (yönetici izni ister). Node.js yoksa kurar, İzvelum'u arka planda çalışan bir görev olarak kurar, güvenlik duvarında 4310 (HTTPS) ve 4311 (sertifika sayfası) portlarını Etki alanı ve Özel ağlar için açar.
2. Ekranda çıkan adresi aç: `https://<sunucu>:4310`. Tarayıcı uyarısını kaldırmak için `http://<sunucu>:4311` sayfasından kök sertifikayı bir kez ekle.
3. Kurulum şifresini gir (ekranda ve `C:\ProgramData\Izvelum\veri\kurulum-sifresi.txt` içinde), yönetici hesabını oluştur.

**Güncelleme:** sunucu 10 dakikada bir GitHub'ı denetler. Varsayılan **kararlı** kanal yalnız yayınlanmış `v*` sürümlerini alır; **deneme** kanalı `main` dalını izler. Windows ajanı da aynı kanalı izler. Yeni sürüm önce test edilir, veritabanı yedeklenir; açılmazsa eskisine kendiliğinden dönülür.

| Komut (`uygulama` klasöründe) | Ne yapar |
|---|---|
| `npm run service:status` / `service:logs` | Durum, sürüm, son kayıtlar |
| `npm run service:update` | Güncellemeyi hemen denetler |
| `npm run service:channel:stable` / `service:channel:test` | Kanalı değiştirir |
| `npm run service:support` | Masaüstüne destek paketi çıkarır (veritabanı ve şifre içermez) |

Kaldırmak için **Kaldir.cmd**. Linux için `uygulama/scripts/izvelum.service`.

## Windows ajanı

1. İzvelum'da hesap menüsü → **Ajanlar ve depolama** → **Windows Key**. Bilgisayarların ulaşabildiği adresi seç; panel iki satırlık bir komut verir.
2. **Tek bilgisayar:** 1. satırı yönetici PowerShell'de çalıştır.
3. **Tüm bilgisayarlar:** GPO → Bilgisayar Yapılandırması → Tercihler → Zamanlanmış Görevler → **Hemen Çalışan Görev**; kullanıcı `NT AUTHORITY\System`, en yüksek ayrıcalık; eylem `powershell.exe`, bağımsız değişken 2. satır.

Ajan (0.3.0 ve sonrası) saatte bir sunucuya bakar ve kendini günceller. Yeni sürüm önce sınanır; üst üste açılamazsa eskisine dönülür. Tek bilgisayara elle kurulmuş daha eski ajanlarda 1. satırı bir kez daha çalıştır; GPO ile kurulanlar kendiliğinden geçer. Kod imzasızdır; antivirüs uyarırsa `C:\Program Files\IzvelumAjan\izvelum-ajan.exe` için istisna tanımla.

**Toplar:** bilgisayar adı ve IP, bağlantı kuran program, uzak adres, port, alan adı, gönderilen ve alınan bayt.
**Toplamaz:** içerik, tam URL, kullanıcı adı, ekran, klavye. Veri yalnız kurumun kendi sunucusuna gider.

Ayrıntı 30 gün, 15 dakikalık özetler 395 gün saklanır (ayarlanabilir). Bir bilgisayarın tüm verisi, ajanı iptal edildikten sonra **Verisini sil** ile kalıcı olarak silinir.

**KVKK:** Veri sorumlusu İzvelum'u kuran kurumdur. Ajanı kurmadan önce çalışanları bilgilendir; olayları bir kişi hakkında karar vermeden önce yetkili birine inceletmeyi kural yap.

## Geliştirme

Node.js 24+ gerekir. Ajanı derlemek için Rust.

```powershell
cd uygulama
npm ci
npm run demo      # örnek veriyle çalıştırır
npm test
```

```text
uygulama/   Arayüz (React), API (Fastify), analiz motoru, SQLite, testler
agent/      Windows ajanı (Rust, ETW)
collector/  Telemetri doğrulama
marka/      Logo, yazı tipleri ve lisansları
```

## Sorun ve güvenlik bildirimi

Sorunları GitHub issue olarak aç; `npm run service:support` ile hazırlanan destek paketini ekle (paylaşmadan önce içine bak). Güvenlik açıklarını herkese açık yazma; depo sayfasındaki **Security → Report a vulnerability** ile özel bildir.

<p>
  <img src="docs/images/mobile.png" width="200" alt="Mobil: genel bakış">
  <img src="docs/images/mobile-reports.png" width="200" alt="Mobil: raporlar">
</p>

## Lisans

[GNU AGPL-3.0](LICENSE). Kullanabilir, değiştirebilir ve dağıtabilirsin; değiştirilmiş sürümü ağ üzerinden sunarsan kaynağını da aynı lisansla vermelisin. Garanti verilmez. Yazı tipi ve simge lisansları: [marka/LISANSLAR.txt](marka/LISANSLAR.txt).
