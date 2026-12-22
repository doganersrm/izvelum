// Olay anındaki bağlantı haritası: soldaki kaynak cihazdan olayın 15 dakikasındaki her hedefe bir iplik.
// Düğümler yaylarla evlerine bağlı, birbirini iten cisimlerdir: tutulup sürüklenebilir, bırakınca esneyerek yerine döner,
// komşular yol verir. Düğümün kendisi trafiğiyle dalgalanır: yoğun hedef daha büyük, kenarı daha hızlı ve derin titreşir,
// çevresine halkalar yayar. İplik kalınlığı ve üzerindeki ışıkların hızı da hacme göredir.
import { P, c, mobile, isDark, pi, TAU, clamp, mix, circle, glow, halo, lerp, pill } from './core.ts';
import type { Look } from '../Stage.tsx';
import { serviceName, bytes } from '../traffic.tsx';

export type MapFlow = { label: string; dst: string; process: string; proto: string; port: number; out: number; in: number; conns: number };
export type MapInput = {
  /** Kaynak düğüm; hedef kümesinin merkezi ve yarıçapları. */
  sx: number; sy: number; cx: number; cy: number; rx: number; ry: number;
  /** Çizim ve sürükleme sınırı. */
  minX: number; maxX: number; minY: number; maxY: number;
  flows: MapFlow[]; grow: number;
};
/** rest: kalan küçük hedeflerin toplandığı düğüm (süzgeç uygulanmaz). */
export type MapPick = { at: 'src' } | { at: 'node'; i: number; label: string; rest: boolean };
export type MapModel = ReturnType<typeof buildMap>;

const MAX_NODES = 40;
export const lerpMap = (a: MapInput, b: MapInput, t: number): MapInput => ({ ...b, grow: lerp(a.grow, b.grow, t) });

export function buildMap(I: MapInput) {
  // Aynı hedefe giden satırlar (farklı program ya da port) tek düğümde toplanır.
  const byTarget = new Map<string, { label: string; out: number; in: number; conns: number; parts: MapFlow[]; rest: boolean }>();
  for (const f of I.flows) {
    const key = f.label || f.dst, x = byTarget.get(key) ?? { label: key, out: 0, in: 0, conns: 0, parts: [], rest: false };
    x.out += f.out; x.in += f.in; x.conns += f.conns; x.parts.push(f); byTarget.set(key, x);
  }
  let list = [...byTarget.values()].sort((a, b) => b.out + b.in - (a.out + a.in));
  if (list.length > MAX_NODES) {
    const rest = list.slice(MAX_NODES - 1), sum = (k: 'out' | 'in' | 'conns') => rest.reduce((s, x) => s + x[k], 0);
    list = [...list.slice(0, MAX_NODES - 1), { label: `+${rest.length} hedef daha`, out: sum('out'), in: sum('in'), conns: sum('conns'), parts: rest.flatMap((x) => x.parts), rest: true }];
  }
  const max = Math.max(1, ...list.map((x) => x.out + x.in)), n = list.length;
  const rMax = mobile ? 12 : 20, rMin = mobile ? 3.4 : 4.5, golden = pi * (3 - Math.sqrt(5));
  const nodes = list.map((x, i) => {
    // Ayçiçeği yerleşimi: büyükler ortada, küçükler dışa doğru.
    const rr = Math.sqrt((i + 0.5) / n), th = i * golden, share = (x.out + x.in) / max;
    const hx = I.cx + Math.cos(th) * rr * I.rx, hy = I.cy + Math.sin(th) * rr * I.ry;
    const g = clamp(I.grow, 0, 1);
    return {
      ...x, i, hx, hy, x: lerp(I.sx, hx, g), y: lerp(I.sy, hy, g), vx: 0, vy: 0,
      r: rMin + (rMax - rMin) * Math.sqrt(share), share, seed: ((i + 1) * 0.618) % 1,
      services: [...new Set(x.parts.map((p) => serviceName(p.proto, p.port)))]
    };
  });
  return { ...I, nodes, max, sim: { last: -1, drag: -1, px: 0, py: 0 } };
}

type Node = MapModel['nodes'][number];

/** Yay + sönüm + itme: bir kare ilerlet. Sürüklenen düğüm imleci izler, bırakılınca hızıyla savrulur. */
function step(m: MapModel, sec: number): void {
  const S = m.sim, ready = m.grow > 0.98;
  if (!ready) { for (const nd of m.nodes) { nd.x = lerp(m.sx, nd.hx, m.grow); nd.y = lerp(m.sy, nd.hy, m.grow); } S.last = sec; return; }
  const dt = S.last < 0 ? 0 : clamp(sec - S.last, 0, 0.05); S.last = sec;
  if (!dt) return;
  const sub = 3, h = dt / sub, K = 26, D = 3.6;
  for (let k = 0; k < sub; k++) {
    for (const a of m.nodes) {
      if (a.i === S.drag) continue;
      // Ev noktası yavaşça süzülür: uzay boşluğunda asılı gibi.
      const tx = a.hx + Math.sin(sec * 0.37 + a.seed * 17) * (mobile ? 3 : 5), ty = a.hy + Math.cos(sec * 0.29 + a.seed * 23) * (mobile ? 2 : 4);
      let ax = K * (tx - a.x) - D * a.vx, ay = K * (ty - a.y) - D * a.vy;
      for (const b of m.nodes) {
        if (b === a) continue;
        const dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy) || 0.01;
        const room = a.r + b.r + (b.i === S.drag ? (mobile ? 18 : 30) : (mobile ? 4 : 7));
        if (d < room) { const f = (room - d) * (b.i === S.drag ? 260 : 140); ax += (dx / d) * f; ay += (dy / d) * f; }
      }
      a.vx += ax * h; a.vy += ay * h; a.x += a.vx * h; a.y += a.vy * h;
    }
  }
  const d = m.nodes[S.drag];
  if (d) {
    const nx = clamp(S.px, m.minX + d.r, m.maxX - d.r), ny = clamp(S.py, m.minY + d.r, m.maxY - d.r);
    d.vx = (nx - d.x) / dt; d.vy = (ny - d.y) / dt; d.x = nx; d.y = ny;
  }
}

/** İpliğin u (0..1) noktası: kaynaktan düğüme kavisli yol, ortası hacme göre dalgalanır. */
function along(m: MapModel, nd: Node, u: number, sec: number): [number, number] {
  const wave = (mobile ? 4 : 7) * (0.4 + nd.share);
  const bend = (nd.y - m.sy) * 0.35 + Math.sin(sec * (0.7 + nd.share) + nd.seed * 11) * wave;
  const cx = (m.sx + nd.x) / 2, cy = (m.sy + nd.y) / 2 - bend, a = 1 - u;
  return [a * a * m.sx + 2 * a * u * cx + u * u * nd.x, a * a * m.sy + 2 * a * u * cy + u * u * nd.y];
}

export function pickMap(m: MapModel, px: number, py: number): MapPick | null {
  if (Math.hypot(px - m.sx, py - m.sy) < (mobile ? 20 : 26)) return { at: 'src' };
  let best: Node | null = null, bd = Infinity;
  for (const nd of m.nodes) {
    const d = Math.hypot(px - nd.x, py - nd.y);
    if (d < nd.r + (mobile ? 9 : 6) && d < bd) { bd = d; best = nd; }
  }
  return best ? { at: 'node', i: best.i, label: best.label, rest: best.rest } : null;
}

export function dragMap(m: MapModel, p: MapPick, x: number, y: number, phase: 'start' | 'move' | 'end'): void {
  if (p.at !== 'node') return;
  m.sim.px = x; m.sim.py = y;
  m.sim.drag = phase === 'end' ? -1 : p.i;
}

/** Trafikle dalgalanan düğüm: kenarı iki dalganın toplamıyla titreşir; genlik ve hız hacimle artar. */
function blob(nd: Node, sec: number, r: number, col: string, on: boolean): void {
  const amp = 0.05 + 0.2 * nd.share, w = 1.2 + 3.4 * nd.share, ph = nd.seed * TAU;
  c.beginPath();
  for (let j = 0; j <= 48; j++) {
    const th = (j / 48) * TAU;
    const rr = r * (1 + amp * (0.6 * Math.sin(3 * th + sec * w + ph) + 0.4 * Math.sin(5 * th - sec * w * 1.4 + ph * 2)));
    const x = nd.x + Math.cos(th) * rr, y = nd.y + Math.sin(th) * rr;
    if (j) c.lineTo(x, y); else c.moveTo(x, y);
  }
  c.closePath();
  const g = c.createRadialGradient(nd.x - r * 0.3, nd.y - r * 0.35, r * 0.1, nd.x, nd.y, r * 1.2);
  g.addColorStop(0, mix(col, '#ffffff', 0.35) + 'ee'); g.addColorStop(0.55, col + (isDark() ? '99' : 'aa')); g.addColorStop(1, col + '22');
  c.fillStyle = g; c.fill();
  c.strokeStyle = col; c.lineWidth = on ? 2 : 1.1; c.stroke();
}

export function paintMapFrame(m: MapModel, sec: number, look?: Look<MapPick, undefined>): void {
  step(m, sec);
  const hv = look?.hover, hot = m.sim.drag >= 0 ? m.sim.drag : hv?.at === 'node' ? hv.i : -1;
  const fade = clamp(m.grow * 1.3, 0, 1);
  c.save(); c.lineCap = 'round';
  // İplikler: hacme göre kalınlık; seçili düğümün ipliği öne çıkar.
  for (const nd of [...m.nodes].reverse()) {
    const on = nd.i === hot, dim = hot >= 0 && !on;
    const g = c.createLinearGradient(m.sx, m.sy, nd.x, nd.y);
    g.addColorStop(0, P.path[0]!); g.addColorStop(0.55, P.path[1]!); g.addColorStop(1, mix(P.path[2]!, P.path[3]!, Math.sqrt(nd.share)));
    c.strokeStyle = g; c.lineWidth = (mobile ? 0.6 : 0.8) + (mobile ? 2.4 : 3.6) * Math.sqrt(nd.share) + (on ? 1 : 0);
    c.globalAlpha = (dim ? 0.14 : on ? 0.95 : 0.45) * fade;
    c.beginPath();
    for (let j = 0; j <= 28; j++) { const [x, y] = along(m, nd, j / 28, sec); if (j) c.lineTo(x, y); else c.moveTo(x, y); }
    c.stroke();
  }
  c.globalAlpha = 1;
  // Işıklar: hacme göre hızlı ve sık.
  if (m.grow > 0.98) {
    if (isDark()) c.globalCompositeOperation = 'lighter';
    for (const nd of m.nodes) {
      const count = 1 + Math.round(nd.share * 2), period = 6.5 - 4.5 * Math.sqrt(nd.share);
      for (let q = 0; q < count; q++) {
        const u = (sec / period + nd.seed + q / count) % 1, [x, y] = along(m, nd, u, sec);
        const a = clamp(Math.min(u, 1 - u) * 8, 0, 1) * (hot >= 0 && nd.i !== hot ? 0.2 : 0.85);
        glow(x, y, mobile ? 6 : 8, mix(P.trailA, P.trailB, u), 0.6 * a);
        c.globalAlpha = a; circle(x, y, mobile ? 1.3 : 1.7, P.flash, null); c.globalAlpha = 1;
      }
    }
    c.globalCompositeOperation = 'source-over';
  }
  // Düğümler: küçükten büyüğe; yoğun olanlar halka yayar.
  for (const nd of [...m.nodes].reverse()) {
    const on = nd.i === hot, dim = hot >= 0 && !on;
    const r = nd.r * clamp(m.grow, 0.2, 1) * (on ? 1.15 : 1), col = mix(P.path[1]!, P.end, Math.sqrt(nd.share));
    c.globalAlpha = dim ? 0.35 : 1;
    if (nd.share > 0.12 && m.grow > 0.98) {
      const period = 3 - 1.6 * nd.share;
      for (let q = 0; q < 2; q++) {
        const u = ((sec / period + nd.seed + q / 2) % 1);
        c.save(); c.globalAlpha = (dim ? 0.15 : 0.5) * (1 - u) * nd.share ** 0.5;
        circle(nd.x, nd.y, r * (1.1 + 1.6 * u), null, col, 1.2); c.restore();
      }
    }
    glow(nd.x, nd.y, r * 2.4, col, on ? 0.45 : 0.18);
    blob(nd, sec, r, col, on);
    if (nd.rest) { c.fillStyle = P.chartText; c.font = `700 ${mobile ? 8 : 9}px "DM Sans",sans-serif`; c.textAlign = 'center'; c.fillText('+', nd.x, nd.y + 3); }
  }
  c.globalAlpha = 1;
  // Kaynak düğüm.
  glow(m.sx, m.sy, 38, P.start, 0.25);
  circle(m.sx, m.sy, 15, null, P.start + '55'); circle(m.sx, m.sy, 9, P.start + '15', P.start + '85'); circle(m.sx, m.sy, 4, P.start);
  halo(m.sx, m.sy, 18, sec / 2, P.start, 0.8);
  if (hv?.at === 'src') circle(m.sx, m.sy, 22, null, P.start, 1.4);
  c.restore();
  // İpucu: tek satır — hedef, servis, gönderilen ve alınan.
  if (hot >= 0 && hv?.at === 'node') {
    const nd = m.nodes[hot]!;
    const svc = nd.rest ? `${nd.parts.length} bağlantı` : nd.services.slice(0, 2).join(', ') + (nd.services.length > 2 ? ` +${nd.services.length - 2}` : '');
    pill(`${nd.label} · ${svc} · ↑ ${bytes(nd.out)} gönderdi · ↓ ${bytes(nd.in)} aldı`, nd.x, nd.y - nd.r - (mobile ? 32 : 36), m.minX, m.maxX);
  }
}
