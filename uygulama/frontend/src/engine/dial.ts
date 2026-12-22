// Izvelum.html dial() ve sweeper() portu. Kadranın çizgileri 96 gerçek değeri işaretler;
// dalgalanma yalnızca arkadaki geçmiş katmanlarına uygulanır.
import { P, c, mobile, isDark, pi, TAU, lerp, mix, line, M, circle, glow, halo, trafficLevel, signalAt, MB, lerpSeries, pill, clock, volume } from './core.ts';
import type { Look } from '../Stage.tsx';

/** Kadranda imlecin altındaki 15 dakikalık aralık. */
export type DialPick = { k: number };

export type DialInput = {
  cx: number; cy: number; r: number;
  /** Önceki günler, MB; eksik aralık null. Tamamen boş günler çıkarılmıştır. */
  past: Array<Array<number | null>>;
  send: Array<number | null>; levels: Array<number | null>;
  k: number; eventK: number | null; grow: number;
};
export type DialModel = ReturnType<typeof buildDial>;

export function lerpDial(a: DialInput, b: DialInput, t: number): DialInput {
  return {
    ...b, grow: lerp(a.grow, b.grow, t), send: lerpSeries(a.send, b.send, t), levels: lerpSeries(a.levels, b.levels, t),
    past: b.past.map((row, i) => lerpSeries(a.past[i] ?? row, row, t))
  };
}

export function buildDial(I: DialInput) {
  const { cx, cy, r, past, send, k } = I;
  const a = (i: number) => ((i + 0.5) / 96) * TAU - pi / 2;
  const point = (t: number, rad: number): [number, number] => [cx + Math.cos(t) * rad, cy + Math.sin(t) * rad];
  let scale = 1;
  for (const n of I.levels) if (n !== null && n / MB > scale) scale = n / MB;
  for (const row of past) for (const v of row) if (v !== null && v > scale) scale = v;
  for (const n of send) if (n !== null && n / MB > scale) scale = n / MB;
  const g = I.grow, inner = r * 0.466;
  const rad = (n: number) => inner + (r * (0.466 + 0.49 * Math.cbrt(Math.max(0, n) / scale)) - inner) * g;
  const levels = send.map(trafficLevel), strength = (levels[k] || 0);
  const count = 96 * 3;
  const threads: Array<{ pts: Float32Array; z: number; color: string }> = [];
  for (let m = 0; m < past.length; m++) {
    const dat = past[m]!, z = m / Math.max(1, past.length - 1), pts = new Float32Array((count + 1) * 7);
    for (let j = 0; j <= count; j++) {
      const i = (j / 3) % 96, n = Math.floor(i), next = (n + 1) % 96, v = i - n, p = j * 7, angle = a(i);
      const d0 = dat[n], d1 = dat[next];
      if (d0 === null || d0 === undefined || d1 === null || d1 === undefined) { pts[p + 2] = -1; continue; }
      const radius = rad(lerp(d0, d1, v)) + r * 0.009 * m * g;
      const activity = lerp(levels[n]!, levels[next]!, v);
      const lift = r * 0.031 * Math.sqrt(Math.max(0.22, strength * activity)) * (0.83 + 0.17 * Math.cos(z * TAU)) * g;
      const phi = angle * 4 - z * 3.6, psi = angle * 7 + z * 2.3;
      pts[p] = Math.cos(angle); pts[p + 1] = Math.sin(angle); pts[p + 2] = radius;
      pts[p + 3] = lift * Math.sin(phi); pts[p + 4] = lift * Math.cos(phi);
      pts[p + 5] = 0.42 * lift * Math.sin(psi); pts[p + 6] = 0.42 * lift * Math.cos(psi);
    }
    threads.push({ pts, z, color: mix(P.curveA, P.curveB, z) });
  }
  const bars: Array<{ from: [number, number]; to: [number, number]; chosen: boolean; flag: boolean; v: number; level: number; j: number; u: number; r1: number; r2: number }> = [];
  for (let j = 0; j < 96; j++) {
    const u = a(j), v = send[j];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const r1 = r * 0.49, r2 = Math.max(rad(v / MB), r * 0.495);
    bars.push({ from: point(u, r1), to: point(u, r2), chosen: j === k, flag: I.eventK === j, v, level: levels[j]!, j, u, r1, r2 });
  }
  const pick = bars.find((b) => b.chosen), alarm = bars.find((b) => b.flag);
  return { cx, cy, r, a, point, threads, bars, pick, alarm, levels, strength, g, send };
}

export function pickDial(m: DialModel, px: number, py: number): DialPick | null {
  const dx = px - m.cx, dy = py - m.cy, d = Math.hypot(dx, dy);
  if (d < m.r * 0.44 || d > m.r * 1.24) return null;
  const i = Math.round(((Math.atan2(dy, dx) + pi / 2) / TAU) * 96 - 0.5);
  return { k: ((i % 96) + 96) % 96 };
}

export function paintDialStatic(m: DialModel): void {
  const { cx, cy, r, a, point } = m;
  glow(cx, cy, r * 1.45, P.aura, (isDark() ? 0.22 : 0.19) * (0.4 + 0.6 * m.g));
  for (const j of [0.47, 0.64, 0.81, 1]) { c.save(); c.setLineDash(j === 1 ? [] : [2, 5]); circle(cx, cy, r * j, null, P.profileGrid, 0.85); c.restore(); }
  for (let i = 0; i < 96; i++) {
    const u = a(i - 0.5);
    line(...point(u, r * 1.02), ...point(u, r * (i % 4 === 0 ? 1.071 : 1.04)), i % 4 ? P.minute : P.hour, 1.15);
    if (i % 12 === 0) { const [x, y] = point(u, r * 1.177); M(String(i / 4).padStart(2, '0'), x, y + 4.5, P.clock, mobile ? 11 : 12.5, 'center'); }
  }
  circle(cx, cy, r * 0.435, P.face, P.faceLine);
}

function sweeper(cx: number, cy: number, r: number, sec: number, levels: number[], strength: number): void {
  const outer = r * 1.015, inner = r * 0.448, t = (sec / 8 + 0.375) % 1;
  const ang = TAU * (t - 0.25), local = signalAt(levels, t);
  const power = Math.sqrt(local * strength);
  c.save(); c.translate(cx, cy); c.rotate(ang);
  if (isDark()) c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 36 && power > 0; i++) {
    const u = i / 36, b = -0.9 * (1 - u), end = b + 0.026;
    c.globalAlpha = (isDark() ? 0.31 : 0.29) * u * u * power;
    c.fillStyle = isDark() ? '#46b590' : '#239e7c';
    c.beginPath(); c.arc(0, 0, outer, b, end); c.arc(0, 0, inner, end, b, true); c.closePath(); c.fill();
  }
  c.globalAlpha = 0.18 + 0.8 * power;
  line(inner, 0, outer, 0, P.laser, 1.2);
  if (power > 0) {
    c.globalAlpha = power; c.strokeStyle = P.laser; c.lineWidth = 1.8;
    c.beginPath(); c.arc(0, 0, r, -0.2, 0); c.stroke();
    glow(r, 0, 10 + 7 * power, P.laser, 0.86 * power);
    c.globalAlpha = Math.sqrt(power);
    circle(r, 0, 2 + 1.7 * power, P.highlight, P.laser, 1);
  }
  c.restore();
}

export function paintDialFrame(m: DialModel, sec: number, look?: Look<DialPick, undefined>): void {
  const { cx, cy, r, threads, bars, pick, alarm, levels, strength } = m;
  const phase = (TAU * sec) / 8, c1 = Math.cos(phase), s1 = Math.sin(phase), c2 = Math.cos(2 * phase), s2 = Math.sin(2 * phase);
  c.save(); c.lineJoin = 'round'; c.lineCap = 'round';
  for (const { pts, z, color } of threads) {
    c.beginPath(); let drawing = false;
    for (let p = 0; p < pts.length; p += 7) {
      if (pts[p + 2]! < 0) { drawing = false; continue; }
      const radius = pts[p + 2]! + pts[p + 3]! * c1 - pts[p + 4]! * s1 + pts[p + 5]! * c2 - pts[p + 6]! * s2;
      const X = cx + pts[p]! * radius, Y = cy + pts[p + 1]! * radius;
      if (drawing) c.lineTo(X, Y); else c.moveTo(X, Y);
      drawing = true;
    }
    c.strokeStyle = color; c.lineWidth = (mobile ? 1.03 : 1.16) + z * 0.14;
    c.globalAlpha = (isDark() ? 0.94 : 0.86) * Math.min(1, m.g * 1.4); c.stroke();
  }
  // Geçmiş izlerde ana ekrandaki gibi kayan ışık: her iz kendi hızında, kesintisiz dolaşır.
  if (m.g > 0.98) {
    if (isDark()) c.globalCompositeOperation = 'lighter';
    const n = threads[0] ? threads[0].pts.length / 7 : 0;
    threads.forEach(({ pts, z }, i) => {
      const t = ((sec / (16 + 5 * z)) + i * 0.37) % 1, p = Math.floor(t * (n - 1)) * 7;
      if (!(pts[p + 2]! >= 0)) return;
      const radius = pts[p + 2]! + pts[p + 3]! * c1 - pts[p + 4]! * s1 + pts[p + 5]! * c2 - pts[p + 6]! * s2;
      const X = cx + pts[p]! * radius, Y = cy + pts[p + 1]! * radius;
      glow(X, Y, mobile ? 7 : 9, mix(P.curveA, P.highlight, 0.5 + 0.5 * z), 0.55 + 0.3 * z);
      c.globalAlpha = 0.9; circle(X, Y, mobile ? 1.4 : 1.7, P.highlight, null);
    });
    c.globalCompositeOperation = 'source-over';
  }
  c.globalAlpha = 1;
  // 96 çubuk iki renkte; her renk tek yol olarak çizilir.
  for (const on of [true, false]) {
    c.beginPath();
    for (const b of bars) {
      if (b.flag || b.chosen || (b.v > 0) !== on) continue;
      // Hafif dalga: uç, çevre boyunca dolaşan bir dalgayla birkaç piksel nefes alır (gerçek değeri değiştirmez).
      const wob = b.v > 0 ? r * (0.008 + 0.014 * b.level) * Math.sin(phase * 1.5 - b.j * 0.42) * m.g : 0;
      c.moveTo(...b.from); c.lineTo(...m.point(b.u, Math.max(b.r1 + 1, b.r2 + wob)));
    }
    c.strokeStyle = on ? P.bar : P.offbar; c.lineWidth = mobile ? 1.65 : 2.25; c.stroke();
  }
  if (strength > 0 && m.g > 0.98) sweeper(cx, cy, r, sec, levels, strength);
  for (const b of pick === alarm ? [pick] : [pick, alarm]) {
    if (!b) continue;
    const hot = b.flag, glowColor = hot ? P.warm : P.laser;
    const signal = strength > 0 ? b.level : 0;
    if (signal > 0) {
      if (hot) halo(...b.to, 16, sec / 2, P.label, 0.38 + 0.62 * signal);
      glow(...b.to, 13 + 10 * signal, glowColor, (0.39 + 0.12 * Math.sin(pi * sec)) * (0.5 + 0.5 * signal));
    }
    line(...b.from, ...b.to, hot ? P.orange : P.selected, hot ? 4 : mobile ? 2.35 : 2.85);
    circle(...b.to, hot ? 5 : 3.7, hot ? P.orange : P.lemon, P.dotLine, 1.3);
  }
  c.restore();
  const hv = look?.hover;
  if (hv && !mobile) {
    const u = m.a(hv.k), v = m.send[hv.k];
    c.save(); c.globalAlpha = 0.9;
    line(...m.point(u, r * 0.47), ...m.point(u, r * 1.08), P.trace, 1.2, [2, 3]);
    circle(...m.point(u, r * 1.08), 3, P.point, P.trace, 1.2);
    c.restore();
    const [lx, ly] = m.point(u, r * 1.3);
    pill(`${clock(hv.k)}  /  ${v === null || v === undefined ? 'Veri yok' : volume(v)}`, lx, ly - 12, cx - r * 1.45, cx + r * 1.45);
  }
}
