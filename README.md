# İzvelum

**Ağın ritmini tanı. Değişeni gör.**

[English](README.en.md) · Türkçe

İzvelum, küçük BT ve güvenlik ekipleri için yerel çalışan bir ağ davranış analizi uygulamasıdır. Her cihazın bugünkü ağ trafiğini kendi 14 günlük geçmişiyle karşılaştırır ve sapmaları açıklanabilir bir puanla gösterir. Kararları ve bildirimleri yerel veritabanında tutar, dışarıya telemetri göndermez.

> **Pilot sürüm.** İzvelum henüz gerçek kurumlarda deneniyor. Hatalar olabilir; garanti verilmez (bkz. [Lisans](#lisans)).

![Ana sayfa: her cihaz ayrı bir çizgi](docs/images/home-dark.png)

## Neler yapabilir?

| | |
|---|---|
| **Cihaz başına davranış izi** | Ana grafikte her cihaz ayrı bir çizgidir. Bir çizgiye ya da bir saate tıklamak tüm ekranı o cihaza veya o 15 dakikaya göre süzer. |
| **Açıklanabilir puan** | Hacim artışı +40 · yeni hedef +25 · alışılmadık saat +20 · yeni servis +15. Puan, bir saldırının olasılığını değil, ne kadar dikkat gerektiğini gösterir. |
| **Hesaplar ve roller** | İlk açılışta yönetici hesabı oluşturulur. Yönetici kullanıcı ekler, cihazları gruplar ve kimin hangi cihazları göreceğini belirler. |
| **İki adımlı doğrulama** | Her hesap Google Authenticator, Microsoft Authenticator ve benzeri uygulamalarla isteğe bağlı TOTP 2FA açabilir. |
| **Alarm kuralları ve bildirimler** | Pasif saat, yüksek boyut, yüksek kullanım, günlük toplam, yeni hedef ve olay puanı kuralları. Bildirimler üst çubuktaki zilde toplanır. |
| **Olay inceleme** | Her olay, o 15 dakikanın gerçek bağlantılarını sürüklenebilir bir harita olarak gösterir. Bir düğüme tıklamak Bağlantılar penceresini o hedefe süzülmüş açar. |
| **Bağlantılar** | Program, hedef, port ve alan adına göre arama ve sıralama; 15 dakikadan 7 güne kadar. |
| **Raporlar** | 7 ve 30 günlük etkileşimli rapor, pilot ölçümleri ve indirilebilir A4 PDF. |
| **Windows ajanı** | Tek satırlık PowerShell ya da GPO ile kurulum; paket içeriği okumadan program ve hedef bazında ölçüm. |
| **Ağda HTTPS** | İlk kurulumda tek kullanımlık şifre, adres ve port seçimi, kendi kök sertifikası. Veriler SQLite'ta kalır, harici çağrı yapılmaz. |

<p>
  <img src="docs/images/device-profile.png" width="49%" alt="Cihaz profili: davranış kadranı ve ısı haritası">
  <img src="docs/images/incident.png" width="49%" alt="Olay sayfası: bağlantı akışı ve öncelik puanı">
</p>

## Hızlı başlangıç

> **Sunucuya kurmak için** klasördeki **Kur.cmd** dosyasına çift tıklaman yeterli: kurar, arka planda çalıştırır ve GitHub'daki güncellemeleri kendiliğinden alır. Ayrıntı: [Sunucuda arka planda çalıştırma](#sunucuda-arka-planda-çalıştırma). Aşağıdaki adımlar geliştirme ve deneme içindir.

Gereksinimler: Node.js 24+ ve npm 11+. Ajanı derlemek için ayrıca Rust stable gerekir. Web uygulaması için Rust gerekmez.

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\uygulama'
npm ci
npm run demo
```

Sunucu açılınca konsola erişim adreslerini, sertifika sayfasını ve **tek kullanımlık kurulum şifresini** yazar:

```text
İzvelum hazır:
  https://192.168.1.20:4310
  https://127.0.0.1:4310
Sertifika sayfası: http://192.168.1.20:4311  (kök sertifikayı buradan indirip tarayıcına ekle)
Kök sertifika SHA-256: 28:3A:0C:…
┌──────────────────────────────────────────────────────────┐
│  İLK KURULUM ŞİFRESİ (tek kullanımlık)                   │
│  AbCdE-fGhJk-…                                           │
└──────────────────────────────────────────────────────────┘
Bu şifre ayrıca data/kurulum-sifresi.txt dosyasına yazıldı.
```

İzvelum ilk açılışta **tüm ağ arayüzlerinde, HTTPS ile** hizmet verir. Aynı ağdaki başka bir bilgisayardan da kurulumu yapabilirsin.

### İlk kurulum (3 adım)

1. **Kurulum şifresi.** Konsoldaki ya da `data/kurulum-sifresi.txt` dosyasındaki şifreyi gir. Tek kullanımlıktır: ilk yönetici oluşunca geçersiz olur ve dosya silinir. Kurulum bitmeden sunucu yeniden başlatılırsa yeni bir şifre üretilir.
2. **Yönetici hesabı.** Ad, kullanıcı adı ve kalıcı şifreni belirle. Şifre en az 10 karakter olmalı, bir harf ve bir rakam içermelidir.
3. **Ağ ve sertifika.** İzvelum'un hangi adreste ve portta hizmet vereceğini seç ve kök sertifikayı indir. İstersen bu adımı atlayıp varsayılan ayarla devam edebilirsin.

<p>
  <img src="docs/images/setup.png" width="49%" alt="Tek kullanımlık kurulum şifresi">
  <img src="docs/images/setup-admin.png" width="49%" alt="Yönetici hesabı">
</p>

## Ağ ve sertifika

İzvelum'u bir sunucuya ya da masaüstüne kurduğunda, çalıştığı sürece ağdaki diğer bilgisayarlardan erişilebilir. Ayarları kurulumun son adımında ya da daha sonra **Hesap → Ağ ve sertifika** bölümünde değiştirebilirsin:

- **Tüm ağ arayüzleri (otomatik):** Makinenin tüm IP adreslerinden erişilir. IP adresi DHCP ile değişse de çalışmaya devam eder. Varsayılan budur.
- **Belirli bir adres:** Listeden bir ağ arayüzü seç ya da IP adresini elle gir. Sunucunun birden çok ağ kartı varsa ya da sabit IP kullanıyorsan uygundur.
- **HTTPS portu** (varsayılan 4310) ve **sertifika sayfası portu** (varsayılan 4311, kapatmak için 0).
- **Ek alan adları:** DNS'te sunucuyu gösteren adlar (ör. `izvelum.sirket.local`). Sertifikaya da eklenir.

**Yanlış ayarla erişimi kaybetmezsin.** Değişiklik hemen denenir ve tarayıcı yeni adrese yönlendirilir. Yeni adresten 60 saniye içinde onay gelmezse eski ayar kendiliğinden geri gelir.

<p>
  <img src="docs/images/setup-network.png" width="49%" alt="Kurulumda ağ adımı">
  <img src="docs/images/network-trying.png" width="49%" alt="Yeni adres deneniyor, 60 saniye içinde onay">
</p>

### Kök sertifika

İzvelum ilk açılışta kendi kök sertifikasını (CA) üretir ve sunucu sertifikasını bununla imzalar. Kök sertifikayı tarayıcına ya da işletim sistemine **bir kez** eklersen İzvelum'u uyarısız açarsın. IP adresi, port ya da alan adı değişse bile yeniden eklemen gerekmez; sunucu sertifikası aynı kök sertifikayla yeniden imzalanır.

- **Sertifika sayfası:** `http://<sunucu>:4311` adresi kök sertifikayı ve Chrome/Edge, Firefox, macOS ve Linux için kurulum adımlarını sunar. Bu sayfadaki diğer her istek HTTPS'e yönlendirilir.
- Sertifikayı Ağ ve sertifika ekranından da indirebilirsin. Eklemeden önce SHA-256 parmak izinin İzvelum'da gösterilenle aynı olduğunu kontrol et.
- **Windows (Chrome ve Edge):** Dosyayı çift tıkla → Sertifika Yükle → Geçerli Kullanıcı → Güvenilen Kök Sertifika Yetkilileri.
- **Firefox:** Ayarlar → Gizlilik ve Güvenlik → Sertifikaları göster → Yetkililer → İçe aktar → “Web sitelerini tanımlamak için bu CA'ya güven”.

<p>
  <img src="docs/images/network-settings.png" width="49%" alt="Ağ ve sertifika ayarları">
  <img src="docs/images/cert-page.png" width="49%" alt="Sertifika indirme sayfası">
</p>

## Sunucuda arka planda çalıştırma

`npm run demo` İzvelum'u konsol penceresi açık kaldığı sürece çalıştırır. Bir sunucuda sürekli çalışması için hizmet olarak kur.

### Windows (tek tıkla kurulum)

Komut yazman gerekmez. İzvelum klasöründeki dosyalara çift tıkla:

| Dosya | Ne yapar |
|---|---|
| **Kur.cmd** | Kurar, arka planda çalıştırır, otomatik güncellemeyi açar. Tekrar çalıştırmak güvenlidir. |
| **Guncelle.cmd** | GitHub'daki son sürümü hemen denetler ve varsa kurar. |
| **Kaldir.cmd** | Kaldırır. Verilerin silinip silinmeyeceğini sorar. |

Windows yönetici izni ister (UAC). **Kur.cmd** şunları yapar:

1. Node.js yoksa ya da eskiyse `winget` ile kurar.
2. GitHub'daki depoya ulaşabildiğini denetler. Depo herkese açık olduğu için anahtar gerekmez. (Kendi gizli kopyanı kuruyorsan okuma anahtarı sorar; aşağıya bak.)
3. Uygulamayı `C:\Program Files\Izvelum` altına kopyalar ve derler. Veriler `C:\ProgramData\Izvelum\veri` klasöründe durur. Önceki kurulum depo klasöründen çalışıyorsa veritabanı ve sertifika buraya taşınır; hesaplar ve tarayıcıya eklediğin kök sertifika aynı kalır.
4. Görev Zamanlayıcı'ya iki görev ekler:
   - **Izvelum:** Windows açılınca, kimse oturum açmadan, yetkisi kısıtlı **LOCAL SERVICE** hesabıyla sunucuyu çalıştırır. Sunucu kapanırsa birkaç saniyede yeniden başlar.
   - **IzvelumGuncelleme:** 10 dakikada bir GitHub'da yeni sürüm olup olmadığını denetler (kanala göre, aşağıya bak).
5. Güvenlik duvarında HTTPS ve sertifika sayfası portlarını Etki alanı ve Özel ağlar için açar.
6. İzvelum'u başlatır, adreslerini ve (ilk kurulumsa) tek kullanımlık kurulum şifresini gösterir.

#### Otomatik güncelleme

Sunucu iki kanaldan birini izler:

| Kanal | Ne gelir | Kimin için |
|---|---|---|
| **kararlı** | Yalnız yayınlanmış sürümler: GitHub'daki en yüksek `v1.2.3` etiketi | Yeni kurulumların varsayılanı; kurumlar |
| **deneme** | `main` dalındaki her gönderim, 10 dakika içinde | Geliştirme ve deneme sunucusu (kanal ayarı olmayan eski kurulumlar burada kalır) |

Değiştirmek için `uygulama` klasöründe `npm run service:channel:stable` ya da `npm run service:channel:test`. Kararlı kanal çalışan sürümden daha eski bir koda hiçbir zaman dönmez: denemeden kararlıya geçilirse bir sonraki yayınlanmış sürüm beklenir. Yeni sürümler [Releases](https://github.com/doganersrm/izvelum/releases) sayfasında listelenir.

Her iki kanalda da güncelleme aynı güvenlikle yapılır:

1. Yeni sürüm ayrı bir klasöre indirilir, derlenir ve **testler çalıştırılır**. Bunlardan biri başarısız olursa çalışan sürüme dokunulmaz.
2. Testler geçerse hizmet durdurulur, **veritabanı yedeklenir** ve yeni sürüm başlatılır.
3. Yeni sürüm 90 saniye içinde yanıt vermezse **eski sürüme ve veritabanı yedeğine kendiliğinden dönülür**. O sürüm bir daha denenmez; düzeltmeyi gönderdiğinde yenisi denenir.

Son 3 sürüm ve son 5 veritabanı yedeği saklanır. Güncelleme kaydı: `C:\ProgramData\Izvelum\guncelleme\guncelleme.log`.

#### Gizli bir kopya için GitHub okuma anahtarı

Bu depo herkese açıktır; anahtar gerekmez. Depoyu gizli bir kopyaya alıp oradan kuruyorsan (`C:\ProgramData\Izvelum\guncelleme\ayarlar.json` içindeki `depo`), sunucunun okuma izni gerekir:

1. GitHub > **Settings** > **Developer settings** > **Fine-grained tokens** > **Generate new token**.
2. **Repository access:** *Only select repositories* > kendi deponu seç.
3. **Permissions:** *Contents* > **Read-only**. Başka izin verme.
4. Oluştur ve anahtarı Kur.cmd sorunca yapıştır.

Anahtar Windows DPAPI ile şifrelenir ve yalnız yöneticilerin ve SYSTEM hesabının erişebildiği klasörde saklanır.

#### Komutlar (isteğe bağlı)

`uygulama` klasöründe:

| Komut | Ne yapar |
|---|---|
| `npm run service:status` | Sürüm, durum, adresler, son güncelleme denetimi |
| `npm run service:logs` | Son kayıtlar |
| `npm run service:update` | Güncellemeyi hemen denetler |
| `npm run service:restart` | Yeniden başlatır |
| `npm run service:stop` | Durdurur |
| `npm run service:firewall` | Port değiştirdiysen güvenlik duvarı kuralını günceller |
| `npm run service:channel:stable` / `service:channel:test` | Güncelleme kanalını kararlı ya da deneme yapar |
| `npm run service:support` | Masaüstüne destek paketi (tanı kayıtları) çıkarır; veritabanı, anahtar ve şifre içermez |

Otomatik güncellemeyi kapatmak için: `powershell -ExecutionPolicy Bypass -File scripts\izvelum.ps1 otomatik-kapat` (açmak için `otomatik-ac`).

> Arayüzden portu değiştirirsen, uzak bilgisayarların bağlanabilmesi için `npm run service:firewall` komutunu çalıştır. Aksi halde güvenlik duvarı yeni portu kapalı tutar ve 60 saniyelik onay gelmediği için eski ayar geri yüklenir.

### Linux (systemd)

`scripts/izvelum.service` dosyasının başındaki adımları izle. Kısaca: `izvelum` adında bir sistem kullanıcısı oluştur, uygulamayı `/opt/izvelum` altına koy, birimi `/etc/systemd/system/` klasörüne kopyala ve `sudo systemctl enable --now izvelum` komutunu çalıştır. Kayıtlar için `journalctl -u izvelum -f` kullan.

### Güvenlik duvarı (elle)

Hizmet kurulumu kuralı kendisi ekler. İzvelum'u konsoldan çalıştırıyorsan Windows Node.js için izin sorabilir. **Özel ağlar** için izin ver ya da kuralı elle ekle:

```powershell
New-NetFirewallRule -DisplayName 'Izvelum' -Direction Inbound -Protocol TCP -LocalPort 4310,4311 -Action Allow -Profile Private
```

### Acil durum ve ortam değişkenleri

| Değişken | Ne yapar |
|---|---|
| `IZVELUM_BIND` | `all` ya da bir IP. Kayıtlı adres ayarını geçersiz kılar. |
| `IZVELUM_PORT` | HTTPS portu. |
| `IZVELUM_HTTP_PORT` | Sertifika sayfası portu (`0` = kapalı). |
| `IZVELUM_DB` | Veritabanı dosyasının yolu. Sertifikalar ve kurulum şifresi aynı klasöre yazılır. |

Ağ değişkenlerinden biri verilirse ağ ayarı arayüzden değiştirilemez. Örneğin bir ayar yüzünden erişemiyorsan şöyle başlatabilirsin:

```powershell
$env:IZVELUM_BIND = '127.0.0.1'; $env:IZVELUM_PORT = '4310'; npm run demo
```

Kayıtlı adres açılamazsa (örneğin seçilen IP artık makinede yoksa) sunucu varsayılan ayarla açılır.

## Olay inceleme

**Olaylar** sayfası tüm olayları öncelik ve karara göre listeler. Bir olayı açınca:

- **Bağlantı haritası:** kaynak bilgisayardan o 15 dakikada gidilen her hedef bir düğümdür; düğüm büyüklüğü ve dalgalanması gönderilen veri miktarına göre değişir. Düğümleri tutup sürükleyebilirsin, üzerine gelince tek satırda hedefin ne kadar gönderip aldığı görünür.
- Bir düğüme tıklamak **Bağlantılar** penceresini o hedefe süzülmüş olarak açar. Pencerede program, hedef, port ve alan adına göre arayıp sıralayabilir, dönemi 15 dakikadan 7 güne genişletebilirsin.
- **Karar ver:** İncelemede, Planlı işlem, Şüpheli ya da Yanlış alarm. Kararlar not ve sürümle saklanır.

<p>
  <img src="docs/images/events.png" width="49%" alt="Olaylar listesi">
  <img src="docs/images/traffic.png" width="49%" alt="Bağlantılar penceresi">
</p>

## Bilgisayarlardan gerçek veri: Windows ajanı

`izvelum-ajan.exe` her bilgisayarda küçük bir Windows hizmeti (`IzvelumAjan`) olarak çalışır. Hangi programın hangi adrese ne kadar veri gönderdiğini Windows'un kendi olay kaydından (ETW) okur, dakikada bir özetleyip İzvelum'a sıkıştırılmış olarak gönderir. Paket yakalamaz, içerik okumaz. Sunucuya ulaşamazsa veriyi diskte bekletir (en çok 50 MB).

İzvelum sunucusu ajan dosyasını GitHub Releases'ten kendisi indirir ve bilgisayarlara dağıtır; paylaşım klasörü gerekmez.

### Kurulum

1. İzvelum'da hesap menüsü → **Ajanlar ve depolama** → **Windows Key**. "Ajan dosyası henüz sunucuda yok" uyarısı varsa en çok 10 dakika bekle. Geçerlilik için 0 yazarsan anahtar süresiz olur.
2. **Bilgisayarların bağlanacağı adres** listesinden bilgisayarların erişebildiği IP'yi seç. Panel iki satır verir; içinde sunucunun adresi, kök sertifikanın parmak izi ve anahtar yazılıdır. Anahtar yalnız bir kez gösterilir.
3. **Tek bilgisayarda denemek için:** PowerShell'i yönetici olarak aç ve 1. satırı yapıştır. Birkaç dakika içinde bilgisayar listede "çevrimiçi" görünür.
4. **Tüm bilgisayarlara (Active Directory):** Oturum açma betiği hizmet kuramaz; kod bilgisayar adına çalışan bir görevle verilir.
   - Grup İlkesi Yönetimi → bilgisayarların OU'su → yeni GPO (`İzvelum ajanı`).
   - **Bilgisayar Yapılandırması → Tercihler → Denetim Masası Ayarları → Zamanlanmış Görevler → Yeni → Hemen Çalışan Görev (En az Windows 7)**.
   - Genel: kullanıcı `NT AUTHORITY\System`, "oturum açmış olsun olmasın çalıştır", "en yüksek ayrıcalıklarla çalıştır".
   - Eylemler: Program başlat → `powershell.exe`, bağımsız değişkenler: paneldeki 2. satır.

Kod her ilke yenilemesinde çalışır; ajan güncelse hiçbir şey yapmaz, sunucuda yeni ajan varsa onu kurar. Hemen denemek için bilgisayarda `gpupdate /force`.

Bir bilgisayarda elle: `izvelum-ajan.exe durum` (durum), `dene` (kurmadan 70 saniye toplar ve ne gördüğünü yazar), `kaldir` (`--veriyi-sil` ile ayar ve kuyruğu da siler). Dosyalar: `C:\Program Files\IzvelumAjan` ve `C:\ProgramData\IzvelumAjan`.

> Ajan şu an kod imzasız yayınlanır. Bazı antivirüsler uyarı verebilir; gerekirse `C:\Program Files\IzvelumAjan\izvelum-ajan.exe` için istisna tanımla. Her sürümle bir `.sha256` dosyası yayınlanır. Derleme, GitHub'a `WINDOWS_CERT_PFX` ve `WINDOWS_CERT_PASSWORD` gizlileri tanımlanınca ajanı kendiliğinden imzalar.

![Ajanlar ve depolama paneli](docs/images/agents.png)

### Ajan ne toplar, ne toplamaz?

| Toplanır | Toplanmaz |
|---|---|
| Bilgisayar adı, etki alanı, Windows makine kimliği, işletim sistemi, ajan sürümü, son IP | Paket, dosya, e-posta, mesaj ya da web sayfası içeriği, şifreler |
| Bağlantı kuran program (`chrome.exe`) | Tam adres (URL): yalnız alan adı görülür, HTTPS çözülmez |
| Uzak adres, port, protokol ve DNS adı | Oturum açan kullanıcının adı |
| Gönderilen ve alınan bayt, bağlantı sayısı | Ekran, kamera, mikrofon, klavye, pano, konum |
| Sorgulanan alan adları ve sayısı | Bilgisayar içi (localhost), link-local ve çoklu yayın trafiği |

Veri yalnız kurumun kendi İzvelum sunucusuna, kurumun kök sertifikasıyla doğrulanan HTTPS ile gider; geliştiriciye ya da bir bulut hizmetine gönderilmez. Sunucuya giden biçimin tamamı: `agent/src/protocol.rs`.

**Saklama (varsayılan, Ajanlar ve depolama bölümünden değiştirilebilir):** program, hedef ve alan adı ayrıntısı 30 gün; 15 dakikalık özetler 395 gün; cihaz başına günlük toplam süresiz; olaya kanıt olan aralıklar olay silinene kadar.

**Durdurma ve silme:** Ajanlar ve depolama listesinde **İptal et** ajanın veri göndermesini durdurur (**Geri al** ile yeniden açılır). İptalden sonra aynı satırdaki **Verisini sil** (onay için `SİL`) cihazın sunucudaki tüm kayıtlarını tek işlemde kalıcı olarak siler; denetim kaydında yalnız silme işleminin kendisi kalır. Silinen ajan sunucuda tanınmaz ve toplamayı bırakır.

### Kişisel veriler (KVKK)

Ajan kullanıcı adı toplamaz, ama bilgisayar bir çalışana tahsisliyse veriler dolaylı olarak o kişiyle ilişkilendirilebilir ve kişisel veri sayılır. İzvelum'u kuran **kurum veri sorumlusudur**. Ajanı kurmadan önce çalışanları bilgilendir (amaç, toplanan veriler, saklama süreleri, kimlerin eriştiği, başvuru yolu), saklama sürelerini bu metne göre ayarla ve olayları bir kişi hakkında karar vermeden önce yetkili birine inceletmeyi kural yap. Metni hukuk danışmanınla hazırla.

## Kullanıcılar, gruplar ve atamalar

Örneğin 1000 cihazlık bir ağda her analistin 100 cihaza bakmasını, ya da birinin yalnızca sunuculara, diğerinin iş istasyonlarına bakmasını istiyorsan:

- **Cihaz grupları** ile cihazları gruplara ayır. Listelerde "Grup" sütununda cihazın grubu görünür; gruba eklenmemiş ajan bilgisayarları **Tanımsız** yazar. Seçerken türe (sunucu, iş istasyonu, dizüstü…) ya da bölgeye göre tek tıkla toplu seçim yapabilirsin.
- **Kullanıcılar** ekranında her analiste bir veya daha fazla grup ata. İstersen gruplara ek olarak tek tek cihaz da atayabilirsin.
- **Yönetici** tüm cihazları görür. **Analist** yalnızca kendisine atanan grupların ve cihazların verisini, olaylarını ve bildirimlerini görür. Bu kısıtlama arayüzde değil, sunucu tarafında uygulanır.
- Yeni kullanıcıya geçici bir şifre verilir. Kullanıcı ilk girişte bu şifreyi değiştirmek zorundadır.

<p>
  <img src="docs/images/user-form.png" width="49%" alt="Kullanıcı ekleme: grup ve cihaz ataması">
  <img src="docs/images/group-form.png" width="49%" alt="Cihaz grubu oluşturma">
</p>

## İki adımlı doğrulama (2FA)

**Hesap → Güvenlik → QR kodu oluştur**. QR kodu kimlik doğrulama uygulamasıyla tara ve uygulamanın gösterdiği 6 haneli kodu gir. Bundan sonra her girişte şifreden sonra bu kod da istenir. 2FA'yı kapatmak için şifre gerekir. Telefonunu kaybeden bir kullanıcının 2FA'sını yönetici sıfırlayabilir.

![2FA kurulumu](docs/images/mfa-qr.png)

## Alarm kuralları ve bildirimler

Kurallar o günün 15 dakikalık gönderim kayıtlarına uygulanır. Her kural her cihaz için günde en fazla bir bildirim üretir, bu yüzden bildirim yağmuru olmaz. Bir kural tüm cihazlara ya da tek bir gruba uygulanabilir. Önem düzeyi **Düşük**, **Orta** veya **Yüksek** olabilir.

| Kural | Ne zaman tetiklenir | Ayarlar |
|---|---|---|
| Pasif saatte trafik | Belirlenen saatlerde (ör. 22:00–07:00) eşiği aşan gönderim | Başlangıç, bitiş, en az MB / 15 dk |
| Yüksek boyut | Tek bir 15 dakikalık aralıkta eşiği aşan gönderim | Eşik (MB) |
| Yüksek kullanım | Gönderimin cihazın kendi olağanının belirli katına çıkması | Kat, en az MB |
| Günlük toplam | Gün boyu toplam gönderimin eşiği aşması | Günlük eşik (MB) |
| Yeni hedef | Önceki 14 günde görülmeyen bir hedefe bağlantı | – |
| Olay puanı | Analiz motorunun puanının eşiği geçmesi | En düşük puan |
| Yeni program | Bilgisayarda daha önce ağa hiç çıkmamış bir programın bağlantı kurması (en az 3 günlük geçmiş gerekir) | – |
| Sessizleşen ajan | Ajanın belirlenen süreden uzun veri göndermemesi | Süre (dakika, en az 15) |

Trafik kurallarına (pasif saat, yüksek boyut, yüksek kullanım, günlük toplam, yeni program) takılan cihaz için bildirimin yanında **Olay defterine** de bir olay (AK-…) düşer. Aynı 15 dakika için zaten bir olay varsa ikinci olay açılmaz.

### Olağan davranış (ajanlı bilgisayarlar)

Her bilgisayar için son 14 günün her 15 dakikasında ne kadar veri gönderdiği öğrenilir. Bilgisayar en az 10 gün veri gönderene kadar **Öğreniyor** görünür (listede ör. 4/10). Sonra her 15 dakika kendi olağanıyla karşılaştırılır; olağanın 5 katını aşan büyük gönderim, ilk kez görülen alan adı, alışılmadık saat ya da yeni port birlikte 40 puanı geçerse puanlı olay (IZ-…) açılır. Tek başına zayıf bir sinyal olay açmaz.

Bildirimler üst çubuktaki **zilde** toplanır. Okunmamış bildirim sayısı her dakika güncellenir. Bir bildirime tıklamak ilgili cihazın profilini o 15 dakikalık aralıkla birlikte açar.

<p>
  <img src="docs/images/notifications.png" width="49%" alt="Bildirimler">
  <img src="docs/images/alert-rules.png" width="49%" alt="Alarm kuralları">
</p>

## Raporlar

Üst menüdeki **Raporlar** son 7 ya da 30 günü özetler: toplam gönderim, veri gönderen cihaz sayısı, günlük gönderim ve olaylar, öncelik ve karar dağılımı, en çok veri gönderen cihazlar, programlar ve alan adları, öne çıkan olaylar. Pilot ölçümleri bölümü incelenip kapanan olay oranını, yanlış alarm oranını ve olay açılışından ilk karara kadar geçen ortanca süreyi gösterir. **PDF indir**, aynı verileri basılı okumaya uygun A4 rapor olarak verir. Analist yalnız kendisine atanan cihazların raporunu görür.

<p>
  <img src="docs/images/reports.png" width="49%" alt="Raporlar ekranı">
  <img src="docs/images/report-pdf.png" width="49%" alt="İndirilen PDF raporu">
</p>

## Hesap menüsü

Sağ üstteki profil simgesi hesap menüsünü açar. Bu menüde:

- **Profil:** görünen ad, e-posta ve profil fotoğrafı. Fotoğraf tarayıcıda kare kırpılır ve 160 piksele küçültülür.
- **Güvenlik:** 2FA ve şifre değişikliği.
- **Bildirimler** ve **Alarm kuralları.**
- **Kaynaklar:** bağlantı planı (Active Directory, Sysmon, Wazuh, FortiGate…).
- **Yönetim** (yalnızca yöneticiler için): kullanıcılar ve cihaz grupları.

<p>
  <img src="docs/images/account-menu.png" width="49%" alt="Hesap menüsü">
  <img src="docs/images/home-light.png" width="49%" alt="Açık tema">
</p>

Mobil görünüm aynı özellikleri 390 piksellik bir düzende sunar:

<p>
  <img src="docs/images/mobile.png" width="260" alt="Mobil görünüm: genel bakış">
  <img src="docs/images/mobile-reports.png" width="260" alt="Mobil görünüm: raporlar">
</p>

## Güvenlik modeli

- Şifreler **scrypt** ile özetlenerek saklanır (N=2¹⁵, r=8, p=1, rastgele tuz).
- Oturum çerezi `HttpOnly` ve `SameSite=Strict`'tir. Veritabanında yalnızca çerezin SHA-256 özeti tutulur. Oturum 12 saat sonra kapanır, 2 saat işlem yapılmazsa da düşer.
- Art arda 5 hatalı girişte hesap 15 dakika kilitlenir. Giriş, kurulum, 2FA ve şifre uçlarında ayrıca sıkı istek sınırı vardır.
- TOTP, RFC 6238 uyumludur (SHA-1, 30 sn, 6 hane). Aynı kod ikinci kez kullanılamaz.
- Bağlantı HTTPS'tir (TLS 1.2+, ECDSA P-256). Çerezler `Secure`'dur. Kök sertifikanın özel anahtarı `data/tls/ca.key` dosyasındadır ve hiçbir yere gönderilmez. Bu dosyayı koru.
- Kurulum şifresinin düz hali saklanmaz, yalnız SHA-256 özeti tutulur.
- Sunucu Host ve Origin başlıklarını doğrular. CSRF koruması çift gönderimli belirteçle yapılır. Ayrıca katı İçerik Güvenliği Politikası (CSP), parametreli SQL ve istek boyutu sınırları uygulanır.
- Her hesap ve kural işlemi denetim kaydına yazılır.

### Güvenlik açığı bildirme

Bir güvenlik açığı bulduysan herkese açık bir issue açma; GitHub'da depo sayfasındaki **Security → Report a vulnerability** ile özel olarak bildir.

## Sorun bildirme

1. Sunucuda `uygulama` klasöründe `npm run service:status` ve `npm run service:logs` ile durumu ve son kayıtları gör.
2. `npm run service:support` masaüstüne bir destek paketi (`Izvelum-destek-<tarih>.zip`) çıkarır: durum, sürüm, sistem bilgisi, son kayıtlar ve görev bilgisi. Veritabanı, sertifika anahtarları ve şifreler **içinde yoktur**. Kayıtlarda cihaz adları ve IP adresleri olabilir; paylaşmadan önce aç ve bak.
3. GitHub'da bir issue aç: ne yaptın, ne bekliyordun, ne oldu, ne zaman, sürüm (İzvelum hakkında penceresinde ya da `service:status` çıktısında).

Ajan sorunlarında bilgisayardaki `C:\ProgramData\IzvelumAjan\ajan.log` dosyası da yardımcı olur.

## Doğrulama komutları

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\uygulama'
npm run typecheck
npm run build
npm test
```

Rust araç zinciri kuruluysa:

```powershell
Set-Location -LiteralPath 'C:\Projects\Izvelum\agent'
cargo test
```

## Depo yapısı

```text
uygulama/   React arayüzü, Fastify API, analiz motoru, SQLite ve testler
agent/      Windows ajanı (Rust, ETW)
collector/  Sürümlü telemetri doğrulama ve toplu işleme
docs/       Ekran görüntüleri
ornek/      Deterministik sentetik envanter ve ölçümler
marka/      Logo, yerel yazı tipleri ve lisansları
referans/   Masaüstü, mobil, açık/koyu tasarım referansları
Kur.cmd     Windows kurulumu + otomatik güncelleme (Guncelle.cmd, Kaldir.cmd)
```

`Izvelum.html`, özgün etkileşimli tasarım prototipidir. Çalışan uygulama `uygulama/` altındadır.

## Veri ve durum

Demo verisi sentetiktir. 24 cihaz, 4 olay ve 80, 45, 40 ve 25 puanları her çalıştırmada aynı üretilir. Gerçek kurum kaydı, paket yakalaması, şifre, sertifika veya veritabanı bu depoya eklenmemelidir. Üretilen SQLite dosyaları `.gitignore` ile dışarıda bırakılır.

## Lisans

Copyright (C) 2026 İzvelum geliştiricileri.

İzvelum [GNU Affero Genel Kamu Lisansı sürüm 3](LICENSE) (AGPL-3.0-or-later) ile dağıtılır. Kullanabilir, değiştirebilir ve dağıtabilirsin. Değiştirilmiş bir sürümü ağ üzerinden başkalarının kullanımına sunarsan, o sürümün kaynak kodunu da aynı lisansla kullanıcılarına vermen gerekir.

Yazılım **hiçbir garanti olmadan** sunulur; ayrıntı lisansın 15. ve 16. maddelerindedir. İzvelum bir uyarı ve inceleme aracıdır; güvenlik duvarının, uç nokta korumasının ya da yedeklemenin yerine geçmez.

Yazı tipleri (SIL Open Font License 1.1) ve simgeler (Lucide, ISC) kendi lisanslarıyla dağıtılır: [marka/LISANSLAR.txt](marka/LISANSLAR.txt).
