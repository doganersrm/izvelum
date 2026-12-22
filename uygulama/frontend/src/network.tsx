// Ağ ve sertifika paneli: dinlenecek adres, portlar, ek alan adları ve İzvelum'un kendi kök sertifikası. Kurulumda ve ayarlarda kullanılır.
import { useEffect, useState } from 'react';
import type { NetApply, NetConfig, NetState } from '../../shared/contracts.ts';
import * as api from './api.ts';
import { Help, Icon } from './ui.tsx';

type Mode = 'all' | 'iface' | 'manual';
const MANUAL = '__elle__';

export function NetworkPanel({ setup, onSkip }: { setup?: boolean; onSkip?: () => void }) {
  const [st, setSt] = useState<NetState | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>('all'), [iface, setIface] = useState(''), [manual, setManual] = useState('');
  const [httpsPort, setHttpsPort] = useState('4310'), [httpPort, setHttpPort] = useState('4311'), [names, setNames] = useState('');
  const [trying, setTrying] = useState<NetApply | null>(null), [left, setLeft] = useState(0), [ok, setOk] = useState('');

  const fill = (s: NetState) => {
    setSt(s); const c = s.config;
    const known = s.interfaces.some((i) => i.address === c.address);
    setMode(c.bind === 'all' ? 'all' : known ? 'iface' : 'manual'); setIface(known ? c.address : s.interfaces.find((i) => !i.internal)?.address ?? ''); setManual(known ? '' : c.address);
    setHttpsPort(String(c.httpsPort)); setHttpPort(String(c.httpPort)); setNames(c.names.join(', '));
    if (s.pending) setTrying({ confirmUrl: s.pending.confirmUrl, deadline: s.pending.deadline, deferred: false });
  };
  useEffect(() => { api.network().then(fill).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(() => {
    if (!trying) return;
    const tick = () => setLeft(Math.max(0, Math.round((Date.parse(trying.deadline) - Date.now()) / 1000)));
    tick(); const t = window.setInterval(tick, 500);
    // Yeni adreste sayfa açılınca onay kendiliğinden gönderilir.
    const go = window.setTimeout(() => window.location.assign(trying.confirmUrl), 1500);
    return () => { window.clearInterval(t); window.clearTimeout(go); };
  }, [trying]);

  if (!st) return <div className="net"><p className="small">{err || 'Ağ bilgisi yükleniyor…'}</p></div>;
  const next: NetConfig = {
    bind: mode === 'all' ? 'all' : 'ip', address: mode === 'all' ? '' : mode === 'iface' ? iface : manual.trim(),
    httpsPort: Number(httpsPort), httpPort: Number(httpPort || 0), names: names.split(/[\s,]+/).map((n) => n.trim()).filter(Boolean)
  };
  const changed = JSON.stringify(next) !== JSON.stringify(st.config);
  const apply = async () => {
    setBusy(true); setErr(''); setOk('');
    try { setTrying(await api.applyNetwork(next)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const renew = async () => {
    setBusy(true); setErr(''); setOk('');
    try { fill(await api.renewTls()); setOk('Sunucu sertifikası yeniden imzalandı. Kök sertifika değişmedi, tarayıcıya yeniden eklemen gerekmez.'); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (trying) return <div className="net">
    <div className="net-try" role="status">
      <Icon name="Radar" size={22} color="currentColor" />
      <div>
        <b>Yeni adres deneniyor</b>
        <p>{`Birazdan yeni adrese yönlendirileceksin. ${left} saniye içinde yeni adresten onaylanmazsa eski ayar kendiliğinden geri gelir.`}</p>
        <code>{trying.confirmUrl.replace(/#.*$/, '')}</code>
      </div>
    </div>
    <a className="commit as-link" href={trying.confirmUrl}>Yeni adrese git ve onayla</a>
    <p className="small">Tarayıcı “bağlantı gizli değil” uyarısı gösterirse önce aşağıdaki kök sertifikayı ekle ya da uyarıyı bir kez geç. Yeni adres açılmazsa bu sayfayı {left} saniye sonra yenile; eski adres geri gelir.</p>
  </div>;

  return <div className="net">
    {err && <p className="form-err" role="alert">{err}</p>}
    {ok && <p className="form-ok" role="status">{ok}</p>}
    <h3 className="sub">Şu anki adresler</h3>
    <ul className="url-list">{st.urls.map((u) => <li key={u}><code>{u}</code></li>)}</ul>
    {st.locked && <p className="badge-warn">Ağ ayarı sunucu başlatılırken ortam değişkenleriyle (IZVELUM_BIND, IZVELUM_PORT) sabitlendi. Buradan değiştirmek için sunucuyu bu değişkenler olmadan başlat.</p>}

    <fieldset disabled={st.locked || busy}>
      <h3 className="sub">Hangi adreste hizmet versin?<Help text="Değişiklik hemen denenir. Yeni adresten 60 saniye içinde onay gelmezse eski ayara dönülür, böylece erişimi kaybetmezsin." /></h3>
      <label className={'opt' + (mode === 'all' ? ' on' : '')}><input type="radio" name="bind" checked={mode === 'all'} onChange={() => setMode('all')} />
        <span><b>Tüm ağ arayüzleri (otomatik)</b><small>Makinenin tüm IP adreslerinden erişilir. IP adresi DHCP ile değişse de çalışmaya devam eder.</small></span></label>
      <label className={'opt' + (mode !== 'all' ? ' on' : '')}><input type="radio" name="bind" checked={mode !== 'all'} onChange={() => setMode(iface ? 'iface' : 'manual')} />
        <span><b>Belirli bir adres</b><small>Yalnız seçtiğin ağdan erişilir. Sunucunun birden çok ağ kartı varsa ya da sabit IP kullanıyorsan seç.</small></span></label>
      {mode !== 'all' && <div className="opt-more">
        <label htmlFor="net-iface">Ağ arayüzü</label>
        <select id="net-iface" value={mode === 'manual' ? MANUAL : iface} onChange={(e) => { if (e.target.value === MANUAL) setMode('manual'); else { setMode('iface'); setIface(e.target.value); } }}>
          {st.interfaces.map((i) => <option key={i.name + i.address} value={i.address}>{`${i.name} · ${i.address}${i.internal ? ' (yalnız bu makine)' : ''}`}</option>)}
          <option value={MANUAL}>Elle gir…</option>
        </select>
        {mode === 'manual' && <><label htmlFor="net-ip">IP adresi</label><input id="net-ip" inputMode="decimal" placeholder="Örn. 192.168.1.20" value={manual} onChange={(e) => setManual(e.target.value)} /></>}
      </div>}
      <div className="grid2">
        <div><label htmlFor="net-https">HTTPS portu</label><input id="net-https" type="number" min={1} max={65535} value={httpsPort} onChange={(e) => setHttpsPort(e.target.value)} /></div>
        <div><label htmlFor="net-http">Sertifika sayfası portu<Help text="HTTP üzerinden yalnız kök sertifikayı ve kurulum adımlarını sunar, diğer istekleri HTTPS'e yönlendirir. Kapatmak için 0 yaz. 1024 altındaki portlar yönetici yetkisi isteyebilir." /></label><input id="net-http" type="number" min={0} max={65535} value={httpPort} onChange={(e) => setHttpPort(e.target.value)} /></div>
      </div>
      <label htmlFor="net-names">Ek alan adları (isteğe bağlı)<Help text="DNS'te bu sunucuyu gösteren bir ad varsa ekle; sertifikaya da eklenir. Birden fazlaysa virgülle ayır." /></label>
      <input id="net-names" placeholder="Örn. izvelum.sirket.local" value={names} onChange={(e) => setNames(e.target.value)} />
      <div className="row-actions">
        <button type="button" className="commit" disabled={!changed || busy} onClick={apply}>{busy ? 'Uygulanıyor…' : 'Uygula'}</button>
        {setup && <button type="button" className="commit ghost" onClick={onSkip}>{changed ? 'Değiştirmeden devam et' : 'Bu ayarla devam et'}</button>}
      </div>
    </fieldset>

    <h3 className="sub">Sertifika<Help text="İzvelum kendi kök sertifikasını üretir ve sunucu sertifikasını onunla imzalar. Kök sertifikayı bir kez eklersen uyarısız bağlanırsın; adres değişse de yeniden eklemen gerekmez." /></h3>
    <div className="cert-box">
      <span>SHA-256 parmak izi</span><code>{st.tls.caFingerprint}</code>
      <span>Kök sertifika geçerliliği</span><b>{st.tls.caNotAfter.slice(0, 10)}</b>
      <span>Sunucu sertifikası geçerliliği</span><b>{st.tls.serverNotAfter.slice(0, 10)}</b>
      <span>Kapsadığı adresler</span><div className="tags left">{st.tls.serverNames.map((n) => <em key={n}>{n}</em>)}</div>
    </div>
    <div className="row-actions">
      <a className="pill-btn" href="/api/tls/ca.crt" download="izvelum-ca.crt"><Icon name="ArrowDownToLine" size={16} color="currentColor" />Kök sertifikayı indir</a>
      {st.certUrl && <a className="pill-btn ghost" href={st.certUrl} target="_blank" rel="noreferrer">Kurulum adımları<Icon name="ExternalLink" size={15} color="currentColor" /></a>}
      {!setup && <button type="button" className="pill-btn ghost" disabled={busy || st.locked} onClick={renew}>Sunucu sertifikasını yenile</button>}
    </div>
    <details className="howto">
      <summary>Tarayıcıya nasıl eklenir?</summary>
      <p><b>Windows · Chrome ve Edge:</b> İndirilen dosyayı çift tıkla → Sertifika Yükle → Geçerli Kullanıcı → “Tüm sertifikaları aşağıdaki depolama alanına yerleştir” → Güvenilen Kök Sertifika Yetkilileri → Son. Tarayıcıyı yeniden başlat.</p>
      <p><b>Firefox:</b> Ayarlar → Gizlilik ve Güvenlik → Sertifikaları göster → Yetkililer → İçe aktar → “Web sitelerini tanımlamak için bu CA'ya güven”.</p>
      <p><b>macOS:</b> Dosyayı çift tıkla, Anahtar Zinciri'nde sertifikayı aç → Güven → Her Zaman Güven.</p>
      <p>Eklemeden önce parmak izinin yukarıdakiyle aynı olduğunu kontrol et.</p>
    </details>
  </div>;
}
