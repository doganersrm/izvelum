// Ağın ritmi: her cihaz kendi gün eğrisiyle ayrı bir iplik. İplikler derinlik sırasıyla dizilir,
// öne alınan cihaz kalın çizilir. Trafiği olan cihazın ipliğinde ışık uçtan uca geçer; veri dakikada bir
// yenilenince iplikler yumuşakça büyür. Trafiğin yoğun olduğu saatlerde ışık daha parlaktır; hiç trafiği olmayan cihazda ışık yoktur.
import {
  P, c, mobile, isDark, pi, TAU, lerp, clamp, mix, line, M, rect, circle, glow, halo, measure,
  trafficLevel, signalAt, smooth, clock, volume, MB
} from './core.ts';
import type { Look } from '../Stage.tsx';

export type WaveLine = {
  id: number; name: string;
  /** Seçili günün 96 aralığı, MB. Eksik aralık 0. */
  send: number[];
  /** Derinlik: 0 en arka, 1 en ön. */
  z: number;
  /** 1: öne alınan cihaz. */
  hot: number;
};
export type WaveInput = {
  x: number; y: number; w: number; h: number;
  lines: WaveLine[];
  /** Açık olayın cihazı ve aralığı; yoksa null. */
  eventId: number | null; eventK: number | null;
  /** Yüklenme etkisi: 0 düz, 1 tam genlik. */
  grow: number;
};
/** İmlecin altı: cihaz (çizgi yakınsa) ve 15 dakikalık aralık. */
export type WavePick = { id: number | null; k: number };
export type WaveSel = { id: number | null; k: number | null };
type Strand = {
  id: number; name: string; z: number; hot: number; send: number[];
  /** x, y, lift sin, lift cos, ikinci dalga sin, cos */
  path: Float32Array; gradient: CanvasGradient; levels: number[]; peak: number; phase: number; color: string;
};
export type WaveModel = ReturnType<typeof buildWave>;

export function lerpWave(a: WaveInput, b: WaveInput, t: number): WaveInput {
  const prev = new Map(a.lines.map((l) => [l.id, l]));
  return {
    ...b, grow: lerp(a.grow, b.grow, t),
    lines: b.lines.map((l) => {
      const p = prev.get(l.id);
      if (!p) return { ...l, send: l.send.map((v) => v * t) };
      return { ...l, z: lerp(p.z, l.z, t), hot: lerp(p.hot, l.hot, t), send: l.send.map((v, i) => lerp(p.send[i] ?? v, v, t)) };
    })
  };
}

const N = 192;
/** Kimliğe bağlı sabit faz: her cihazın ışığı farklı anda geçer. */
const phaseOf = (id: number) => { const f = Math.sin(id * 78.233 + 12.9898) * 43758.5453; return f - Math.floor(f); };

export function buildWave(I: WaveInput) {
  const { x, y, w, h } = I, grow = clamp(I.grow, 0, 1);
  const back = y + h * 0.5, front = y + h * 0.92, baseline = front + 7;
  // Ölçek: tüm cihazların %98'lik değeri. Üstündeki uç değerler yumuşakça sıkıştırılır, yine de en yükseğe çıkar.
  const all = I.lines.flatMap((l) => l.send).filter((v) => v > 0).sort((p, q) => p - q);
  const hi = Math.max(1, all[Math.floor(all.length * 0.98)] ?? 1);
  const amp = (v: number) => { const r = Math.max(0, v) / hi; return r <= 1 ? 0.41 * r ** 0.78 : 0.41 + 0.3 * (1 - Math.exp(-(r - 1) / 2.5)); };
  const eventLine = I.lines.find((l) => l.id === I.eventId);
  const t = I.eventK !== null ? (I.eventK + 0.5) / 96 : -1;
  const strands: Strand[] = [...I.lines].sort((p, q) => p.z - q.z).map((l) => {
    const levels = l.send.map((v) => trafficLevel(v * MB)), peak = Math.max(0, ...levels);
    const row = Float32Array.from({ length: N + 1 }, (_, q) => smooth(l.send, q / N, 1.25));
    const path = new Float32Array((N + 1) * 6), z = l.z;
    for (let q = 0; q <= N; q++) {
      const u = q / N, yy = lerp(back, front, z) - h * amp(row[q]!) * grow;
      const gate = Math.sin(pi * u) ** 0.74 * Math.sqrt(signalAt(levels, u) * peak);
      const lift = h * 0.06 * gate * (0.76 + 0.24 * Math.cos(z * 3)) * (1 - l.hot) * grow;
      const phi = TAU * (u * 1.84 - z * 0.72), psi = TAU * (u * 3.25 + z * 0.51);
      path[q * 6] = x + w * u; path[q * 6 + 1] = yy;
      path[q * 6 + 2] = lift * Math.sin(phi); path[q * 6 + 3] = lift * Math.cos(phi);
      path[q * 6 + 4] = lift * 0.45 * Math.sin(psi); path[q * 6 + 5] = lift * 0.45 * Math.cos(psi);
    }
    const base = mix(P.waveA, P.waveB, 0.03 + Math.sin(z * 2.8) * 0.74);
    const gradient = c.createLinearGradient(x, 0, x + w, 0);
    let stops: Array<[number, string]> = [[0, P.edgeA], [0.115, P.edgeB], [0.87, P.edgeC], [1, P.edgeD], [0.25, base], [0.45, base], [0.74, base]];
    const warm = l.id === I.eventId && t >= 0;
    if (warm) {
      const col = mix(P.waveC, P.waveD, 0.5);
      stops = stops.filter(([u]) => Math.abs(u - t) > 0.17);
      stops.push([t - 0.17, base], [t - 0.09, P.waveEdge], [t - 0.046, col], [t, col], [t + 0.046, col], [t + 0.1, P.waveEdge], [t + 0.17, base]);
    }
    stops.filter(([p]) => p >= 0 && p <= 1).sort((p, q) => p[0] - q[0]).forEach(([p, cc]) => gradient.addColorStop(p, cc));
    return { id: l.id, name: l.name, z, hot: l.hot, send: l.send, path, gradient, levels, peak, phase: phaseOf(l.id), color: base };
  });
  const peak = Math.max(0, ...strands.map((s) => s.peak));
  return { x, y, w, h, baseline, strands, peak, grow, t, eventId: I.eventId, eventK: I.eventK, eventLine };
}

const xAt = (m: WaveModel, k: number) => m.x + ((k + 0.5) / 96) * m.w;
/** Hareketli çizginin q noktasındaki yüksekliği. */
function yAt(s: Strand, q: number, c1: number, s1: number, c2: number, s2: number): number {
  const p = s.path, i = q * 6;
  return p[i + 1]! + p[i + 2]! * c1 - p[i + 3]! * s1 + p[i + 4]! * c2 - p[i + 5]! * s2;
}
const qOf = (k: number) => Math.round(((k + 0.5) / 96) * N);
/** Işık parıltısı: renk başına bir kez çizilen radyal degrade; her karede yalnızca kopyalanır. */
const sprites = new Map<string, HTMLCanvasElement>();
function sprite(col: string): HTMLCanvasElement {
  let img = sprites.get(col);
  if (img) return img;
  img = document.createElement('canvas'); img.width = img.height = 64;
  const g = img.getContext('2d')!, grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, col); grad.addColorStop(1, col + '00');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  sprites.set(col, img); return img;
}

export function pickWave(m: WaveModel, px: number, py: number): WavePick | null {
  const u = (px - m.x) / m.w;
  if (u < -0.01 || u > 1.01 || py < m.y - 14 || py > m.baseline + 26) return null;
  const k = clamp(Math.floor(u * 96), 0, 95), q = qOf(k);
  let best: Strand | null = null, dist = mobile ? 16 : 12;
  for (const s of m.strands) { const d = Math.abs(s.path[q * 6 + 1]! - py); if (d < dist) { dist = d; best = s; } }
  return { id: best ? best.id : null, k };
}

export function paintWaveStatic(m: WaveModel, look: Look<WavePick, WaveSel>): void {
  const { x, y, w, h, baseline } = m;
  c.save();
  for (let i = 0; i <= 24; i++) {
    const xx = x + (w * i) / 24;
    if (i % 4 === 0) line(xx, y + h * 0.07, xx, baseline, P.grid, 0.8, [2, 6]);
    if (i !== 24) for (let a = 0; a < 4; a++) line(xx + (a * w) / 96, baseline + 4, xx + (a * w) / 96, baseline + (a === 0 ? 10 : 7), P.ticks, 0.8);
  }
  line(x + w, baseline + 4, x + w, baseline + 10, P.ticks, 0.8);
  const bottom = y + h + 20;
  for (let i = 0; i <= 24; i += mobile ? 6 : 4) M(String(i).padStart(2, '0') + ':00', x + (w * i) / 24, bottom, P.axis, mobile ? 10 : 11.5, i === 0 ? 'left' : i === 24 ? 'right' : 'center');
  if (m.eventK !== null && m.eventLine) glow(xAt(m, m.eventK), y + h * 0.55, h * 0.62, P.warm, 0.13 * m.grow);
  glow(x + w * 0.36, y + h * 0.6, h * 0.69, P.aura, 0.15 * m.peak * m.grow);
  // Seçili ve imlecin altındaki aralık: dikey şerit.
  const band = (k: number, col: string, a: number) => { c.save(); c.globalAlpha = a; rect(x + (k / 96) * w, y + h * 0.04, w / 96, baseline - y - h * 0.04, col, 2); c.restore(); };
  if (look.sel?.k !== null && look.sel?.k !== undefined) band(look.sel.k, P.trace, isDark() ? 0.1 : 0.12);
  if (look.hover) band(look.hover.k, P.trace, isDark() ? 0.07 : 0.08);
  // Derinlik: her ipliğin altı bir kez örtülür (hareket genliği küçük olduğundan statik yol yeterli).
  for (const s of m.strands) {
    if (s.hot > 0.5) continue;
    c.beginPath(); c.moveTo(s.path[0]!, s.path[1]!);
    for (let q = 1; q <= N; q++) c.lineTo(s.path[q * 6]!, s.path[q * 6 + 1]!);
    c.lineTo(x + w, baseline); c.lineTo(x, baseline); c.closePath();
    c.fillStyle = P.shadow; c.fill();
  }
  c.restore();
}

function caption(text: string, cx: number, top: number, m: WaveModel, warm: boolean): void {
  const size = mobile ? 10.8 : 12.2, width = measure(text, size, 'm') + 26;
  const px = clamp(cx - width / 2, m.x, m.x + m.w - width), py = Math.max(m.y - 30, top);
  rect(px, py, width, 27, warm ? P.caption : P.pale, 8, warm ? null : P.chartLine, 1);
  M(text, px + width / 2, py + 18, warm ? P.captionText : P.chartText, size, 'center');
}

export function paintWaveFrame(m: WaveModel, sec: number, look: Look<WavePick, WaveSel>): void {
  const { x, w, baseline, strands } = m, sel = look.sel, hover = look.hover;
  const phase = (TAU * sec) / 6, s1 = Math.sin(phase), c1 = Math.cos(phase), s2 = Math.sin(phase * 2), c2 = Math.cos(phase * 2);
  const chosen = sel?.id ?? null, dim = chosen !== null;
  c.save(); c.lineJoin = 'round';
  // İplikler arkadan öne; her biri altını hafifçe örterek derinlik verir.
  for (const s of strands) {
    c.beginPath(); c.moveTo(s.path[0]!, yAt(s, 0, c1, s1, c2, s2));
    for (let q = 1; q <= N; q++) c.lineTo(s.path[q * 6]!, yAt(s, q, c1, s1, c2, s2));
    const front = s.hot > 0.5, own = s.id === chosen, over = hover?.id === s.id;
    const sheen = 0.5 + 0.5 * Math.cos(phase * 2 - TAU * s.z);
    c.strokeStyle = over && !front ? P.trace : s.gradient;
    c.lineWidth = front ? 2.15 : over ? 1.8 : 1.1;
    c.globalAlpha = front || over ? 1 : (0.4 + s.z * 0.22 + 0.22 * sheen * s.peak) * (dim && !own ? 0.6 : 1);
    c.stroke();
    if (!front) continue;
    c.lineTo(x + w, baseline); c.lineTo(x, baseline); c.closePath();
    c.globalAlpha = 1; c.fillStyle = P.front; c.fill();
  }
  c.restore();

  // Işıklar: trafiği olan her cihazın ipliğinde boydan boya; sessiz saatlerde sönük, trafikli saatlerde parlak.
  // Taban 0,35: küçük trafik (ör. birkaç KB) logaritmik ölçekte sıfıra yakın kalsa da ışık görünür.
  c.save(); c.globalCompositeOperation = isDark() ? 'lighter' : 'source-over';
  for (const s of strands) {
    if (s.peak <= 0) continue;
    // Saat sarılmadığı için ışıklar topluca başa atlamaz; her biri kendi turunu bitirip sessizce yeniden doğar.
    const runs = s.hot > 0.5 ? 2 : 1, period = 7 + 5 * (1 - s.peak);
    for (let r = 0; r < runs; r++) {
      const u = (sec / period + s.phase + r / runs) % 1;
      const energy = Math.max(0.35, signalAt(s.levels, u)) * m.grow * (dim && s.id !== chosen ? 0.45 : 1);
      if (energy <= 0.06) continue;
      const j = Math.min(N - 1, Math.floor(u * N)), frac = u * N - j;
      const xx = lerp(s.path[j * 6]!, s.path[j * 6 + 6]!, frac), yy = lerp(yAt(s, j, c1, s1, c2, s2), yAt(s, j + 1, c1, s1, c2, s2), frac);
      const warm = s.id === m.eventId && m.t >= 0 && Math.abs(u - m.t) < 0.105;
      const col = warm ? P.beam : P.trace, fade = clamp(Math.min(u, 1 - u) * 14, 0, 1) * Math.sqrt(energy);
      const tail = Math.ceil(0.09 * N), g = c.createLinearGradient(xx - 0.09 * w, 0, xx, 0);
      g.addColorStop(0, col + '00'); g.addColorStop(0.76, col + '62'); g.addColorStop(1, isDark() ? P.point : col);
      c.beginPath();
      for (let n = Math.max(0, j - tail); n <= j; n++) c.lineTo(s.path[n * 6]!, yAt(s, n, c1, s1, c2, s2));
      c.lineTo(xx, yy); c.strokeStyle = g; c.lineWidth = s.hot > 0.5 ? 2.2 : 1.6; c.globalAlpha = fade; c.stroke();
      if (fade > 0.25) { const r = mobile ? 6 : 8 + 4 * s.peak, img = sprite(col); c.globalAlpha = Math.min(1, 0.5 * fade); c.drawImage(img, xx - r, yy - r, 2 * r, 2 * r); }
      circle(xx, yy, mobile ? 1.8 : 1.6 + 0.9 * s.peak, P.point, isDark() ? null : col, 1.1);
    }
  }
  c.restore();

  const marker = (s: Strand, k: number, hot: boolean, power: number) => {
    const q = qOf(k), tx = s.path[q * 6]!, ty = yAt(s, q, c1, s1, c2, s2);
    line(tx, ty, tx, baseline + 6, hot ? P.eventBar : P.grid, 1, [3, 4]);
    if (hot) { halo(tx, ty, mobile ? 13 : 16, sec / 2, P.warm, power); glow(tx, ty, 26, P.warm, (0.43 + 0.16 * Math.sin(pi * sec)) * power); circle(tx, ty, 8, '#ff845a35', '#ff9773a1', 1); circle(tx, ty, 4.2, P.orange, P.dotLine, 1.6); }
    else { halo(tx, ty, 14, sec / 2, P.laser, 0.4 + 0.6 * power); glow(tx, ty, 18, P.laser, 0.45 * (0.4 + 0.6 * power)); circle(tx, ty, 4, P.lemon, P.dotLine, 1.4); }
    return ty;
  };
  const top = (k: number) => Math.min(...strands.map((s) => s.path[qOf(k) * 6 + 1]!));
  if (m.grow > 0.02) {
    c.save(); c.globalAlpha = clamp((m.grow - 0.6) / 0.4, 0, 1);
    // Başka bir cihaz öne alındıysa olay işaretçisi geri çekilir; çizgisinin rengi olayı göstermeye devam eder.
    const ev = m.eventK !== null && (chosen === null || chosen === m.eventId) ? strands.find((s) => s.id === m.eventId) : undefined;
    const selS = chosen !== null ? strands.find((s) => s.id === chosen) : undefined;
    let evY = 0;
    if (ev && m.eventK !== null) evY = marker(ev, m.eventK, true, ev.levels[m.eventK] ?? 0);
    if (sel && sel.k !== null) {
      const k = sel.k;
      if (selS) {
        const isEvent = selS === ev && k === m.eventK, ty = isEvent ? evY : marker(selS, k, false, selS.levels[k] ?? 0);
        caption(`${selS.name}  ·  ${clock(k)}  /  ${volume((selS.send[k] ?? 0) * MB)}`, xAt(m, k), ty - (mobile ? 39 : 44), m, isEvent);
      } else {
        const tx = xAt(m, k), total = strands.reduce((a, s) => a + (s.send[k] ?? 0), 0);
        line(tx, m.y + m.h * 0.04, tx, baseline + 6, P.trace, 1, [3, 4]);
        for (const s of strands) { const v = s.send[k] ?? 0; if (v <= 0) continue; const ty = yAt(s, qOf(k), c1, s1, c2, s2); circle(tx, ty, 1.6 + 1.6 * (s.levels[k] ?? 0), P.point, isDark() ? null : P.trace, 1); }
        caption(`${clock(k)}  /  toplam ${volume(total * MB)}`, tx, top(k) - 44, m, false);
      }
    } else if (ev && m.eventK !== null) {
      caption(`${clock(m.eventK)}  /  ${volume((ev.send[m.eventK] ?? 0) * MB)}`, xAt(m, m.eventK), evY - (mobile ? 39 : 44), m, true);
    }
    c.restore();
  }
  // İmleç: ince dikey çizgi ve altındaki cihazın değeri.
  if (hover && !mobile) {
    const tx = xAt(m, hover.k), s = hover.id !== null ? strands.find((z) => z.id === hover.id) : undefined;
    line(tx, m.y + m.h * 0.04, tx, baseline + 6, P.axis, 0.8, [1, 3]);
    const same = sel && sel.k === hover.k && (sel.id ?? null) === hover.id;
    if (s && !same) {
      const ty = yAt(s, qOf(hover.k), c1, s1, c2, s2);
      circle(tx, ty, 3.4, P.point, P.trace, 1.4);
      caption(`${s.name}  ·  ${clock(hover.k)}  /  ${volume((s.send[hover.k] ?? 0) * MB)}`, tx, ty - 40, m, false);
    } else if (!s && !same) {
      const total = strands.reduce((a, z) => a + (z.send[hover.k] ?? 0), 0);
      caption(`${clock(hover.k)}  /  toplam ${volume(total * MB)}`, tx, top(hover.k) - 40, m, false);
    }
  }
}
