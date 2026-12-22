// Izvelum.html çizim yardımcılarının portu. Her boyama çağrısından önce bind() ile bağlam ve palet seçilir.
import { palettes, type Palette, type ThemeName } from './palette.ts';

export let c: CanvasRenderingContext2D = null as unknown as CanvasRenderingContext2D;
export let P: Palette = palettes.dark;
export let mobile = false;
let darkTheme = true;

export function bind(ctx: CanvasRenderingContext2D, theme: ThemeName, isMobile: boolean): void {
  c = ctx; P = palettes[theme]; darkTheme = theme === 'dark'; mobile = isMobile;
}
export const isDark = (): boolean => darkTheme;

export const MB = 1_000_000;
export const pi = Math.PI, TAU = pi * 2;
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
export const clamp = (a: number, l: number, h: number): number => Math.min(h, Math.max(l, a));
export function mix(a: string, b: string, f: number): string {
  const v = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const aa = v(a), bb = v(b);
  return '#' + aa.map((n, i) => Math.round(lerp(n, bb[i]!, clamp(f, 0, 1))).toString(16).padStart(2, '0')).join('');
}
export function gauss(x: number, m: number, s: number): number { return Math.exp(-(((x - m) / s) ** 2)); }
export function noise(t: number): number { const f = Math.sin(t * 12.9898 + 45.77) * 43758.54; return f - Math.floor(f); }

type Style = '' | 's' | 'i' | 'b' | 'm';
export function font(sz: number, style: Style): string {
  const family = style === 's' || style === 'i' ? 'Fraunces' : style === 'm' ? 'DM Mono' : 'DM Sans';
  return (style === 'i' ? 'italic ' : '') + (style === 'b' ? '700 ' : '400 ') + sz + 'px "' + family + '"';
}
export function T(t: string | number, x: number, y: number, sz = 15, col = P.ink, style: Style = '', align: CanvasTextAlign = 'left', ls = 0): number {
  const s = String(t); c.save(); c.font = font(sz, style); c.fillStyle = col; c.textAlign = align; c.textBaseline = 'alphabetic';
  if (ls && 'letterSpacing' in c) (c as unknown as { letterSpacing: string }).letterSpacing = ls + 'px';
  const w = c.measureText(s).width; c.fillText(s, x, y); c.restore(); return w;
}
export function measure(t: string, sz: number, style: Style): number { c.font = font(sz, style); return c.measureText(t).width; }
export const M = (s: string, x: number, y: number, col = P.sub, sz = 12, al: CanvasTextAlign = 'left', ls = 0): number => T(s, x, y, sz, col, 'm', al, ls);

export function rounded(x: number, y: number, w: number, h: number, r: number): void {
  if (typeof c.roundRect === 'function') { c.roundRect(x, y, w, h, r); return; }
  const a = Math.max(0, Math.min(Number(r) || 0, w / 2, h / 2));
  c.moveTo(x + a, y); c.arcTo(x + w, y, x + w, y + h, a); c.arcTo(x + w, y + h, x, y + h, a);
  c.arcTo(x, y + h, x, y, a); c.arcTo(x, y, x + w, y, a); c.closePath();
}
export function rect(x: number, y: number, w: number, h: number, fill: string | CanvasGradient | null, r = 0, stroke: string | null = null, lw = 1): void {
  c.beginPath(); if (r) rounded(x, y, w, h, r); else c.rect(x, y, w, h);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
}
export function circle(x: number, y: number, r: number, fill: string | null, stroke: string | null = null, lw = 1): void {
  c.beginPath(); c.arc(x, y, Math.max(0, r), 0, TAU);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
}
export function line(x: number, y: number, u: number, v: number, color: string = P.rule, w = 1, dash: number[] = []): void {
  c.beginPath(); c.strokeStyle = color; c.lineWidth = w; c.setLineDash(dash); c.moveTo(x, y); c.lineTo(u, v); c.stroke(); c.setLineDash([]);
}
export function poly(points: Array<[number, number]>, col: string | CanvasGradient | null, lw = 1, fill: string | null = null): void {
  c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (col) { c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }
}
export function glow(x: number, y: number, r: number, col: string, alpha = 0.28): void {
  if (!(r > 1) || !(alpha > 0)) return;
  const g = c.createRadialGradient(x, y, 1, x, y, r); g.addColorStop(0, col); g.addColorStop(1, col + '00');
  c.save(); c.globalAlpha = Math.min(1, alpha); rect(x - r, y - r, 2 * r, 2 * r, g); c.restore();
}
export function halo(x: number, y: number, r: number, phase: number, color: string, power = 1): void {
  const u = ((phase % 1) + 1) % 1;
  c.save(); c.globalAlpha = Math.max(0, 0.68 * power * Math.sin(pi * u) ** 0.7 * (1 - 0.77 * u));
  circle(x, y, r * (0.4 + 0.6 * u), null, color, 1.4); c.restore();
}
/** Grafik paneli: degrade zemin ve ince doku. */
export function chartPanel(x: number, y: number, w: number, h: number, r = 26): void {
  const g = c.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, P.chart[0]!); g.addColorStop(0.42, P.chart[1]!); g.addColorStop(1, P.chart[2]!);
  rect(x, y, w, h, g, r, P.chartLine);
  c.save(); c.beginPath(); rounded(x, y, w, h, r); c.clip();
  const n = (w * h) / 25, light = '#eeffe908', shade = isDark() ? '#0000000c' : '#15453707';
  for (let j = 0; j < n; j++) { const p = noise(j); c.fillStyle = p > 0.47 ? light : shade; c.fillRect(x + noise(j + 0.413) * w, y + noise(j + 0.25) * h, p * 1.3 + 0.45, 1); }
  c.restore();
}
/** 15 dakikada gönderilen baytları yalnızca görsel yoğunluk için yumuşak bir ölçeğe yansıt. */
export function trafficLevel(bytes: number | null | undefined): number {
  return Number.isFinite(bytes) && (bytes as number) > 0 ? clamp(Math.log1p((bytes as number) / MB) / Math.log1p(512), 0, 1) : 0;
}
export function signalAt(levels: number[], t: number): number {
  const pos = clamp(t, 0, 1) * 96, n = Math.min(95, Math.floor(pos)), fraction = pos - n;
  const signal = levels[n] || 0;
  if (!signal) return 0;
  const before = levels[(n + 95) % 96] || 0, after = levels[(n + 1) % 96] || 0;
  if (fraction < 0.5) return lerp(before ? Math.min(signal, (signal + before) / 2) : 0, signal, fraction * 2);
  return lerp(signal, after ? Math.min(signal, (signal + after) / 2) : 0, (fraction - 0.5) * 2);
}
export function smooth(row: ArrayLike<number>, u: number, sig: number): number {
  const k = u * 96 - 0.5; let v = 0, wt = 0;
  for (let l = Math.max(0, Math.floor(k) - 5); l <= Math.min(95, Math.ceil(k) + 5); l++) { const a = gauss(l, k, sig); v += row[l]! * a; wt += a; }
  return v / (wt || 1);
}
export const clock = (k: number): string => String(Math.floor(k / 4) % 24).padStart(2, '0') + ':' + String((k % 4) * 15).padStart(2, '0');
export const trn = (n: number): string => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
export const volume = (n: number | null | undefined): string => (n === null || n === undefined ? 'Veri yok' : trn(n / MB) + ' MB');

/** Sayı dizileri arasında doğrusal geçiş. null değerler hedefe atlar. */
export function lerpSeries<T extends number | null>(a: readonly T[], b: readonly T[], t: number): T[] {
  return b.map((v, i) => { const s = a[i]; return (v === null || s === null || s === undefined ? v : lerp(s as number, v as number, t)) as T; });
}
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
/** Grafik üstü küçük etiket: merkez x, üst y; sınırlar içinde tutulur. */
export function pill(text: string, cx: number, top: number, minX = -Infinity, maxX = Infinity, warm = false): void {
  const size = mobile ? 10.8 : 12, width = measure(text, size, 'm') + 22;
  const px = clamp(cx - width / 2, minX, maxX - width);
  rect(px, top, width, 25, warm ? P.caption : P.pale, 8, warm ? null : P.chartLine, 1);
  M(text, px + width / 2, top + 17, warm ? P.captionText : P.chartText, size, 'center');
}
