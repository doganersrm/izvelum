// Referanstaki <dialog> pencereleri. Kararlar API'ye yazılır; kaynak planı yalnızca bu tarayıcıda tutulur.
import { useEffect, useRef, useState } from 'react';
import type { AnomalySummary } from '../../shared/contracts.ts';
import { decide, decideMany, version, type VersionInfo } from './api.ts';
import { deviceTabs, eventTabs, group, type Model, type Dev } from './model.ts';
import type { Ctx, ModalKind } from './screens/common.tsx';
import { AccountMenu, Profile, Security, Users, Groups, Rules, Notices, Back } from './account.tsx';
import { NetworkPanel } from './network.tsx';
import { AgentsPanel } from './agents.tsx';
import { Help } from './ui.tsx';
import { Calendar } from './calendar.tsx';
import { Traffic, TRAFFIC_HELP, type TrafficTarget } from './traffic.tsx';

const TITLES: Record<ModalKind, string> = { zones: 'Grup seç', filters: 'Durum seç', calendar: 'Tarih seç', bulk: 'Toplu karar', search: 'Cihaz ara', raw: 'Kaynak kaydı', info: 'İzvelum hakkında', dialinfo: 'Davranış izi', decision: 'İnceleme kararı', sources: 'Kaynaklar',
  account: 'Hesap', profile: 'Profil', security: 'Güvenlik', users: 'Kullanıcılar', groups: 'Cihaz grupları', rules: 'Alarm kuralları', notifications: 'Bildirimler', network: 'Ağ ve sertifika', agents: 'Ajanlar ve depolama', traffic: 'Bağlantılar' };
/** Başlığın yanındaki "?" açıklamaları. */
const HELP: Partial<Record<ModalKind, string>> = {
  users: 'Yönetici tüm cihazları görür. Analist yalnız kendisine atanan gruplardaki ve tek tek atanan cihazları görür.',
  groups: 'Cihazları gruplara ayır; grupları kullanıcılara ve alarm kurallarına ata.',
  rules: 'Kurallar günün 15 dakikalık gönderimlerine uygulanır. Her kural, her cihaz için günde en çok bir bildirim üretir.',
  decision: 'Karar ve not yerel veritabanına yazılır, denetim kaydı oluşturulur.',
  sources: 'Bağlanacak kaynakları planla. Plan bu tarayıcıda saklanır; yalnız takma ad kullan, parola ya da anahtar yazma.',
  agents: 'Bilgisayarlara ajan kur, kurulum anahtarlarını yönet ve veritabanı saklama sürelerini ayarla.',
  network: 'İzvelum’un hangi adreste hizmet vereceği ve tarayıcıların güveneceği kök sertifika.',
  traffic: TRAFFIC_HELP
};
const WIDE = new Set<ModalKind>(['users', 'groups', 'rules', 'notifications', 'network', 'agents']);

type Props = { kind: ModalKind | null; close: () => void; ctx: Ctx; setZone: (z: string) => void; resetView: () => void; refresh: () => Promise<void>; mobile: boolean; traffic: TrafficTarget | null };
export function Modal({ kind, close, ctx, setZone, resetView, refresh, mobile, traffic }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  useEffect(() => {
    const dlg = ref.current!;
    if (kind && !dlg.open) dlg.showModal();
    // showModal odağı ilk düğmeye taşır; referanstaki gibi arama kutusuna geri ver.
    if (kind) dlg.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    if (!kind && dlg.open) dlg.close();
  }, [kind]);
  useEffect(() => { if (kind) setTitle(TITLES[kind]); }, [kind]);
  const onBackdrop = (ev: React.MouseEvent<HTMLDialogElement>) => {
    if (ev.target !== ref.current) return;
    const r = ref.current.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) close();
  };
  return <dialog ref={ref} className={kind === 'traffic' ? 'wide xwide' : kind && WIDE.has(kind) ? 'wide' : undefined} aria-labelledby="heading" onClose={close} onClick={onBackdrop}>
    <button type="button" id="cross" aria-label="Kapat" onClick={close}>×</button>
    <h2 id="heading">{title}{kind && HELP[kind] && title === TITLES[kind] && <Help text={HELP[kind]} />}</h2>
    <div id="content" key={kind ?? 'none'}>
      {kind === 'zones' && ctx.model.zones.map((t) => <Choice key={t} text={t} extra={(t === ctx.zone ? '✓  ' : '') + ctx.model.devices.filter((d) => t === 'Tüm gruplar' || d.zone === t).length + ' cihaz'} onClick={() => { setZone(t); close(); }} />)}
      {kind === 'filters' && (ctx.route.view === 'devices' ? deviceTabs : eventTabs).map((t) => <Choice key={t} text={t} extra={t === ctx.filter ? '✓' : ''} onClick={() => { ctx.setFilter(t); close(); }} />)}
      {kind === 'search' && <Search devices={ctx.model.devices} pick={(d) => { close(); ctx.go({ view: 'profile', id: d.id }); }} />}
      {kind === 'info' && <>
        <p>Ağın ritmini tanı. Değişeni gör.</p>
        <p className="small">Her cihazın her 15 dakikalık aralığı, önceki 14 gündeki aynı zaman aralığıyla karşılaştırılır. En az 10 tam gözlem gerekir. Veriler yerel SQLite veritabanından okunur.</p>
        <p>Hacim artışı +40 · Yeni hedef +25 · Alışılmadık zaman +20 · Yeni servis +15</p>
        <p className="small">15–39 düşük, 40–69 orta, 70–100 yüksek öncelik. Puan saldırı olasılığını ölçmez. Ana grafikte izler yumuşatılmıştır. Tam değerler cihaz profilinde yer alır.</p>
        <p className="small">Güneş ve ay düğmesiyle temayı değiştirebilirsin. Yanındaki düğme grafikleri duraklatır. Işıklar ve dalgalar kayıtlardaki gönderim miktarına göre değişir. Işık sayısı paket adedi değildir.</p>
        <p className="small">Kararlar yerel veritabanına yazılır. Harici telemetri yoktur.</p>
        <About />
        <button type="button" className="commit" onClick={() => { resetView(); close(); }}>Görünümü sıfırla</button>
      </>}
      {kind === 'dialinfo' && <>
        <p>Gece yarısından itibaren saat yönünde oku. Her çizgi 15 dakikalık gönderimi gösterir. İç içe yeşil çizgiler geçmiş günleri, mercan işareti olayın zamanını gösterir.</p>
        <p className="small">Halkanın yeşil çizgileri, gönderim yoğunluğuna göre hafifçe dalgalanır. Tarama çizgisi 24 saati tekrar oynatır. Seçili aralıkta gönderim yoksa hareket durur.</p>
        <p className="small">Ortadaki katsayı, seçilen aralıktaki gönderimin geçmiş medyana oranıdır. Medyan sıfırsa veya geçmiş yetersizse katsayı gösterilmez.</p>
        <p className="small">{(mobile ? '' : 'Isı haritasında bir saat seçince o günün en yoğun çeyreğine geçersin. ') + 'Oklarla bir önceki ve sonraki aralığı seçebilirsin.'}</p>
      </>}
      {kind === 'raw' && <Raw ctx={ctx} />}
      {kind === 'calendar' && <Calendar ctx={ctx} close={close} />}
      {kind === 'decision' && <Decision ctx={ctx} close={close} refresh={refresh} />}
      {kind === 'bulk' && <Decision ctx={ctx} close={close} refresh={refresh} bulk />}
      {kind === 'sources' && <Sources onInfo={() => { close(); setTimeout(() => ctx.modal('info'), 0); }} setTitle={setTitle} />}
      {kind === 'account' && <AccountMenu ctx={ctx} />}
      {kind === 'profile' && <Profile ctx={ctx} />}
      {kind === 'security' && <Security ctx={ctx} />}
      {kind === 'users' && <Users ctx={ctx} setTitle={setTitle} />}
      {kind === 'groups' && <Groups ctx={ctx} setTitle={setTitle} />}
      {kind === 'rules' && <Rules ctx={ctx} setTitle={setTitle} />}
      {kind === 'notifications' && <Notices ctx={ctx} close={close} />}
      {kind === 'network' && <><Back onClick={() => ctx.modal('account')} /><NetworkPanel /></>}
      {kind === 'traffic' && traffic && <Traffic key={JSON.stringify(traffic)} target={traffic} />}
      {kind === 'agents' && <><Back onClick={() => ctx.modal('account')} /><AgentsPanel /></>}
    </div>
  </dialog>;
}

function Choice({ text, extra, onClick }: { text: string; extra: string; onClick: () => void }) {
  return <button type="button" className="item" onClick={onClick}>{text}<span>{extra}</span></button>;
}
const norm = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function Search({ devices, pick }: { devices: Dev[]; pick: (d: Dev) => void }) {
  const [q, setQ] = useState('');
  const list = devices.filter((d) => norm(d.name + ' ' + d.ip).includes(norm(q.trim())));
  return <>
    <input type="search" data-autofocus placeholder="Cihaz adı veya IP adresi" aria-label="Cihaz adı veya IP adresi" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) pick(list[0]); }} />
    <div id="choices">{list.map((d) => <Choice key={d.id} text={d.name} extra={`${d.ip} · ${group(d)}`} onClick={() => pick(d)} />)}{!list.length && <p>Eşleşen cihaz yok.</p>}</div>
  </>;
}
function Raw({ ctx }: { ctx: Ctx }) {
  const e = ctx.event(ctx.route.id) ?? ctx.device(ctx.route.id).events[0];
  if (!e) return <p>Kayıt yok.</p>;
  const d = ctx.device(e.deviceId);
  return <><p className="small">{`${e.code}  /  Kaynak IP ${d.ip}`}</p><pre>{JSON.stringify(ctx.model.raw[e.id] ?? null, null, 2)}</pre><p className="small">Birim bayt, zaman dilimi UTC+3. Kayıt yerel veritabanından okunmuştur.</p></>;
}
/** Tek olayın kararı ya da (bulk) listede seçilen olayların ortak kararı. */
function Decision({ ctx, close, refresh, bulk = false }: { ctx: Ctx; close: () => void; refresh: () => Promise<void>; bulk?: boolean }) {
  const list = (bulk ? ctx.selected.map((id) => ctx.event(id)) : [ctx.event(ctx.route.id)]).filter((e): e is AnomalySummary => !!e);
  const e = list[0], options = eventTabs.slice(2), next = !bulk && e ? ctx.nextOpen(e) : undefined;
  const [choice, setChoice] = useState(!bulk && e && options.includes(e.status) ? e.status : options[0]!);
  const [note, setNote] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  if (!e) return <p>Olay yok.</p>;
  const save = async (go?: AnomalySummary) => {
    setBusy(true); setMsg('');
    try {
      if (bulk) { await decideMany(list.map((x) => ({ id: x.id, expectedVersion: x.decisionVersion })), choice, note.trim()); ctx.setSelected([]); }
      else await decide(e.id, choice, note.trim(), e.decisionVersion);
      await refresh(); close();
      if (go) ctx.go({ view: 'event', id: go.id });
    }
    catch (error) { setMsg((error as Error).message); await refresh(); }
    finally { setBusy(false); }
  };
  return <>
    <p className="small">{bulk ? `${list.length} olay: ${list.slice(0, 6).map((x) => x.code).join(', ')}${list.length > 6 ? ' …' : ''}` : `${e.code}  /  ${e.device}`}</p>
    <label htmlFor="pick">Karar</label>
    <select id="pick" value={choice} onChange={(ev) => setChoice(ev.target.value)}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
    <label htmlFor="notes">İnceleme notu</label>
    <textarea id="notes" maxLength={500} placeholder="Hangi kaydı kontrol ettin?" value={note} onChange={(ev) => setNote(ev.target.value)} />
    <div className="commit-row">
      {next && <button type="button" className="commit" disabled={busy} onClick={() => save(next)}>{busy ? 'Kaydediliyor…' : 'Kaydet ve sıradakine geç'}</button>}
      <button type="button" className={'commit' + (next ? ' ghost' : '')} disabled={busy} onClick={() => save()}>{busy && !next ? 'Kaydediliyor…' : bulk ? `${list.length} olaya uygula` : 'Kararı kaydet'}</button>
    </div>
    <p role="status">{msg}</p>
  </>;
}

// Bu ekran sadece bağlantı planı tutar. Erişim bilgisi ya da gerçek kayıt almaz.
const sourceTypes: Record<string, [string, string, string]> = {
  'Active Directory': ['Kullanıcı ve cihaz eşlemesi', 'LDAPS', 'Dizin sunucusu, arama tabanı (Base DN) ve salt okunur hesap. Oturum açma kayıtları için ayrıca Windows Security seç.'],
  'Sysmon': ['Süreç ve bağlantı', 'Windows olay kanalı', 'Microsoft-Windows-Sysmon/Operational kanalı. Ağ bağlantısı kaydı olan Olay 3 etkinse süreç ve hedef bilgisi bulunabilir.'],
  'Wazuh': ['Alarm ve olaylar', 'Indexer', 'Sunucu adresi, okunacak indeks, CA sertifikası ve kısıtlı okuma yetkisi. Alarm dizini tüm trafiği içermez.'],
  'Windows Security': ['Oturum olayları', 'Windows olay kanalı', 'Security kanalına ait yetkili olay iletimi veya dışa aktarım.'],
  'FortiGate': ['Ağ trafiği', 'Syslog', 'FortiOS sürümü, trafik kaydı biçimi, yön, NAT ve giden bayt sayacı.'],
  'Sophos Firewall': ['Ağ trafiği', 'Syslog', 'SFOS sürümü, trafik kaydı biçimi, yön, NAT ve giden bayt sayacı.'],
  'NetFlow / IPFIX': ['Ağ trafiği', 'Akış toplayıcı', 'Dışa aktaran cihaz, şablon, zaman, örnekleme oranı ve yönlü bayt sayacı.'],
  'Diğer / dosya': ['Özel kayıt', 'Dosya', 'Alan eşlemesi için zaman, cihaz ve olay türü içeren bir şema.']
};
type PlanRow = { type: string; name: string; method: string; zone: string };
const planKey = 'izvelum.sources.v1';
function loadPlan(): PlanRow[] {
  try {
    const a = JSON.parse(localStorage.getItem(planKey) || '[]') as unknown;
    return Array.isArray(a) ? a.filter((x): x is PlanRow => !!x && Object.hasOwn(sourceTypes, x.type) && typeof x.name === 'string' && typeof x.method === 'string' && typeof x.zone === 'string') : [];
  } catch { return []; }
}
function Sources({ onInfo, setTitle }: { onInfo: () => void; setTitle: (t: string) => void }) {
  const [plan, setPlan] = useState<PlanRow[]>(loadPlan);
  const [edit, setEdit] = useState<number | null>(null);
  useEffect(() => setTitle(edit === null ? 'Kaynaklar' : edit < 0 ? 'Kaynak ekle' : 'Kaynağı düzenle'), [edit, setTitle]);
  const persist = (next: PlanRow[]) => { setPlan(next); try { localStorage.setItem(planKey, JSON.stringify(next)); } catch { /* sekme kapanana kadar */ } };
  if (edit !== null) return <SourceForm row={plan[edit]} taken={(n) => plan.some((p, i) => i !== edit && p.name.toLocaleLowerCase('tr') === n.toLocaleLowerCase('tr'))}
    save={(row) => { const next = [...plan]; if (edit < 0) next.push(row); else next[edit] = row; persist(next); setEdit(null); }}
    remove={edit >= 0 ? () => { persist(plan.filter((_, i) => i !== edit)); setEdit(null); } : undefined} cancel={() => setEdit(null)} />;
  const net = plan.some((p) => ['FortiGate', 'Sophos Firewall', 'NetFlow / IPFIX'].includes(p.type));
  return <>
    <p className="planTitle">{`Bağlantı planı · ${plan.length} kaynak`}</p>
    <p className="small">Burada kaynakları planlayabilirsin. Canlı bağlantı kurulmaz.</p>
    {plan.map((p, i) => <Choice key={p.name} text={p.name} extra={`${p.type} · ${p.zone} · ${p.method}`} onClick={() => setEdit(i)} />)}
    <button type="button" className="commit" onClick={() => setEdit(-1)}>+ Kaynak ekle</button>
    {net && <p className="small">Hacim ölçümü için yön, zaman, cihaz ve giden bayt bilgisi doğrulanmalı.</p>}
    {plan.some((p) => p.type === 'Wazuh') && plan.some((p) => p.type === 'Sysmon') && <p className="small">Wazuh aynı Sysmon kayıtlarını taşıyorsa tek okuma yolu seç.</p>}
    <p className="small">Plan bu tarayıcıda saklanır. Yalnızca takma ad kullan, parola ya da anahtar yazma.</p>
    <Choice text="Puan nasıl hesaplanıyor?" extra="" onClick={onInfo} />
  </>;
}
function SourceForm({ row, taken, save, remove, cancel }: { row: PlanRow | undefined; taken: (n: string) => boolean; save: (r: PlanRow) => void; remove: (() => void) | undefined; cancel: () => void }) {
  const [type, setType] = useState(row?.type ?? 'Active Directory');
  const [name, setName] = useState(row?.name ?? ''); const [zone, setZone] = useState(row?.zone ?? 'Merkez');
  const [role, first, guide] = sourceTypes[type]!;
  const opts = [...new Set([first, ...(['Sysmon', 'Windows Security'].includes(type) ? ['Wazuh üzerinden'] : []), 'Dosya'])];
  const [method, setMethod] = useState(row && row.type === type && opts.includes(row.method) ? row.method : first);
  const m = opts.includes(method) ? method : first;
  const [warn, setWarn] = useState(''); const [confirm, setConfirm] = useState(false);
  const note = role + ' · ' + (m === 'Wazuh üzerinden' ? 'Wazuh kaynağında ilgili kanalın bulunduğunu doğrula. Aynı kaydı doğrudan tekrar alma.' : m === 'Dosya' ? 'Pilot için maskelenmiş dosya ve alan eşlemesi gerekir.' : guide);
  return <>
    <label htmlFor="connector">Kaynak türü</label>
    <select id="connector" value={type} onChange={(e) => setType(e.target.value)}>{Object.keys(sourceTypes).map((t) => <option key={t}>{t}</option>)}</select>
    <label htmlFor="alias">Görünen ad</label>
    <input id="alias" maxLength={48} placeholder="Örn. Merkez dizini" value={name} onChange={(e) => setName(e.target.value)} />
    <label htmlFor="scope">Kapsam</label>
    <select id="scope" value={zone} onChange={(e) => setZone(e.target.value)}>{['Merkez', 'Şube', 'Depo', 'Ofis', 'Üretim', 'Altyapı', 'Diğer'].map((t) => <option key={t}>{t}</option>)}</select>
    <label htmlFor="method">Veriyi alma yolu</label>
    <select id="method" value={m} onChange={(e) => setMethod(e.target.value)}>{opts.map((t) => <option key={t}>{t}</option>)}</select>
    <p className="small">{note}</p>
    <p className="small" role="status">{warn}</p>
    <button type="button" className="commit" onClick={() => {
      const alias = name.trim();
      if (!alias || alias.length > 48) { setWarn('Kaynağa kısa bir ad ver.'); return; }
      if (taken(alias)) { setWarn('Bu ad kullanılıyor. Farklı bir ad seç.'); return; }
      save({ type, name: alias, method: m, zone });
    }}>Planı kaydet</button>
    <Choice text="Vazgeç" extra="" onClick={cancel} />
    {remove && <Choice text={confirm ? 'Kaldırmayı onayla' : 'Plandan kaldır'} extra="" onClick={() => (confirm ? remove() : setConfirm(true))} />}
  </>;
}
export type { Model };

const SOURCE = 'https://github.com/doganersrm/izvelum';
const KANAL: Record<string, string> = { kararli: 'kararlı', deneme: 'deneme' };
/** Sürüm ve pilot bildirimi: sorun bildirirken sürüm buradan okunur. */
function About() {
  const [info, setInfo] = useState<VersionInfo | null>(null);
  useEffect(() => { let live = true; version().then((r) => { if (live) setInfo(r); }).catch(() => {}); return () => { live = false; }; }, []);
  const b = info?.build;
  return <div className="about-box">
    <p className="small"><b>{`Sürüm ${info?.version ?? '…'}`}</b>{b ? ` · ${b.ad}${b.kanal ? ` · ${KANAL[b.kanal] ?? b.kanal} kanal` : ''}${b.tarih ? ` · ${b.tarih.slice(0, 10)}` : ''}` : ''}</p>
    <p className="small">Pilot sürümdür; garanti verilmez. Olaylar bir kişi hakkında karar vermeden önce incelenmelidir. Sorun bildirmek için sunucuda <code>npm run service:support</code> ile destek paketi hazırlayın.</p>
    <p className="small">{'Özgür yazılımdır: GNU AGPL-3.0 lisansıyla dağıtılır. Kaynak kodu ve lisans: '}<a href={SOURCE} target="_blank" rel="noopener noreferrer">github.com/doganersrm/izvelum</a></p>
  </div>;
}
