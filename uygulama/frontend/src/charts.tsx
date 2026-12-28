// Grafiklerin React sarmalayıcıları. Tüm çizim engine/ altındadır.
// Her grafik tıklanabilir: imlecin altındaki öğe vurgulanır, tıklama ilgili alanı seçer.
import { useMemo } from 'react';
import { buildHistory, paintHistoryFrame, paintHistoryStatic, pickHistory, lerpHistory } from './engine/history.ts';
import { Stage } from './Stage.tsx';
import { chartPanel, MB, lerp } from './engine/core.ts';
import { buildWave, paintWaveStatic, paintWaveFrame, lerpWave, pickWave, type WaveInput, type WavePick, type WaveSel, type WaveLine } from './engine/wave.ts';
import { buildDial, paintDialStatic, paintDialFrame, lerpDial, pickDial, type DialInput, type DialPick } from './engine/dial.ts';
import { buildTrail, paintTrailStatic, paintTrailFrame, lerpTrail, pickTrail, type TrailInput, type TrailPick } from './engine/trail.ts';
import {
  paintSpark, lerpSpark, pickSpark, paintRing, lerpRing, pickRing, paintHeat, lerpHeat, pickHeat, paintScore, lerpScore, pickScore,
  type RingInput, type RingPick, type RingSel, type ScoreInput, type SlotPick, type HeatPick, type HeatSel
} from './engine/misc.ts';
import { buildMap, paintMapFrame, lerpMap, pickMap, dragMap, type MapInput, type MapFlow, type MapPick } from './engine/flowmap.ts';
import type { Dev } from './model.ts';

const grown = <T extends { grow: number }>(i: T): T => ({ ...i, grow: 0 });
const total = (d: Dev) => d.send.reduce<number>((a, b) => a + (b ?? 0), 0);

type Rect = { x: number; y: number; w: number; h: number; r?: number };
/** chartPanel(): degrade zemin, ince çerçeve ve doku. */
export function Panel({ x, y, w, h, r = 26 }: Rect) {
  const input = useMemo(() => ({ x, y, w, h, r }), [x, y, w, h, r]);
  return <Stage x={x - 1} y={y - 1} w={w + 2} h={h + 2} input={input} still lerp={(_a, b) => b} paintStatic={(m) => chartPanel(m.x, m.y, m.w, m.h, m.r)} />;
}

/** Derinlik sırası: öne alınan cihaz en önde, diğerleri günlük hacme göre arkadan öne. */
export function waveOrder(devices: Dev[], focusId: number | null): Dev[] {
  const rest = devices.filter((d) => d.id !== focusId).sort((a, b) => total(b) - total(a) || a.id - b.id);
  const f = devices.find((d) => d.id === focusId);
  return f ? [...rest, f] : rest;
}

/** Ağın ritmi: her cihaz ayrı iplik. Tıklama cihazı ve 15 dakikalık aralığı seçer. */
export function Wave({ devices, event, sel, x, y, w, h, stage, label, onPick, onKey }: {
  devices: Dev[]; event: { deviceId: number; k: number } | null; sel: WaveSel;
  x: number; y: number; w: number; h: number; stage: Rect; label: string;
  onPick: (p: WavePick) => void; onKey?: (key: string) => boolean;
}) {
  const focusId = sel.id ?? event?.deviceId ?? null;
  const featured = sel.k === null ? devices.find(d => d.id === event?.deviceId) : undefined;
  const history = useMemo(() => {
    if (!featured || !event || featured.send[event.k] == null || featured.rows.length !== 15) return null;
    const anomaly = featured.dayEvents.find(e => e.k === event.k);
    return { x,y,w,h, grow: 1, rows: featured.rows, id: featured.id, k: event.k,
      hasLarge: !!anomaly?.facts.some(([fact]) => fact === 'volume') };
  }, [featured, event?.k, x, y, w, h]);
  const sig = devices.map((d) => d.id).join(',');
  const input = useMemo<WaveInput>(() => {
    const order = waveOrder(devices, focusId), n = order.length, hasFocus = focusId !== null && order[n - 1]?.id === focusId;
    const lines: WaveLine[] = order.map((d, i) => ({
      id: d.id, name: d.name, send: d.send.map((v) => (v ?? 0) / MB),
      z: hasFocus ? (i === n - 1 ? 1 : (i / Math.max(1, n - 2)) * 0.9) : i / Math.max(1, n - 1), hot: hasFocus && i === n - 1 ? 1 : 0
    }));
    return { x, y, w, h, lines, eventId: event?.deviceId ?? null, eventK: event?.k ?? null, grow: 1 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, devices[0]?.rows, focusId, event?.deviceId, event?.k, x, y, w, h]);
  const look = useMemo(() => sel, [sel.id, sel.k]);
  if (history) return <Stage key="history" {...stage} input={history} lerp={lerpHistory} enter={grown}
    build={buildHistory} paintStatic={paintHistoryStatic} paintFrame={paintHistoryFrame}
    animated={m => m.peak > 0} pick={pickHistory} onPick={onPick} onKey={onKey}
    label="Önceki 14 gün ve seçili gün. Ön çizgide cihazı, boş alanda tüm ağın aralığını seç. Ok tuşlarıyla gezin." />;
  return <Stage key="network" {...stage} input={input} lerp={lerpWave} enter={grown} duration={900} label={label}
    build={buildWave} paintStatic={paintWaveStatic} paintFrame={paintWaveFrame} animated={(m) => m.peak > 0}
    sel={look} pick={pickWave} onPick={onPick} onKey={onKey} />;
}

/** Davranış izi: 24 saatlik dairesel profil. Tıklama aralığı seçer. */
export function Dial({ dev, day, k, cx, cy, r, stage, label, onPick, onKey }: {
  dev: Dev; day: number; k: number; cx: number; cy: number; r: number; stage: Rect; label: string;
  onPick: (p: DialPick) => void; onKey?: (key: string) => boolean;
}) {
  const send = dev.rows[day] ?? dev.send;
  const past = useMemo(() => dev.rows.filter((_, i) => i !== day).slice(0, 14).map((row) => row.map((v) => (v === null ? null : v / MB))).filter((row) => row.some((x) => x !== null)), [dev, day]);
  const input = useMemo<DialInput>(() => ({ cx, cy, r, past, send, levels: dev.levels, k, eventK: day === 14 ? dev.dayEvents[0]?.k ?? null : null, grow: 1 }), [dev, past, send, day, k, cx, cy, r]);
  return <Stage {...stage} input={input} lerp={lerpDial} enter={grown} duration={1000} label={label}
    build={buildDial} paintStatic={paintDialStatic} paintFrame={paintDialFrame} animated={(m) => m.bars.length > 0 || m.threads.length > 0}
    pick={pickDial} onPick={onPick} onKey={onKey} />;
}

/** Olay akışı: kaynaktan hedefe iz ve ışık paketleri. Uçlar ve iz tıklanabilir. */
export function Trail({ observed, x, y, w, h, stage, label, onPick }: { observed: number; x: number; y: number; w: number; h: number; stage: Rect; label: string; onPick: (p: TrailPick) => void }) {
  const input = useMemo<TrailInput>(() => ({ x, y, w, h, observed, grow: 1 }), [x, y, w, h, observed]);
  return <Stage {...stage} input={input} lerp={lerpTrail} enter={grown} duration={1000} label={label}
    build={buildTrail} paintStatic={paintTrailStatic} paintFrame={paintTrailFrame} animated={(m) => m.count > 0}
    pick={pickTrail} onPick={onPick} />;
}

/** Olay anındaki bağlantı haritası: o 15 dakikadaki her hedef hacmine göre büyüyen bir düğüm; iplikler dalgalanır. */
export function FlowMap({ flows, geo, stage, label, onPick }: {
  flows: MapFlow[]; geo: Omit<MapInput, 'flows' | 'grow'>; stage: Rect; label: string; onPick: (p: MapPick) => void
}) {
  const input = useMemo<MapInput>(() => ({ ...geo, flows, grow: 1 }), [flows, geo.sx, geo.sy, geo.cx, geo.cy, geo.rx, geo.ry, geo.minX, geo.maxX, geo.minY, geo.maxY]);
  return <Stage {...stage} input={input} lerp={lerpMap} enter={grown} duration={1100} label={label}
    build={buildMap} paintFrame={paintMapFrame} animated={(m) => m.nodes.length > 0}
    pick={pickMap} onPick={onPick} drag={dragMap} />;
}

/** row/eventK: başka bir güne ait olay için o günün satırı ve olay anı. */
export function Spark({ dev, row = dev.send, eventK = dev.dayEvents[0]?.k ?? null, x, y, w, h, onPick }: { dev: Dev; row?: Array<number | null>; eventK?: number | null; x: number; y: number; w: number; h: number; onPick?: (p: SlotPick) => void }) {
  const input = useMemo(() => ({ x, y, w, h, send: row, eventK, grow: 1 }), [row, eventK, x, y, w, h]);
  return <Stage x={x - 4} y={y - 4} w={w + 8} h={h + 8} input={input} lerp={lerpSpark} enter={grown} duration={800} paintStatic={paintSpark}
    {...(onPick ? { pick: pickSpark, onPick } : {})} />;
}

export function Ring({ input, sel, onPick, onHover }: { input: RingInput; sel?: RingSel; onPick?: (p: RingPick) => void; onHover?: (p: RingPick | null) => void }) {
  const { cx, cy, r } = input;
  return <Stage x={cx - r - 8} y={cy - r - 8} w={2 * r + 16} h={2 * r + 16} input={input} lerp={lerpRing} enter={grown} duration={1100} paintStatic={paintRing}
    {...(sel ? { sel } : {})} {...(onPick ? { pick: pickRing, onPick } : {})} {...(onHover ? { onHover } : {})} />;
}

export function Heat({ dev, days, k, day, x, y, w, onPick, onKey }: {
  dev: Dev; days: string[]; k: number; day: number; x: number; y: number; w: number;
  onPick: (p: HeatPick) => void; onKey?: (key: string) => boolean;
}) {
  const input = useMemo(() => ({ x, y, w, rows: dev.rows, dayLabels: days, k, eventK: dev.dayEvents[0]?.k ?? null, grow: 1 }), [dev, days, k, x, y, w]);
  const sel = useMemo<HeatSel>(() => ({ i: day }), [day]);
  return <Stage x={x - 4} y={y - 26} w={w + 8} h={19.7 * 15 + 90} input={input} lerp={(a, b, t) => (a.k === b.k ? lerpHeat(a, b, t) : { ...b, grow: lerp(a.grow, b.grow, t) })} enter={grown} duration={900}
    paintStatic={paintHeat} sel={sel} pick={pickHeat} onPick={onPick} onKey={onKey} label="Gönderim düzeni ısı haritası. Bir hücreye tıklayarak o gün ve saati seç; ok tuşlarıyla gezin." />;
}

export function ScoreBar({ input, onPick }: { input: ScoreInput; onPick?: (p: SlotPick) => void }) {
  return <Stage x={input.x - 2} y={input.y - 2} w={input.n * input.step + 4} h={input.h + 4} input={input} lerp={lerpScore} enter={grown} duration={1000} paintStatic={paintScore}
    {...(onPick ? { pick: pickScore, onPick } : {})} />;
}
