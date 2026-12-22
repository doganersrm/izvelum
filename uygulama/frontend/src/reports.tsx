// Raporlar: son 7 ya da 30 günün etkileşimli özeti. Sayfa akışlı yerleşimdir; yüksekliği içeriğe göre ölçülüp çerçeveye bildirilir.
// Gün seçimi grafikler arasında ortaktır: çubuğa ya da ısı haritasındaki satıra tıklamak sağdaki gün ayrıntısını değiştirir.
// Öncelik halkasındaki dilim ya da etiket olay listesini süzer. Animasyonlar hareket düğmesiyle durur.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ReportResponse } from '../../shared/contracts.ts';
import * as api from './api.ts';
import { longDate, dayLabel, clock, waitText } from './model.ts';
import { bytes } from './traffic.tsx';
import { downloadReport } from './reportdoc.ts';
import { useUi } from './Stage.tsx';
import { Icon } from './ui.tsx';
import { Title, type Ctx } from './screens/common.tsx';

type Prio = 'Yüksek' | 'Orta' | 'Düşük';
const PRIO_VAR: Record<string, string> = { 'Yüksek': 'var(--p-high)', 'Orta': 'var(--p-mid)', 'Düşük': 'var(--p-low)' };
const WEEKDAY = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const localTime = (iso: string) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const delay = (i: number, step = 40, base = 0): CSSProperties => ({ animationDelay: `${base + i * step}ms` });
const hourText = (h: number) => `${clock(h * 4)}–${clock(h * 4 + 4)}`;

/** Sayıyı sıfırdan hedefe yumuşakça sayar; hareket kapalıysa doğrudan hedefi verir. */
function useCount(value: number, motion: boolean, ms = 1100): number {
  const [n, setN] = useState(motion ? 0 : value);
  useEffect(() => {
    if (!motion) { setN(value); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (t: number) => { const q = Math.min(1, (t - t0) / ms); setN(value * (1 - (1 - q) ** 3)); if (q < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, motion, ms]);
  return n;
}

function Delta({ cur, prev, days }: { cur: number; prev: number; days: number }) {
  if (prev <= 0) return <span className="rp-delta flat" title="Önceki dönemde veri yok">önceki dönemde veri yok</span>;
  const d = Math.round(((cur - prev) / prev) * 100);
  return <span className={'rp-delta ' + (d > 0 ? 'up' : d < 0 ? 'down' : 'flat')}>
    <Icon name={d > 0 ? 'ArrowUpRight' : d < 0 ? 'ArrowDownRight' : 'MoveRight'} size={13} />{`%${Math.abs(d)}`}<small>{`önceki ${days} güne göre`}</small>
  </span>;
}

function Ring({ value, total, size = 62, color = 'var(--p-sea)' }: { value: number; total: number; size?: number; color?: string }) {
  const p = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return <svg className="rp-ring" width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="15.5" pathLength={100} className="rp-ring-bg" />
    <circle cx="18" cy="18" r="15.5" pathLength={100} className="rp-ring-arc" style={{ stroke: color, strokeDashoffset: 100 - p }} />
    <text x="18" y="21" textAnchor="middle">{`%${Math.round(p)}`}</text>
  </svg>;
}

/** İmleç ipucu: kartın içinde, üzerine gelinen öğenin üstünde. */
type Tip = { x: number; y: number; lines: ReactNode[] } | null;
const TipBox = ({ tip }: { tip: Tip }) => tip ? <div className="rp-tip" style={{ left: tip.x, top: tip.y }} role="status">{tip.lines.map((l, i) => <div key={i}>{l}</div>)}</div> : null;
function tipAt(card: HTMLElement | null, el: Element, lines: ReactNode[]): Tip {
  if (!card) return null;
  const c = card.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: Math.min(Math.max(r.left + r.width / 2 - c.left, 100), c.width - 100), y: r.top - c.top - 8, lines };
}

/** Toplam gönderim kartındaki alan grafiği: çizgi soldan sağa çizilir, seçili gün işaretlenir. */
function Area({ daily, sel }: { daily: ReportResponse['daily']; sel: number }) {
  const W = 520, H = 96, n = daily.length, max = Math.max(1, ...daily.map((d) => d.bytes));
  const pts = daily.map((d, i) => [n > 1 ? (i / (n - 1)) * W : W / 2, H - 6 - (d.bytes / max) * (H - 16)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const s = pts[sel];
  return <svg className="rp-area" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="rp-area-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--p-sea)" stopOpacity=".38" /><stop offset="1" stopColor="var(--p-sea)" stopOpacity="0" /></linearGradient></defs>
    <path className="rp-area-fill" d={`${line}L${W},${H}L0,${H}Z`} fill="url(#rp-area-g)" />
    <path className="rp-area-line" d={line} pathLength={1} fill="none" stroke="var(--p-sea)" strokeWidth="2.2" />
    {s && <line className="rp-area-sel" x1={s[0]} x2={s[0]} y1={0} y2={H} stroke="var(--p-orange)" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
  </svg>;
}

export function Reports({ ctx, mobile = false, onHeight }: { ctx: Ctx; mobile?: boolean; onHeight: (h: number) => void }) {
  const { motion } = useUi();
  const [days, setDays] = useState<7 | 30>(7), [data, setData] = useState<ReportResponse | null>(null), [err, setErr] = useState('');
  const [sel, setSel] = useState(-1), [tab, setTab] = useState<'devices' | 'programs' | 'domains'>('devices');
  const [prio, setPrio] = useState<Prio | null>(null), [hoverPrio, setHoverPrio] = useState<Prio | null>(null);
  const [tip, setTip] = useState<{ card: string; tip: Tip }>({ card: '', tip: null }), [pdf, setPdf] = useState<'idle' | 'busy' | 'error'>('idle');
  const box = useRef<HTMLDivElement>(null), cards = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    let live = true; setErr('');
    api.reports(days).then((r) => { if (live) setData(r); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [days, ctx.model.updated]);
  // Yeni veri: en yoğun gün seçili gelir.
  useEffect(() => {
    if (!data) return;
    let best = 0; data.daily.forEach((d, i) => { if (d.bytes > data.daily[best]!.bytes) best = i; });
    setSel(best); setPrio(null);
  }, [data]);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const report = () => onHeight(el.offsetTop + el.offsetHeight + (mobile ? 40 : 110));
    report();
    const ro = new ResizeObserver(report); ro.observe(el);
    return () => ro.disconnect();
  }, [mobile, onHeight]);

  const t = data?.totals;
  const total = useCount(t?.bytesOut ?? 0, motion), active = useCount(t?.activeDevices ?? 0, motion), evCount = useCount(t?.events ?? 0, motion);
  const decCount = useCount(t?.decisions ?? 0, motion), notes = useCount(t?.notifications ?? 0, motion);
  const period = data ? `${longDate(data.daily[0]?.day)} – ${longDate(data.daily[data.daily.length - 1]?.day)}` : '';
  const show = (card: string) => (el: Element, lines: ReactNode[]) => setTip({ card, tip: tipAt(cards.current[card] ?? null, el, lines) });
  const hide = () => setTip({ card: '', tip: null });
  const ref = (k: string) => (el: HTMLElement | null) => { cards.current[k] = el; };

  const derived = useMemo(() => {
    if (!data) return null;
    const maxDay = Math.max(1, ...data.daily.map((d) => d.bytes));
    const hourTotals = Array.from({ length: 24 }, (_, h) => data.hours.reduce((s, row) => s + (row[h] ?? 0), 0));
    const maxCell = Math.max(1, ...data.hours.flat()), maxHour = Math.max(1, ...hourTotals);
    const peakHour = hourTotals.indexOf(Math.max(...hourTotals));
    const avg = data.totals.bytesOut / Math.max(1, data.daily.length);
    const prioTotal = data.priorities.reduce((s, p) => s + p.count, 0);
    return { maxDay, hourTotals, maxCell, maxHour, peakHour, avg, prioTotal };
  }, [data]);

  const day = data && sel >= 0 ? data.daily[sel] : undefined;
  const lists = data ? {
    devices: data.topDevices.map((d) => ({ name: d.name, sub: d.events ? `${d.zone} · ${d.events} olay` : d.zone, bytes: d.bytes, go: (() => ctx.go({ view: 'profile', id: d.id })) as (() => void) | undefined })),
    programs: data.programs.map((p) => ({ name: p.name, sub: `${p.devices} cihazda`, bytes: p.bytes, go: undefined as (() => void) | undefined })),
    domains: data.domains.map((p) => ({ name: p.name, sub: `${p.devices} cihazdan`, bytes: p.bytes, go: undefined as (() => void) | undefined }))
  } : null;
  const TABS: Array<['devices' | 'programs' | 'domains', string]> = [['devices', 'Cihazlar'], ['programs', 'Programlar'], ['domains', 'Alan adları']];
  const events = data ? data.topEvents.filter((e) => !prio || e.priority === prio) : [];
  const step = days === 7 ? 70 : 22;

  return <>
    {mobile ? <h1 className="rp-mtitle">Ağ <em>raporu</em></h1> : <Title a="Ağ" b="raporu" x={64} y={159} />}
    <div ref={box} className={'report' + (mobile ? ' mobile' : '') + (motion ? '' : ' still')} style={mobile ? { left: 16, top: 170, width: 358 } : { left: 64, top: 200, width: 1312 }}>
      <div className="rp-head">
        <div className="rp-seg" role="group" aria-label="Dönem">
          <i className="rp-thumb" style={{ transform: `translateX(${days === 7 ? 0 : 100}%)` }} />
          {([7, 30] as const).map((d) => <button key={d} type="button" className={days === d ? 'on' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{`Son ${d} gün`}</button>)}
        </div>
        <span className="rp-period"><Icon name="CalendarDays" size={16} />{period}</span>
        <button type="button" className="rp-pdf" disabled={!data || pdf === 'busy'} aria-busy={pdf === 'busy'} title="A4 rapor belgesini PDF dosyası olarak indirir"
          onClick={() => { if (!data) return; setPdf('busy'); downloadReport(data, ctx.me.displayName).then(() => setPdf('idle'), (err: unknown) => { console.error('PDF', err); setPdf('error'); }); }}>
          <Icon name={pdf === 'busy' ? 'Clock3' : 'ArrowDownToLine'} size={17} />{pdf === 'busy' ? 'Hazırlanıyor…' : pdf === 'error' ? 'Tekrar dene' : 'PDF indir'}</button>
      </div>
      {err && <p className="rp-empty" role="alert">{err}</p>}
      {!data && !err && <div className="rp-loading" aria-label="Rapor hazırlanıyor"><i /><i /><i /></div>}
      {data && derived && lists && <div className="rp-body" key={`${days}/${data.from}`}>
        {/* Özet: toplam gönderim ve dört gösterge */}
        <section className="rp-hero" aria-label="Özet">
          <div className="rp-card rp-total rp-in" style={delay(0)}>
            <span className="rp-label">Toplam gönderim</span>
            <b className="rp-big">{bytes(Math.round(total))}</b>
            <Delta cur={data.totals.bytesOut} prev={data.previous.bytesOut} days={days} />
            <Area daily={data.daily} sel={sel} />
            <p className="rp-caption">{`Günlük ortalama ${bytes(Math.round(derived.avg))} · en yoğun saat ${hourText(derived.peakHour)}`}</p>
          </div>
          <div className="rp-tiles">
            <div className="rp-card rp-tile rp-in" style={delay(1, 70)}>
              <Ring value={data.totals.activeDevices} total={data.totals.devices} />
              <div><span className="rp-label">Veri gönderen cihaz</span><b>{`${Math.round(active)} / ${data.totals.devices}`}</b><small>en az bir aralıkta</small></div>
            </div>
            <div className="rp-card rp-tile rp-in" style={delay(2, 70)}>
              <div className="rp-mini-stack" aria-hidden="true">{data.priorities.map((p) => <i key={p.priority} style={{ flexGrow: p.count || 0.001, background: PRIO_VAR[p.priority] }} />)}</div>
              <div><span className="rp-label">Açılan olay</span><b>{Math.round(evCount)}</b><Delta cur={data.totals.events} prev={data.previous.events} days={days} /></div>
            </div>
            <div className="rp-card rp-tile rp-in" style={delay(3, 70)}>
              <Ring value={data.totals.decisions} total={data.totals.events} color="var(--p-mid)" />
              <div><span className="rp-label">Analist kararı</span><b>{Math.round(decCount)}</b><small>{`olayların %${pct(data.totals.decisions, data.totals.events)}'i karara bağlandı`}</small></div>
            </div>
            <div className="rp-card rp-tile rp-in" style={delay(4, 70)}>
              <span className="rp-icon"><Icon name="Zap" size={22} /></span>
              <div><span className="rp-label">Bildirim</span><b>{Math.round(notes)}</b><small>alarm kurallarından</small></div>
            </div>
          </div>
        </section>

        {/* Günlük gönderim ve seçili gün */}
        <div className="rp-row two">
          <section className="rp-card rp-in rp-rel" style={delay(5, 70)} aria-labelledby="rp-daily" ref={ref('daily')}>
            <header className="rp-card-head"><h2 id="rp-daily">Günlük gönderim</h2><span className="rp-hint">Ayrıntı için bir güne tıklayın</span></header>
            <div className="rp-chart">
              <div className="rp-grid" aria-hidden="true">{[1, 0.5, 0].map((f) => <span key={f} style={{ bottom: `${f * 100}%` }}><em>{f ? bytes(Math.round(derived.maxDay * f)) : ''}</em></span>)}</div>
              <div className="rp-cols" role="listbox" aria-label="Günler">
                {data.daily.map((d, i) => <button key={d.day} type="button" role="option" aria-selected={i === sel} className={'rp-col' + (i === sel ? ' on' : '')}
                  aria-label={`${longDate(d.day)}: ${bytes(d.bytes)}, ${d.events} olay`} onClick={() => setSel(i)}
                  onMouseEnter={(e) => show('daily')(e.currentTarget.querySelector('.rp-bar') ?? e.currentTarget, [<b key="d">{longDate(d.day)}</b>, `${bytes(d.bytes)} · ${d.devices} cihaz`, d.events ? `${d.events} olay açıldı` : 'olay yok'])} onMouseLeave={hide}>
                  <i className="rp-bar" style={{ height: `${Math.max(0.6, (d.bytes / derived.maxDay) * 100)}%`, ...delay(i, step, 250) }}>
                    {d.events > 0 && <em className="rp-badge" style={delay(i, step, 800)}>{d.events}</em>}
                  </i>
                  <small>{days === 7 || i % 5 === 0 || i === data.daily.length - 1 ? (mobile ? String(Number(d.day.slice(8))) : dayLabel(d.day)) : ''}</small>
                </button>)}
              </div>
            </div>
            <p className="rp-legend"><i className="rp-key-bar" />Gönderim<em className="rp-badge">3</em>O gün açılan olay</p>
            {tip.card === 'daily' && <TipBox tip={tip.tip} />}
          </section>
          {day && <section className="rp-card rp-day rp-in" style={delay(6, 70)} aria-live="polite" aria-labelledby="rp-day">
            <div key={day.day} className="rp-swap">
              <span className="rp-label">{WEEKDAY[new Date(day.day + 'T12:00:00Z').getUTCDay()]}</span>
              <h2 id="rp-day">{longDate(day.day)}</h2>
              <b className="rp-big sm">{bytes(day.bytes)}</b>
              <div className="rp-share"><i style={{ width: `${pct(day.bytes, data.totals.bytesOut)}%` }} /></div>
              <p className="rp-caption">{`Dönem gönderiminin %${pct(day.bytes, data.totals.bytesOut)}'i · ${day.devices} cihaz · ${day.events} olay`}</p>
              <h3>O günün en çok gönderenleri</h3>
              {day.top.length ? <ol className="rp-rank">{day.top.map((x, i) => <li key={x.id} style={delay(i, 60)}>
                <button type="button" onClick={() => ctx.go({ view: 'profile', id: x.id })}><span className="n">{i + 1}</span><span className="name">{x.name}</span><span className="v">{bytes(x.bytes)}</span>
                  <i style={{ width: `${pct(x.bytes, day.top[0]!.bytes)}%`, ...delay(i, 60, 100) }} /></button>
              </li>)}</ol> : <p className="rp-empty">Bu gün veri yok.</p>}
              <div className="rp-daynav">
                <button type="button" className="circle-btn" aria-label="Önceki gün" disabled={sel <= 0} onClick={() => setSel(sel - 1)}><Icon name="ChevronLeft" size={16} /></button>
                <span>{`${sel + 1} / ${data.daily.length}`}</span>
                <button type="button" className="circle-btn" aria-label="Sonraki gün" disabled={sel >= data.daily.length - 1} onClick={() => setSel(sel + 1)}><Icon name="ChevronRight" size={16} /></button>
              </div>
            </div>
          </section>}
        </div>

        {/* Saatlik yoğunluk */}
        <section className="rp-card rp-in rp-rel" style={delay(7, 70)} aria-labelledby="rp-heat" ref={ref('heat')}>
          <header className="rp-card-head"><h2 id="rp-heat">Saatlik yoğunluk</h2>
            <span className="rp-hint">{`En yoğun saat ${hourText(derived.peakHour)} · satıra tıklayarak günü seçin`}</span></header>
          <div className={'rp-heat' + (days === 30 ? ' dense' : '')} role="grid" aria-label="Gün ve saate göre gönderim">
            {data.hours.map((row, r) => <div key={r} role="row" className={'rp-hrow' + (r === sel ? ' on' : '')} onClick={() => setSel(r)}>
              <span className="rp-hday">{days === 7 || r % 3 === 0 || r === sel ? dayLabel(data.daily[r]!.day) : ''}</span>
              {row.map((b, h) => { const f = b / derived.maxCell; return <i key={h} role="gridcell" aria-label={`${dayLabel(data.daily[r]!.day)} ${clock(h * 4)}: ${bytes(b)}`}
                style={{ background: b ? `color-mix(in srgb, var(--p-orange) ${Math.round(Math.max(0, f - 0.55) * 200)}%, color-mix(in srgb, var(--p-sea) ${Math.round(18 + f * 82)}%, var(--p-pale)))` : undefined, ...delay(h + r, 14, 300) }}
                onMouseEnter={(e) => show('heat')(e.currentTarget, [<b key="d">{`${longDate(data.daily[r]!.day)} · ${hourText(h)}`}</b>, b ? bytes(b) : 'gönderim yok'])} onMouseLeave={hide} />; })}
            </div>)}
            <div className="rp-hrow rp-hprofile" aria-hidden="true"><span className="rp-hday">Toplam</span>
              {derived.hourTotals.map((b, h) => <i key={h} className={h === derived.peakHour ? 'peak' : ''}><u style={{ height: `${Math.max(4, (b / derived.maxHour) * 100)}%`, ...delay(h, 25, 500) }} /></i>)}
            </div>
            <div className="rp-hrow rp-haxis" aria-hidden="true"><span className="rp-hday" />{Array.from({ length: 24 }, (_, h) => <i key={h}>{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</i>)}</div>
          </div>
          {tip.card === 'heat' && <TipBox tip={tip.tip} />}
        </section>

        {/* En çok gönderenler ve olay dağılımı */}
        <div className="rp-row two even">
          <section className="rp-card rp-in" style={delay(8, 70)} aria-labelledby="rp-top">
            <header className="rp-card-head"><h2 id="rp-top">En çok gönderenler</h2>
              <div className="rp-tabs" role="tablist" aria-label="Liste">
                {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}
                <i className="rp-tabline" style={{ transform: `translateX(${TABS.findIndex(([k]) => k === tab) * 100}%)` }} />
              </div>
            </header>
            {lists[tab].length ? <ol className="rp-rank big" key={tab}>{lists[tab].map((x, i) => { const body = <>
              <span className="n">{String(i + 1).padStart(2, '0')}</span><span className="name">{x.name}<small>{x.sub}</small></span>
              <span className="v">{bytes(x.bytes)}<small>{`%${pct(x.bytes, data.totals.bytesOut)}`}</small></span><i style={{ width: `${Math.max(1.5, pct(x.bytes, lists[tab][0]!.bytes))}%`, ...delay(i, 55, 120) }} /></>;
              return <li key={x.name} style={delay(i, 55)}>{x.go ? <button type="button" onClick={x.go}>{body}</button> : <div>{body}</div>}</li>; })}</ol>
              : <p className="rp-empty">{tab === 'devices' ? 'Bu dönemde veri yok.' : 'Program ve alan adı bilgisi ajanlı bilgisayarlardan gelir; bu dönemde kayıt yok.'}</p>}
          </section>
          <section className="rp-card rp-in" style={delay(9, 70)} aria-labelledby="rp-prio">
            <header className="rp-card-head"><h2 id="rp-prio">Olay dağılımı</h2>{prio && <button type="button" className="rp-clear" onClick={() => setPrio(null)}>Süzgeci kaldır</button>}</header>
            <div className="rp-donut-wrap">
              <svg className="rp-donut" viewBox="0 0 120 120" role="img" aria-label={data.priorities.map((p) => `${p.priority}: ${p.count}`).join(', ')}>
                <circle cx="60" cy="60" r="46" className="rp-donut-bg" />
                {(() => { let acc = 0; return data.priorities.map((p, i) => {
                  const len = derived.prioTotal ? (p.count / derived.prioTotal) * 100 : 0, off = acc; acc += len;
                  if (!len) return null;
                  const focus = hoverPrio ?? prio, dim = !!focus && focus !== p.priority, gap = derived.prioTotal > p.count ? 0.8 : 0;
                  return <circle key={p.priority} cx="60" cy="60" r="46" pathLength={100} className={'rp-donut-arc' + (dim ? ' dim' : '') + (focus === p.priority ? ' on' : '')}
                    style={{ stroke: PRIO_VAR[p.priority], strokeDasharray: `${len - gap} ${100 - len + gap}`, strokeDashoffset: -off, ...delay(i, 160, 300) }}
                    onMouseEnter={() => setHoverPrio(p.priority as Prio)} onMouseLeave={() => setHoverPrio(null)} onClick={() => setPrio(prio === p.priority ? null : p.priority as Prio)} />;
                }); })()}
                <text x="60" y="60" textAnchor="middle" className="rp-donut-num">{hoverPrio ? data.priorities.find((p) => p.priority === hoverPrio)!.count : prio ? data.priorities.find((p) => p.priority === prio)!.count : Math.round(evCount)}</text>
                <text x="60" y="76" textAnchor="middle" className="rp-donut-sub">{hoverPrio ?? prio ?? 'olay'}</text>
              </svg>
              <ul className="rp-keys">{data.priorities.map((p) => <li key={p.priority}>
                <button type="button" aria-pressed={prio === p.priority} className={prio === p.priority ? 'on' : ''} onClick={() => setPrio(prio === p.priority ? null : p.priority as Prio)}
                  onMouseEnter={() => setHoverPrio(p.priority as Prio)} onMouseLeave={() => setHoverPrio(null)}>
                  <i style={{ background: PRIO_VAR[p.priority] }} />{p.priority}<b>{p.count}</b><small>{`%${pct(p.count, derived.prioTotal)}`}</small></button>
              </li>)}</ul>
            </div>
            <h3>Karar durumu</h3>
            <div className="rp-chips">{data.statuses.length ? data.statuses.map((s) => <span key={s.status} className="rp-chip static">{s.status}<b>{s.count}</b></span>) : <span className="rp-empty">Olay yok</span>}</div>
          </section>
        </div>

        {/* Pilot ölçümleri: olayların ne kadarı incelendi, ne kadarı yanlış alarmdı, karar ne kadar sürdü */}
        <section className="rp-card rp-in" style={delay(10, 70)} aria-labelledby="rp-pilot">
          <header className="rp-card-head"><h2 id="rp-pilot">Pilot ölçümleri</h2><span className="rp-hint">Bu dönemde açılan olaylar üzerinden</span></header>
          {data.pilot.events ? <div className="rp-pilot">
            <div><Ring value={data.pilot.closed} total={data.pilot.events} size={56} />
              <span><span className="rp-label">İncelenip kapanan</span><b>{`${data.pilot.closed} / ${data.pilot.events}`}</b><small>{`${data.pilot.open} olay açık ya da incelemede`}</small></span></div>
            <div><Ring value={data.pilot.falseAlarms} total={data.pilot.closed} size={56} color="var(--p-high)" />
              <span><span className="rp-label">Yanlış alarm oranı</span><b>{data.pilot.falseAlarmRate === null ? '—' : `%${Math.round(data.pilot.falseAlarmRate * 100)}`}</b>
                <small>{data.pilot.closed ? `kapanan ${data.pilot.closed} olayın ${data.pilot.falseAlarms}'i` : 'henüz kapanan olay yok'}</small></span></div>
            <div><span className="rp-icon"><Icon name="Clock" size={22} /></span>
              <span><span className="rp-label">Ortanca karar süresi</span><b>{waitText(data.pilot.medianDecisionMin)}</b><small>olay açılışından ilk karara</small></span></div>
            <div><span className="rp-icon"><Icon name="CircleAlert" size={22} /></span>
              <span><span className="rp-label">Şüpheli · Planlı işlem</span><b>{`${data.pilot.suspicious} · ${data.pilot.planned}`}</b><small>kapanan olayların kararı</small></span></div>
          </div> : <p className="rp-empty">Bu dönemde olay yok; ölçüm için olay ve analist kararı gerekir.</p>}
        </section>

        {/* Öne çıkan olaylar */}
        <section className="rp-card rp-in" style={delay(11, 70)} aria-labelledby="rp-ev">
          <header className="rp-card-head"><h2 id="rp-ev">Öne çıkan olaylar</h2>
            <div className="rp-chips">{([null, 'Yüksek', 'Orta', 'Düşük'] as const).map((p) => <button key={p ?? 'all'} type="button" className={'rp-chip' + (prio === p ? ' on' : '')} aria-pressed={prio === p} onClick={() => setPrio(p)}>
              {p && <i style={{ background: PRIO_VAR[p] }} />}{p ?? 'Tümü'}</button>)}</div>
          </header>
          {events.length ? <ol className="rp-events" key={prio ?? 'all'}>{events.map((e, i) => <li key={e.id} style={delay(i, 60)}><button type="button" onClick={() => ctx.go({ view: 'event', id: e.id })}>
            <span className="rp-score" style={{ ['--s' as string]: `${e.score}`, ['--c' as string]: PRIO_VAR[e.priority] } as CSSProperties}><b>{e.score}</b></span>
            <span className="code">{e.code}</span><b className="dev">{e.device}</b><span className="title">{e.title}</span>
            <span className="muted">{e.status}</span><span className="muted when">{localTime(e.start)}</span><Icon name="ChevronRight" size={16} />
          </button></li>)}</ol> : <p className="rp-empty">{prio ? `${prio} öncelikli olay yok.` : 'Bu dönemde olay yok.'}</p>}
        </section>
        <p className="rp-note">Program ve alan adı bilgisi ajanlı bilgisayarlardan gelir ve ayrıntı saklama süresi kadar (varsayılan 30 gün) tutulur. PDF indir ekranın kopyasını değil, aynı verileri basılı okumaya uygun tablolarla A4 rapor dosyası olarak verir.</p>
      </div>}
    </div>
  </>;
}
