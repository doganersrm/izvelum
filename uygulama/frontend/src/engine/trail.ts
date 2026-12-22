// Izvelum.html trail() ve drawPackets() portu. Işık sayısı paket adedi değildir; gönderim hacmine bağlı görsel yoğunluktur.
import { P, c, mobile, isDark, pi, clamp, mix, circle, glow, halo, poly, trafficLevel, lerp } from './core.ts';
import type { Look } from '../Stage.tsx';

/** Akışta imlecin altı: kaynak uç, hedef uç ya da aradaki iz. */
export type TrailPick = { at: 'src' | 'dst' | 'flow' };

export type TrailInput = { x: number; y: number; w: number; h: number; observed: number | null; grow: number };
export type TrailModel = ReturnType<typeof buildTrail>;
export const lerpTrail = (a: TrailInput, b: TrailInput, t: number): TrailInput => ({ ...b, grow: lerp(a.grow, b.grow, t) });

export function buildTrail(I: TrailInput) {
  const power = trafficLevel(I.observed);
  const count = power ? Math.ceil(8 * power) : 0, period = power > 0.84 ? 4 : power > 0.56 ? 6 : 8;
  const h = I.h * I.grow;
  const pos = (u: number, p: number): [number, number] => [I.x + u * I.w, I.y + h * (0.66 * Math.sin(3.7 * pi * u - 1 + p * 1.19) + p * 0.28 + 0.12 * Math.sin(u * 22 + p)) * Math.sin(pi * u)];
  return { ...I, h, power, count, period, pos };
}

export function pickTrail(m: TrailModel, px: number, py: number): TrailPick | null {
  const r = mobile ? 22 : 28;
  if (Math.hypot(px - m.x, py - m.y) < r) return { at: 'src' };
  if (Math.hypot(px - m.x - m.w, py - m.y) < r) return { at: 'dst' };
  if (px > m.x && px < m.x + m.w && Math.abs(py - m.y) < Math.max(m.h, 24)) return { at: 'flow' };
  return null;
}
export function paintTrailStatic(m: TrailModel, look?: Look<TrailPick, undefined>): void {
  const { x, y, w, h } = m, pts = 145;
  c.save();
  for (let j = -20; j <= 20; j++) {
    const p = j / 20;
    const g = c.createLinearGradient(x, y, x + w, y); g.addColorStop(0, P.path[0]!); g.addColorStop(0.43, P.path[1]!); g.addColorStop(0.64, P.path[2]!); g.addColorStop(1, P.path[3]!);
    const arr: Array<[number, number]> = [];
    for (let n = 0; n <= pts; n++) {
      const t = n / pts, r = Math.sin(pi * t);
      arr.push([x + t * w, y + h * (0.66 * Math.sin(3.7 * pi * t - 1 + p * 1.19) + p * 0.28 + 0.12 * Math.sin(t * 22 + p)) * r]);
    }
    c.globalAlpha = (0.38 + 0.28 * (1 - Math.abs(p))) * (look?.hover?.at === 'flow' ? 1.45 : 1); poly(arr, g, look?.hover?.at === 'flow' ? 1.2 : 0.95);
  }
  c.restore();
  for (const [i, col] of [[0, P.start], [1, P.end]] as const) {
    const xx = x + i * w;
    glow(xx, y, 40, col, 0.25);
    circle(xx, y, 16, null, col + '55'); circle(xx, y, 10, col + '15', col + '85');
    circle(xx, y, 4, col);
    if (look?.hover?.at === (i ? 'dst' : 'src')) { circle(xx, y, 22, null, col, 1.4); glow(xx, y, 46, col, 0.3); }
  }
}

export function paintTrailFrame(m: TrailModel, sec: number): void {
  const { x, y, w, power, count, period, pos } = m;
  if (!count || m.grow < 0.98) return;
  const paths = [-0.8, 0.55, -0.25, 1, -0.5, 0.2, 0.75, 0.03];
  c.save(); c.globalCompositeOperation = isDark() ? 'lighter' : 'source-over'; c.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const u = (sec / period + (i + 0.28) / count) % 1, p = paths[i]!, q = (mobile ? 0.095 : 0.079) * (0.55 + 0.45 * power);
    const alpha = clamp(Math.min(u, 1 - u) * 13, 0, 1) * (0.38 + 0.62 * power), point = pos(u, p);
    const col = mix(P.trailA, P.trailB, clamp((u - 0.48) * 2.2, 0, 1));
    c.globalAlpha = alpha;
    const tail = c.createLinearGradient(x + w * (u - q), 0, x + w * u, 0);
    tail.addColorStop(0, col + '00'); tail.addColorStop(0.6, col + '70'); tail.addColorStop(1, col + 'ff');
    c.strokeStyle = tail; c.lineWidth = mobile ? 1.8 : 2.1; c.beginPath();
    for (let j = 0; j <= 22; j++) { const t = Math.max(0, u - q * (1 - j / 22)), [xx, yy] = pos(t, p); if (j) c.lineTo(xx, yy); else c.moveTo(xx, yy); }
    c.stroke(); glow(...point, mobile ? 8 : 12, col, 0.7 * alpha);
    circle(...point, mobile ? 1.9 : 2.45, P.flash, isDark() ? null : col, 1.25);
  }
  c.restore();
  halo(x, y, 20, sec / 2, P.start, power); halo(x + w, y, 20, sec / 2 + 0.48, P.end, power);
}
