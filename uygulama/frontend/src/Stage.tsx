// Canvas sahnesi: tasarım koordinatlarında bir bölgeyi devicePixelRatio çözünürlüğünde çizer.
// Statik katman ekran dışı tuvalde saklanır; hareketli kare her animasyon karesinde üstüne çizilir.
// Girdi değişince değerler yumuşakça geçiş yapar; ilk açılışta grafik yüklenme etkisiyle büyür.
// pick verilirse sahne tıklanabilir: imlecin altındaki öğe hover olarak çizime iletilir, tıklama onPick'e gider.
import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { bind, easeInOut } from './engine/core.ts';
import { subscribe, currentFontEpoch } from './engine/motion.ts';
import type { ThemeName } from './engine/palette.ts';

export type Ui = { theme: ThemeName; mobile: boolean; motion: boolean; reduced: boolean };
export const UiContext = createContext<Ui>({ theme: 'dark', mobile: false, motion: true, reduced: false });
export const useUi = (): Ui => useContext(UiContext);

/** Çizime iletilen etkileşim durumu: imlecin altındaki öğe ve dışarıdan gelen seçim. */
export type Look<T, S> = { hover: T | null; sel: S | undefined };

type Props<I, M, T, S> = {
  x: number; y: number; w: number; h: number;
  input: I;
  lerp: (a: I, b: I, t: number) => I;
  /** İlk çizimin başlangıç durumu (yüklenme etkisi). */
  enter?: (input: I) => I;
  duration?: number;
  build?: (input: I) => M;
  paintStatic?: (model: M, look: Look<T, S>) => void;
  paintFrame?: (model: M, sec: number, look: Look<T, S>) => void;
  animated?: (model: M) => boolean;
  label?: string;
  /** Geçiş yok: girdi değişince tek seferde yeniden çizilir. */
  still?: boolean;
  /** Seçim; değişince yeniden çizilir ama model yeniden kurulmaz. */
  sel?: S;
  /** Tasarım koordinatındaki noktada hangi öğe var. */
  pick?: (model: M, x: number, y: number) => T | null;
  onPick?: (item: T) => void;
  onHover?: (item: T | null) => void;
  /** Klavye: ok tuşları ve Enter. true dönerse olay tüketilir. */
  onKey?: ((key: string) => boolean) | undefined;
  same?: (a: T | null, b: T | null) => boolean;
  /** Sürükleme: tutulan öğe ve tasarım koordinatı. Sürüklenen öğeye bırakınca tıklama sayılmaz. */
  drag?: (model: M, item: T, x: number, y: number, phase: 'start' | 'move' | 'end') => void;
};

const shallow = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
};

export function Stage<I, M = I, T = never, S = undefined>(props: Props<I, M, T, S>) {
  const ui = useUi();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ props, ui });
  latest.current = { props, ui };
  const st = useRef({
    from: null as I | null, to: null as I | null, cur: null as I | null, t0: null as number | null, model: null as M | null,
    key: '', sizeDirty: true, staticDirty: true, scale: 1, lastSec: -1, off: null as HTMLCanvasElement | null,
    hover: null as T | null, sel: undefined as S | undefined
  });

  // Girdi değişimi: ekranda görünen değerden yeni değere geçiş başlat.
  useLayoutEffect(() => {
    const s = st.current;
    if (s.to === props.input) return;
    s.from = s.cur ?? s.to ?? (props.enter ? props.enter(props.input) : props.input);
    s.to = props.input; s.t0 = props.still ? null : performance.now(); s.model = null;
  }, [props.input]);
  useLayoutEffect(() => { const s = st.current; if (!shallow(s.sel, props.sel)) { s.sel = props.sel; s.staticDirty = true; } }, [props.sel]);

  useEffect(() => {
    const canvas = canvasRef.current!, s = st.current;
    const markSize = () => { s.sizeDirty = true; };
    const observer = new ResizeObserver(markSize); observer.observe(canvas);
    window.addEventListener('resize', markSize);
    const unsubscribe = subscribe((now, sec) => {
      const { props: p, ui: u } = latest.current;
      if (s.to === null) return;
      if (s.sizeDirty) {
        const rect = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        const bw = Math.max(1, Math.round(rect.width * dpr)), bh = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; s.staticDirty = true; }
        s.scale = bw / p.w; s.sizeDirty = false;
      }
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      const key = u.theme + '|' + u.mobile + '|' + currentFontEpoch();
      let input: I = s.to, changed = false;
      if (s.t0 !== null) {
        const dur = u.reduced ? 0 : p.duration ?? 900, q = dur ? (now - s.t0) / dur : 1;
        if (q >= 1) { s.t0 = null; } else { input = p.lerp(s.from!, s.to, easeInOut(Math.max(0, q))); }
        changed = true;
      }
      if (key !== s.key || s.model === null) { s.key = key; changed = true; }
      const tf = (c: CanvasRenderingContext2D) => c.setTransform(s.scale, 0, 0, s.scale, -p.x * s.scale, -p.y * s.scale);
      if (changed) {
        bind(ctx, u.theme, u.mobile); tf(ctx);
        s.model = p.build ? p.build(input) : (input as unknown as M); s.cur = input;
        s.staticDirty = true;
      }
      const model = s.model!, look: Look<T, S> = { hover: s.hover, sel: s.sel };
      const moving = !!p.paintFrame && u.motion && (p.animated ? p.animated(model) : true) && sec !== s.lastSec;
      if (!s.staticDirty && !moving) return;
      if (p.paintFrame) {
        if (s.staticDirty && p.paintStatic) {
          const off = s.off ?? (s.off = document.createElement('canvas'));
          if (off.width !== canvas.width || off.height !== canvas.height) { off.width = canvas.width; off.height = canvas.height; }
          const octx = off.getContext('2d')!;
          octx.setTransform(1, 0, 0, 1, 0, 0); octx.clearRect(0, 0, off.width, off.height);
          bind(octx, u.theme, u.mobile); tf(octx); p.paintStatic(model, look);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // Temizleme ve statik katmanı tek geçişte yaz.
        if (p.paintStatic && s.off) { ctx.globalCompositeOperation = 'copy'; ctx.drawImage(s.off, 0, 0); ctx.globalCompositeOperation = 'source-over'; }
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
        bind(ctx, u.theme, u.mobile); tf(ctx); p.paintFrame(model, sec, look);
      } else if (p.paintStatic) {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
        bind(ctx, u.theme, u.mobile); tf(ctx); p.paintStatic(model, look);
      }
      s.staticDirty = false; s.lastSec = sec;
    });

    // İmleç: istemci koordinatını tasarım koordinatına çevir.
    const design = (e: PointerEvent): [number, number] => {
      const { props: p } = latest.current, r = canvas.getBoundingClientRect();
      return [p.x + ((e.clientX - r.left) / r.width) * p.w, p.y + ((e.clientY - r.top) / r.height) * p.h];
    };
    const at = (e: PointerEvent): T | null => {
      const { props: p } = latest.current;
      if (!p.pick || !s.model) return null;
      return p.pick(s.model, ...design(e));
    };
    let held: { item: T; x0: number; y0: number; moved: boolean } | null = null, swallow = false;
    const down = (e: PointerEvent) => {
      const p = latest.current.props;
      if (!p.drag || !s.model || e.button !== 0) return;
      const t = at(e); if (t === null) return;
      held = { item: t, x0: e.clientX, y0: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
      p.drag(s.model, t, ...design(e), 'start'); s.staticDirty = true;
    };
    const up = (e: PointerEvent) => {
      if (!held) return;
      const p = latest.current.props;
      if (p.drag && s.model) p.drag(s.model, held.item, ...design(e), 'end');
      swallow = held.moved; held = null; s.staticDirty = true;
      canvas.style.cursor = '';
    };
    const same = (a: T | null, b: T | null) => (latest.current.props.same ?? shallow)(a, b);
    const setHover = (t: T | null) => {
      if (same(t, s.hover)) return;
      s.hover = t; s.staticDirty = true;
      canvas.style.cursor = t === null ? '' : 'pointer';
      latest.current.props.onHover?.(t);
    };
    const move = (e: PointerEvent) => {
      if (held) {
        const p = latest.current.props;
        if (!held.moved && Math.hypot(e.clientX - held.x0, e.clientY - held.y0) > 4) { held.moved = true; canvas.style.cursor = 'grabbing'; }
        if (held.moved && p.drag && s.model) { p.drag(s.model, held.item, ...design(e), 'move'); s.staticDirty = true; }
        return;
      }
      if (e.pointerType === 'mouse') setHover(at(e));
    };
    const leave = () => setHover(null);
    const click = (e: PointerEvent) => {
      if (swallow) { swallow = false; e.stopPropagation(); return; }
      const t = at(e);
      if (t === null) return;
      e.stopPropagation();
      latest.current.props.onPick?.(t);
    };
    const key = (e: KeyboardEvent) => { if (latest.current.props.onKey?.(e.key)) e.preventDefault(); };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('click', click as unknown as EventListener);
    canvas.addEventListener('keydown', key);
    return () => {
      unsubscribe(); observer.disconnect(); window.removeEventListener('resize', markSize); s.off = null;
      canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('click', click as unknown as EventListener); canvas.removeEventListener('keydown', key);
    };
  }, []);

  const live = !!props.pick;
  const aria = props.label ? { 'aria-label': props.label, role: live ? 'application' : 'img' } : { 'aria-hidden': true as const };
  return <canvas ref={canvasRef} className={'stage' + (live ? ' live' : '')} tabIndex={live && props.onKey ? 0 : undefined}
    style={{ left: props.x, top: props.y, width: props.w, height: props.h }} {...aria} />;
}
