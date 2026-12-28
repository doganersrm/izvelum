// Masaüstü ekranları (1440 x 1004 tasarım tuvali).
import { useEffect, useMemo, useState } from 'react';
import { useUi } from '../Stage.tsx';
import type { AnomalySummary } from '../../../shared/contracts.ts';
import { Panel, Wave, Dial, Spark, Ring, Heat, ScoreBar, waveOrder } from '../charts.tsx';
import type { RingPick } from '../engine/misc.ts';
import { Txt, Mono, Tag, Row, Span, Icon, Hit, Btn, Next, Line, Dot, Box, IconBox, Severity, Num, v, textWidth } from '../ui.tsx';
import { group, short, deviceIcon, reasons, volumeText, clock, dt, longDate, dayLabel, rangeLabel, focusSlot, isActive, isClosed, dayOf, homeEvents, rowOf, whenText, decidedText, eventMatches, inTab, deviceTabs, eventTabs, hero, peakSlot, target, type Dev } from '../model.ts';
import { MB } from '../engine/core.ts';
import { useSlotServices } from '../traffic.tsx';
import { EventMap } from './eventmap.tsx';
import { Layer, Title, Toolbar, DateNav, DecisionTip, Foot, Tabs, Pager, Breadcrumb, page, type Ctx } from './common.tsx';

const trn = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
const ratio = (e: AnomalySummary) => (e.ref > 0 ? e.observed / e.ref : 0);
const isVolume = (e: AnomalySummary) => e.facts[0]?.[0] === 'volume' && e.ref > 0;
const dayTotal = (d: Dev) => d.send.reduce<number>((a, b) => a + (b ?? 0), 0);
const statusColor = (g: string) => v(g === 'İncelenecek' ? 'orange' : g === 'Öğreniyor' ? 'muted' : 'sea');

/** Olay yokken ana ekran: bugünün toplamı, şu anki 15 dakika ve en yoğun cihazlar. */
function quiet(ds: Dev[], nowK: number | null) {
  const busiest = [...ds].sort((a, b) => dayTotal(b) - dayTotal(a) || a.id - b.id).filter((d) => dayTotal(d) > 0).slice(0, 4);
  const k = nowK === null ? null : Math.min(95, Math.floor(nowK));
  const recent = k === null ? 0 : ds.reduce((a, d) => a + (d.send[k] ?? 0), 0);
  const top = k === null ? null : ds.reduce<Dev | null>((best, d) => ((d.send[k] ?? 0) > (best?.send[k] ?? 0) ? d : best), null);
  return { busiest, total: ds.reduce((a, d) => a + dayTotal(d), 0), senders: ds.filter((d) => dayTotal(d) > 0).length, k, recent, top };
}

function Legend({ x, y, count, focus, warm }: { x: number; y: number; count: number; focus: string | null; warm: boolean }) {
  const w = textWidth(`${count} cihaz`, 13, 'r');
  return <><i className="rule" style={{ left: x, top: y - 4, width: 18, height: 2, background: v('curveB') }} />
    <Txt x={x + 26} y={y + 1} size={13} color={v('fog')}>{`${count} cihaz`}</Txt>
    {focus && <><i className="rule" style={{ left: x + w + 56, top: y - 4.25, width: 18, height: 2.5, background: warm ? v('orange') : v('lemon') }} />
      <Txt x={x + w + 82} y={y + 1} size={13} color={v('fog')}>{focus}</Txt></>}</>;
}

/** Ana grafik için klavye: sol/sağ aralık, yukarı/aşağı cihaz, Esc seçimi kaldırır. */
export function waveKeys(ctx: Ctx, ds: Dev[], e: AnomalySummary | undefined) {
  return (key: string): boolean => {
    const cur = ctx.focus ?? { id: e?.deviceId ?? null, k: e?.k ?? 57 };
    if (key === 'Escape') { ctx.setFocus(null); return true; }
    if (key === 'ArrowLeft' || key === 'ArrowRight') { ctx.setFocus({ ...cur, k: (cur.k + (key === 'ArrowLeft' ? 95 : 1)) % 96 }); return true; }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const order = waveOrder(ds, null).reverse(), i = order.findIndex((d) => d.id === cur.id);
      const next = order[(i + (key === 'ArrowDown' ? 1 : order.length - 1) + (i < 0 ? 1 : 0)) % order.length];
      ctx.setFocus({ id: next?.id ?? null, k: cur.k }); return true;
    }
    return false;
  };
}
export const togglePick = (ctx: Ctx, p: { id: number | null; k: number }) =>
  ctx.setFocus(ctx.focus && ctx.focus.id === p.id && ctx.focus.k === p.k ? null : p);

export function Home({ ctx }: { ctx: Ctx }) {
  const ds = ctx.zoneDevices(), { list: es, top: e, older } = homeEvents(ctx.model, ctx.relevant()), live = ctx.model.live;
  const busyTitle = live ? 'Bugünün en yoğunları' : 'Günün en yoğunları', queueTitle = live ? 'İnceleme sırası' : 'Günün olayları';
  const f = ctx.focus && (ctx.focus.id === null || ds.some((x) => x.id === ctx.focus!.id)) ? ctx.focus : null;
  const h = hero(ds, f, (id) => ctx.device(id));
  const d = h.kind === 'device' ? h.dev : e ? ctx.device(e.deviceId) : ds[0];
  const [ringHover, setRingHover] = useState<RingPick | null>(null);
  const hot = new Set(es.filter(isActive).map((x) => x.deviceId)), n = ds.length;
  const lists = [ds.filter((x) => !hot.has(x.id) && !x.learning), ds.filter((x) => hot.has(x.id)), ds.filter((x) => !hot.has(x.id) && x.learning)];
  const parts = [
    { t: ds.some((x) => group(x) === 'İncelendi') ? 'Açık olayı yok' : 'Olağan', tab: 'Olağan', col: 'okay' as const },
    { t: 'İncelenecek', tab: 'İncelenecek', col: 'orange' as const },
    { t: 'Öğreniyor', tab: 'Öğreniyor', col: 'muted' as const }
  ].map((p, j) => ({ ...p, n: lists[j]!.length, ids: lists[j]!.map((x) => x.id) }));
  const sig = parts.map((p) => p.ids.join('.')).join('|');
  const ring = useMemo(() => ({ cx: 1089, cy: 780, r: 93, parts: parts.map(({ n: count, col, ids }) => ({ n: count, col, ids })), grow: 1 }), [sig]);
  const ringSel = useMemo(() => ({ id: f?.id ?? null }), [f?.id]);
  const vol = e ? isVolume(e) : false;
  const sel = useMemo(() => ({ id: f?.id ?? null, k: f?.k ?? null }), [f?.id, f?.k]);
  const focusName = h.kind === 'device' ? h.dev.name : h.kind === 'slot' ? null : e ? ctx.device(e.deviceId).name : null;
  const ringDev = ringHover?.id ? ctx.device(ringHover.id) : null;
  const q = quiet(ds, ctx.model.nowK);
  // Olay varken alt liste iki sayfa arasında döner: inceleme sırası ve bugünün en yoğunları.
  // 10 saniyede bir geçer; fare ya da klavye odağı listedeyken ve animasyon duraklatıldığında durur.
  const { motion } = useUi();
  const [pick, setSlide] = useState(0), [hold, setHold] = useState(false);
  const slide = es.length ? pick : 1;
  useEffect(() => {
    if (!es.length || hold || !motion) return;
    const t = setInterval(() => setSlide((x) => 1 - x), 10_000);
    return () => clearInterval(t);
  }, [es.length > 0, hold, motion, pick]);
  const pickDev = (id: number) => { const x = ctx.device(id); ctx.setFocus({ id, k: f?.k ?? x.dayEvents[0]?.k ?? peakSlot(x.send) }); };
  const clear = <Btn x={290} y={458} w={150} h={48} label="Seçimi kaldır" icon={null} kind="pale" onClick={() => ctx.setFocus(null)} />;
  return <Layer>
    <Title a="Ağın" b="ritmi" x={64} y={159} size={53} />
    <Toolbar ctx={ctx} />
    <section aria-labelledby="hero-title">
      <Panel x={64} y={195} w={1312} h={358} r={26} />
      {ds.length > 0 && <Wave devices={ds} event={e ? { deviceId: e.deviceId, k: e.k } : null} sel={sel} x={520} y={245} w={810} h={247} stage={{ x: 500, y: 200, w: 850, h: 345 }}
        onPick={(p) => togglePick(ctx, p)} onKey={waveKeys(ctx, ds, e)}
        label={`${ds.length} cihazın seçili gündeki gönderim eğrileri; her çizgi bir cihaz. Bir çizgiye tıklayarak cihazı, boş alana tıklayarak tüm ağın o aralığını seç. Ok tuşlarıyla gezin, Esc ile kaldır.`} />}
      {e && !f && d?.send[e.k] != null ? <>
        <i className="rule" style={{ left: 521, top: 234, width: 18, height: 2, background: v('curveB') }} />
        <Txt x={547} y={238} size={13} color={v('fog')}>Önceki 14 gün</Txt>
        <i className="rule" style={{ left: 663, top: 234, width: 18, height: 2.5, background: v('orange') }} />
        <Txt x={689} y={238} size={13} color={v('fog')}>Seçili gün</Txt>
      </> : <Legend x={521} y={237} count={ds.length} focus={focusName} warm={!!e && (h.kind !== 'device' || h.dev.id === e.deviceId)} />}
      {d && <Hit x={1300} y={210} w={46} h={46} label="Davranış profilini aç" onClick={() => ctx.go({ view: 'profile', id: d.id }, { slot: f?.k ?? null })}><Icon name="Maximize2" x={23} y={23} size={19} color={v('chartText')} /></Hit>}
      {h.kind === 'device' ? <div className="hero-swap" key={'d' + h.dev.id + ':' + h.k}>
        <Icon name="Crosshair" x={113} y={245} size={19} weight={2} color={v('mint')} />
        <Tag x={134} y={249} color={v('mint')}>{'SEÇİLİ CİHAZ  /  ' + clock(h.k)}</Tag>
        <Row x={101} y={338} lead={{ size: 87, f: 's' }} gap={15} as="h1" className="hero-num" fit={395}>
          {h.v !== null && h.ref ? <><Span size={87} f="s" ls={-4.7} color={v('chartText')}><Num value={h.v / h.ref} format={(x) => trn(Math.round(x * 10) / 10) + '×'} /></Span>
            <Span size={29} f="i" ls={-0.8} color={v('mint')} lift={4}>olağana göre</Span></>
            : <><Span size={87} f="s" ls={-4.7} color={v('chartText')}><Num value={(h.v ?? 0) / MB} format={(x) => trn(Math.round(x))} /></Span>
              <Span size={29} f="i" ls={-0.8} color={v('mint')} lift={4}>MB gönderim</Span></>}
        </Row>
        <Row x={105} y={384} lead={{ size: 17.2, f: 'b' }} as="p" fit={390}><Span size={17.2} f="b" ls={-0.2} color={v('chartText')}>{h.dev.name}</Span><Span size={17.2} ls={-0.2} color={v('chartText')}>{`, ${dt(h.k)} arasında ${volumeText(h.v)} gönderdi.`}</Span></Row>
        <Txt x={105} y={412} size={16} color={v('fog')} as="p" fit={390}>{h.dev.learning ? 'Profil henüz öğreniliyor.' : h.ref ? `Aynı aralıkta olağan değer ${volumeText(h.ref)}.` : 'Bu aralıkta olağan gönderim yok.'}</Txt>
        {h.event ? <Btn x={104} y={458} w={173} h={48} label="Olayı incele" icon="ArrowUpRight" kind="orange" onClick={() => ctx.go({ view: 'event', id: h.event!.id })} />
          : <Btn x={104} y={458} w={173} h={48} label="Profili aç" icon="ArrowUpRight" kind="orange" onClick={() => ctx.go({ view: 'profile', id: h.dev.id }, { slot: h.k })} />}
        {clear}
      </div> : h.kind === 'slot' ? <div className="hero-swap" key={'s' + h.k}>
        <Icon name="Clock3" x={113} y={245} size={19} weight={2} color={v('mint')} />
        <Tag x={134} y={249} color={v('mint')}>{'SEÇİLİ ARALIK  /  TÜM AĞ'}</Tag>
        <Row x={101} y={338} lead={{ size: 87, f: 's' }} gap={15} as="h1" className="hero-num">
          <Span size={87} f="s" ls={-4.7} color={v('chartText')}><Num value={h.total / MB} format={(x) => trn(Math.round(x))} /></Span>
          <Span size={29} f="i" ls={-0.8} color={v('mint')} lift={4}>MB toplam</Span>
        </Row>
        <Txt x={105} y={384} size={17.2} ls={-0.2} color={v('chartText')} as="p" fit={390}>{`${dt(h.k)} arasında ${h.active} cihaz veri gönderdi.`}</Txt>
        <Txt x={105} y={412} size={16} color={v('fog')} as="p" fit={390}>{h.top ? `En yoğun: ${h.top.name}, ${volumeText(h.topV)}.` : 'Bu aralıkta gönderim yok.'}</Txt>
        {h.top && <Btn x={104} y={458} w={173} h={48} label="En yoğunu seç" icon="Crosshair" kind="orange" onClick={() => ctx.setFocus({ id: h.top!.id, k: h.k })} />}
        {clear}
      </div> : e && d ? <div className="hero-swap" key={'e' + e.id}>
        <Icon name="Activity" x={113} y={245} size={20} weight={2} color={v('warm')} />
        <Tag x={134} y={249} color={v('label')}>{e.priority.toLocaleUpperCase('tr') + ' ÖNCELİK'}</Tag>
        <Row x={101} y={338} lead={{ size: 87, f: 's' }} gap={15} as="h1" className="hero-num">
          <Span size={87} f="s" ls={-4.7} color={v('chartText')}><Num value={vol ? ratio(e) : e.score} format={(x) => (vol ? trn(Math.round(x * 10) / 10) + '×' : String(Math.round(x)))} /></Span>
          <Span size={29} f="i" ls={-0.8} color={v('mint')} lift={4}>{vol ? 'veri çıkışı' : 'puan'}</Span>
        </Row>
        <Row x={105} y={384} lead={{ size: 17.2, f: 'b' }} as="p" fit={390}><Span size={17.2} f="b" ls={-0.2} color={v('chartText')}>{d.name}</Span><Span size={17.2} ls={-0.2} color={v('chartText')}>{`, 15 dakikada ${volumeText(e.observed)} gönderdi.`}</Span></Row>
        <Txt x={105} y={412} size={16} color={v('fog')} as="p" fit={390}>{vol ? `Aynı aralıkta olağan değer ${volumeText(e.ref)}.` : short(e) + '.'}</Txt>
        <Btn x={104} y={458} w={173} h={48} label="Olayı incele" icon="ArrowUpRight" kind="orange" onClick={() => ctx.go({ view: 'event', id: e.id })} />
      </div> : <div className="hero-swap" key="quiet">
        <Icon name="Radio" x={113} y={245} size={19} weight={2} color={v('mint')} />
        <Tag x={134} y={249} color={v('mint')}>{!live ? longDate(ctx.model.days[14]).toLocaleUpperCase('tr') : ctx.model.nowK === null ? 'SON GÜN  /  TÜM AĞ' : 'BUGÜN  /  CANLI'}</Tag>
        <Row x={101} y={338} lead={{ size: 87, f: 's' }} gap={15} as="h1" className="hero-num">
          <Span size={87} f="s" ls={-4.7} color={v('chartText')}><Num value={q.total / MB} format={(x) => trn(Math.round(x))} /></Span>
          <Span size={29} f="i" ls={-0.8} color={v('mint')} lift={4}>MB gönderim</Span>
        </Row>
        <Txt x={105} y={384} size={17.2} ls={-0.2} color={v('chartText')} as="p" fit={390}>{`${q.senders} / ${n} cihaz veri gönderdi. ${older ? `Önceki günlerden ${older} olay bekliyor.` : live ? 'Açık olay yok.' : 'O gün olay yok.'}`}</Txt>
        <Txt x={105} y={412} size={16} color={v('fog')} as="p" fit={390}>{q.k === null ? 'Grafikte bir cihaza ya da saate tıklayarak incele.'
          : `Bu 15 dakikada ${volumeText(q.recent)}${q.top ? `, en yoğun ${q.top.name}` : ''}.`}</Txt>
        <Btn x={104} y={458} w={177} h={48} label="Cihazları aç" icon="ArrowRight" kind="orange" onClick={() => ctx.go({ view: 'devices' })} />
        {q.top && q.k !== null && <Btn x={290} y={458} w={150} h={48} label="Şu anı seç" icon={null} kind="pale" onClick={() => ctx.setFocus({ id: null, k: q.k! })} />}
      </div>}
    </section>
    <section aria-label={slide ? busyTitle : queueTitle} onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={(ev) => setHold((ev.target as HTMLElement).matches(':focus-visible'))} onBlur={() => setHold(false)}>
      <Txt x={64} y={623} size={29} f="b" ls={-1.1} as="h2">{slide ? busyTitle : queueTitle}</Txt>
      {es.length > 0 && <div className="slide-nav" style={{ left: 64 + textWidth(slide ? busyTitle : queueTitle, 29, 'b') + 18, top: 598 }}>
        {[0, 1].map((i) => <button key={i} type="button" className="circle-btn" aria-label={i ? 'Sonraki liste' : 'Önceki liste'} onClick={() => setSlide((x) => 1 - x)} style={{ left: i * 40, top: 0, width: 34, height: 34 }}>
          <Icon name={i ? 'ChevronRight' : 'ChevronLeft'} size={17} /></button>)}
        {[0, 1].map((i) => <i key={i} className={'slide-dot' + (slide === i ? ' on' : '')} style={{ left: 88 + i * 12, top: 14 }} />)}
      </div>}
      <Next x={918} y={620} label={slide ? 'Tüm cihazlar' : 'Tüm olaylar'} onClick={() => (slide ? ctx.go({ view: 'devices' }) : ctx.go({ view: 'events' }, live ? undefined : { filter: 'Tümü' }))} />
      <Line x={64} y={648.5} u={920} vv={648.5} />
      {slide ? <div className="hero-swap" key="busy">
      {!q.busiest.length && <Txt x={64} y={705} size={17} color={v('sub')}>{live ? 'Bugün henüz gönderim yok.' : 'O gün gönderim yok.'}</Txt>}
      {q.busiest.map((dev, i) => {
        const y = 686 + i * 71, on = f?.id === dev.id, g = group(dev), peak = peakSlot(dev.send);
        return <div key={dev.id} className={'list-row' + (on ? ' on' : f?.id ? ' off' : '')}>
          <Hit x={64} y={y - 34} w={855} h={68} label={`${dev.name} profili`} onClick={() => ctx.go({ view: 'profile', id: dev.id })} className="row-hit" />
          <IconBox kindIcon={deviceIcon(dev)} x={64} y={y - 21} size={42} />
          <Txt x={121} y={y - 3} size={16} f="b" ls={-0.3} fit={165}>{dev.name}</Txt><Mono x={121} y={y + 16} size={12.5}>{dev.ip}</Mono>
          <Txt x={300} y={y + 4} size={15.5} ls={-0.25} color={v('text')}>{volumeText(dayTotal(dev)) + ' gönderdi'}</Txt>
          <Spark dev={dev} x={523} y={y - 14} w={99} h={26} onPick={(p) => ctx.setFocus({ id: dev.id, k: p.k })} />
          <Dot x={644} y={y} r={4} color={statusColor(g)} /><Txt x={658} y={y + 5} size={14.5} f="b" color={v('text')} fit={110}>{g}</Txt>
          <Mono x={870} y={y + 4} size={13.5} align="right">{'zirve ' + clock(peak)}</Mono>
          <Icon name="ArrowUpRight" x={904} y={y} size={19} color={v('sub')} className="row-arrow" />
          {i < q.busiest.length - 1 && <Line x={64} y={y + 35.5} u={920} vv={y + 35.5} />}
        </div>;
      })}
      </div> : <div className="hero-swap" key="queue">
      {es.slice(0, 4).map((ev, i) => {
        const dev = ctx.device(ev.deviceId), y = 686 + i * 71, own = dayOf(ev) === ctx.model.days[14], on = own && f?.id === dev.id, row = rowOf(ctx.model, dev, ev), done = isClosed(ev);
        return <div key={ev.id} className={'list-row' + (done ? ' closed' : '') + (on ? ' on' : f?.id ? ' off' : '')}>
          <Hit x={64} y={y - 34} w={855} h={68} label={`${dev.name} · ${short(ev)}` + (done ? ` · ${ev.status}` : '')} title={done ? '' : undefined} onClick={() => ctx.go({ view: 'event', id: ev.id })} className="row-hit" />
          {done && <Box x={58} y={y - 31} w={866} h={62} r={16} className="closed-frame" />}
          <IconBox kindIcon={deviceIcon(dev)} x={64} y={y - 21} size={42} />
          <Txt x={121} y={y - 3} size={16} f="b" ls={-0.3} fit={148}>{dev.name}</Txt><Mono x={121} y={y + 16} size={12.5}>{dev.ip}</Mono>
          <Txt x={280} y={y + 4} size={15.5} ls={-0.25} color={v('text')} fit={230}>{short(ev)}</Txt>
          {row && <Spark dev={dev} row={row} eventK={ev.k} x={523} y={y - 14} w={99} h={26} onPick={(p) => (own ? ctx.setFocus({ id: dev.id, k: p.k }) : ctx.openProfile(dev.id, dayOf(ev), p.k))} />}
          {done ? <><Icon name="CircleCheck" x={672} y={y} size={17} color={v('sea')} /><Txt x={688} y={y + 5} size={13.5} f="b" color={v('sea')} fit={90}>{ev.status}</Txt></> : <Severity priority={ev.priority} score={ev.score} x={650} y={y} />}
          <Mono x={870} y={y + 4} size={13.5} align="right">{own ? clock(ev.k) : whenText(ev)}</Mono>
          <Icon name="ArrowUpRight" x={904} y={y} size={19} color={v('sub')} className="row-arrow" />
          {done && <DecisionTip e={ev} x={280} y={y + 26} up={i > 1} />}
          {i < Math.min(es.length, 4) - 1 && <Line x={64} y={y + 35.5} u={920} vv={y + 35.5} />}
        </div>;
      })}
      </div>}
    </section>
    <Line x={956.5} y={600} u={956.5} vv={918} />
    <aside aria-label="Cihaz durumu">
      <Txt x={992} y={623} size={26} f="b" ls={-1} as="h2">Cihaz durumu</Txt>
      <Hit x={986} y={585} w={390} h={56} label="Cihazları aç" onClick={() => ctx.go({ view: 'devices' })}><Icon name="ArrowUpRight" x={378} y={29} size={21} color={v('sea')} /></Hit>
      <Line x={992} y={648.5} u={1376} vv={648.5} />
      <Ring input={ring} sel={ringSel} onHover={setRingHover} onPick={(p) => { if (p.id !== null) pickDev(p.id); }} />
      {ringDev ? <>
        <Txt x={1089} y={784} size={21} f="b" ls={-0.5} align="center" fit={124}>{ringDev.name}</Txt>
        <Txt x={1089} y={806} size={13} color={v('sub')} align="center">{group(ringDev)}</Txt>
      </> : <>
        <Txt x={1089} y={789} size={49} f="s" ls={-1.5} align="center"><Num value={n} format={(x) => String(Math.round(x))} /></Txt>
        <Txt x={1089} y={813} size={14} color={v('sub')} align="center">cihaz</Txt>
      </>}
      {parts.map((p, j) => { const y = 733 + j * 48, on = ringHover?.part === j; return <div key={p.t} className={'legend-row' + (on ? ' on' : '')}>
        <Hit x={1206} y={y - 22} w={174} h={44} label={`${p.t}: ${p.n} cihaz. Listede göster`} onClick={() => ctx.go({ view: 'devices' }, { filter: p.tab })} className="row-hit" />
        <Dot x={1216} y={y} r={4.5} color={v(p.col)} /><Txt x={1231} y={y + 5} size={14.5} color={v('text')}>{p.t}</Txt>
        <Txt x={1373} y={y + 6} size={17} f="b" align="right"><Num value={p.n} format={(x) => String(Math.round(x))} /></Txt>
        {j < 2 && <Line x={1212} y={y + 24.5} u={1376} vv={y + 24.5} />}
      </div>; })}
    </aside>
    <Foot ctx={ctx} />
  </Layer>;
}

function tableHead(cols: Array<[string, number]>) {
  return <><Box x={64} y={267} w={1312} h={44} r={10} fill={v('pale')} />{cols.map(([t, x]) => <Tag key={t} x={x} y={293}>{t}</Tag>)}</>;
}
type SortKey = 'name' | 'zone' | 'daily' | 'days' | 'status';
const STATUS_ORDER: Record<string, number> = { 'İncelenecek': 0, 'Öğreniyor': 1, 'İncelendi': 2, 'Olağan': 3 };
const dailyOf = (d: Dev) => d.send.reduce<number>((a, b) => a + (b ?? 0), 0);
/** Cihaz listesi sıralaması; eşitlikte ada göre. */
export function sortDevices(list: Dev[], key: SortKey, dir: 1 | -1): Dev[] {
  const by: Record<SortKey, (a: Dev, b: Dev) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, 'tr'), zone: (a, b) => a.zone.localeCompare(b.zone, 'tr'),
    daily: (a, b) => dailyOf(a) - dailyOf(b), days: (a, b) => a.dataDays - b.dataDays,
    status: (a, b) => (STATUS_ORDER[group(a)] ?? 9) - (STATUS_ORDER[group(b)] ?? 9)
  };
  return [...list].sort((a, b) => dir * by[key](a, b) || a.name.localeCompare(b.name, 'tr'));
}
export const matches = (d: Dev, q: string) => {
  const t = q.trim().toLocaleLowerCase('tr');
  return !t || [d.name, d.ip, d.zone, d.kind].some((x) => x.toLocaleLowerCase('tr').includes(t));
};

/** Olağan davranışın öğrenilmesi için gereken veri günü (analizdeki 10 günlük eşik). */
const LEARN_DAYS = 10;
export function Inventory({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState(''), [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const base = ctx.zoneDevices().filter((d) => (ctx.filter === 'Tümü' || ctx.filter === group(d)) && matches(d, q));
  const list = sort ? sortDevices(base, sort.key, sort.dir) : base, { pages, rows } = page(list, 8, ctx.page);
  const cols: Array<[string, number, SortKey | null]> = [['CİHAZ', 84, 'name'], ['GRUP', 370, 'zone'], ['DAVRANIŞ', 577, null], ['GÜNLÜK ÇIKIŞ', 826, 'daily'], ['GEÇMİŞ', 1032, 'days'], ['DURUM', 1192, 'status']];
  // Başlığa her tıklama: artan → azalan → sıralamasız.
  const toggle = (key: SortKey) => { setSort(!sort || sort.key !== key ? { key, dir: 1 } : sort.dir === 1 ? { key, dir: -1 } : null); ctx.setPage(0); };
  return <Layer>
    <Title a="Cihaz" b="profilleri" x={64} y={159} />
    <Toolbar ctx={ctx} />
    <Tabs ctx={ctx} x={64} y={198} items={deviceTabs} count={(t) => ctx.zoneDevices().filter((d) => t === 'Tümü' || t === group(d)).length} />
    <label className="list-search" style={{ left: 968, top: 198 }}>
      <Icon name="Search" size={16} color={v('sub')} />
      <input type="search" placeholder="Ad, IP, grup ya da tür ara" aria-label="Cihazlarda ara" value={q} onChange={(e) => { setQ(e.target.value); ctx.setPage(0); }} />
    </label>
    <Mono x={1376} y={224} size={14} align="right">{list.length + ' cihaz'}</Mono>
    <Box x={64} y={267} w={1312} h={44} r={10} fill={v('pale')} />
    {cols.map(([t, x, key]) => key ? <button key={t} type="button" className={'th-sort' + (sort?.key === key ? ' on' : '')} style={{ left: x - 10, top: 271 }} onClick={() => toggle(key)}
      aria-label={`${t} sütununa göre sırala` + (sort?.key === key ? (sort.dir === 1 ? ', şu an artan' : ', şu an azalan') : '')}>
      {t}<span aria-hidden="true">{sort?.key === key ? (sort.dir === 1 ? '▲' : '▼') : '↕'}</span></button> : <Tag key={t} x={x} y={293}>{t}</Tag>)}
    {rows.map((d, j) => {
      const y = 350 + 70 * j, g = group(d);
      return <div key={d.id} className="list-row">
        <Hit x={64} y={y - 33} w={1312} h={68} label={`${d.name} profili`} onClick={() => ctx.go({ view: 'profile', id: d.id })} className="row-hit" />
        <IconBox kindIcon={deviceIcon(d)} x={81} y={y - 20} />
        <Txt x={138} y={y - 2} size={16} f="b" fit={215}>{d.name}</Txt><Mono x={138} y={y + 17}>{d.ip}</Mono>
        <Txt x={370} y={y + 6} size={16} fit={190}>{d.zone}</Txt>
        <Spark dev={d} x={577} y={y - 14} w={134} h={28} onPick={(p) => ctx.go({ view: 'profile', id: d.id }, { slot: p.k })} />
        <Mono x={826} y={y + 5} size={14} color={v('ink')}>{volumeText(dailyOf(d))}</Mono>
        <Mono x={1032} y={y + 5} size={14}>{d.dataDays + ' gün'}</Mono>
        <Dot x={1196} y={y} r={4} color={statusColor(g)} />
        <Txt x={1210} y={y + 5} size={14.5} f="b" color={v('text')}>{g}</Txt>
        {g === 'Öğreniyor' && <Mono x={1300} y={y + 5} size={12.5}>{`${Math.min(d.dataDays, LEARN_DAYS)}/${LEARN_DAYS}`}</Mono>}
        <Icon name="ArrowUpRight" x={1351} y={y} size={18} className="row-arrow" />
        <Line x={64} y={y + 35.5} u={1376} vv={y + 35.5} />
      </div>;
    })}
    {!list.length && <Txt x={64} y={396} size={19} color={v('sub')}>{q ? `"${q}" ile eşleşen cihaz yok.` : 'Bu filtrede cihaz yok.'}</Txt>}
    <Pager ctx={ctx} x={1376} y={916} pages={pages} />
    <Foot ctx={ctx} />
  </Layer>;
}

export function Tray({ ctx }: { ctx: Ctx }) {
  const base = ctx.listed().filter((e) => eventMatches(e, ctx.query)), list = base.filter((e) => inTab(e, ctx.filter)), { pages, rows } = page(list, 5, ctx.page);
  const picked = new Set(ctx.selected), all = list.length > 0 && list.every((e) => picked.has(e.id));
  const flip = (id: number) => ctx.setSelected(picked.has(id) ? ctx.selected.filter((x) => x !== id) : [...ctx.selected, id]);
  return <Layer>
    <Title a="Olay" b="defteri" x={64} y={159} />
    <Toolbar ctx={ctx} />
    <Tabs ctx={ctx} x={64} y={198} items={eventTabs} count={(t) => base.filter((e) => inTab(e, t)).length} />
    <label className="list-search" style={{ left: 996, top: 198, width: 272 }}>
      <Icon name="Search" size={16} color={v('sub')} />
      <input type="search" placeholder="Kod, cihaz, IP ya da hedef ara" aria-label="Olaylarda ara" value={ctx.query} onChange={(ev) => ctx.setQuery(ev.target.value)} />
    </label>
    {list.length > 0 && <input type="checkbox" className="row-check" style={{ left: 34, top: 280 }} checked={all} aria-label={`Listedeki ${list.length} olayı seç`} title="Tümünü seç" onChange={() => ctx.setSelected(all ? [] : list.slice(0, 200).map((e) => e.id))} />}
    <Mono x={1376} y={224} size={14} align="right">{list.length + ' olay'}</Mono>
    {tableHead([['OLAY', 84], ['CİHAZ', 258], ['DEĞİŞİM', 484], ['ÖNCELİK', 876], ['PUAN', 1038], ['KARAR', 1189]])}
    {rows.map((e, j) => {
      const y = 367 + j * 111, d = ctx.device(e.deviceId), f = e.flows[0], done = isClosed(e);
      return <div key={e.id} className={'list-row' + (done ? ' closed' : '') + (picked.has(e.id) ? ' on' : '')}>
        <Hit x={64} y={y - 54} w={1312} h={108} label={`${e.code} · ${d.name} · ${short(e)}` + (done ? ` · ${e.status}` : '')} title={done ? '' : undefined} onClick={() => ctx.go({ view: 'event', id: e.id })} className="row-hit" />
        <input type="checkbox" className="row-check" style={{ left: 34, top: y - 9 }} checked={picked.has(e.id)} aria-label={`${e.code} olayını seç`} onChange={() => flip(e.id)} />
        {done && <Box x={64} y={y - 48} w={1312} h={97} r={18} className="closed-frame" />}
        <Mono x={84} y={y - 5} size={15} color={v('ink')}>{e.code}</Mono><Mono x={84} y={y + 20} size={12.5}>{whenText(e)}</Mono>
        <Txt x={258} y={y - 5} size={17} f="b" fit={210}>{d.name}</Txt><Txt x={258} y={y + 20} size={14} color={v('sub')} fit={210}>{d.zone}</Txt>
        <Txt x={484} y={y - 5} size={16} f="b" fit={330}>{short(e)}</Txt><Mono x={484} y={y + 20} size={12.5}>{`${target(f)}  /  ${(f?.proto ?? 'tcp').toUpperCase()} ${f?.port ?? ''}`}</Mono>
        <Severity priority={e.priority} score={e.score} x={876} y={y - 2} />
        <Txt x={1038} y={y + 8} size={28} f="s">{e.score}</Txt>
        {done ? <><Icon name="CircleCheck" x={1198} y={y} size={18} weight={2} color={v('sea')} /><Txt x={1214} y={y + 5} size={15} f="b" color={v('sea')}>{e.status}</Txt></> : <Txt x={1189} y={y + 5} size={15} f="b">{e.status}</Txt>}
        <Icon name="ArrowUpRight" x={1351} y={y} size={18} className="row-arrow" />
        {!done && <Line x={64} y={y + 55.5} u={1376} vv={y + 55.5} />}
        {done && <DecisionTip e={e} x={876} y={y + 40} up={j > 2} />}
      </div>;
    })}
    {!list.length && <>
      <Txt x={64} y={396} size={19} color={v('sub')}>{ctx.query ? `"${ctx.query}" ile eşleşen olay yok.` : (ctx.date ? `${longDate(ctx.date)}: ` : '') + (ctx.filter === 'Açık' ? 'Bekleyen açık olay yok.' : 'Bu filtrede olay yok.')}</Txt>
      <Txt x={64} y={428} size={15.5} color={v('sub')} as="p">Olay olmasa da her cihazın trafiğini izleyebilirsin: cihazı aç, Bağlantılar düğmesine bas.</Txt>
      <Btn x={64} y={462} w={177} h={46} label="Cihazları aç" icon="ArrowRight" kind="dark" onClick={() => ctx.go({ view: 'devices' })} />
      {ctx.filter !== 'Tümü' && base.length > 0 && <Btn x={253} y={462} w={190} h={46} label={`Tümünü göster (${base.length})`} icon={null} kind="light" onClick={() => ctx.setFilter('Tümü')} />}
    </>}
    {ctx.selected.length > 0 && <div className="bulk-bar" role="group" aria-label="Toplu karar" style={{ left: 64, top: 895 }}>
      <b>{`${ctx.selected.length} olay seçildi`}</b>
      <button type="button" className="bulk-go" onClick={() => ctx.modal('bulk')}>Toplu karar ver</button>
      <button type="button" onClick={() => ctx.setSelected([])}>Seçimi kaldır</button>
    </div>}
    {pages > 1 && <Pager ctx={ctx} x={1376} y={916} pages={pages} />}
    <Foot ctx={ctx} />
  </Layer>;
}

export function Device({ ctx }: { ctx: Ctx }) {
  const d = ctx.device(ctx.route.id), days = ctx.model.days, day = ctx.day, row = d.rows[day] ?? d.send;
  const mine = ctx.model.events.filter((x) => x.deviceId === d.id), ofDay = mine.filter((x) => dayOf(x) === days[day]);
  // Önce seçili günün olayı, yoksa cihazın bekleyen olayı.
  const e = ofDay.find(isActive) ?? ofDay[0] ?? mine.find(isActive), here = !!e && dayOf(e) === days[day];
  const k = ctx.slot ?? (day === 14 ? focusSlot(d, null) : peakSlot(row));
  const left = 64 + textWidth(d.name, 51, 's') + 14;
  const sendK = row[k] ?? null, ref = d.levels[k] ?? null, today = day === 14;
  const services = useSlotServices(d.id, days[day], k);
  const ratioOk = sendK !== null && !!ref && !d.learning;
  const info: Array<[string, string]> = [['Veri geçmişi', Math.max(d.counts[k] ?? 0, d.dataDays) + ' gün'], ['Alışılmış hedefler', d.learning ? 'Öğreniyor' : `${d.knownTargets} IP adresi`], [`${clock(k)} servisleri`, services === null ? '…' : services.length ? services.slice(0, 3).join(', ') + (services.length > 3 ? `  +${services.length - 3}` : '') : 'Trafik yok']];
  const pickCell = (i: number, j: number) => { ctx.setDay(i); ctx.setSlot(peakSlot(d.rows[i], j)); };
  const slotKeys = (key: string) => {
    if (key === 'ArrowLeft' || key === 'ArrowRight') { ctx.setSlot((k + (key === 'ArrowLeft' ? 95 : 1)) % 96); return true; }
    return false;
  };
  const heatKeys = (key: string) => {
    const j = Math.floor(k / 4);
    if (key === 'ArrowLeft' || key === 'ArrowRight') { pickCell(day, (j + (key === 'ArrowLeft' ? 23 : 1)) % 24); return true; }
    if (key === 'ArrowUp' || key === 'ArrowDown') { pickCell(Math.min(14, Math.max(0, day + (key === 'ArrowUp' ? -1 : 1))), j); return true; }
    return false;
  };
  return <Layer>
    <Breadcrumb label="Cihazlar" onClick={() => ctx.go({ view: 'devices' })} x={65} y={119} />
    <Txt x={62} y={178} size={51} f="s" ls={-2.2} as="h1">{d.name}</Txt>
    <Hit x={64} y={131} w={left - 14 + 37} h={57} label="Cihaz değiştir" onClick={() => ctx.modal('search')} className="name-hit">
      <i className="chev" style={{ left: left - 64, top: 10 }}><Icon name="ChevronDown" x={18.5} y={18.5} size={19} /></i>
    </Hit>
    <div className="toolbar" style={{ right: -1376, top: 99 }}><DateNav ctx={ctx} /></div>
    <Mono x={1376} y={171} size={15} color={v('ink')} align="right">{d.ip}</Mono>
    <Txt x={1376} y={193} size={14.5} color={v('sub')} align="right" className="pre">{d.zone + '   /   ' + d.kind}</Txt>
    <section aria-labelledby="trace-title">
      <Panel x={64} y={216} w={484} h={700} r={26} />
      <Dial dev={d} day={day} k={k} cx={306} cy={526} r={162} stage={{ x: 66, y: 290, w: 480, h: 470 }} onPick={(p) => ctx.setSlot(p.k)} onKey={slotKeys}
        label={`${d.name} cihazının 24 saatlik dairesel davranış izi. ${clock(k)} aralığında ${volumeText(sendK)} gönderildi, medyan ${volumeText(ref)}. Kadranda bir saate tıklayarak aralığı seç; ok tuşlarıyla gezin.`} />
      <Txt x={97} y={270} size={27} f="b" ls={-0.78} color={v('chartText')} as="h2" id="trace-title">Davranış izi</Txt>
      <Hit x={471} y={238} w={52} h={47} label="Davranış izini anla" onClick={() => ctx.modal('dialinfo')}><Icon name="Info" x={27} y={22} size={19} color={v('fog')} /></Hit>
      <Txt x={98} y={298} size={14} color={v('fog')} className="pre">{longDate(days[day]) + '   /   24 saat'}</Txt>
      <Txt x={306} y={532} size={162 * 0.268} f="s" ls={-1.7} color={v('chartText')} align="center" className="dial-num">
        {ratioOk ? <Num key={d.id} value={sendK! / ref!} format={(x) => trn(Math.round(x * 10) / 10) + '×'} /> : '—'}
      </Txt>
      <Txt x={306} y={526 + 162 * 0.19} size={162 * 0.078} color={v('fog')} align="center">{sendK === null ? 'Veri eksik' : d.learning ? 'Öğreniyor' : 'Olağana göre'}</Txt>
      <Line x={96} y={755.5} u={516} vv={755.5} color={v('outline')} />
      <dl className="layer">{info.map(([t, val], i) => <div key={t}><Txt x={98} y={797 + i * 42} size={15} color={v('fog')} as="p">{t}</Txt><Txt x={514} y={797 + i * 42} size={15} f="b" color={v('chartText')} align="right" as="strong" fit={250} className="pre">{val}</Txt></div>)}</dl>
    </section>
    <section aria-labelledby="pattern-title">
      <Txt x={598} y={260} size={29} f="b" ls={-1} as="h2" id="pattern-title">Gönderim düzeni</Txt>
      <Txt x={1376} y={257} size={15} color={v('sub')} align="right">{rangeLabel(days)}</Txt>
      <Txt x={599} y={290} size={15} color={v('sub')} as="p">Bir hücreye tıklayarak o gün ve saatin en yoğun 15 dakikasına bak.</Txt>
      <Heat dev={d} days={days.map(dayLabel)} k={k} day={day} x={599} y={352} w={777} onPick={(p) => pickCell(p.i, p.j)} onKey={heatKeys} />
      <Txt x={599} y={691.5} size={13} color={v('sub')}>Az</Txt><Txt x={743} y={691.5} size={13} color={v('sub')}>Çok</Txt><Txt x={814} y={691.5} size={13} color={v('sub')}>Sapma</Txt>
      <Txt x={1376} y={691.5} size={13} color={v('sub')} align="right" className="pre">{'Saatlik toplam  /  MB'}</Txt>
      <Line x={599} y={722.5} u={1376} vv={722.5} />
      <Txt x={599} y={769} size={23} f="b" ls={-0.65} as="h3">Seçili aralık</Txt>
      <Mono x={750} y={768} size={16} color={v('sea')}>{(today ? '' : dayLabel(days[day] ?? '') + '  ') + clock(k) + '–' + clock(k + 1)}</Mono>
      <Btn x={1090} y={739} w={196} h={38} label="Bağlantılar" icon="ArrowUpRight" kind="light" onClick={() => ctx.openTraffic(d.id, days[day] ?? ctx.model.latest, k)} />
      {[0, 1].map((i) => <button key={i} type="button" className="circle-btn" aria-label={i ? 'Sonraki aralık' : 'Önceki aralık'} onClick={() => ctx.setSlot((96 + k + (i ? 1 : -1)) % 96)} style={{ left: 1302 + i * 40, top: 741, width: 34, height: 34 }}>
        <Icon name={i ? 'ChevronRight' : 'ChevronLeft'} size={18} /></button>)}
      <Tag x={599} y={824}>GÖNDERİLEN</Tag>
      <Txt x={599} y={876} size={34} f="s" ls={-1.15} color={e && here && k === e.k ? v('copper') : v('ink')}>{sendK === null ? 'Veri yok' : <Num value={sendK / MB} format={(x) => trn(Math.round(x)) + ' MB'} duration={600} />}</Txt>
      <Tag x={841} y={824}>14 GÜNLÜK MEDYAN</Tag>
      <Txt x={841} y={876} size={34} f="s" ls={-1.15}>{d.learning ? 'Yetersiz veri' : ref === null ? 'Veri yok' : <Num value={ref / MB} format={(x) => trn(Math.round(x)) + ' MB'} duration={600} />}</Txt>
      {e ? <Btn x={1180} y={824} w={196} h={48} label={here && k === e.k ? 'Olayı incele' : here ? 'Günün olayına git' : 'Açık olaya git'} icon="ArrowUpRight" kind="dark" onClick={() => (here && k === e.k ? ctx.go({ view: 'event', id: e.id }) : ctx.openProfile(d.id, dayOf(e), e.k))} />
        : <Txt x={1376} y={859} size={16} f="b" color={v('sea')} align="right">{d.learning ? 'Profil oluşuyor' : 'Açık olay yok'}</Txt>}
    </section>
    <Foot ctx={ctx} />
  </Layer>;
}

export function Incident({ ctx }: { ctx: Ctx }) {
  const e = ctx.event(ctx.route.id);
  const l = 905, w = 471;
  const score = useMemo(() => ({ x: l, y: 365, w, h: 22, n: 50, step: w / 50, gap: 3, score: e?.score ?? 0, grow: 1 }), [e?.score]);
  if (!e) return <Layer><Txt x={64} y={200} size={40} f="s">Olay bulunamadı</Txt><Foot ctx={ctx} /></Layer>;
  const d = ctx.device(e.deviceId), f = e.flows[0], r = reasons(e), all = ctx.model.events, idx = all.findIndex((x) => x.id === e.id);
  const st = e.status, open = st === 'Açık';
  const keyval: Array<[string, string, string, string]> = [
    ['Cihaz', d.name, 'Grup', d.zone], ['Tarih', longDate(dayOf(e)), 'Yerel saat', dt(e.k)],
    ['Olağan gönderim', e.ref > 0 ? volumeText(e.ref) : 'Henüz öğreniliyor', 'Gözlenen', volumeText(e.observed)], ['Geçmiş kapsamı', `${Math.max(d.counts[e.k] ?? 0, d.dataDays)} günlük veri`, 'Kayıt türü', 'Akış özeti']
  ];
  return <Layer>
    <Breadcrumb label="Olaylar" onClick={() => ctx.go({ view: 'events' })} x={65} y={120} />
    <Mono x={158} y={120} size={13.5} className="pre">{'/  ' + e.code}</Mono>
    <Txt x={62} y={186} size={49} f="s" ls={-1.85} as="h1" fit={1000}>{short(e)}</Txt>
    <Txt x={1225} y={168} size={14} color={v('sub')} align="right">Öncelik sırası</Txt>
    <Mono x={1279} y={168} size={13.5} color={v('ink')} align="right">{`${idx + 1} / ${all.length}`}</Mono>
    {[0, 1].map((i) => <button key={i} type="button" className="circle-btn" aria-label={i ? 'Sonraki olay' : 'Önceki olay'} style={{ left: 1296 + 43 * i, top: 144, width: 37, height: 37 }}
      onClick={() => ctx.go({ view: 'event', id: all[(idx + (i ? 1 : all.length - 1)) % all.length]!.id })}><Icon name={i ? 'ChevronRight' : 'ChevronLeft'} size={17} /></button>)}
    <section aria-label="Bağlantı akışı">
      <Panel x={64} y={229} w={756} h={306} r={24} />
      <Tag x={97} y={273} color={v('fog')}>KAYNAK</Tag>
      <Txt x={97} y={311} size={24} f="b" ls={-0.65} color={v('chartText')} fit={330}>{d.name}</Txt>
      <Mono x={97} y={339} size={14} color={v('fog')}>{d.ip}</Mono>
      <EventMap ctx={ctx} e={e} d={d} />
      <Line x={96} y={471.5} u={788} vv={471.5} color={v('outline')} />
      <Icon name="ArrowUpRight" x={107} y={503} size={18} color={v('mint')} />
      <Txt x={125} y={508} size={14.5} f="b" color={v('chartText')}>{volumeText(e.observed) + ' gönderildi'}</Txt>
      <Txt x={789} y={508} size={14.5} color={v('fog')} align="right" className="pre">{dt(e.k) + '   /   15 dakika'}</Txt>
    </section>
    <section aria-labelledby="record-title">
      <Txt x={64} y={601} size={26} f="b" ls={-0.8} as="h2" id="record-title">Bağlantı kaydı</Txt>
      <Next x={819} y={597} label="Ham kaydı gör" onClick={() => ctx.modal('raw')} />
      <Line x={64} y={624.5} u={819} vv={624.5} />
      {keyval.map(([a, b, t, z], i) => { const y = 661 + i * 50; return <div key={a}>
        <Txt x={64} y={y} size={14.5} color={v('sub')}>{a}</Txt><Txt x={246} y={y} size={15.5} f="b">{b}</Txt>
        <Txt x={468} y={y} size={14.5} color={v('sub')}>{t}</Txt><Txt x={657} y={y} size={15.5} f="b">{z}</Txt>
        {i !== 3 && <Line x={64} y={y + 18.5} u={819} vv={y + 18.5} />}
      </div>; })}
      <Btn x={64} y={855} w={205} h={46} label="Cihaz profilini aç" icon="ArrowUpRight" kind="light" onClick={() => ctx.openProfile(d.id, dayOf(e), e.k)} />
      <Btn x={281} y={855} w={170} h={46} label="Bağlantılar" icon="ArrowUpRight" kind="light" onClick={() => ctx.openTraffic(d.id, dayOf(e), e.k, { scope: 'slot' })} />
    </section>
    <Line x={862.5} y={229} u={862.5} vv={911} />
    <aside aria-labelledby="score-title">
      <Txt x={l} y={258} size={25} f="b" ls={-0.78} as="h2" id="score-title">Öncelik puanı</Txt>
      <Severity priority={e.priority} score={e.score} x={1293} y={248} />
      <Row x={l - 4} y={341} lead={{ size: 74, f: 's' }} gap={9}>
        <Span size={74} f="s" ls={-3.8}><Num value={e.score} format={(x) => String(Math.round(x))} /></Span>
        <Span size={24} f="s" color={v('sub')} lift={2}>/ 100</Span>
      </Row>
      <ScoreBar input={score} onPick={() => ctx.modal('info')} />
      <Txt x={l} y={439} size={17} f="b" ls={-0.3} as="h3">Puanı oluşturan sinyaller</Txt>
      <Hit x={1328} y={411} w={49} h={42} label="Puanlama kuralları" onClick={() => ctx.modal('info')}><Icon name="CircleHelp" x={34} y={22} size={18} color={v('sub')} /></Hit>
      {r.map(([label, desc, icon, points], j) => { const y = 486 + j * 81; return <div key={label} className="signal" style={{ animationDelay: `${120 + j * 90}ms` }}>
        <Box x={l} y={y - 17} w={39} h={39} r={13} fill={v('pale')}><Icon name={icon} x={19.5} y={19.5} size={20} color={v('sea')} /></Box>
        <Txt x={l + 55} y={y} size={16} f="b">{label}</Txt><Txt x={l + 55} y={y + 23} size={14.5} color={v('sub')} fit={355}>{desc}</Txt>
        {points > 0 && <Mono x={1375} y={y + 6} size={16} color={v('ink')} align="right">{'+' + points}</Mono>}
        {j !== r.length - 1 && <Line x={l} y={y + 42.5} u={1376} vv={y + 42.5} />}
      </div>; })}
      <Line x={l} y={707.5} u={1376} vv={707.5} />
      <Txt x={l} y={753} size={20} f="b" ls={-0.4} as="h3">İnceleme kararı</Txt>
      <Txt x={1376} y={753} size={15} f="b" color={isActive(e) ? v('copper') : v('sea')} align="right" className="status-text">{st}</Txt>
      <Txt x={l} y={786} size={15} color={v('sub')} as="p" fit={w}>{open ? 'Planlı bir aktarım olup olmadığını kontrol et.' : e.decision ? `${e.decision.by}  ·  ${decidedText(e)}` : 'Karar ve not yerel veritabanında saklanır.'}</Txt>
      {!open && e.decision?.note && <p className="decision-note" style={{ left: l, top: 797, width: w }} title={e.decision.note}>{e.decision.note}</p>}
      <Btn x={l} y={854} w={218} h={47} label={open ? 'İncelemeye al' : 'Yeniden aç'} icon={open ? 'ArrowRight' : 'ChevronLeft'} kind="dark" disabled={ctx.busy} onClick={() => ctx.review(e, open ? 'İncelemede' : 'Açık')} />
      <Btn x={1137} y={854} w={239} h={47} label={open ? 'Karar ver' : 'Kararı düzenle'} icon="ChevronDown" kind="light" onClick={() => ctx.modal('decision')} />
    </aside>
    <Foot ctx={ctx} />
  </Layer>;
}
export type { Dev };
