// Ajanlar ve depolama: kurulum anahtarı üretme (GPO komutuyla), ajan listesi, veri saklama süreleri ve bakım.
import { useEffect, useState } from 'react';
import * as api from './api.ts';
import { Help, Icon } from './ui.tsx';

const STATUS: Record<api.AgentRow['status'], string> = { 'çevrimiçi': 'ok', 'çevrimdışı': 'warn', iptal: 'warn' };
const mb = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB';
const when = (s: string | null) => s ? new Date(s).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const ago = (s: string | null) => {
  if (!s) return 'hiç bağlanmadı';
  const m = Math.round((Date.now() - Date.parse(s)) / 60_000);
  return m < 1 ? 'az önce' : m < 60 ? `${m} dk önce` : m < 1440 ? `${Math.round(m / 60)} sa önce` : `${Math.round(m / 1440)} gün önce`;
};
const local = (u: string) => /\/\/(localhost|127\.|\[::1\])/.test(u);

const KEY_HELP = 'Anahtar üretince İzvelum tek satırlık bir PowerShell kodu verir. Kod ajanı bu sunucudan indirir, kurar ve bu sunucuya bağlar. İptal edilen anahtarla yeni kurulum yapılamaz; kurulu ajanlar çalışmaya devam eder.';
const DB_HELP = 'Bağlantı ayrıntıları (hangi program, hangi adres) kısa süre tutulur, sonra 15 dakikalık ve günlük özetlere indirilir. Günlük özetler hiç silinmez. Bakım 6 saatte bir kendiliğinden çalışır.';
const DEMO_HELP = 'İlk kurulumla gelen örnek cihazlar ve olaylar. Hesaplar, gruplar, kurallar ve ajanlarla gelen cihazlar silinmez. Geri alınamaz.';
const GPO_HELP = <>
  <b>Active Directory ile dağıtım</b><br />
  1. Grup İlkesi Yönetimi → bilgisayarların OU'su → yeni GPO → Düzenle.<br />
  2. Bilgisayar Yapılandırması → Tercihler → Denetim Masası Ayarları → Zamanlanmış Görevler → Yeni → Hemen Çalışan Görev (En az Windows 7).<br />
  3. Kullanıcı NT AUTHORITY\SYSTEM, “En yüksek ayrıcalıklarla çalıştır” işaretli.<br />
  4. Eylemler → Program: powershell.exe, Bağımsız değişkenler: bu satır.<br />
  Bilgisayarlar ilkeyi açılışta ve yaklaşık 90 dakikada bir yeniler. Hemen denemek için gpupdate /force.
</>;

export function AgentsPanel() {
  const [agents, setAgents] = useState<api.AgentRow[] | null>(null), [keys, setKeys] = useState<api.AgentKeyRow[]>([]);
  const [st, setSt] = useState<api.StorageInfo | null>(null), [urls, setUrls] = useState<string[]>([]), [fp, setFp] = useState('');
  const [err, setErr] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false);
  const [name, setName] = useState('Etki alanı'), [days, setDays] = useState('0'), [made, setMade] = useState<string | null>(null);
  const [url, setUrl] = useState(''), [bin, setBin] = useState<api.AgentBinary | null>(null);
  const [detail, setDetail] = useState(''), [summary, setSummary] = useState(''), [copied, setCopied] = useState('');

  const load = () => Promise.all([api.agents(), api.agentKeys(), api.storage(), api.network(), api.agentBinary()]).then(([a, k, s, n, b]) => {
    setBin(b); setAgents(a); setKeys(k); setSt(s); setFp(n.tls.caFingerprint);
    setDetail(String(s.retention.detailDays)); setSummary(String(s.retention.summaryDays));
    const list = n.urls.filter((u) => u.startsWith('https://'));
    // Varsayılan: yöneticinin tarayıcıda kullandığı adres (bilgisayarların da eriştiği ağdadır); sanal ağ kartlarının adresleri değil.
    const here = list.find((u) => new URL(u).host === location.host);
    setUrls(list); setUrl((cur) => cur || (here ?? list.find((u) => !local(u)) ?? list[0] ?? location.origin).replace(/\/$/, ''));
  }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (!copied) return; const t = window.setTimeout(() => setCopied(''), 2200); return () => window.clearTimeout(t); }, [copied]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setErr(''); setOk('');
    try { await fn(); await load(); if (done) setOk(done); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const makeKey = () => run(async () => {
    const r = await api.createAgentKey({ name: name.trim() || 'GPO', ...(Number(days) > 0 ? { expiresDays: Number(days) } : {}) });
    setMade(r.key);
  });
  // Tek satır: sunucuyu kök sertifika parmak iziyle doğrular, kurulum betiğini İzvelum'dan indirip çalıştırır.
  // İçinde çift tırnak ve % yok: GPO zamanlanmış görevinin bağımsız değişkenine olduğu gibi yazılabilir.
  const ps = made ? [
    `$s='${url}';$f='${fp}';$k='${made}'`,
    "[Net.ServicePointManager]::SecurityProtocol='Tls12'",
    "[Net.ServicePointManager]::ServerCertificateValidationCallback={param($a,$c,$h,$e)[bool]($h.ChainElements|ForEach-Object{$_.Certificate}|Where-Object{-join([Security.Cryptography.SHA256]::Create().ComputeHash($_.RawData)|ForEach-Object{$_.ToString('X2')}) -eq ($f -replace ':','')})}",
    "iex (New-Object Net.WebClient).DownloadString($s+'/api/agent/v1/kur.ps1')"
  ].join(';') : '';
  const gpoArgs = `-NoProfile -ExecutionPolicy Bypass -Command "${ps}"`;
  const copy = (id: string, text: string) => navigator.clipboard.writeText(text).then(() => { setCopied(id); setErr(''); }, () => setErr('Kopyalanamadı; metni elle seç.'));
  const CopyBtn = ({ id, text }: { id: string; text: string }) => <button type="button" className={'pill-btn' + (copied === id ? ' done' : '')} onClick={() => copy(id, text)}>
    <Icon name={copied === id ? 'Check' : 'Copy'} size={16} color="currentColor" />{copied === id ? 'Kopyalandı' : 'Kopyala'}</button>;

  if (!agents || !st) return <div className="net"><p className="small">{err || 'Yükleniyor…'}</p></div>;
  const status = <>{err && <p className="form-err" role="alert">{err}</p>}{ok && <p className="form-ok" role="status">{ok}</p>}</>;

  // Anahtar üretildiyse yalnız kurulum kodu görünür; ekran sade kalır.
  if (made) return <div className="net">
    {status}
    <p className="badge-warn">Bu anahtar yalnız şimdi görünür. Kodu kopyalayıp sakla.</p>
    <label htmlFor="ag-url">Bilgisayarların bağlanacağı adres</label>
    <select id="ag-url" value={url} onChange={(e) => setUrl(e.target.value)}>{(urls.length ? urls : [url]).map((u) => <option key={u} value={u.replace(/\/$/, '')}>{u}</option>)}</select>
    {local(url) && <p className="badge-warn">Bu adres yalnız sunucunun kendisinde çalışır. Bilgisayarların erişebildiği IP adresini seç.</p>}
    <div className="cmd-head"><label>Tek bilgisayar<Help text="PowerShell'i yönetici olarak aç ve yapıştır." /></label><CopyBtn id="ps" text={ps} /></div>
    <code className="cmd">{ps}</code>
    <div className="cmd-head"><label>Active Directory (GPO)<Help text={GPO_HELP} /></label><CopyBtn id="gpo" text={gpoArgs} /></div>
    <code className="cmd">{gpoArgs}</code>
    <div className="row-actions"><button type="button" className="commit" onClick={() => { setMade(null); setCopied(''); }}>Tamam</button></div>
  </div>;

  return <div className="net">
    {status}
    <details className="fold">
      <summary>
        <Icon name="Monitor" size={18} color="currentColor" />Bilgisayarlar
        <span className="count"><b>{st.counts.onlineAgents}</b>{` / ${st.counts.agents} çevrim içi`}</span>
        <Icon name="ChevronDown" size={18} color="currentColor" className="chev" />
      </summary>
      {agents.length === 0 && <p className="small">Henüz ajan yok.</p>}
      {agents.map((a) => <div key={a.agentId} className="item user-row agent-row">
        <Icon name="Monitor" size={22} color="currentColor" />
        <span className="menu-text"><b>{a.device}</b><small>{`${a.os ?? 'Windows'} · ${a.lastIp ?? a.ip ?? '—'} · sürüm ${a.agentVersion ?? '?'} · ${ago(a.lastSeenUtc)}`}{a.droppedTotal ? ` · ${a.droppedTotal} paket kayıp` : ''}</small></span>
        <span className="tags"><em className={STATUS[a.status]}>{a.status}</em></span>
        {a.status === 'iptal'
          ? <><button type="button" className="pill-btn ghost" disabled={busy} onClick={() => run(() => api.restoreAgent(a.agentId), `${a.device} yeniden etkinleştirildi.`)}>Geri al</button>
            <button type="button" className="pill-btn danger" disabled={busy} title="Cihazın sunucudaki tüm verisini kalıcı olarak siler" onClick={() => {
              const ok = prompt(`${a.device} cihazının sunucudaki tüm verisi (trafik, DNS, olaylar, kararlar, ajan kaydı) kalıcı olarak silinecek. Geri alınamaz.\n\nOnaylamak için SİL yazın.`);
              if (ok?.trim().toLocaleUpperCase('tr') === 'SİL') void run(() => api.removeDevice(a.deviceId), `${a.device} cihazının verisi silindi.`);
            }}>Verisini sil</button></>
          : <button type="button" className="pill-btn danger" disabled={busy} onClick={() => { if (confirm(`${a.device} ajanının erişimi kapatılsın mı? Veri göndermeyi bırakır.`)) void run(() => api.revokeAgent(a.agentId), `${a.device} ajanının erişimi kapatıldı.`); }}>İptal et</button>}
      </div>)}
    </details>

    <h3 className="sub">Kurulum anahtarı<Help text={KEY_HELP} /></h3>
    {bin && !bin.available && <p className="badge-warn">{`Ajan dosyası henüz sunucuda yok; 10 dakika içinde indirilir. Beklemeden koymak için: ${bin.path}`}</p>}
    <div className="key-actions">
      <div><label htmlFor="ag-name">Anahtar adı</label><input id="ag-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div><label htmlFor="ag-days">Geçerlilik (gün, 0 = süresiz)</label><input id="ag-days" type="number" min={0} max={3650} value={days} onChange={(e) => setDays(e.target.value)} /></div>
      <button type="button" className="commit" disabled={busy} onClick={makeKey}>Windows Key</button>
    </div>
    {keys.length > 0 && <ul className="key-list">{keys.map((k) => <li key={k.id}>
      <span><b>{k.name}</b><small>{`${k.prefix}… · ${k.useCount} kurulum · ${k.expiresAtUtc ? 'bitiş ' + when(k.expiresAtUtc) : 'süresiz'}`}</small></span>
      <button type="button" className="pill-btn ghost" disabled={busy} onClick={() => run(() => api.revokeAgentKey(k.id), `${k.name} anahtarı iptal edildi.`)}>İptal et</button>
    </li>)}</ul>}

    {st.counts.demoDevices > 0 && <>
      <h3 className="sub">Örnek veriler<Help text={DEMO_HELP} /></h3>
      <div className="row-actions"><button type="button" className="pill-btn danger" disabled={busy} onClick={() => {
        if (!confirm(`${st.counts.demoDevices} örnek cihaz ve tüm örnek olaylar kalıcı olarak silinsin mi? Gerçek ajan verileri kalır.`)) return;
        void run(async () => { const r = await api.removeDemo(); setOk(`${r.devices} örnek cihaz, ${r.intervals} aralık ve ${r.anomalies} olay silindi. Sayfa yenileniyor…`); setTimeout(() => location.reload(), 1500); });
      }}>{`${st.counts.demoDevices} örnek cihazı sil`}</button></div>
    </>}

    <h3 className="sub">Veritabanı<Help text={DB_HELP} /></h3>
    <div className="cert-box">
      <span>Boyut</span><b>{`${mb(st.dbBytes + st.walBytes)}${st.freeBytes ? ` (${mb(st.freeBytes)} boş alan)` : ''}`}</b>
      <span>Cihaz</span><b>{st.counts.devices}</b>
      <span>En eski ayrıntı</span><b>{when(st.oldest.detail)}</b>
      <span>En eski 15 dk özeti</span><b>{when(st.oldest.summary)}</b>
      <span>En eski günlük özet</span><b>{st.oldest.daily ?? '—'}</b>
      <span>Son bakım</span><b>{st.lastRun ? `${when(st.lastRun.atUtc)} · ${st.lastRun.ms} ms` : 'henüz çalışmadı'}</b>
    </div>
    <div className="grid2">
      <div><label htmlFor="ag-detail">Ayrıntı saklama (gün)</label><input id="ag-detail" type="number" min={1} max={400} value={detail} onChange={(e) => setDetail(e.target.value)} /></div>
      <div><label htmlFor="ag-summary">15 dk özet saklama (gün)</label><input id="ag-summary" type="number" min={30} max={3650} value={summary} onChange={(e) => setSummary(e.target.value)} /></div>
    </div>
    <div className="row-actions">
      <button type="button" className="commit" disabled={busy || (Number(detail) === st.retention.detailDays && Number(summary) === st.retention.summaryDays)}
        onClick={() => run(() => api.setRetention({ detailDays: Number(detail), summaryDays: Number(summary) }), 'Saklama süreleri kaydedildi. Bir sonraki bakımda uygulanır.')}>Kaydet</button>
      <button type="button" className="pill-btn ghost" disabled={busy} onClick={() => run(() => api.runMaintenance(), 'Bakım tamamlandı.')}>{busy ? 'Çalışıyor…' : 'Bakımı şimdi çalıştır'}</button>
    </div>
  </div>;
}
