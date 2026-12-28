// Mobil ekranlar (390 genişlik tasarım tuvali).
import { useEffect, useMemo, useState } from 'react';
import { useUi } from '../Stage.tsx';
import type { AnomalySummary } from '../../../shared/contracts.ts';
import { Panel, Wave, Dial, ScoreBar } from '../charts.tsx';
import { Txt, Mono, Tag, Row, Span, Icon, Hit, Btn, Next, Line, Box, IconBox, Severity, Num, v, textWidth } from '../ui.tsx';
import { group, short, deviceIcon, reasons, volumeText, clock, dt, longDate, focusSlot, isActive, isClosed, dayOf, homeEvents, whenText, decidedText, eventMatches, inTab, peakSlot, hero, target, type Dev } from '../model.ts';
import { togglePick, waveKeys, matches } from './desktop.tsx';
import { MB } from '../engine/core.ts';
import { useSlotServices } from '../traffic.tsx';
import { EventMap } from './eventmap.tsx';
import { Layer, Title, MobileToolbar, Pager, Breadcrumb, page, type Ctx } from './common.tsx';

const trn = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });

function EventRow({ ctx, e, y }: { ctx: Ctx; e: AnomalySummary; y: number }) {
  const d = ctx.device(e.deviceId), done = isClosed(e), list = ctx.route.view === 'events';
  return <div className={'list-row' + (done ? ' closed' : '')}>
    <Hit x={16} y={y - 33} w={358} h={68} label={`${d.name} ${short(e)}` + (done ? ` · ${e.status}` : '')} onClick={() => ctx.go({ view: 'event', id: e.id })} className="row-hit" />
    {done && <Box x={10} y={y - 31} w={370} h={62} r={16} className="closed-frame" />}
    <IconBox kindIcon={deviceIcon(d)} x={18} y={y - 20} />
    <Txt x={70} y={y - 3} size={15.3} f="b" fit={190}>{d.name}</Txt><Txt x={70} y={y + 17} size={13} ls={-0.25} color={v('sub')} fit={190}>{short(e)}</Txt>
    {list || done ? <><Txt x={344} y={y - 3} size={13} f="b" color={done ? v('sea') : v('sub')} align="right">{(done ? '✓ ' : '') + e.status}</Txt><Mono x={344} y={y + 16} size={11.5} align="right">{whenText(e)}</Mono></>
      : <><Severity priority={e.priority} score={e.score} x={267} y={y - 5} /><Mono x={344} y={y + 16} size={11.5} align="right">{dayOf(e) === ctx.model.days[14] ? clock(e.k) : whenText(e)}</Mono></>}
    <Icon name="ChevronRight" x={362} y={y} size={17} color={v('sub')} className="row-arrow" />
    <Line x={18} y={y + 36.5} u={372} vv={y + 36.5} />
  </div>;
}

export function MobileHome({ ctx }: { ctx: Ctx }) {
  const ds = ctx.zoneDevices(), { list: es, top: e, older } = homeEvents(ctx.model, ctx.relevant()), live = ctx.model.live;
  const queueTitle = live ? 'İnceleme sırası' : 'Günün olayları';
  const f = ctx.focus && (ctx.focus.id === null || ds.some((x) => x.id === ctx.focus!.id)) ? ctx.focus : null;
  const h = hero(ds, f, (id) => ctx.device(id));
  const d = h.kind === 'device' ? h.dev : e ? ctx.device(e.deviceId) : ds[0];
  const vol = !!e && e.facts[0]?.[0] === 'volume' && e.ref > 0;
  const sel = useMemo(() => ({ id: f?.id ?? null, k: f?.k ?? null }), [f?.id, f?.k]);
  const big = (value: number, format: (x: number) => string, unit: string) => <Row x={33} y={270} lead={{ size: 58, f: 's' }} gap={14} as="h1">
    <Span size={58} f="s" ls={-2.2} color={v('chartText')}><Num value={value} format={format} /></Span>
    <Span size={24} f="i" ls={-0.5} color={v('mint')} lift={3}>{unit}</Span>
  </Row>;
  const mb = (x: number) => trn(Math.round(x));
  const sum = (x: Dev) => x.send.reduce<number>((a, b) => a + (b ?? 0), 0);
  const total = ds.reduce((a, x) => a + sum(x), 0), senders = ds.filter((x) => sum(x) > 0).length;
  const busiest = [...ds].filter((x) => sum(x) > 0).sort((a, b) => sum(b) - sum(a)).slice(0, 4);
  // Olay varken liste iki sayfa arasında 10 saniyede bir döner; klavye odağında ve animasyon duraklatıldığında durur.
  const { motion } = useUi();
  const [pick, setSlide] = useState(0), [hold, setHold] = useState(false);
  const slide = es.length ? pick : 1;
  useEffect(() => {
    if (!es.length || hold || !motion) return;
    const t = setInterval(() => setSlide((x) => 1 - x), 10_000);
    return () => clearInterval(t);
  }, [es.length > 0, hold, motion, pick]);
  return <Layer>
    <Title a="Ağın" b="ritmi" x={18} y={153} size={34} />
    <MobileToolbar ctx={ctx} />
    <section aria-label="Öne çıkan olay">
      <Panel x={16} y={176} w={358} h={400} r={24} />
      {ds.length > 0 && <Wave devices={ds} event={e ? { deviceId: e.deviceId, k: e.k } : null} sel={sel} x={37} y={356} w={316} h={113} stage={{ x: 18, y: 300, w: 354, h: 200 }}
        onPick={(p) => togglePick(ctx, p)} onKey={waveKeys(ctx, ds, e)} label={`${ds.length} cihazın günlük gönderim eğrileri. Bir çizgiye dokunarak cihazı seç.`} />}
      {d && <Hit x={311} y={185} w={54} h={47} label="Cihaz profili" onClick={() => ctx.go({ view: 'profile', id: d.id }, { slot: f?.k ?? null })}><Icon name="ArrowUpRight" x={32} y={23} size={20} color={v('chartText')} /></Hit>}
      {h.kind === 'device' ? <div className="hero-swap" key={'d' + h.dev.id + ':' + h.k}>
        <Icon name="Crosshair" x={46} y={207} size={16} color={v('mint')} />
        <Mono x={63} y={211} size={11} ls={0.9} color={v('mint')}>{'SEÇİLİ CİHAZ  /  ' + clock(h.k)}</Mono>
        {h.v !== null && h.ref ? big(h.v / h.ref, (x) => trn(Math.round(x * 10) / 10) + '×', 'olağana göre') : big((h.v ?? 0) / MB, mb, 'MB')}
        <Txt x={37} y={300} size={14} f="b" ls={-0.25} color={v('chartText')} as="p" fit={316}>{`${h.dev.name}, ${dt(h.k)}: ${volumeText(h.v)}`}</Txt>
        <Txt x={37} y={322} size={14} color={v('fog')} as="p">{h.ref ? `Olağan değer ${volumeText(h.ref)}.` : 'Bu aralıkta olağan gönderim yok.'}</Txt>
        <Btn x={36} y={510} w={200} h={46} label={h.event ? 'Olayı incele' : 'Profili aç'} icon="ArrowUpRight" kind="orange" onClick={() => (h.event ? ctx.go({ view: 'event', id: h.event.id }) : ctx.go({ view: 'profile', id: h.dev.id }, { slot: h.k }))} />
        <Btn x={244} y={510} w={110} h={46} label="Kaldır" icon={null} kind="pale" onClick={() => ctx.setFocus(null)} />
      </div> : h.kind === 'slot' ? <div className="hero-swap" key={'s' + h.k}>
        <Icon name="Clock3" x={46} y={207} size={16} color={v('mint')} />
        <Mono x={63} y={211} size={11} ls={0.9} color={v('mint')}>{'SEÇİLİ ARALIK  /  TÜM AĞ'}</Mono>
        {big(h.total / MB, mb, 'MB toplam')}
        <Txt x={37} y={300} size={14} f="b" ls={-0.25} color={v('chartText')} as="p">{`${dt(h.k)}: ${h.active} cihaz veri gönderdi.`}</Txt>
        <Txt x={37} y={322} size={14} color={v('fog')} as="p">{h.top ? `En yoğun: ${h.top.name}, ${volumeText(h.topV)}.` : 'Gönderim yok.'}</Txt>
        {h.top && <Btn x={36} y={510} w={200} h={46} label="En yoğunu seç" icon="Crosshair" kind="orange" onClick={() => ctx.setFocus({ id: h.top!.id, k: h.k })} />}
        <Btn x={244} y={510} w={110} h={46} label="Kaldır" icon={null} kind="pale" onClick={() => ctx.setFocus(null)} />
      </div> : e && d ? <div className="hero-swap" key={'e' + e.id}>
        <Icon name="Activity" x={46} y={207} size={17} color={v('warm')} />
        <Mono x={63} y={211} size={11} ls={0.9} color={v('label')}>{e.priority.toLocaleUpperCase('tr') + ' ÖNCELİK'}</Mono>
        {big(vol ? e.observed / e.ref : e.score, (x) => (vol ? trn(Math.round(x * 10) / 10) + '×' : String(Math.round(x))), vol ? 'veri çıkışı' : 'puan')}
        <Txt x={37} y={300} size={14} f="b" ls={-0.25} color={v('chartText')} as="p" fit={316}>{`${d.name}, 15 dakikada ${volumeText(e.observed)} gönderdi.`}</Txt>
        <Txt x={37} y={322} size={14} color={v('fog')} as="p">{vol ? `Aynı aralıkta olağan değer ${volumeText(e.ref)}.` : short(e) + '.'}</Txt>
        <Btn x={36} y={510} w={318} h={46} label="Olayı incele" icon="ArrowUpRight" kind="orange" onClick={() => ctx.go({ view: 'event', id: e.id })} />
      </div> : <div className="hero-swap" key="quiet">
        <Icon name="Radio" x={46} y={207} size={16} color={v('mint')} />
        <Mono x={63} y={211} size={11} ls={0.9} color={v('mint')}>{!live ? longDate(ctx.model.days[14]).toLocaleUpperCase('tr') : ctx.model.nowK === null ? 'SON GÜN  /  TÜM AĞ' : 'BUGÜN  /  CANLI'}</Mono>
        {big(total / MB, mb, 'MB gönderim')}
        <Txt x={37} y={300} size={14} f="b" ls={-0.25} color={v('chartText')} as="p">{`${senders} / ${ds.length} cihaz veri gönderdi.`}</Txt>
        <Txt x={37} y={322} size={14} color={v('fog')} as="p">{older ? `Önceki günlerden ${older} olay bekliyor.` : live ? 'Açık olay yok.' : 'O gün olay yok.'}</Txt>
        <Btn x={36} y={510} w={318} h={46} label="Cihazlara git" icon="ArrowRight" kind="orange" onClick={() => ctx.go({ view: 'devices' })} />
      </div>}
    </section>
    <section aria-label={slide ? 'En yoğunlar' : queueTitle} onFocus={(ev) => setHold((ev.target as HTMLElement).matches(':focus-visible'))} onBlur={() => setHold(false)}>
      <Txt x={18} y={624} size={22} f="b" ls={-0.7} as="h2">{slide ? 'En yoğunlar' : queueTitle}</Txt>
      {es.length > 0 && [0, 1].map((i) => <button key={i} type="button" className="circle-btn" aria-label={i ? 'Sonraki liste' : 'Önceki liste'} onClick={() => setSlide((x) => 1 - x)}
        style={{ left: 18 + textWidth(slide ? 'En yoğunlar' : queueTitle, 22, 'b') + 12 + i * 36, top: 601, width: 30, height: 30 }}><Icon name={i ? 'ChevronRight' : 'ChevronLeft'} size={15} /></button>)}
      <Next x={370} y={621} label="Tümü" onClick={() => (slide ? ctx.go({ view: 'devices' }) : ctx.go({ view: 'events' }, live ? undefined : { filter: 'Tümü' }))} />
      <Line x={18} y={640.5} u={372} vv={640.5} />
      {slide ? <div className="hero-swap" key="busy">
      {busiest.map((x, j) => { const y = 676 + j * 73; return <div key={x.id} className="list-row">
        <Hit x={16} y={y - 33} w={358} h={68} label={`${x.name} profili`} onClick={() => ctx.go({ view: 'profile', id: x.id })} className="row-hit" />
        <IconBox kindIcon={deviceIcon(x)} x={18} y={y - 20} />
        <Txt x={70} y={y - 3} size={15.3} f="b" fit={180}>{x.name}</Txt><Txt x={70} y={y + 17} size={13} ls={-0.25} color={v('sub')}>{volumeText(sum(x)) + ' gönderdi'}</Txt>
        <Txt x={344} y={y + 5} size={13} f="b" color={v('sub')} align="right">{group(x)}</Txt>
        <Icon name="ChevronRight" x={362} y={y} size={17} color={v('sub')} className="row-arrow" />
        <Line x={18} y={y + 36.5} u={372} vv={y + 36.5} />
      </div>; })}
      {!busiest.length && <Txt x={18} y={683} size={15} color={v('sub')}>{live ? 'Bugün henüz gönderim yok.' : 'O gün gönderim yok.'}</Txt>}
      </div> : <div className="hero-swap" key="queue">
        {es.slice(0, 4).map((ev, j) => <EventRow key={ev.id} ctx={ctx} e={ev} y={676 + j * 73} />)}
      </div>}
    </section>
    <footer><Mono x={18} y={973} className="pre">{`${ds.length} cihaz  /  ${es.filter(isActive).length} açık olay`}</Mono><Txt x={372} y={973} size={13} color={v('sub')} align="right">{longDate(ctx.model.days[14])}</Txt></footer>
  </Layer>;
}

export function MobileList({ ctx }: { ctx: Ctx }) {
  const devicesView = ctx.route.view === 'devices', [q, setQ] = useState('');
  const list: Array<Dev | AnomalySummary> = devicesView ? ctx.zoneDevices().filter((d) => (ctx.filter === 'Tümü' || ctx.filter === group(d)) && matches(d, q)) : ctx.listed().filter((e) => inTab(e, ctx.filter) && eventMatches(e, ctx.query));
  const { rows, pages } = page(list, 8, ctx.page);
  return <Layer>
    <Txt x={18} y={155} size={33} f="s" ls={-1} as="h1">{devicesView ? 'Cihazlar' : 'Olaylar'}</Txt>
    <MobileToolbar ctx={ctx} />
    <Btn x={18} y={181} w={184} h={44} label={`${ctx.filter} (${list.length})`} icon="ListFilter" kind="light" onClick={() => ctx.modal('filters')} />
    <label className="list-search" style={{ left: 212, top: 181, width: 160, height: 44 }}>
      <Icon name="Search" size={15} color={v('sub')} />
      <input type="search" placeholder="Ara" aria-label={devicesView ? 'Cihazlarda ara' : 'Olaylarda ara'} value={devicesView ? q : ctx.query} onChange={(e) => { if (devicesView) { setQ(e.target.value); ctx.setPage(0); } else ctx.setQuery(e.target.value); }} />
    </label>
    <Line x={18} y={244.5} u={372} vv={244.5} />
    {rows.map((item, j) => {
      const y = 280 + 73 * j;
      if (!devicesView) return <EventRow key={(item as AnomalySummary).id} ctx={ctx} e={item as AnomalySummary} y={y} />;
      const d = item as Dev;
      return <div key={d.id} className="list-row">
        <Hit x={16} y={y - 33} w={358} h={68} label={d.name} onClick={() => ctx.go({ view: 'profile', id: d.id })} className="row-hit" />
        <IconBox kindIcon={deviceIcon(d)} x={18} y={y - 20} />
        <Txt x={70} y={y - 2} size={15.5} f="b" fit={180}>{d.name}</Txt><Mono x={70} y={y + 16}>{d.ip}</Mono>
        <Txt x={339} y={y + 5} size={14} f="b" color={v('sub')} align="right">{group(d)}</Txt>
        <Icon name="ChevronRight" x={362} y={y} size={17} color={v('sub')} className="row-arrow" />
        <Line x={18} y={y + 36.5} u={372} vv={y + 36.5} />
      </div>;
    })}
    {!list.length && <Txt x={18} y={296} size={16} color={v('sub')}>{!devicesView && ctx.filter === 'Açık' && !ctx.query ? 'Bekleyen açık olay yok.' : 'Bu filtrede kayıt yok.'}</Txt>}
    {pages > 1 && <Pager ctx={ctx} x={371} y={875} pages={pages} />}
    <Txt x={18} y={879} size={14} color={v('sub')}>{longDate(ctx.model.days[14])}</Txt>
  </Layer>;
}

export function MobileDevice({ ctx }: { ctx: Ctx }) {
  const d = ctx.device(ctx.route.id), days = ctx.model.days, day = ctx.day, row = d.rows[day] ?? d.send, k = ctx.slot ?? (day === 14 ? focusSlot(d, null) : peakSlot(row));
  const mine = ctx.model.events.filter((x) => x.deviceId === d.id), ofDay = mine.filter((x) => dayOf(x) === days[day]);
  const e = ofDay.find(isActive) ?? ofDay[0] ?? mine.find(isActive);
  const sendK = row[k] ?? null, ref = d.levels[k] ?? null, ratioOk = sendK !== null && !!ref && !d.learning;
  const services = useSlotServices(d.id, days[day], k);
  return <Layer>
    <Breadcrumb label="Cihazlar" onClick={() => ctx.go({ view: 'devices' })} x={19} y={139} />
    <MobileToolbar ctx={ctx} zones={false} />
    <Txt x={17} y={189} size={33} f="s" ls={-1.25} as="h1" fit={230}>{d.name}</Txt>
    <Mono x={371} y={186} align="right">{d.ip}</Mono>
    <section aria-labelledby="m-trace">
      <Panel x={16} y={217} w={358} h={419} r={23} />
      <Dial dev={d} day={day} k={k} cx={195} cy={438} r={127} stage={{ x: 18, y: 262, w: 354, h: 352 }} label={`${d.name} cihazının 24 saatlik davranış izi. Bir saate dokunarak aralığı seç.`} onPick={(p) => ctx.setSlot(p.k)} />
      <Txt x={38} y={258} size={22} f="b" ls={-0.6} color={v('chartText')} as="h2" id="m-trace">Davranış izi</Txt>
      <Hit x={316} y={225} w={48} h={48} label="Davranış izini anla" onClick={() => ctx.modal('dialinfo')}><Icon name="Info" x={24} y={25} size={19} color={v('fog')} /></Hit>
      <Txt x={195} y={444} size={127 * 0.268} f="s" ls={-1.7} color={v('chartText')} align="center">{ratioOk ? <Num key={d.id} value={sendK! / ref!} format={(x) => trn(Math.round(x * 10) / 10) + '×'} /> : '—'}</Txt>
      <Txt x={195} y={438 + 127 * 0.19} size={127 * 0.078} color={v('fog')} align="center">{sendK === null ? 'Veri eksik' : d.learning ? 'Öğreniyor' : 'Olağana göre'}</Txt>
      <Txt x={195} y={609} size={14} color={v('fog')} align="center" className="pre">{`${Math.max(d.counts[k] ?? 0, d.dataDays)} gün geçmiş   /   ${longDate(days[day])}`}</Txt>
    </section>
    <Txt x={18} y={689} size={18} f="b" as="h3">Seçili aralık</Txt><Mono x={132} y={688} size={13}>{clock(k) + '–' + clock(k + 1)}</Mono>
    {[0, 1].map((j) => <button key={j} type="button" className="circle-btn" aria-label={j ? 'Sonraki aralık' : 'Önceki aralık'} onClick={() => ctx.setSlot((96 + k + (j ? 1 : -1)) % 96)} style={{ left: 303 + j * 47 - 20, top: 662, width: 40, height: 40 }}><Icon name={j ? 'ChevronRight' : 'ChevronLeft'} size={18} /></button>)}
    <Line x={18} y={717.5} u={372} vv={717.5} />
    <Tag x={18} y={753}>GÖNDERİLEN</Tag><Tag x={208} y={753}>MEDYAN</Tag>
    <Txt x={18} y={797} size={29} f="s">{sendK === null ? 'Veri yok' : <Num value={sendK / MB} format={(x) => trn(Math.round(x)) + ' MB'} duration={600} />}</Txt>
    <Txt x={208} y={797} size={29} f="s">{d.learning ? 'Veri az' : ref === null ? 'Veri yok' : <Num value={ref / MB} format={(x) => trn(Math.round(x)) + ' MB'} duration={600} />}</Txt>
    {e && <Btn x={18} y={845} w={173} h={48} label="Olayı incele" icon="ArrowUpRight" kind="dark" onClick={() => ctx.go({ view: 'event', id: e.id })} />}
    <Btn x={e ? 199 : 18} y={845} w={e ? 173 : 354} h={48} label="Bağlantılar" icon="ArrowUpRight" kind="light" onClick={() => ctx.openTraffic(d.id, days[day] ?? ctx.model.latest, k)} />
    <Tag x={18} y={931}>SERVİSLER</Tag>
    <Txt x={104} y={931} size={14} f="b" fit={268}>{services === null ? '…' : services.length ? services.slice(0, 3).join(', ') + (services.length > 3 ? `  +${services.length - 3}` : '') : 'Bu aralıkta trafik yok'}</Txt>
  </Layer>;
}

export function MobileIncident({ ctx }: { ctx: Ctx }) {
  const e = ctx.event(ctx.route.id);
  const score = useMemo(() => ({ x: 18, y: 484, w: 355, h: 16, n: 50, step: 7.1, gap: 2.2, score: e?.score ?? 0, grow: 1 }), [e?.score]);
  if (!e) return <Layer><Txt x={18} y={200} size={28} f="s">Olay bulunamadı</Txt></Layer>;
  const d = ctx.device(e.deviceId), f = e.flows[0], open = e.status === 'Açık';
  return <Layer>
    <Breadcrumb label="Olaylar" onClick={() => ctx.go({ view: 'events' })} x={19} y={139} />
    <Mono x={370} y={139} size={13} align="right">{e.code}</Mono>
    <Txt x={17} y={185} size={27.5} f="s" ls={-1} as="h1" fit={355}>{short(e)}</Txt>
    <section aria-label="Bağlantı akışı">
      <Panel x={16} y={209} w={358} h={205} r={20} />
      <Mono x={35} y={250} size={15} color={v('chartText')} fit={150}>{d.name}</Mono>
      <Mono x={35} y={273} color={v('fog')}>{d.ip}</Mono>
      <EventMap ctx={ctx} e={e} d={d} mobile />
      <Txt x={35} y={390} size={14} f="b" color={v('chartText')}>{volumeText(e.observed) + ' gönderildi'}</Txt><Mono x={355} y={390} size={13} color={v('fog')} align="right">{dt(e.k)}</Mono>
    </section>
    <Txt x={18} y={465} size={19} f="b" as="h2">Öncelik puanı</Txt>
    <Txt x={370} y={468} size={24} f="s" align="right"><Num value={e.score} format={(x) => `${Math.round(x)} / 100`} /></Txt>
    <ScoreBar input={score} onPick={() => ctx.modal('info')} />
    {reasons(e).map(([t, text, icon, n], j) => { const y = 539 + j * 73; return <div key={t} className="signal" style={{ animationDelay: `${120 + j * 90}ms` }}>
      <Icon name={icon} x={29} y={y + 5} size={19} color={v('sea')} />
      <Txt x={51} y={y} size={15} f="b">{t}</Txt><Txt x={51} y={y + 20} size={13.5} ls={-0.3} color={v('sub')} fit={321}>{text}</Txt>
      {n > 0 && <Mono x={372} y={y} size={14} color={v('ink')} align="right">{'+' + n}</Mono>}<Line x={18} y={y + 39.5} u={372} vv={y + 39.5} />
    </div>; })}
    <Txt x={18} y={770} size={15} f="b">Karar</Txt><Txt x={372} y={770} size={15} f="b" color={v('sea')} align="right">{e.status}</Txt>
    {!open && e.decision && <Txt x={64} y={770} size={12.5} color={v('sub')} fit={200}>{`${e.decision.by} · ${decidedText(e)}`}</Txt>}
    {!open && e.decision?.note && <p className="decision-note" style={{ left: 18, top: 852, width: 354, height: 20 }} title={e.decision.note}>{e.decision.note}</p>}
    <Btn x={18} y={801} w={172} h={45} label={open ? 'İncelemeye al' : 'Yeniden aç'} kind="dark" disabled={ctx.busy} onClick={() => ctx.review(e, open ? 'İncelemede' : 'Açık')} />
    <Btn x={199} y={801} w={173} h={45} label="Karar ver" icon="ChevronDown" kind="light" onClick={() => ctx.modal('decision')} />
    <Next x={164} y={895} label="Cihaz profili" onClick={() => ctx.openProfile(d.id, dayOf(e), e.k)} />
    <Next x={369} y={895} label="Ham kayıt" onClick={() => ctx.modal('raw')} />
  </Layer>;
}
