// Olay sayfasındaki bağlantı haritası: olayın 15 dakikasındaki gerçek bağlantılar (ajan ayrıntısı) düğüm olarak.
// Ayrıntı yoksa ya da yüklenirken olayın özet akışları gösterilir. Sağ üstte hedef, program ve bağlantı sayısı.
import { useMemo } from 'react';
import type { AnomalySummary } from '../../../shared/contracts.ts';
import { FlowMap, Trail } from '../charts.tsx';
import { Mono, v } from '../ui.tsx';
import { volumeText, dt, dayOf, type Dev } from '../model.ts';
import { useEventFlows, eventMapFlows, mapSummary } from '../traffic.tsx';
import type { Ctx } from './common.tsx';

export function EventMap({ ctx, e, d, mobile }: { ctx: Ctx; e: AnomalySummary; d: Dev; mobile?: boolean }) {
  const detail = useEventFlows(d.id, e.start);
  const flows = useMemo(() => eventMapFlows(detail, e.flows), [detail, e.flows]);
  const sum = mapSummary(flows), day = dayOf(e);
  const geo = mobile
    ? { sx: 44, sy: 330, cx: 232, cy: 330, rx: 122, ry: 30, minX: 20, maxX: 370, minY: 290, maxY: 372 }
    : { sx: 132, sy: 405, cx: 560, cy: 396, rx: 225, ry: 58, minX: 72, maxX: 812, minY: 240, maxY: 462 };
  const stage = mobile ? { x: 18, y: 211, w: 354, h: 166 } : { x: 66, y: 231, w: 752, h: 236 };
  const label = `${d.name} cihazının ${dt(e.k)} aralığında ${sum.targets} hedefe bağlantısı; toplam ${volumeText(e.observed)} gönderim. Düğümün üzerine gelince ayrıntı görünür; düğüm sürüklenebilir, tıklayınca o hedefin bağlantıları açılır.`;
  const counts = `${sum.programs ? sum.programs + ' program · ' : ''}${sum.conns ? sum.conns + ' bağlantı' : detail === null ? 'yükleniyor' : 'özet kayıt'}`;
  const target = flows.length === 1 ? flows[0] : undefined;
  if (target) {
    const pos = mobile ? { x: 48, y: 322, w: 294, h: 39 } : { x: 109, y: 395, w: 666, h: 72 };
    const right = mobile ? 355 : 787;
    return <>
      {!mobile && <Mono x={right} y={273} size={11.5} ls={1.1} color={v('label')} align="right">HEDEF</Mono>}
      <Mono x={right} y={mobile ? 250 : 310} size={mobile ? 14 : 21} color={v('chartText')} align="right" fit={mobile ? 165 : 390}>{target.label}</Mono>
      <Mono x={right} y={mobile ? 273 : 339} size={mobile ? 12 : 14} color={v('fog')} align="right">{target.proto.toUpperCase()} / {target.port}</Mono>
      <Trail {...pos} observed={e.observed} stage={stage} label={`${d.name} → ${target.dst}, ${volumeText(e.observed)}`}
        onPick={({ at }) => at === 'src' ? ctx.openProfile(d.id, day, e.k) : ctx.openTraffic(d.id, day, e.k, { scope: 'slot', field: 'target', text: target.label })} />
    </>;
  }
  return <>
    {mobile ? <>
      <Mono x={355} y={250} size={14} color={v('chartText')} align="right">{`${sum.targets} hedef`}</Mono>
      <Mono x={355} y={273} color={v('fog')} align="right" fit={170}>{counts}</Mono>
    </> : <>
      <Mono x={787} y={273} size={11.5} ls={1.1} color={v('label')} align="right">HEDEFLER</Mono>
      <Mono x={787} y={310} size={21} color={v('chartText')} align="right">{`${sum.targets} hedef`}</Mono>
      <Mono x={787} y={339} size={14} color={v('fog')} align="right" fit={380}>{counts}</Mono>
    </>}
    {/* Tuval yazıların üstünde: ipucu kutusu başlığı örter. */}
    <FlowMap flows={flows} geo={geo} stage={stage} label={label}
      onPick={(p) => (p.at === 'src' ? ctx.openProfile(d.id, day, e.k) : ctx.openTraffic(d.id, day, e.k, p.rest ? { scope: 'slot' } : { scope: 'slot', field: 'target', text: p.label }))} />
  </>;
}
