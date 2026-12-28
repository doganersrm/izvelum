// Referans tuvalinin koordinat sistemine yerleşen DOM öğeleri.
// Metinler canvas'taki gibi taban çizgisine (alphabetic baseline) göre konumlanır.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { glyphs } from './engine/glyphs.ts';
import { useUi } from './Stage.tsx';

export type F = 'r' | 'b' | 's' | 'i' | 'm';
// Yazı tiplerinin dikey ölçüleri (hhea, em oranı): DM Sans/Mono 992/-310, Fraunces 1956/-510 (2000 birim).
const metric = (f: F) => (f === 's' || f === 'i' ? { a: 0.978, d: 0.255 } : { a: 0.992, d: 0.31 });
const family = (f: F) => (f === 's' || f === 'i' ? 'Fraunces' : f === 'm' ? 'DM Mono' : 'DM Sans');
export const v = (key: string): string => `var(--p-${key})`;

function fontStyle(size: number, f: F, color: string, ls: number): CSSProperties {
  const m = metric(f);
  return {
    fontFamily: `"${family(f)}"`, fontWeight: f === 'b' ? 700 : 400, fontStyle: f === 'i' ? 'italic' : 'normal',
    fontSize: size, lineHeight: `${(m.a + m.d) * size}px`, letterSpacing: ls ? `${ls}px` : undefined, color
  };
}
/**
 * fit verilirse yazı o genişliğe sığdırılır: gerçek genişlik ölçülür, taşıyorsa taban çizgisi sabit kalarak küçültülür
 * (en çok %55'e kadar). Uzun cihaz adları gibi değişken metinler komşu sütunlara taşmaz.
 */
function useFit(fit: number | undefined, content: unknown): [React.RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement | null>(null), [k, setK] = useState(1);
  useLayoutEffect(() => {
    if (!fit) return;
    const measure = () => { const el = ref.current; if (el) setK(el.scrollWidth > fit + 0.5 ? Math.max(0.55, fit / el.scrollWidth) : 1); };
    measure(); void document.fonts?.ready.then(measure);
  }, [fit, content]);
  return [ref, k];
}
const fitTransform = (base: string | undefined, k: number) => (k < 1 ? `${base ?? ''} scale(${k})`.trim() : base);

type TxtProps = { x: number; y: number; size?: number; f?: F; color?: string; align?: 'left' | 'center' | 'right'; ls?: number; children: ReactNode; as?: 'span' | 'h1' | 'h2' | 'h3' | 'p' | 'time' | 'strong'; className?: string; id?: string; fit?: number };
/** Canvas T() eşdeğeri: (x, y) taban çizgisi noktası. */
export function Txt({ x, y, size = 15, f = 'r', color = v('ink'), align = 'left', ls = 0, children, as = 'span', className, id, fit }: TxtProps) {
  const Tag = as, m = metric(f), [ref, k] = useFit(fit, children);
  const shift = align === 'left' ? undefined : align === 'center' ? 'translateX(-50%)' : 'translateX(-100%)';
  const style: CSSProperties = { ...fontStyle(size, f, color, ls), left: x, top: y - m.a * size, transform: fitTransform(shift, k),
    transformOrigin: k < 1 ? `${align === 'left' ? 'left' : align === 'center' ? 'center' : 'right'} ${m.a * size}px` : undefined };
  return <Tag ref={ref as React.RefObject<never>} className={'t' + (className ? ' ' + className : '')} style={style} id={id}>{children}</Tag>;
}
export const Mono = (p: Omit<TxtProps, 'f'>) => <Txt f="m" color={v('sub')} size={12} {...p} />;
export const Tag = ({ x, y, color = v('sub'), children }: { x: number; y: number; color?: string; children: ReactNode }) =>
  <Txt x={x} y={y} f="m" size={11.5} ls={1.1} color={color}>{children}</Txt>;

/** Taban çizgisini paylaşan birden çok metin parçası. İlk parçanın ölçüsü satırı yerleştirir. */
export function Row({ x, y, lead, children, as = 'div', className, gap = 0, fit }: { x: number; y: number; lead: { size: number; f: F }; children: ReactNode; as?: 'div' | 'h1' | 'p'; className?: string; gap?: number; fit?: number }) {
  const Tag = as, m = metric(lead.f), [ref, k] = useFit(fit, children);
  return <Tag ref={ref as React.RefObject<never>} className={'row' + (className ? ' ' + className : '')}
    style={{ left: x, top: y - m.a * lead.size, gap, transform: fitTransform(undefined, k), transformOrigin: k < 1 ? `left ${m.a * lead.size}px` : undefined }}>{children}</Tag>;
}
export const Span = ({ size, f = 'r', color = v('ink'), ls = 0, children, lift = 0, className }: { size: number; f?: F; color?: string; ls?: number; children: ReactNode; lift?: number; className?: string }) =>
  <span className={className} style={{ ...fontStyle(size, f, color, ls), position: lift ? 'relative' : undefined, top: lift ? -lift : undefined }}>{children}</span>;

/** Lucide ikonu; (x, y) merkez. */
export function Icon({ name, x, y, size = 18, color = v('ink'), weight = 1.75, className }: { name: string; x?: number; y?: number; size?: number; color?: string; weight?: number; className?: string }) {
  const g = glyphs[name] ?? [];
  const pos: CSSProperties = x === undefined ? {} : { position: 'absolute', left: x - size / 2, top: (y ?? 0) - size / 2 };
  return <svg className={'icon' + (className ? ' ' + className : '')} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" style={pos} aria-hidden="true">
    {g.map(([kind, a], i) => kind === 'path' ? <path key={i} d={a.d} /> : kind === 'circle' ? <circle key={i} cx={a.cx} cy={a.cy} r={a.r} />
      : kind === 'rect' ? <rect key={i} x={a.x} y={a.y} width={a.width} height={a.height} rx={a.rx ?? 0} />
      : kind === 'line' ? <line key={i} x1={a.x1} x2={a.x2} y1={a.y1} y2={a.y2} /> : kind === 'ellipse' ? <ellipse key={i} cx={a.cx} cy={a.cy} rx={a.rx} ry={a.ry} /> : null)}
  </svg>;
}

/** İzvelum amblemi: beş kıvrımlı çizgi (48 birimlik kutu). */
export function Mark({ size = 43, color = v('orange') }: { size?: number; color?: string }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke={color} strokeWidth={3.5} strokeLinecap="round" aria-hidden="true" className="mark">
    {[0, 1, 2, 3, 4].map((j) => { const dx = 2.35 * j, dy = 5.35 * j; return <path key={j} d={`M${3 + dx} ${17 + dy}C${17 + dx} ${17 + dy} ${13 + dx} ${6 + dy} ${24 + dx} ${6 + dy}C${31 + dx} ${6 + dy} ${30 + dx} ${13 + dy} ${36 + dx} ${13 + dy}`} />; })}
  </svg>;
}
export function Logo({ x, y, s = 1, onClick }: { x: number; y: number; s?: number; onClick: () => void }) {
  return <button type="button" className="logo hit" aria-label="İzvelum ana sayfa" onClick={onClick} style={{ left: x, top: y, width: 170 * s, height: 46 * s }}>
    <span style={{ position: 'absolute', left: 0, top: 0, transform: `scale(${s})`, transformOrigin: '0 0' }}>
      <Mark /><Txt x={49} y={31} size={31} f="b" ls={-1.65}>izvelum</Txt>
    </span>
  </button>;
}

type HitProps = { x: number; y: number; w: number; h: number; label: string; onClick: () => void; className?: string; current?: boolean; children?: ReactNode; title?: string | undefined };
/** Referanstaki tıklama alanları: görünmez, erişilebilir düğme. */
export function Hit({ x, y, w, h, label, onClick, className, current, children, title = label }: HitProps) {
  return <button type="button" className={'hit' + (className ? ' ' + className : '')} aria-label={label} title={title || undefined}
    aria-current={current ? 'page' : undefined} onClick={onClick} style={{ left: x, top: y, width: w, height: h }}>{children}</button>;
}

export type BtnStyle = 'dark' | 'light' | 'orange' | 'pale';
export function Btn({ x, y, w, h, label, icon, onClick, kind = 'dark', disabled }: { x: number; y: number; w: number; h: number; label: string; icon?: string | null; onClick: () => void; kind?: BtnStyle; disabled?: boolean }) {
  return <button type="button" className={`btn btn-${kind}` + (icon ? '' : ' btn-center')} onClick={onClick} disabled={disabled}
    style={{ left: x, top: y, width: w, height: h, borderRadius: h / 2 }}>
    <span className="btn-label">{label}</span>
    {icon && <Icon name={icon} size={18} weight={2} color="currentColor" className="btn-icon" />}
  </button>;
}
export function Next({ x, y, label, onClick, color = v('sea') }: { x: number; y: number; label: string; onClick: () => void; color?: string }) {
  // Referans: metin sağdan x-21'de, ok x-7 merkezli, tıklama alanı x+8'de biter. Kapsayıcı sıfır genişlikli olduğundan right negatif.
  return <button type="button" className="next" onClick={onClick} style={{ right: -(x + 8), top: y - 24 }}>
    <Span size={14} f="b" ls={-0.18} color={color} className="next-label">{label}</Span><Icon name="ArrowUpRight" size={17} weight={2} color={color} className="next-icon" />
  </button>;
}
export function Line({ x, y, u, vv, color = v('rule') }: { x: number; y: number; u: number; vv: number; color?: string }) {
  return x === u ? <i className="rule" style={{ left: x - 0.5, top: Math.min(y, vv), width: 1, height: Math.abs(vv - y), background: color }} />
    : <i className="rule" style={{ left: Math.min(x, u), top: y - 0.5, width: Math.abs(u - x), height: 1, background: color }} />;
}
export function Dot({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  return <i className="dot" style={{ left: x - r, top: y - r, width: 2 * r, height: 2 * r, background: color }} />;
}
export function Box({ x, y, w, h, r = 0, fill, stroke, className, children }: { x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; className?: string; children?: ReactNode }) {
  return <div className={'box' + (className ? ' ' + className : '')} style={{ left: x, top: y, width: w, height: h, borderRadius: r, background: fill, boxShadow: stroke ? `inset 0 0 0 1px ${stroke}` : undefined }}>{children}</div>;
}
export function IconBox({ kindIcon, x, y, size = 40 }: { kindIcon: string; x: number; y: number; size?: number }) {
  return <Box x={x} y={y} w={size} h={size} r={12} fill={v('pale')} className="iconbox"><Icon name={kindIcon} x={size / 2} y={size / 2} size={size * 0.5} /></Box>;
}
export function Severity({ priority, score, x, y }: { priority: string; score: number; x: number; y: number }) {
  const col = v(({ Yüksek: 'high', Orta: 'mid', Düşük: 'low' } as Record<string, string>)[priority] ?? 'low');
  const n = score >= 70 ? 3 : score >= 40 ? 2 : 1;
  return <>{[0, 1, 2].map((i) => <i key={i} className="bar" style={{ left: x + i * 5, top: y + 5 - (i + 1) * 4, width: 3, height: (i + 1) * 4, background: i < n ? col : v('rest') }} />)}
    <Txt x={x + 22} y={y + 4} size={13.5} f="b" color={col}>{priority}</Txt></>;
}

/** Başlığın yanındaki "?" işareti: açıklama üzerine gelince ya da dokununca görünür. */
export function Help({ text, label = 'Açıklama' }: { text: ReactNode; label?: string }) {
  return <span className="help">
    <button type="button" className="help-btn" aria-label={label}>?</button>
    <span className="help-tip" role="tooltip">{text}</span>
  </span>;
}

/** Sayısal değer geçişi: değer değişince yumuşakça sayar. */
export function Num({ value, format, duration = 900 }: { value: number; format: (n: number) => string; duration?: number }) {
  const { reduced } = useUi();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(reduced ? value : 0);
  const shownRef = useRef(shown); shownRef.current = shown;
  useEffect(() => {
    if (reduced) { setShown(value); return; }
    from.current = shownRef.current;
    const start = performance.now(); let id = 0;
    const step = (now: number) => {
      const q = Math.min(1, (now - start) / duration), e = 1 - (1 - q) ** 3;
      setShown(from.current + (value - from.current) * e);
      if (q < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value, reduced, duration]);
  return <>{format(shown)}</>;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Canvas measure() eşdeğeri; yazı tipleri yüklendikten sonra çağrılır. */
export function textWidth(text: string, size: number, f: F = 'r', ls = 0): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.55;
  measureCtx.font = `${f === 'i' ? 'italic ' : ''}${f === 'b' ? 700 : 400} ${size}px "${family(f)}"`;
  return measureCtx.measureText(text).width + ls * text.length;
}
