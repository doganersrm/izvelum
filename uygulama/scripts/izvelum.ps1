<#
.SYNOPSIS
  İzvelum'u Windows'a kurar, arka planda çalıştırır ve GitHub'dan kendiliğinden günceller.
.DESCRIPTION
  Depo kökündeki Kur.cmd, Guncelle.cmd ve Kaldir.cmd bu betiği çağırır; elle komut yazmak gerekmez.

  Yerleşim:
    C:\Program Files\Izvelum\surumler\<sürüm>   Uygulamanın her sürümü ayrı klasörde
    C:\Program Files\Izvelum\guncel             Çalışan sürüme bağlantı (junction)
    C:\ProgramData\Izvelum\veri                 Veritabanı, sertifikalar, kayıtlar (LOCAL SERVICE yazabilir)
    C:\ProgramData\Izvelum\guncelleme           GitHub anahtarı, durum, yedekler (yalnız yöneticiler ve SYSTEM)

  Görevler:
    Izvelum            Açılışta LOCAL SERVICE hesabıyla sunucuyu çalıştırır.
    IzvelumGuncelleme  10 dakikada bir GitHub'ı denetler (SYSTEM). Yeni sürüm indirilir, derlenir,
                       testleri geçerse devreye alınır; açılmazsa eski sürüme ve veritabanı yedeğine
                       geri dönülür.

  Güncelleme kanalı:
    kararlı  Yalnız yayınlanmış sürümler: GitHub'daki en yüksek v* etiketi (ör. v0.2.0). Yeni kurulumlar.
    deneme   main dalındaki her değişiklik. Geliştirme ve deneme sunucusu için.
  Windows ajanı da aynı kanalı izler: kararlı kanal yalnız ajan-v*, deneme kanalı ayrıca ajan-deneme-v* yayınlarını alır.
  Değiştirmek: izvelum.ps1 kanal-kararli  |  izvelum.ps1 kanal-deneme
  Kararlı kanal hiçbir zaman çalışan sürümden daha eski bir koda dönmez (veritabanı geriye uyumlu olmayabilir).
.EXAMPLE
  Kur.cmd                    (çift tıkla)
  izvelum.ps1 durum
  izvelum.ps1 guncelle -Zorla
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('kur', 'guncelle', 'kaldir', 'durum', 'baslat', 'durdur', 'yeniden', 'kayitlar', 'anahtar', 'guvenlik-duvari', 'otomatik-ac', 'otomatik-kapat', 'kanal-kararli', 'kanal-deneme', 'destek')]
  [string]$Islem = 'durum',
  # Pencereyi kapatmadan önce Enter bekler (çift tıklanan .cmd dosyaları için).
  [switch]$Bekle,
  # guncelle: daha önce başarısız olan sürümü de yeniden dener ve sonucu ekrana yazar.
  [switch]$Zorla,
  # kur: kayıtlı GitHub anahtarını yenisiyle değiştirir.
  [switch]$YeniAnahtar
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root      = Join-Path $env:ProgramFiles 'Izvelum'
$Versions  = Join-Path $Root 'surumler'
$Current   = Join-Path $Root 'guncel'
# Güncelleme görevi çalışan sürümdeki betiği kullanır. Ad başka hiçbir değişkenle çakışmamalı: PowerShell büyük-küçük harf ayırmaz
# ve çağıran işlevin yerel değişkenleri görünür (eskiden yerel $installed görevi bir klasöre yönlendiriyordu).
$UpdScript = Join-Path $Current 'uygulama\scripts\izvelum.ps1'
$Base      = Join-Path $env:ProgramData 'Izvelum'
$Data      = Join-Path $Base 'veri'
$Db        = Join-Path $Data 'izvelum.sqlite'
$LogFile   = Join-Path $Data 'logs\izvelum.log'
$PidFile   = Join-Path $Data 'izvelum.pid'
$TokenFile = Join-Path $Data 'kurulum-sifresi.txt'
$Upd       = Join-Path $Base 'guncelleme'
$KeyFile   = Join-Path $Upd 'github.anahtar'
$StateFile = Join-Path $Upd 'durum.json'
$ConfFile  = Join-Path $Upd 'ayarlar.json'
$Backups   = Join-Path $Upd 'yedek'
$UpdLog    = Join-Path $Upd 'guncelleme.log'
$LockFile  = Join-Path $Upd 'kilit'
$TaskName  = 'Izvelum'
$UpdTask   = 'IzvelumGuncelleme'
$Rule      = 'Izvelum (HTTPS ve sertifika sayfasi)'
$Source    = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # Depodan çalışırken depo kökü
$Quiet     = ($Islem -eq 'guncelle' -and -not $Zorla)                # Zamanlanmış görev: yalnız kayda yazar

# ---------------------------------------------------------------- yardımcılar
function Write-Log([string]$m) {
  if (-not (Test-Path $Upd)) { return }
  if ((Test-Path $UpdLog) -and (Get-Item $UpdLog).Length -gt 5MB) { Move-Item $UpdLog "$UpdLog.1" -Force }
  Add-Content -Path $UpdLog -Value "$((Get-Date).ToString('s')) $m" -Encoding UTF8
}
function Write-Step([string]$m) { Write-Log $m; if (-not $Quiet) { Write-Host "-> $m" -ForegroundColor Cyan } }
function Write-Ok([string]$m)   { Write-Log $m; if (-not $Quiet) { Write-Host "OK $m" -ForegroundColor Green } }
function Write-Warn([string]$m) { Write-Log "UYARI: $m"; if (-not $Quiet) { Write-Host "!! $m" -ForegroundColor Yellow } }

function Test-Admin {
  $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}
function Get-Node {
  $n = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $n -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")) { $n = "$env:ProgramFiles\nodejs\node.exe" }
  $n
}
function Get-Npm { Join-Path (Split-Path (Get-Node)) 'npm.cmd' }
function Read-Json([string]$path, $default) {
  if (Test-Path $path) { try { return Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json } catch { } }
  $default
}
function Save-Json([string]$path, $obj) { [IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false))) }
function Get-Conf {
  # Kanal ayarı olmayan eski kurulumlar main'i izliyordu: davranışları değişmesin diye deneme kanalında kalır.
  $existed = Test-Path $ConfFile
  $c = Read-Json $ConfFile ([pscustomobject]@{})
  if ($null -eq $c.kanal) { $c | Add-Member -NotePropertyName kanal -NotePropertyValue $(if ($existed) { 'deneme' } else { 'kararli' }) -Force }
  foreach ($kv in @{ depo = 'doganersrm/izvelum'; dal = 'main'; otomatik = $true; aralikDakika = 10; testler = $true }.GetEnumerator()) {
    if ($null -eq $c.($kv.Key)) { $c | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force }
  }
  $c
}
function Get-State {
  $s = Read-Json $StateFile ([pscustomobject]@{})
  foreach ($k in 'surum', 'surumAdi', 'sonKontrol', 'sonSonuc', 'sonGuncelleme', 'ajan') { if ($null -eq $s.$k) { $s | Add-Member -NotePropertyName $k -NotePropertyValue '' -Force } }
  if ($null -eq $s.basarisiz) { $s | Add-Member -NotePropertyName basarisiz -NotePropertyValue @() -Force }
  $s
}
function Get-Ports {
  $script = Join-Path $Current 'uygulama\scripts\network-info.ts'
  if (-not (Test-Path $script)) { return [pscustomobject]@{ httpsPort = 4310; httpPort = 4311 } }
  $env:IZVELUM_DB = $Db
  try { (& (Get-Node) $script) | ConvertFrom-Json } finally { Remove-Item Env:IZVELUM_DB -ErrorAction SilentlyContinue }
}
function Test-Ready([int]$port, [int]$tries = 40) {
  # Windows PowerShell 5.1 kendinden imzalı sertifikayı denetleyemediği için kontrol Node ile yapılır.
  $script = Join-Path $Current 'uygulama\scripts\health.ts'
  if (-not (Test-Path $script)) { return $false }
  for ($i = 0; $i -lt $tries; $i++) {
    & (Get-Node) $script $port 2>$null
    if ($LASTEXITCODE -eq 0) { return $true }
    Start-Sleep -Milliseconds 1500
  }
  $false
}
function Invoke-Quiet([string]$dir, [string]$cmd) {
  # Komut çıktısı güncelleme kaydına yazılır; PowerShell 5.1'in stderr satırlarını hata sayması önlenir.
  $line = "cd /d `"$dir`" && $cmd >> `"$UpdLog`" 2>&1"
  Write-Log "komut: $cmd"
  & cmd.exe /d /c $line
  $LASTEXITCODE
}
function Remove-Tree([string]$path) {
  # Junction'ın içine girmeden siler; node_modules'taki uzun yollarda Remove-Item'dan daha güvenilir.
  if (Test-Path $path) { & cmd.exe /d /c "rmdir /s /q `"$path`"" | Out-Null }
}
function Set-Current([string]$dir) {
  if (Test-Path $Current) { & cmd.exe /d /c "rmdir `"$Current`"" | Out-Null }
  New-Item -ItemType Junction -Path $Current -Target $dir | Out-Null
}
function Get-CurrentTarget {
  $i = Get-Item $Current -ErrorAction SilentlyContinue
  if ($i -and $i.Target) { return [string]@($i.Target)[0] }
  $null
}

# ---------------------------------------------------------------- GitHub
function Get-Key {
  if (-not (Test-Path $KeyFile)) { return $null }
  Add-Type -AssemblyName System.Security
  $b = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($KeyFile), $null, 'LocalMachine')
  [Text.Encoding]::UTF8.GetString($b)
}
function Save-Key([string]$key) {
  # Windows DPAPI (makine kapsamı) ile şifrelenir; klasöre yalnız yöneticiler ve SYSTEM erişebilir.
  Add-Type -AssemblyName System.Security
  $b = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($key), $null, 'LocalMachine')
  [IO.File]::WriteAllBytes($KeyFile, $b)
}
function Invoke-GitHub([string]$url, [string]$key, [string]$accept, [string]$outFile) {
  # Yönlendirmeler elle izlenir: anahtar yalnız api.github.com'a gönderilir, indirme adresine gönderilmez.
  for ($hop = 0; $hop -lt 4; $hop++) {
    $req = [Net.HttpWebRequest]::Create($url)
    $req.UserAgent = 'izvelum-guncelleme'; $req.AllowAutoRedirect = $false; $req.Timeout = 60000; $req.ReadWriteTimeout = 300000
    if ($accept) { $req.Accept = $accept }
    if ($key -and ([Uri]$url).Host -eq 'api.github.com') {
      $req.Headers['Authorization'] = "Bearer $key"
      $req.Headers['X-GitHub-Api-Version'] = '2022-11-28'
    }
    try { $res = $req.GetResponse() }
    catch [Net.WebException] {
      $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
      switch ($code) {
        401 { throw 'GitHub anahtarı geçersiz ya da süresi dolmuş. Yeni anahtar girmek için Kur.cmd dosyasını tekrar çalıştır.' }
        403 { throw 'GitHub isteği reddetti (403): istek sınırı aşıldı (anahtarsız saatte 60 istek) ya da anahtarın yetkisi yetersiz.' }
        404 { throw 'Depo bulunamadı (404): depo gizliyse anahtar gerekir ya da anahtar bu depoya erişemiyor. Anahtarı oluştururken depoyu seçip "Contents: Read-only" iznini ver.' }
        0   { throw "GitHub'a bağlanılamadı: $($_.Exception.Message)" }
        default { throw "GitHub yanıtı: HTTP $code" }
      }
    }
    $code = [int]$res.StatusCode
    if ($code -ge 300 -and $code -lt 400) { $url = $res.Headers['Location']; $res.Close(); continue }
    $stream = $res.GetResponseStream()
    try {
      if ($outFile) { $fs = [IO.File]::Create($outFile); try { $stream.CopyTo($fs) } finally { $fs.Close() }; return $outFile }
      $rd = New-Object IO.StreamReader($stream); return $rd.ReadToEnd().Trim()
    } finally { $stream.Close(); $res.Close() }
  }
  throw 'GitHub çok fazla yönlendirme yaptı.'
}
function Get-RemoteSha($conf, [string]$key) {
  $sha = Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/commits/$($conf.dal)" $key 'application/vnd.github.sha' $null
  if ($sha -notmatch '^[0-9a-f]{40}$') { throw "GitHub beklenmeyen yanıt verdi: $sha" }
  $sha
}
function Test-PublicRepo($conf) {
  # Depo herkese açıksa güncelleme ve ajan indirme anahtarsız çalışır.
  try { Get-RemoteSha $conf $null | Out-Null; $true } catch { $false }
}
function Get-StableTarget($conf, [string]$key) {
  # En yüksek v<sayı>.<sayı>.<sayı> etiketi; açıklamalı etiket ise işaret ettiği commit'e inilir.
  $refs = Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/git/matching-refs/tags/v" $key 'application/vnd.github+json' $null | ConvertFrom-Json
  $best = $null; $bestV = $null
  foreach ($r in @($refs)) {
    $name = $r.ref -replace '^refs/tags/', ''
    if ($name -notmatch '^v(\d+)\.(\d+)\.(\d+)$') { continue }
    $v = [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"
    if (-not $bestV -or $v -gt $bestV) { $bestV = $v; $best = $r; $best | Add-Member -NotePropertyName ad -NotePropertyValue $name -Force }
  }
  if (-not $best) { throw "GitHub'da henüz kararlı sürüm yok (v1.2.3 biçiminde etiket). Geliştirme sürümlerini almak için: izvelum.ps1 kanal-deneme" }
  $sha = $best.object.sha
  if ($best.object.type -eq 'tag') { $sha = (Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/git/tags/$sha" $key 'application/vnd.github+json' $null | ConvertFrom-Json).object.sha }
  if ($sha -notmatch '^[0-9a-f]{40}$') { throw "Etiket çözülemedi: $($best.ad)" }
  [pscustomobject]@{ sha = $sha; ad = $best.ad }
}
function Get-Target($conf, [string]$key) {
  if ($conf.kanal -eq 'deneme') { $sha = Get-RemoteSha $conf $key; return [pscustomobject]@{ sha = $sha; ad = "$($conf.dal)@$($sha.Substring(0, 7))" } }
  Get-StableTarget $conf $key
}
function Test-Newer($conf, [string]$key, [string]$target, [string]$running) {
  # Çalışan sürüm hedeften ilerideyse (kanal denemeden kararlıya geçti) geri dönülmez.
  if (-not $running -or $running -notmatch '^[0-9a-f]{40}$') { return $false }
  try { $c = Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/compare/$target...$running" $key 'application/vnd.github+json' $null | ConvertFrom-Json; return $c.status -eq 'ahead' }
  catch { return $false }
}

# ---------------------------------------------------------------- hizmet
function Stop-Izvelum {
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($t -and $t.State -eq 'Running') { Stop-ScheduledTask -TaskName $TaskName }
  # Görev Zamanlayıcı yalnız ana süreci durdurur; sunucu sürecini pid dosyasından bulup kapat.
  foreach ($pf in @($PidFile) + $script:ExtraPidFiles) {
    if (-not (Test-Path $pf)) { continue }
    try { $ids = Get-Content $pf -Raw | ConvertFrom-Json } catch { $ids = $null }
    foreach ($id in @($ids.supervisor, $ids.server)) {
      if ($id) { Get-Process -Id $id -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'node' } | Stop-Process -Force }
    }
    Remove-Item $pf -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Milliseconds 500
}
$script:ExtraPidFiles = @()
function Start-Izvelum([int]$tries = 40) {
  Start-ScheduledTask -TaskName $TaskName
  Test-Ready ([int](Get-Ports).httpsPort) $tries
}
function Set-Firewall {
  $ports = Get-Ports
  $list = @([int]$ports.httpsPort)
  if ([int]$ports.httpPort -gt 0) { $list += [int]$ports.httpPort }
  Get-NetFirewallRule -DisplayName $Rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $Rule -Direction Inbound -Action Allow -Protocol TCP -LocalPort $list -Program (Get-Node) -Profile Domain, Private | Out-Null
  Write-Ok "Güvenlik duvarı: TCP $($list -join ', ') için Etki alanı ve Özel ağlardan bağlantıya izin verildi."
}
function Show-Banner {
  if (Test-Path $LogFile) {
    $lines = @(Get-Content $LogFile -Tail 400 -Encoding UTF8)
    $start = ($lines | Select-String -SimpleMatch 'İzvelum hazır:' | Select-Object -Last 1).LineNumber
    if ($start) { $lines[($start - 1)..([Math]::Min($start + 12, $lines.Count - 1))] | Where-Object { $_ -notmatch '^\{"level"' } | ForEach-Object { Write-Host ('   ' + ($_ -replace '^\S+Z ', '')) } }
  }
  if (Test-Path $TokenFile) {
    Write-Host ''
    Write-Host '   İLK KURULUM ŞİFRESİ (tek kullanımlık, tarayıcıda ilk açılışta istenir):' -ForegroundColor Yellow
    Write-Host "   $((Get-Content $TokenFile -Encoding UTF8)[2])" -ForegroundColor Yellow
  }
}
function Get-UpdArgs { "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script:UpdScript`" guncelle" }
# Eski kurulumlarda görev yanlış yolu (sürüm klasörünü) çağırıyordu: elle güncelleme ya da kurulum bunu kendiliğinden onarır.
function Repair-UpdateTask {
  try {
    $t = Get-ScheduledTask -TaskName $UpdTask -ErrorAction SilentlyContinue
    if (-not $t -or $t.Actions.Count -ne 1 -or $t.Actions[0].Arguments -eq (Get-UpdArgs)) { return }
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    Set-ScheduledTask -TaskName $UpdTask -Action (New-ScheduledTaskAction -Execute $ps -Argument (Get-UpdArgs) -WorkingDirectory $Root) | Out-Null
    Write-Ok 'Otomatik güncelleme görevi onarıldı: artık doğru betiği çalıştırıyor.'
  } catch { Write-Warn "Güncelleme görevi onarılamadı: $($_.Exception.Message). Kur.cmd dosyasını yeniden çalıştır." }
}
function Register-Tasks($conf) {
  $node = Get-Node
  foreach ($n in $TaskName, $UpdTask) { if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $n -Confirm:$false } }

  $app = Join-Path $Current 'uygulama'
  $arg = '"' + (Join-Path $app 'backend\src\service.ts') + '" --db "' + $Db + '" --log-file "' + $LogFile + '"'
  $a = New-ScheduledTaskAction -Execute $node -Argument $arg -WorkingDirectory $app
  $p = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount
  $s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $a -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $p -Settings $s `
    -Description 'İzvelum ağ davranış analizi. Windows açılınca arka planda çalışır.' | Out-Null
  Write-Ok "'$TaskName' görevi eklendi (açılışta, LOCAL SERVICE hesabıyla)."

  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $a2 = New-ScheduledTaskAction -Execute $ps -Argument (Get-UpdArgs) -WorkingDirectory $Root
  $t1 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes ([int]$conf.aralikDakika))
  $t2 = New-ScheduledTaskTrigger -AtStartup; $t2.Delay = 'PT3M'
  $p2 = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $s2 = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $UpdTask -Action $a2 -Trigger @($t1, $t2) -Principal $p2 -Settings $s2 `
    -Description "İzvelum'u GitHub'daki $($conf.depo) deposundan günceller ($(if ($conf.kanal -eq 'deneme') { "deneme: $($conf.dal)" } else { 'kararlı: v* sürümleri' }))." | Out-Null
  if (-not $conf.otomatik) { Disable-ScheduledTask -TaskName $UpdTask | Out-Null }
  Write-Ok "'$UpdTask' görevi eklendi ($($conf.aralikDakika) dakikada bir, SYSTEM hesabıyla$(if (-not $conf.otomatik) { ', şu an kapalı' }))."
}

# ---------------------------------------------------------------- sürüm hazırlama
function Build-Version([string]$dir, [bool]$runTests) {
  $env:npm_config_cache = Join-Path $Upd 'npm-onbellek'
  $env:npm_config_update_notifier = 'false'
  $app = Join-Path $dir 'uygulama'
  $npm = Get-Npm
  Write-Step 'Bağımlılıklar kuruluyor (npm ci)'
  if (Invoke-Quiet $app "`"$npm`" ci --no-audit --no-fund") { throw "npm ci başarısız. Ayrıntı: $UpdLog" }
  Write-Step 'Arayüz derleniyor'
  if (Invoke-Quiet $app "`"$npm`" run build") { throw "Derleme başarısız. Ayrıntı: $UpdLog" }
  if ($runTests) {
    Write-Step 'Testler çalışıyor'
    if (Invoke-Quiet $app "`"$npm`" test") { throw "Testler geçmedi. Ayrıntı: $UpdLog" }
  }
  Set-Content -Path (Join-Path $dir '.hazir') -Value (Get-Date).ToString('s') -Encoding ASCII
}
function Backup-Db([string]$label) {
  if (-not (Test-Path $Db)) { return $null }
  $dir = Join-Path $Backups ("{0}-{1}" -f (Get-Date).ToString('yyyyMMdd-HHmmss'), $label)
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($f in '', '-wal', '-shm') { if (Test-Path "$Db$f") { Copy-Item "$Db$f" $dir -Force } }
  # Son 5 yedek kalır.
  Get-ChildItem $Backups -Directory | Sort-Object Name -Descending | Select-Object -Skip 5 | ForEach-Object { Remove-Tree $_.FullName }
  $dir
}
function Restore-Db([string]$dir) {
  if (-not $dir) { return }
  foreach ($f in '', '-wal', '-shm') { Remove-Item "$Db$f" -Force -ErrorAction SilentlyContinue }
  Get-ChildItem $dir -File | ForEach-Object { Copy-Item $_.FullName $Data -Force }
}
function Remove-OldVersions {
  # Çalışan sürüm ve en yeni iki eski sürüm (geri dönüş için) kalır.
  $keep = Get-CurrentTarget
  Get-ChildItem $Versions -Directory | Where-Object { $_.FullName -ne $keep } | Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 2 | ForEach-Object { Remove-Tree $_.FullName }
}

# ---------------------------------------------------------------- güncelleme
# Başarısız sürüm: hazırlık (indirme, npm, derleme, test) geçici bir nedenle takılmış olabilir; 6 saat arayla en çok 3 kez denenir.
# Açılmayıp geri dönülen sürüm kendiliğinden yeniden denenmez: her deneme hizmeti durdurur.
function Add-Failure($state, [string]$sha, [bool]$retry) {
  $n = if ($state.deneme -and $state.deneme.sha -eq $sha) { [int]$state.deneme.sayi + 1 } else { 1 }
  $state.basarisiz = @(@($state.basarisiz) + $sha | Select-Object -Unique | Select-Object -Last 20)
  $d = [pscustomobject]@{ sha = $sha; sayi = $n; son = (Get-Date).ToString('s'); tekrar = $retry }
  $state | Add-Member -NotePropertyName deneme -NotePropertyValue $d -Force
}
function Test-Retry($state, [string]$sha) {
  $d = $state.deneme
  if (-not $d -or $d.sha -ne $sha -or -not $d.tekrar -or [int]$d.sayi -ge 3) { return $false }
  ((Get-Date) - [datetime]$d.son).TotalHours -ge 6
}
# Ajan dosyası: GitHub Releases'ten indirilir, bilgisayarlar onu İzvelum'dan alır.
#   kararlı kanal: ajan-v1.2.3 (v* etiketiyle birlikte yayınlanır)
#   deneme kanalı: ayrıca ajan-deneme-v1.2.3 (main dalındaki her ajan değişikliği)
function Select-AgentRelease($list, [string]$kanal) {
  $best = $null; $bestV = $null
  foreach ($r in @($list)) {
    if ($r.draft -or $r.tag_name -notmatch '^ajan-(deneme-)?v(\d+\.\d+\.\d+)$') { continue }
    $test = [bool]$Matches[1]; $v = [version]$Matches[2]
    if ($kanal -ne 'deneme' -and ($test -or $r.prerelease)) { continue }
    # Aynı sürümün iki yayını varsa deneme kanalı main'deki derlemeyi alır.
    if (-not $bestV -or $v -gt $bestV -or ($v -eq $bestV -and $test)) { $best = $r; $bestV = $v }
  }
  $best
}
function Update-AgentBinary($conf, [string]$key, $state) {
  try {
    $list = Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/releases?per_page=100" $key 'application/vnd.github+json' $null | ConvertFrom-Json
    $rel = Select-AgentRelease $list $conf.kanal
    if (-not $rel) { $state.ajan = 'GitHub Releases içinde bu kanala uygun ajan sürümü yok.'; return }
    $exeAsset = @($rel.assets | Where-Object { $_.name -eq 'izvelum-ajan.exe' })[0]
    $shaAsset = @($rel.assets | Where-Object { $_.name -eq 'izvelum-ajan.exe.sha256' })[0]
    if (-not $exeAsset -or -not $shaAsset) { $state.ajan = "$($rel.tag_name) içinde izvelum-ajan.exe ya da .sha256 yok."; return }
    $dir = Join-Path $Data 'ajan'; $target = Join-Path $dir 'izvelum-ajan.exe'
    $want = (Invoke-GitHub $shaAsset.url $key 'application/octet-stream' $null).Split(' ')[0].Trim().ToUpper()
    if ($want -notmatch '^[0-9A-F]{64}$') { throw 'SHA-256 dosyası okunamadı.' }
    if ((Test-Path $target) -and (Get-FileHash $target -Algorithm SHA256).Hash -eq $want) { $state.ajan = "$($rel.tag_name) güncel."; return }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $tmp = "$target.yeni"
    Invoke-GitHub $exeAsset.url $key 'application/octet-stream' $tmp | Out-Null
    if ((Get-FileHash $tmp -Algorithm SHA256).Hash -ne $want) { Remove-Item $tmp -Force; throw 'İndirilen ajan dosyasının SHA-256 değeri tutmadı.' }
    Move-Item $tmp $target -Force
    $state.ajan = "$($rel.tag_name) indirildi."
    Write-Ok "Ajan dosyası güncellendi: $($rel.tag_name). Bilgisayarlar bir saat içinde kendiliğinden geçer."
  } catch { $state.ajan = "Ajan dosyası alınamadı: $($_.Exception.Message)"; Write-Warn $state.ajan }
}

function Invoke-Update {
  $conf = Get-Conf; $state = Get-State
  if (-not (Test-Path $Current)) { throw 'İzvelum kurulu değil. Önce Kur.cmd çalıştır.' }
  Repair-UpdateTask
  $key = Get-Key   # Herkese açık depoda boş kalır.

  $state.sonKontrol = (Get-Date).ToString('s')
  try { $target = Get-Target $conf $key; $sha = $target.sha }
  catch { $state.sonSonuc = "Denetlenemedi: $($_.Exception.Message)"; Save-Json $StateFile $state; throw }
  Update-AgentBinary $conf $key $state

  if ($sha -eq $state.surum) {
    if (-not $state.surumAdi) { $state.surumAdi = $target.ad }
    if (-not $Quiet) { Write-Ok "Güncel. Çalışan sürüm: $($target.ad) ($($conf.kanal) kanalı)" }
    $state.sonSonuc = 'Güncel'; Save-Json $StateFile $state; return
  }
  if ($conf.kanal -ne 'deneme' -and (Test-Newer $conf $key $sha $state.surum)) {
    $state.sonSonuc = "Çalışan sürüm $($target.ad) sürümünden yeni; geri dönülmez, bir sonraki kararlı sürüm bekleniyor."
    if (-not $Quiet) { Write-Ok $state.sonSonuc }
    Save-Json $StateFile $state; return
  }
  if (($state.basarisiz -contains $sha) -and -not $Zorla -and -not (Test-Retry $state $sha)) {
    $wait = $state.deneme -and $state.deneme.sha -eq $sha -and $state.deneme.tekrar -and [int]$state.deneme.sayi -lt 3
    $state.sonSonuc = "$($target.ad) daha önce başarısız oldu; $(if ($wait) { '6 saat arayla yeniden denenecek' } else { 'yeni bir sürüm bekleniyor' }). Ayrıntı: $UpdLog"; Save-Json $StateFile $state; return
  }

  $id = $sha.Substring(0, 12)
  $dir = Join-Path $Versions $id
  Write-Step "Yeni sürüm bulundu: $($target.ad) [$id] ($($conf.kanal) kanalı; çalışan: $(if ($state.surumAdi) { $state.surumAdi } elseif ($state.surum) { $state.surum.Substring(0, [Math]::Min(12, $state.surum.Length)) } else { '-' }))"
  try {
    if (-not (Test-Path (Join-Path $dir '.hazir'))) {
      Remove-Tree $dir
      $tmp = Join-Path $Versions ".indir-$id"; Remove-Tree $tmp
      New-Item -ItemType Directory -Force -Path $tmp | Out-Null
      $zip = Join-Path $Upd "$id.zip"
      Write-Step 'İndiriliyor'
      Invoke-GitHub "https://api.github.com/repos/$($conf.depo)/zipball/$sha" $key $null $zip | Out-Null
      Write-Step 'Açılıyor'
      & (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $tmp
      if ($LASTEXITCODE) { throw 'Arşiv açılamadı.' }
      Remove-Item $zip -Force
      $inner = @(Get-ChildItem $tmp -Directory)
      if ($inner.Count -ne 1 -or -not (Test-Path (Join-Path $inner[0].FullName 'uygulama\package.json'))) { throw 'Arşivde uygulama klasörü bulunamadı.' }
      Move-Item $inner[0].FullName $dir
      Remove-Tree $tmp
      Build-Version $dir ([bool]$conf.testler)
    }
    Save-Json (Join-Path $dir 'surum.json') ([pscustomobject]@{ ad = $target.ad; sha = $sha; kanal = $conf.kanal; tarih = (Get-Date).ToString('s') })
  } catch {
    $msg = $_.Exception.Message
    Remove-Tree $dir
    Add-Failure $state $sha $true
    $state.sonSonuc = "$id hazırlanamadı, çalışan sürüm korundu: $msg"; Save-Json $StateFile $state
    throw "Yeni sürüm hazırlanamadı, çalışan sürüm değişmedi. $msg"
  }

  # Geçiş: durdur, veritabanını yedekle, bağlantıyı yeni sürüme çevir, başlat.
  $old = Get-CurrentTarget
  Write-Step 'Hizmet durduruluyor ve veritabanı yedekleniyor'
  Stop-Izvelum
  $backup = Backup-Db (Split-Path $old -Leaf)
  Set-Current $dir
  (Get-Item $dir).LastWriteTime = Get-Date
  Write-Step 'Yeni sürüm başlatılıyor'
  if (Start-Izvelum 60) {
    $state.surum = $sha; $state.surumAdi = $target.ad; $state.sonGuncelleme = (Get-Date).ToString('s')
    $state.sonSonuc = "$($target.ad) sürümüne geçildi."; Save-Json $StateFile $state
    Remove-OldVersions
    Write-Ok "İzvelum güncellendi: $($target.ad)"
    return
  }

  # Yeni sürüm açılmadı: eski sürüme ve yedeğe dön.
  Write-Warn "Yeni sürüm ($id) yanıt vermedi; eski sürüme dönülüyor."
  Stop-Izvelum
  Restore-Db $backup
  Set-Current $old
  $back = Start-Izvelum 60
  Add-Failure $state $sha $false
  $state.sonSonuc = "$id açılmadı, eski sürüme dönüldü$(if (-not $back) { ' (eski sürüm de yanıt vermiyor!)' })."; Save-Json $StateFile $state
  throw $state.sonSonuc
}

# ---------------------------------------------------------------- kurulum
function Install-Node {
  $node = Get-Node
  if ($node) {
    $major = [int]((& $node --version) -replace '^v(\d+).*', '$1')
    if ($major -ge 24) { Write-Ok "Node.js $(& $node --version) bulundu."; return }
    Write-Warn "Node.js $(& $node --version) eski; 24 veya üstü kurulacak."
  }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw 'Node.js 24 veya üstü gerekli ve winget bulunamadı. https://nodejs.org adresinden LTS sürümünü kurup Kur.cmd''yi tekrar çalıştır.'
  }
  Write-Step 'Node.js kuruluyor (winget)'
  & winget install --id OpenJS.NodeJS.LTS -e --scope machine --silent --accept-package-agreements --accept-source-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (Get-Node)) { throw 'Node.js kurulamadı. https://nodejs.org adresinden elle kurup tekrar dene.' }
  Write-Ok "Node.js $(& (Get-Node) --version) kuruldu."
}
function Set-DataAcl {
  New-Item -ItemType Directory -Force -Path $Data, $Upd, $Backups, (Split-Path $LogFile) | Out-Null
  # Ana klasör: yalnız yöneticiler ve SYSTEM. veri klasörüne ayrıca LOCAL SERVICE yazabilir.
  & icacls $Base /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' /Q | Out-Null
  & icacls $Data /grant '*S-1-5-19:(OI)(CI)M' /T /Q | Out-Null
}
function Read-NewKey($conf) {
  Write-Host ''
  Write-Host "Depoya ($($conf.depo)) anahtarsız ulaşılamadı. Depo gizliyse otomatik güncelleme için GitHub okuma anahtarı gerekir." -ForegroundColor White
  Write-Host '  GitHub > Settings > Developer settings > Fine-grained tokens > Generate new token'
  Write-Host "  Repository access: Only select repositories > $($conf.depo)"
  Write-Host '  Permissions > Contents: Read-only   (başka izin verme)'
  Write-Host 'Anahtar ekranda görünmez. Boş bırakırsan otomatik güncelleme kapalı kurulur.'
  for ($i = 0; $i -lt 3; $i++) {
    $sec = Read-Host 'GitHub anahtarı' -AsSecureString
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    if (-not $key) { return $null }
    try { $sha = Get-RemoteSha $conf $key.Trim(); Write-Ok "Anahtar çalışıyor. GitHub'daki son sürüm: $($sha.Substring(0, 12))"; return $key.Trim() }
    catch { Write-Warn $_.Exception.Message }
  }
  Write-Warn 'Anahtar doğrulanamadı; otomatik güncelleme kapalı kuruluyor. Sonra Kur.cmd ile tekrar deneyebilirsin.'
  $null
}
function Copy-OldData {
  # Önceki kurulum (depo klasöründen çalışan hizmet) varsa verisini taşı: yönetici hesabı ve sertifika aynı kalır.
  $old = @()
  if (Test-Path (Join-Path $Source 'uygulama\data')) { $old += (Join-Path $Source 'uygulama\data') }
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($t) {
    $wd = $t.Actions[0].WorkingDirectory
    if ($wd -and (Test-Path (Join-Path $wd 'data')) -and ($wd -notlike "$Root*")) { $old += (Join-Path $wd 'data') }
  }
  $old = @($old | ForEach-Object { (Resolve-Path $_).Path } | Select-Object -Unique)
  $script:ExtraPidFiles = @($old | ForEach-Object { Join-Path $_ 'izvelum.pid' })
  if (Test-Path $Db) { return }
  foreach ($o in $old) {
    $src = Join-Path $o 'izvelum.sqlite'
    if (-not (Test-Path $src)) { continue }
    Stop-Izvelum
    foreach ($f in '', '-wal', '-shm') { if (Test-Path "$src$f") { Copy-Item "$src$f" $Data -Force } }
    if (Test-Path (Join-Path $o 'tls')) { Copy-Item (Join-Path $o 'tls') $Data -Recurse -Force }
    Write-Ok "Önceki kurulumun verisi taşındı ($o). Hesaplar ve sertifika aynı kaldı; eski klasör silinmedi."
    return
  }
}
function Get-LocalId {
  $sha = $null
  if ((Test-Path (Join-Path $Source '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
    try {
      $sha = (& git -C $Source rev-parse HEAD 2>$null)
      $dirty = (& git -C $Source status --porcelain 2>$null)
      if ($LASTEXITCODE -or $dirty -or $sha -notmatch '^[0-9a-f]{40}$') { $sha = $null }
    } catch { $sha = $null }
  }
  $sha
}
function Install-Izvelum {
  if (-not (Test-Path (Join-Path $Source 'uygulama\package.json'))) { throw 'Kur.cmd, İzvelum klasörünün içinden çalıştırılmalı.' }
  Write-Host ''; Write-Host '== İzvelum kurulumu ==' -ForegroundColor White
  Install-Node
  Set-DataAcl
  $conf = Get-Conf; Save-Json $ConfFile $conf
  $state = Get-State

  $key = Get-Key
  if ($key -and -not $YeniAnahtar) {
    try { Get-RemoteSha $conf $key | Out-Null; Write-Ok 'Kayıtlı GitHub anahtarı çalışıyor.' }
    catch { Write-Warn "Kayıtlı anahtar çalışmıyor: $($_.Exception.Message)"; $key = $null }
  }
  $public = $false
  if (-not $key) {
    if (Test-PublicRepo $conf) { $public = $true; Write-Ok "Depo herkese açık ($($conf.depo)); GitHub anahtarı gerekmez." }
    else { $key = Read-NewKey $conf; if ($key) { Save-Key $key } }
  }
  $conf.otomatik = [bool]$key -or $public; Save-Json $ConfFile $conf

  Copy-OldData
  Write-Step 'Çalışan İzvelum durduruluyor'
  Stop-Izvelum

  $keepDir = Get-CurrentTarget
  if ($conf.otomatik -and $keepDir -and (Test-Path (Join-Path $keepDir '.hazir'))) {
    # Zaten kurulu ve GitHub'dan güncelleniyor: kurulu sürüm korunur, yalnız görevler ve izinler yenilenir.
    Write-Ok "Kurulu sürüm korunuyor: $(Split-Path $keepDir -Leaf). Yeni sürümler GitHub'dan gelir."
    $dir = $keepDir; $sha = $state.surum
  } else {
  # Bu klasördeki kod ilk sürüm olarak kopyalanır; GitHub'da daha yenisi varsa güncelleme görevi alır.
  $sha = Get-LocalId
  $id = if ($sha) { $sha.Substring(0, 12) } else { 'yerel-' + (Get-Date).ToString('yyyyMMdd-HHmmss') }
  $dir = Join-Path $Versions $id
  New-Item -ItemType Directory -Force -Path $Versions | Out-Null
  if (-not (Test-Path (Join-Path $dir '.hazir'))) {
    Remove-Tree $dir
    Write-Step "Dosyalar kopyalanıyor: $dir"
    & robocopy $Source $dir /E /NFL /NDL /NJH /NJS /NP /XD .git node_modules data dist target referans gorsel-dogrulama coverage test-results .vite | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Dosyalar kopyalanamadı (robocopy $LASTEXITCODE)." }
    Remove-Item (Join-Path $dir '.hazir') -Force -ErrorAction SilentlyContinue
    Build-Version $dir $false
  } else { Write-Ok "$id sürümü zaten hazır." }
  }
  Set-Current $dir
  $state.surum = if ($sha) { $sha } else { Split-Path $dir -Leaf }; Save-Json $StateFile $state

  Register-Tasks $conf
  Set-Firewall
  Write-Step 'İzvelum başlatılıyor'
  if (Start-Izvelum) {
    Write-Ok 'İzvelum arka planda çalışıyor. Bilgisayar yeniden başlasa da kendiliğinden açılır.'
    Show-Banner
  } else {
    Write-Warn "İzvelum yanıt vermedi. Son kayıtlar ($LogFile):"
    if (Test-Path $LogFile) { Get-Content $LogFile -Tail 20 -Encoding UTF8 | ForEach-Object { Write-Host "   $_" } }
  }
  if ($conf.otomatik) {
    Close-Lock
    Start-ScheduledTask -TaskName $UpdTask
    Write-Ok "Otomatik güncelleme açık ($(if ($conf.kanal -eq 'deneme') { "deneme kanalı: $($conf.dal) dalı" } else { 'kararlı kanal: yalnız yayınlanmış sürümler' })), $($conf.aralikDakika) dakikada bir denetlenir. İlk denetim şimdi başladı."
  } else { Write-Warn "Otomatik güncelleme kapalı: GitHub'a ulaşılamadı ya da gizli depo için anahtar girilmedi." }
}
function Set-Channel([string]$kanal) {
  $conf = Get-Conf; $conf.kanal = $kanal; New-Item -ItemType Directory -Force -Path $Upd | Out-Null; Save-Json $ConfFile $conf
  if ($kanal -eq 'deneme') { Write-Ok "Kanal: deneme. GitHub'daki $($conf.dal) dalındaki her değişiklik kurulur." }
  else { Write-Ok 'Kanal: kararlı. Yalnız yayınlanmış v* sürümleri kurulur; çalışan sürümden eskiye dönülmez.' }
  if (Get-ScheduledTask -TaskName $UpdTask -ErrorAction SilentlyContinue) { Close-Lock; Start-ScheduledTask -TaskName $UpdTask; Write-Ok 'Denetim şimdi başladı.' }
}
function New-SupportBundle {
  # Destek paketi: sorun bildirirken eklenecek tanı dosyaları. Veritabanı, sertifika anahtarları, GitHub anahtarı
  # ve kurulum şifresi KONMAZ. Kayıtlarda cihaz adı ve IP adresi bulunabilir: göndermeden önce içine bakın.
  $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
  $tmp = Join-Path $env:TEMP "izvelum-destek-$stamp"; New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $out = Join-Path ([Environment]::GetFolderPath('Desktop')) "Izvelum-destek-$stamp.zip"
  & { Show-Status } *>&1 | Out-String | Set-Content (Join-Path $tmp 'durum.txt') -Encoding UTF8
  $sys = [ordered]@{
    windows = (Get-CimInstance Win32_OperatingSystem | ForEach-Object { "$($_.Caption) $($_.Version)" })
    powershell = $PSVersionTable.PSVersion.ToString()
    node = $(try { & (Get-Node) --version } catch { 'bulunamadı' })
    bellekGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
    diskBosGB = [math]::Round((Get-PSDrive ($env:ProgramData.Substring(0, 1))).Free / 1GB, 1)
    zaman = (Get-Date).ToString('o')
  }
  Save-Json (Join-Path $tmp 'sistem.json') ([pscustomobject]$sys)
  if (Test-Path $StateFile) { Copy-Item $StateFile (Join-Path $tmp 'guncelleme-durum.json') }
  if (Test-Path $ConfFile) { Copy-Item $ConfFile (Join-Path $tmp 'guncelleme-ayarlar.json') }
  $cur = Get-CurrentTarget; if ($cur -and (Test-Path (Join-Path $cur 'surum.json'))) { Copy-Item (Join-Path $cur 'surum.json') $tmp }
  if (Test-Path $LogFile) { Get-Content $LogFile -Tail 2000 -Encoding UTF8 | Set-Content (Join-Path $tmp 'izvelum.log') -Encoding UTF8 }
  if (Test-Path $UpdLog) { Get-Content $UpdLog -Tail 1000 -Encoding UTF8 | Set-Content (Join-Path $tmp 'guncelleme.log') -Encoding UTF8 }
  foreach ($n in $TaskName, $UpdTask) {
    $t = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
    if ($t) { ($t | Get-ScheduledTaskInfo | Select-Object TaskName, LastRunTime, LastTaskResult, NextRunTime | Format-List | Out-String) + "Durum: $($t.State)" | Add-Content (Join-Path $tmp 'gorevler.txt') -Encoding UTF8 }
  }
  Compress-Archive -Path (Join-Path $tmp '*') -DestinationPath $out -Force
  Remove-Tree $tmp
  Write-Ok "Destek paketi hazır: $out"
  Write-Host '   İçinde veritabanı, sertifika anahtarı, GitHub anahtarı ve şifre yoktur. Kayıtlarda cihaz adı ve IP olabilir; göndermeden önce bakın.'
}
function Assert-Installed { if (-not (Get-ScheduledTask -TaskName $UpdTask -ErrorAction SilentlyContinue)) { throw 'İzvelum kurulu değil. Önce Kur.cmd çalıştır.' } }
function Close-Lock { if ($script:lock) { $script:lock.Close(); $script:lock = $null } }
function Uninstall-Izvelum {
  Stop-Izvelum
  foreach ($n in $TaskName, $UpdTask) { if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $n -Confirm:$false } }
  Get-NetFirewallRule -DisplayName $Rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  if (Test-Path $Current) { & cmd.exe /d /c "rmdir `"$Current`"" | Out-Null }
  Remove-Tree $Root
  Remove-Item $KeyFile -Force -ErrorAction SilentlyContinue
  Write-Ok 'Görevler, güvenlik duvarı kuralı, program dosyaları ve GitHub anahtarı kaldırıldı.'
  if (Test-Path $Base) {
    $ans = Read-Host "Veriler de silinsin mi? Hesaplar, kayıtlar ve sertifika kaybolur. ($Base) [e/H]"
    if ($ans -match '^(e|evet|y|yes)$') { Close-Lock; Remove-Tree $Base; Write-Ok 'Veriler silindi.' }
    else { Write-Ok "Veriler duruyor: $Base (tekrar kurulursa kullanılır)." }
  }
}
function Show-Status {
  $conf = Get-Conf; $state = Get-State
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  $u = Get-ScheduledTask -TaskName $UpdTask -ErrorAction SilentlyContinue
  if (-not (Test-Path $Current)) { Write-Warn 'İzvelum kurulu değil. Kurmak için Kur.cmd dosyasına çift tıkla.'; return }
  $ports = Get-Ports
  Write-Host "Sürüm        : $(if ($state.surumAdi) { $state.surumAdi } elseif ($state.surum) { $state.surum.Substring(0, [Math]::Min(12, $state.surum.Length)) } else { '-' })  ($(Get-CurrentTarget))"
  Write-Host "Kanal        : $(if ($conf.kanal -eq 'deneme') { "deneme ($($conf.dal) dalındaki her değişiklik)" } else { 'kararlı (yalnız yayınlanmış v* sürümleri)' })"
  Write-Host "Yanıt        : $(if (Test-Ready ([int]$ports.httpsPort) 1) { 'çalışıyor' } else { 'yanıt yok' })"
  Write-Host "Portlar      : HTTPS $($ports.httpsPort), sertifika sayfası $($ports.httpPort)"
  if ($t) { Write-Host "Hizmet görevi: $($t.State)" } elseif (-not (Test-Admin)) { Write-Host 'Hizmet görevi: ayrıntı için yönetici gerekir' }
  if ($u) { Write-Host "Güncelleme   : $(if ($u.State -eq 'Disabled') { 'kapalı' } else { "açık, $($conf.aralikDakika) dakikada bir ($($conf.depo) $($conf.dal))" })" }
  if ($state.sonKontrol) { Write-Host "Son denetim  : $($state.sonKontrol)  $($state.sonSonuc)" }
  if ($state.ajan) { Write-Host "Ajan dosyası : $($state.ajan)" }
  Write-Host "Veri         : $Data"
  Write-Host "Kayıtlar     : $LogFile"
  if (Test-Admin) { Show-Banner }
}

# ---------------------------------------------------------------- giriş
$needsAdmin = $Islem -ne 'kayitlar' -and $Islem -ne 'durum'
if ($needsAdmin -and -not (Test-Admin)) {
  # Yönetici değilse aynı işlemi yönetici olarak yeni pencerede çalıştır (UAC sorusu çıkar).
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", $Islem, '-Bekle')
  if ($Zorla) { $argList += '-Zorla' }; if ($YeniAnahtar) { $argList += '-YeniAnahtar' }
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList $argList -Wait }
  catch { Write-Host 'Yönetici izni verilmedi; işlem yapılmadı.' -ForegroundColor Yellow }
  exit
}

$code = 0
$script:lock = $null
try {
  if ($Islem -in 'guncelle', 'kur', 'kaldir', 'kanal-kararli', 'kanal-deneme') {
    New-Item -ItemType Directory -Force -Path $Upd | Out-Null
    try { $script:lock = [IO.File]::Open($LockFile, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { if ($Quiet) { exit 0 }; throw 'Başka bir kurulum ya da güncelleme şu an çalışıyor. Birkaç dakika sonra tekrar dene.' }
  }
  switch ($Islem) {
    'kur'      { Install-Izvelum }
    'kanal-kararli' { Set-Channel 'kararli' }
    'kanal-deneme'  { Set-Channel 'deneme' }
    'destek'   { New-SupportBundle }
    'guncelle' { Invoke-Update }
    'kaldir'   { Uninstall-Izvelum }
    'durum'    { Show-Status }
    'baslat'   { if (Start-Izvelum) { Write-Ok 'Başladı.'; Show-Banner } else { Write-Warn 'Yanıt yok. "kayitlar" ile bak.' } }
    'durdur'   { Stop-Izvelum; Write-Ok 'Durduruldu.' }
    'yeniden'  { Stop-Izvelum; if (Start-Izvelum) { Write-Ok 'Yeniden başladı.'; Show-Banner } else { Write-Warn 'Yanıt yok. "kayitlar" ile bak.' } }
    'kayitlar' {
      if (Test-Path $LogFile) { Write-Host "--- $LogFile"; Get-Content $LogFile -Tail 40 -Encoding UTF8 | Where-Object { $_ -notmatch '^\{"level":30' } }
      if ((Test-Admin) -and (Test-Path $UpdLog)) { Write-Host "--- $UpdLog"; Get-Content $UpdLog -Tail 30 -Encoding UTF8 }
    }
    'anahtar'  { Assert-Installed; $conf = Get-Conf; $k = Read-NewKey $conf; if ($k) { Save-Key $k; $conf.otomatik = $true; Save-Json $ConfFile $conf; Enable-ScheduledTask -TaskName $UpdTask | Out-Null; Write-Ok 'Anahtar kaydedildi, otomatik güncelleme açık.' } }
    'otomatik-ac'    { Assert-Installed; $conf = Get-Conf; if (-not (Get-Key) -and -not (Test-PublicRepo $conf)) { throw 'Depo gizli ya da GitHub''a ulaşılamıyor; önce anahtar gir: izvelum.ps1 anahtar' }; $conf.otomatik = $true;  Save-Json $ConfFile $conf; Enable-ScheduledTask -TaskName $UpdTask | Out-Null; Write-Ok 'Otomatik güncelleme açıldı.' }
    'otomatik-kapat' { Assert-Installed; $conf = Get-Conf; $conf.otomatik = $false; Save-Json $ConfFile $conf; Disable-ScheduledTask -TaskName $UpdTask | Out-Null; Write-Ok 'Otomatik güncelleme kapatıldı.' }
    'guvenlik-duvari' { Set-Firewall }
  }
} catch {
  $code = 1
  Write-Log "HATA: $($_.Exception.Message)"
  if (-not $Quiet) { Write-Host "HATA: $($_.Exception.Message)" -ForegroundColor Red }
} finally {
  Close-Lock
  if ($Bekle) { Write-Host ''; Read-Host 'Kapatmak için Enter tuşuna bas' | Out-Null }
}
exit $code
