// Izvelum.html spark(), cihaz durumu halkası, heat() ve puan çubuğu portları.
import { P, c, pi, TAU, MB, clamp, mix, line, circle, rect, poly, M, lerp, lerpSeries, pill, clock, volume, isDark } from './core.ts';
import type { Look } from '../Stage.tsx';

export type SparkInput = { x: number; y: number; w: number; h: number; send: Array<number | null>; eventK: number | null; grow: number };
export const lerpSpark = (a: SparkInput, b: SparkInput, t: number): SparkInput => ({ ...b, send: lerpSeries(a.send, b.send, t), grow: lerp(a.grow, b.grow, t) });
export type SlotPick = { k: number };
export function pickSpark(I: SparkInput, px: number, py: number): SlotPick | null {
  if (px < I.x - 2 || px > I.x + I.w + 2 || py < I.y - 4 || py > I.y + I.h + 4) return null;
  return { k: clamp(Math.round(((px - I.x) / I.w) * 95), 0, 95) };
}
export function paintSpark(I: SparkInput, look?: Look<SlotPick, undefined>): void {
  const { x, y, w, h } = I;
  const v = I.send.map((n) => Math.sqrt((n ?? 0) / MB)), a = Math.max(...v);
  const xx = (i: number) => x + (i / 95) * w, yy = (n: number) => y + h - (n * h * I.grow) / (a || 1);
  const pts = v.map((n, i): [number, number] => [xx(i), yy(n)]);
  c.lineJoin = 'round';
  poly([...pts, [x + w, y + h], [x, y + h]], null, 1, '#2f8d6811');
  poly(pts, P.spark, 1.35);
  if (I.eventK !== null) { const k = I.eventK; line(xx(k), y + h, xx(k), yy(v[k]!), P.orange, 1.7); circle(xx(k), yy(v[k]!), 2.7, P.orange); }
  const hv = look?.hover;
  if (hv) { const k = hv.k; line(xx(k), y - 2, xx(k), y + h, P.sea, 1, [2, 2]); circle(xx(k), yy(v[k]!), 2.6, P.paper, P.sea, 1.4); }
}

export type RingInput = { cx: number; cy: number; r: number; parts: Array<{ n: number; col: 'okay' | 'orange' | 'muted'; ids?: number[] }>; grow: number };
/** Halkada imlecin altındaki cihaz ve grubu. */
export type RingPick = { id: number | null; part: number };
export type RingSel = { id: number | null };
export const lerpRing = (a: RingInput, b: RingInput, t: number): RingInput => ({ ...b, grow: lerp(a.grow, b.grow, t) });
export function pickRing(I: RingInput, px: number, py: number): RingPick | null {
  const n = I.parts.reduce((s, p) => s + p.n, 0), d = Math.hypot(px - I.cx, py - I.cy);
  if (!n || d < I.r - 30 || d > I.r + 8) return null;
  const idx = Math.floor((((Math.atan2(py - I.cy, px - I.cx) + pi / 2) % TAU + TAU) % TAU) / (TAU / n));
  let ii = 0;
  for (let part = 0; part < I.parts.length; part++) {
    const f = I.parts[part]!;
    if (idx < ii + f.n) return { id: f.ids?.[idx - ii] ?? null, part };
    ii += f.n;
  }
  return null;
}
export function paintRing(I: RingInput, look?: Look<RingPick, RingSel>): void {
  const { cx, cy, r } = I, n = I.parts.reduce((s, p) => s + p.n, 0);
  if (!n) return;
  const hv = look?.hover, chosen = look?.sel?.id ?? null;
  const seg = (2 * pi) / n, slices = Math.max(3, Math.round(144 / n));
  let ii = 0;
  I.parts.forEach((f, part) => {
    for (let j = 0; j < f.n; j++) {
      const a = ii++ * seg - pi / 2, id = f.ids?.[j] ?? null;
      const over = !!hv && (hv.id !== null ? hv.id === id : hv.part === part), own = chosen !== null && chosen === id;
      const fade = (hv && !over) || (chosen !== null && !own && !hv) ? 0.42 : 1;
      for (let m = 0; m < slices; m++) {
        const u = a + seg * (0.12 + (0.76 * m) / slices);
        const appear = clamp(I.grow * 1.25 - (u + pi / 2) / (2 * pi) * 0.25, 0, 1);
        if (appear <= 0) continue;
        const inner = r - (over || own ? 25 : 19) * appear, outer = r + (over || own ? 4 : 0);
        c.globalAlpha = appear * fade;
        line(cx + Math.cos(u) * inner, cy + Math.sin(u) * inner, cx + Math.cos(u) * outer, cy + Math.sin(u) * outer, own && !over ? P.lemon : P[f.col], over || own ? 2.2 : 1.8);
      }
    }
  });
  c.globalAlpha = 1;
}

export type HeatInput = { x: number; y: number; w: number; rows: Array<Array<number | null>>; dayLabels: string[]; k: number; eventK: number | null; grow: number };
export const lerpHeat = (a: HeatInput, b: HeatInput, t: number): HeatInput => ({ ...b, grow: lerp(a.grow, b.grow, t) });
export const heatGeometry = (x: number, w: number) => { const pitch = (w - 68) / 24; return { pitch, cw: pitch - 4.2, ch: 14.5, rh: 19.7, col: (j: number) => x + 68 + j * pitch }; };
/** Isı haritasında gün (0-14) ve saat (0-23). */
export type HeatPick = { i: number; j: number };
export type HeatSel = { i: number };
const heatRowY = (y: number, i: number, rh: number) => y + i * rh + (i === 14 ? 13 : 0);
export function pickHeat(I: HeatInput, px: number, py: number): HeatPick | null {
  const { pitch, ch, rh } = heatGeometry(I.x, I.w), j = Math.floor((px - I.x - 68 + 2) / pitch);
  if (j < 0 || j > 23) return null;
  for (let i = 0; i < I.rows.length; i++) { const yy = heatRowY(I.y, i, rh); if (py >= yy - 2.6 && py <= yy + ch + 2.6) return { i, j }; }
  return null;
}
export function heatHours(row: Array<number | null> | undefined): Array<number | null> {
  return Array.from({ length: 24 }, (_, hh) => {
    const slots = (row ?? []).slice(hh * 4, hh * 4 + 4);
    if (slots.length < 4 || slots.some((n) => n === null || n === undefined)) return null;
    return (slots as number[]).reduce((s, b) => s + b, 0);
  });
}
export function paintHeat(I: HeatInput, look?: Look<HeatPick, HeatSel>): void {
  const { x, y, w, k } = I, { pitch, cw, ch, rh } = heatGeometry(x, w);
  const day = look?.sel?.i ?? 14;
  const data = I.rows.map((row) => Array.from({ length: 24 }, (_, hh) => {
    const slots = row.slice(hh * 4, hh * 4 + 4);
    if (slots.length < 4 || slots.some((n) => n === null || n === undefined)) return null;
    return (slots as number[]).reduce((s, b) => s + b, 0) / MB;
  }));
  let mx = 1; for (const row of data.slice(0, 14)) for (const v of row) if (v !== null && v > mx) mx = v;
  const bin = (n: number | null) => (n === null ? P.heat[0]! : n === 0 ? P.heat[1]! : mix(P.heat[2]!, P.heat[3]!, 0.08 + 0.92 * clamp(n / mx, 0, 1)));
  for (let j = 0; j < 24; j++) {
    const a = x + 68 + j * pitch, b = Math.floor(k / 4) === j;
    if (j % 3 === 0 || b) M(String(j).padStart(2, '0'), a + cw / 2, y - 13, b ? P.copper : P.sub, 12, 'center');
    if (b) rect(a - 3, y - 5, cw + 6, rh * 15 + 17, null, 6, P.copper, 1.2);
    if (b) { const yy = heatRowY(y, day, rh); rect(a - 1.6, yy - 1.6, cw + 3.2, ch + 3.2, null, 4, isDark() ? P.lemon : P.ink, 1.5); }
  }
  data.forEach((row, i) => {
    const yy = heatRowY(y, i, rh);
    M(I.dayLabels[i] ?? '', x, yy + 11.5, i === 14 || i === day ? P.ink : P.sub, 12);
    if (i === 14) line(x, yy - 9, x + w, yy - 9, P.rule);
    for (let j = 0; j < 24; j++) {
      const flag = I.eventK !== null && Math.floor(I.eventK / 4) === j && i === 14;
      const a = x + 68 + j * pitch;
      const appear = clamp(I.grow * 1.6 - (j / 24) * 0.6, 0, 1);
      c.globalAlpha = appear;
      rect(a, yy + (1 - appear) * 4, cw, ch, flag ? P.orange : bin(row[j]!), 3);
      if (row[j] === null) line(a + 2, yy + ch - 1, a + cw - 2, yy + 1, P.heatLine);
      if (flag) circle(a + cw / 2, yy + ch / 2, 2.3, P.bg);
      c.globalAlpha = 1;
    }
  });
  const yl = y + rh * 15 + 44;
  for (let i = 0; i < 6; i++) rect(x + 25 + i * 19, yl - 11, 15, 11, bin((mx * i) / 5), 2);
  rect(x + 193, yl - 11, 14, 11, P.orange, 2);
  const hv = look?.hover;
  if (hv) {
    const a = x + 68 + hv.j * pitch, yy = heatRowY(y, hv.i, rh), val = data[hv.i]?.[hv.j];
    rect(a - 1.6, yy - 1.6, cw + 3.2, ch + 3.2, null, 4, P.sea, 1.5);
    const text = `${I.dayLabels[hv.i] ?? ''}  ${clock(hv.j * 4)}–${clock(hv.j * 4 + 4)}  /  ${val === null || val === undefined ? 'Veri yok' : volume(val * MB)}`;
    pill(text, a + cw / 2, hv.i < 3 ? yy + ch + 6 : yy - 30, x, x + w);
  }
}

export type ScoreInput = { x: number; y: number; w: number; h: number; n: number; step: number; gap: number; score: number; grow: number };
export const lerpScore = (a: ScoreInput, b: ScoreInput, t: number): ScoreInput => ({ ...b, score: lerp(a.score, b.score, t), grow: lerp(a.grow, b.grow, t) });
export const pickScore = (I: ScoreInput, px: number, py: number): SlotPick | null =>
  px >= I.x && px <= I.x + I.n * I.step && py >= I.y - 4 && py <= I.y + I.h + 4 ? { k: Math.floor((px - I.x) / I.step) } : null;
export function paintScore(I: ScoreInput): void {
  for (let j = 0; j < I.n; j++) {
    const on = j * 2 < I.score * I.grow;
    rect(I.x + j * I.step, I.y, I.step - I.gap, I.h, on ? mix(P.inkChart, '#f76639', clamp((j / 50 - 0.4) * 2.5, 0, 1)) : P.rest, 2);
  }
}
