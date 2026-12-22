// Bağlantılar penceresi: bir cihazın seçili zaman aralığında hangi programla, hangi adrese, hangi porttan ne kadar veri
// gönderip aldığı ve hangi alan adlarını sorduğu. Veri ajanın 15 dakikalık ayrıntı kaydından gelir.
import { useEffect, useMemo, useState } from 'react';
import type { Flow, TrafficFlow, TrafficResponse } from '../../shared/contracts.ts';
import type { MapFlow } from './engine/flowmap.ts';
import * as api from './api.ts';
import { clock, longDate } from './model.ts';

/** Pencereye taşınan hedef: cihaz, gün (model.days içindeki sıra) ve 15 dakikalık aralık. */
export type TrafficTarget = { id: number; name: string; day: number; k: number; filter?: TrafficFilter };
/** Pencerenin açılışta uygulanacak süzgeci: olay haritasında tıklanan hedef yalnız o 15 dakikada gösterilir. */
export type TrafficFilter = { scope?: 'slot' | 'hour'; field?: 'all' | 'process' | 'target' | 'port' | 'proto'; text?: string };
type Scope = 'slot' | 'hour' | 'day' | 'week';
type View = 'flows' | 'apps' | 'dns';
const SCOPES: Array<[Scope, string]> = [['slot', '15 dk'], ['hour', '1 saat'], ['day', 'Gün'], ['week', '7 gün']];
const VIEWS: Array<[View, string]> = [['flows', 'Bağlantılar'], ['apps', 'Programlar'], ['dns', 'Alan adları']];
const OFFSET = 3 * 3_600_000, SLOT = 900_000, DAY = 86_400_000;

export const bytes = (n: number) => n >= 1e9 ? (n / 1e9).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' GB'
  : n >= 1e6 ? (n / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB'
  : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });

function range(dayIso: string, k: number, scope: Scope): [number, number, string] {
  const start = Date.parse(dayIso + 'T00:00:00Z') - OFFSET;
  if (scope === 'slot') return [start + k * SLOT, start + (k + 1) * SLOT, `${clock(k)}–${clock(k + 1)}`];
  if (scope === 'hour') { const h = Math.floor(k / 4); return [start + h * 4 * SLOT, start + (h + 1) * 4 * SLOT, `${clock(h * 4)}–${clock(h * 4 + 4)}`]; }
  if (scope === 'day') return [start, start + DAY, 'bütün gün'];
  return [start - 6 * DAY, start + DAY, 'son 7 gün'];
}

export function Traffic({ target, days }: { target: TrafficTarget; days: string[] }) {
  const [scope, setScope] = useState<Scope>(target.filter?.scope ?? 'hour'), [view, setView] = useState<View>('flows');
  const [data, setData] = useState<TrafficResponse | null>(null), [err, setErr] = useState(''), [q, setQ] = useState(target.filter?.text ?? '');
  const [field, setField] = useState<Field>(target.filter?.field ?? 'all'), [sort, setSort] = useState<Sort | null>(null);
  const dayIso = days[target.day] ?? days[days.length - 1] ?? '';
  const [from, to, label] = range(dayIso, target.k, scope);
  useEffect(() => {
    let live = true; setErr('');
    api.traffic(target.id, new Date(from).toISOString(), new Date(to).toISOString()).then((r) => { if (live) setData(r); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [target.id, from, to]);

  const norm = (s: string) => s.toLocaleLowerCase('tr');
  const needle = norm(q.trim());
  // Sütun seçilince yalnız o sütunda aranır. Port tam eşleşir; virgülle birden çok port yazılabilir (22, 3389).
  const flows = useMemo(() => {
    const ports = field === 'port' ? needle.split(/[\s,]+/).filter(Boolean) : [];
    const hit = (f: TrafficFlow) => {
      if (!needle) return true;
      if (field === 'port') return ports.includes(String(f.port));
      if (field === 'process') return norm(f.process).includes(needle);
      if (field === 'target') return norm(`${f.dst} ${f.host ?? ''}`).includes(needle);
      if (field === 'proto') return norm(f.proto) === needle;
      return norm(`${f.process} ${f.dst} ${f.host ?? ''} ${f.port} ${f.proto}`).includes(needle);
    };
    return sortRows((data?.flows ?? []).filter(hit), sort?.view === 'flows' ? sort : null, FLOW_KEYS);
  }, [data, needle, field, sort]);
  const apps = useMemo(() => {
    const m = new Map<string, { name: string; out: number; in: number; conns: number; dsts: Set<string> }>();
    for (const f of flows) {
      const key = f.process || '—', a = m.get(key) ?? { name: key, out: 0, in: 0, conns: 0, dsts: new Set<string>() };
      a.out += f.out; a.in += f.in; a.conns += f.conns; a.dsts.add(f.dst); m.set(key, a);
    }
    const list = [...m.values()].sort((x, y) => y.out - x.out);
    return sortRows(list, sort?.view === 'apps' ? sort : null, APP_KEYS);
  }, [flows, sort]);
  const dns = sortRows((data?.dns ?? []).filter((d) => !needle || field === 'all' || field === 'target' ? !needle || norm(d.name).includes(needle) : true),
    sort?.view === 'dns' ? sort : null, DNS_KEYS);
  // Başlığa her tıklama: azalan → artan → varsayılan (metin sütunlarında önce artan).
  const head = (v: View, key: string, label: string, num = false) => {
    const on = sort?.view === v && sort.key === key;
    const next = () => setSort(!on ? { view: v, key, dir: num ? -1 : 1 } : sort!.dir === (num ? -1 : 1) ? { view: v, key, dir: num ? 1 : -1 } : null);
    return <button type="button" className={'th' + (num ? ' num' : '') + (on ? ' on' : '')} onClick={next} aria-label={`${label} sütununa göre sırala`}>
      {label}<i aria-hidden="true">{on ? (sort!.dir === 1 ? '▲' : '▼') : '↕'}</i></button>;
  };
  const max = Math.max(1, ...flows.map((f) => f.out)), maxApp = Math.max(1, ...apps.map((a) => a.out));
  const t = data?.totals;

  return <div className="traffic">
    <p className="traffic-sub">{`${target.name} · ${longDate(dayIso)} · ${label}`}</p>
    <div className="traffic-bar">
      <div className="seg" role="tablist" aria-label="Zaman aralığı">
        {SCOPES.map(([s, l]) => <button key={s} type="button" role="tab" aria-selected={scope === s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>{l}</button>)}
      </div>
      <div className="tsearch">
        <select aria-label="Aranacak sütun" value={field} onChange={(e) => setField(e.target.value as Field)}>
          {FIELDS.map(([f, l]) => <option key={f} value={f}>{l}</option>)}
        </select>
        <input type="search" placeholder={FIELDS.find(([f]) => f === field)![2]} aria-label="Bağlantılarda ara" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
    </div>
    {t && <div className="traffic-sum">
      <span><b>{bytes(t.out)}</b>giden</span><span><b>{bytes(t.in)}</b>gelen</span>
      <span><b>{t.conns.toLocaleString('tr-TR')}</b>bağlantı</span><span><b>{apps.length}</b>program</span><span><b>{new Set((data?.flows ?? []).map((f) => f.dst)).size}</b>adres</span>
    </div>}
    <div className="seg traffic-views" role="tablist" aria-label="Görünüm">
      {VIEWS.map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
        {l}<em>{v === 'flows' ? flows.length : v === 'apps' ? apps.length : dns.length}</em></button>)}
    </div>
    {err && <p className="form-err" role="alert">{err}</p>}
    {!data && !err && <p className="small">Yükleniyor…</p>}
    {data?.source === 'summary' && <p className="small">Bu aralık için program ayrıntısı yok; 15 dakikalık özetteki en büyük hedefler gösteriliyor.</p>}
    {data && view === 'flows' && (flows.length ? <div className="ttable" role="table" aria-label="Bağlantılar">
      <div className="trow thead" role="row">{head('flows', 'process', 'Program')}{head('flows', 'target', 'Hedef')}{head('flows', 'port', 'Port')}{head('flows', 'out', 'Giden', true)}{head('flows', 'in', 'Gelen', true)}{head('flows', 'conns', 'Bağl.', true)}</div>
      {flows.map((f) => <FlowRow key={`${f.process}|${f.dst}|${f.port}|${f.proto}`} f={f} max={max} onApp={(p) => { setField('process'); setQ(p); }} />)}
    </div> : <p className="small">{q ? 'Aramayla eşleşen bağlantı yok.' : 'Bu aralıkta bağlantı yok.'}</p>)}
    {data && view === 'apps' && (apps.length ? <div className="ttable apps" role="table" aria-label="Programlar">
      <div className="trow thead" role="row">{head('apps', 'name', 'Program')}{head('apps', 'dsts', 'Adres', true)}{head('apps', 'out', 'Giden', true)}{head('apps', 'in', 'Gelen', true)}{head('apps', 'conns', 'Bağl.', true)}</div>
      {apps.map((a) => <button key={a.name} type="button" className="trow" role="row" title="Bu programın bağlantılarını göster" onClick={() => { setField('process'); setQ(a.name === '—' ? '' : a.name); setView('flows'); }}>
        <span className="cell-main"><b>{a.name}</b><i className="meter" style={{ width: `${(a.out / maxApp) * 100}%` }} /></span>
        <span className="num">{a.dsts.size}</span><span className="num">{bytes(a.out)}</span><span className="num">{bytes(a.in)}</span><span className="num">{a.conns.toLocaleString('tr-TR')}</span>
      </button>)}
    </div> : <p className="small">Bu aralıkta program kaydı yok.</p>)}
    {data && view === 'dns' && (dns.length ? <div className="ttable dns" role="table" aria-label="Alan adları">
      <div className="trow thead" role="row">{head('dns', 'name', 'Alan adı')}{head('dns', 'count', 'Sorgu', true)}</div>
      {dns.map((d) => <button key={d.name} type="button" className="trow" role="row" title="Bu alan adına giden bağlantıları göster" onClick={() => { setField('target'); setQ(d.name); setView('flows'); }}>
        <span className="cell-main"><b>{d.name}</b></span><span className="num">{d.count.toLocaleString('tr-TR')}</span>
      </button>)}
    </div> : <p className="small">Bu aralıkta alan adı sorgusu yok.</p>)}
  </div>;
}

type Field = 'all' | 'process' | 'target' | 'port' | 'proto';
const FIELDS: Array<[Field, string, string]> = [['all', 'Tüm sütunlar', 'Program, adres, alan adı ya da port ara'], ['process', 'Program', 'Program adı, ör. chrome'],
  ['target', 'Hedef', 'IP ya da alan adı'], ['port', 'Port', 'Port numarası, ör. 22 ya da 22, 3389'], ['proto', 'Protokol', 'tcp ya da udp']];
type Sort = { view: View; key: string; dir: 1 | -1 };
type Key<T> = (x: T) => string | number;
const FLOW_KEYS: Record<string, Key<TrafficFlow>> = { process: (f) => f.process, target: (f) => f.host ?? f.dst, port: (f) => f.port, out: (f) => f.out, in: (f) => f.in, conns: (f) => f.conns };
const APP_KEYS: Record<string, Key<{ name: string; out: number; in: number; conns: number; dsts: Set<string> }>> = { name: (a) => a.name, dsts: (a) => a.dsts.size, out: (a) => a.out, in: (a) => a.in, conns: (a) => a.conns };
const DNS_KEYS: Record<string, Key<{ name: string; count: number }>> = { name: (d) => d.name, count: (d) => d.count };
function sortRows<T>(rows: T[], sort: Sort | null, keys: Record<string, Key<T>>): T[] {
  const key = sort && keys[sort.key]; if (!sort || !key) return rows;
  return [...rows].sort((a, b) => { const x = key(a), y = key(b); return sort.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr')); });
}

function FlowRow({ f, max, onApp }: { f: TrafficFlow; max: number; onApp: (p: string) => void }) {
  return <div className="trow" role="row">
    <span className="cell-main">{f.process ? <button type="button" className="linkish" title="Bu programa göre süz" onClick={() => onApp(f.process)}><b>{f.process}</b></button> : <b>—</b>}
      <i className="meter" style={{ width: `${(f.out / max) * 100}%` }} /></span>
    <span className="cell-dst">{f.host ? <><b>{f.host}</b><small>{f.dst}</small></> : <b>{f.dst}</b>}<small>{`${hhmm(f.first)}–${hhmm(f.last)}`}</small></span>
    <span className="mono">{`${f.proto.toUpperCase()} ${f.port}`}</span>
    <span className="num">{bytes(f.out)}</span><span className="num">{f.in ? bytes(f.in) : '—'}</span><span className="num">{f.conns ? f.conns.toLocaleString('tr-TR') : '—'}</span>
  </div>;
}

export const TRAFFIC_HELP = 'Ajan her 15 dakikada hangi programın hangi adrese, hangi porttan ne kadar veri gönderip aldığını kaydeder. Program ya da alan adına tıklayınca bağlantılar ona göre süzülür.';

const PORTS: Record<string, string> = {
  'tcp/443': 'HTTPS', 'udp/443': 'QUIC', 'tcp/80': 'HTTP', 'udp/53': 'DNS', 'tcp/53': 'DNS', 'tcp/445': 'SMB', 'tcp/3389': 'RDP', 'tcp/22': 'SSH',
  'tcp/25': 'SMTP', 'tcp/587': 'SMTP', 'tcp/993': 'IMAPS', 'tcp/389': 'LDAP', 'tcp/636': 'LDAPS', 'tcp/88': 'Kerberos', 'udp/123': 'NTP',
  'tcp/1433': 'SQL Server', 'tcp/3306': 'MySQL', 'udp/3478': 'Teams', 'tcp/135': 'RPC', 'udp/137': 'NetBIOS', 'tcp/9100': 'Yazıcı'
};
/** Port ve protokolü okunur servis adına çevirir: "HTTPS 443", "UDP 3478". */
export const serviceName = (proto: string, port: number) => `${PORTS[`${proto.toLowerCase()}/${port}`] ?? proto.toUpperCase()} ${port}`;

/** Seçili 15 dakikada kullanılan servisler, gönderime göre çoktan aza. Yüklenirken null; ayrıntı yoksa boş dizi. */
export function useSlotServices(deviceId: number, dayIso: string | undefined, k: number): string[] | null {
  const [state, setState] = useState<{ key: string; list: string[] } | null>(null);
  const key = `${deviceId}/${dayIso}/${k}`;
  useEffect(() => {
    if (!dayIso) return;
    let live = true;
    const [from, to] = range(dayIso, k, 'slot');
    api.traffic(deviceId, new Date(from).toISOString(), new Date(to).toISOString()).then((r) => {
      const sum = new Map<string, number>();
      for (const f of r.flows) { const s = serviceName(f.proto, f.port); sum.set(s, (sum.get(s) ?? 0) + f.out + f.in); }
      if (live) setState({ key, list: [...sum].sort((a, b) => b[1] - a[1]).map(([s]) => s) });
    }, () => { if (live) setState({ key, list: [] }); });
    return () => { live = false; };
  }, [key]);
  return state?.key === key ? state.list : null;
}

/** Olay aralığının (başlangıçtan itibaren 15 dakika) tüm bağlantıları. Yüklenirken null; ayrıntı yoksa boş dizi. */
export function useEventFlows(deviceId: number, startIso: string): TrafficFlow[] | null {
  const [state, setState] = useState<{ key: string; list: TrafficFlow[] } | null>(null);
  const key = `${deviceId}/${startIso}`;
  useEffect(() => {
    let live = true;
    const from = Date.parse(startIso);
    api.traffic(deviceId, new Date(from).toISOString(), new Date(from + SLOT).toISOString())
      .then((r) => { if (live) setState({ key, list: r.flows }); }, () => { if (live) setState({ key, list: [] }); });
    return () => { live = false; };
  }, [key]);
  return state?.key === key ? state.list : null;
}

/** Haritanın düğümleri: ayrıntı varsa gerçek bağlantılar, yoksa (ya da yüklenirken) olayın özet akışları. */
export function eventMapFlows(detail: TrafficFlow[] | null, summary: Flow[]): MapFlow[] {
  if (detail && detail.length) return detail.map((f) => ({ label: f.host || f.dst, dst: f.dst, process: f.process, proto: f.proto, port: f.port, out: f.out, in: f.in, conns: f.conns }));
  return summary.map((f) => ({ label: f.host || f.dst, dst: f.dst, process: '', proto: f.proto, port: f.port, out: f.bytes_out, in: 0, conns: 0 }));
}
/** Olayın yerel günü model.days içinde kaçıncı sırada (bulunamazsa son gün). */
export function eventDay(days: string[], startIso: string): number {
  const i = days.indexOf(new Date(Date.parse(startIso) + OFFSET).toISOString().slice(0, 10));
  return i < 0 ? days.length - 1 : i;
}
/** Harita başlığı için özet: hedef, program ve bağlantı sayısı. */
export function mapSummary(flows: MapFlow[]): { targets: number; programs: number; conns: number } {
  return { targets: new Set(flows.map((f) => f.label)).size, programs: new Set(flows.map((f) => f.process).filter(Boolean)).size, conns: flows.reduce((a, f) => a + f.conns, 0) };
}
