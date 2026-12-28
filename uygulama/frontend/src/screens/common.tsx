import { useEffect, useRef } from 'react';
import type { AnomalySummary, Me, NoticesResponse } from '../../../shared/contracts.ts';
import { Avatar } from '../account.tsx';
import type { Dev, Model } from '../model.ts';
import type { TrafficFilter } from '../traffic.tsx';
import { Txt, Mono, Icon, Hit, Line, Dot, Box, Logo, Row, Span, v, textWidth } from '../ui.tsx';
import { useUi } from '../Stage.tsx';
import { dayLabel, decidedText, longDate, shiftDay } from '../model.ts';

export type View = 'home' | 'devices' | 'events' | 'profile' | 'event' | 'reports';
export type Route = { view: View; id?: number };
export type ModalKind = 'zones' | 'filters' | 'calendar' | 'bulk' | 'search' | 'raw' | 'info' | 'dialinfo' | 'decision' | 'sources'
  | 'account' | 'profile' | 'security' | 'users' | 'groups' | 'rules' | 'notifications' | 'network' | 'agents' | 'traffic';
/** Ana sayfada seçilen cihaz (null: tüm ağ) ve 15 dakikalık aralık. */
export type Focus = { id: number | null; k: number };
/** Sayfa geçişinde yeni sayfaya taşınan seçim. */
export type Carry = { filter?: string; slot?: number | null; day?: number; focus?: Focus | null; date?: string | null };
export type Ctx = {
  model: Model; route: Route; zone: string; filter: string; page: number; slot: number | null; day: number; focus: Focus | null; busy: boolean;
  go: (r: Route, carry?: Carry) => void; modal: (k: ModalKind) => void; setFilter: (f: string) => void; setPage: (p: number) => void;
  setSlot: (k: number | null) => void; setDay: (d: number) => void; setFocus: (f: Focus | null) => void; review: (e: AnomalySummary, status: string) => void;
  toggleTheme: () => void; toggleMotion: () => void;
  /** Seçili gün (YYYY-AA-GG); null: canlı. Olay listesinde null bütün günleri gösterir. */
  date: string | null; setDate: (iso: string | null) => void;
  /** Liste araması ve toplu karar için seçilen olaylar. */
  query: string; setQuery: (q: string) => void; selected: number[]; setSelected: (ids: number[]) => void;
  /** Cihaz profilini verilen gün ve aralıkta aç. */
  openProfile: (deviceId: number, day: string, k: number) => void;
  /** Karardan sonra sıradaki açık olay (puan sırasına göre). */
  nextOpen: (e: AnomalySummary) => AnomalySummary | undefined;
  /** Cihazın bağlantılarını aç: gün (YYYY-AA-GG) ve 15 dakikalık aralık. */
  openTraffic: (deviceId: number, day: string, k: number, filter?: TrafficFilter) => void;
  me: Me; setMe: (m: Me) => void; logout: () => void; notices: NoticesResponse; refreshNotices: () => Promise<void>;
  zoneDevices: () => Dev[]; relevant: () => AnomalySummary[]; /** Olay listesi: seçili gün varsa yalnız o gün. */ listed: () => AnomalySummary[]; device: (id?: number) => Dev; event: (id?: number) => AnomalySummary | undefined;
};

/** Zıplamasız sayfa içeriği: sıfır boyutlu kapsayıcı, tıklamaları engellemez. */
export const Layer = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <div className={'layer ' + className}>{children}</div>;

const MENU: Array<[string, View, string, number]> = [['Genel bakış', 'home', 'PanelsTopLeft', 300], ['Cihazlar', 'devices', 'Monitor', 462], ['Olaylar', 'events', 'Activity', 598], ['Raporlar', 'reports', 'ChartNoAxesCombined', 722]];
const section = (v: View): View => (v === 'profile' ? 'devices' : v === 'event' ? 'events' : v);

export function ThemeMotion({ ctx }: { ctx: Ctx }) {
  const { theme, motion, mobile } = useUi(), dark = theme === 'dark';
  const tx = mobile ? 165 : 886, ty = mobile ? 30 : 40, mx = mobile ? 210 : 940;
  const tr = mobile ? 16.5 : 18.5, mr = mobile ? 16 : 18;
  return <>
    <button type="button" className="round theme" aria-label={dark ? 'Açık temaya geç' : 'Koyu temaya geç'} title={dark ? 'Açık temaya geç' : 'Koyu temaya geç'} onClick={ctx.toggleTheme}
      style={{ left: tx - tr, top: ty - tr, width: 2 * tr, height: 2 * tr }}>
      <Icon name={dark ? 'Sun' : 'Moon'} size={mobile ? 18 : 19} weight={1.85} color={dark ? '#f6dda0' : v('ink')} />
    </button>
    <button type="button" className={'round motion' + (motion ? '' : ' off')} aria-label={motion ? 'Animasyonu duraklat' : 'Animasyonu oynat'} title={motion ? 'Animasyonu duraklat' : 'Animasyonu oynat'} onClick={ctx.toggleMotion}
      style={{ left: mx - mr, top: ty - mr, width: 2 * mr, height: 2 * mr }}>
      {motion ? <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="0" width="3.5" height="12" rx="1.3" fill={v('sea')} /><rect x="7.5" y="0" width="3.5" height="12" rx="1.3" fill={v('sea')} /></svg>
        : <svg width="12" height="13" viewBox="0 0 12 13" aria-hidden="true"><path d="M1 0L12 6.5L1 13Z" fill={v('copper')} /></svg>}
    </button>
  </>;
}

export function Header({ ctx }: { ctx: Ctx }) {
  const active = section(ctx.route.view);
  const cur = MENU.find((m) => m[1] === active)!;
  const labelW = (label: string, on: boolean) => textWidth(label, 15.5, on ? 'b' : 'r', -0.21);
  return <header className="layer header">
    <Box x={0} y={0} w={1440} h={80} fill={v('bg')} className="header-bg" />
    <Line x={0} y={80.5} u={1440} vv={80.5} />
    <Logo x={62} y={19} s={1.02} onClick={() => ctx.go({ view: 'home' })} />
    <nav aria-label="Ana menü">
      {MENU.map(([label, view, icon, X]) => {
        const focus = view === active, col = focus ? v('ink') : v('sub');
        return <button key={view} type="button" className={'menu hit' + (focus ? ' on' : '')} aria-current={focus ? 'page' : undefined} onClick={() => ctx.go({ view })}
          style={{ left: X - 6, top: 8, width: labelW(label, focus) + 50, height: 68 }}>
          <Icon name={icon} x={16} y={32} size={19} weight={1.9} color={col} />
          <Txt x={36} y={37} size={15.5} f={focus ? 'b' : 'r'} ls={-0.21} color={col}>{label}</Txt>
        </button>;
      })}
      <i className="menu-bar" style={{ left: cur[3], top: 77, width: labelW(cur[0], true) + 32 }} />
    </nav>
    <ThemeMotion ctx={ctx} />
    <button type="button" className="search-pill" onClick={() => ctx.modal('search')} aria-label="Cihaz ara (Ctrl K)" style={{ left: 982, top: 20 }}>
      <Icon name="Search" x={23} y={20} size={18} color={v('sub')} />
      <Txt x={40} y={25} size={14} color={v('sub')}>Cihaz ara</Txt>
      <Mono x={160} y={24} size={11} align="right">Ctrl K</Mono>
    </button>
    <Line x={1182.5} y={27} u={1182.5} vv={54} />
    <Hit x={1195} y={15} w={118} h={50} label={`Bildirimler: ${ctx.notices.unread} okunmamış`} onClick={() => ctx.modal('notifications')} className="bell-hit">
      <Icon name="Bell" x={14} y={25} size={19} color={v('sea')} />
      {ctx.notices.unread > 0 && <span className="bell-badge" style={{ left: 15, top: 6 }}>{ctx.notices.unread > 99 ? '99+' : ctx.notices.unread}</span>}
      <Txt x={40} y={22} size={14} f="b">Bildirimler</Txt><Txt x={40} y={39} size={12} color={ctx.notices.unread ? v('copper') : v('sub')}>{ctx.notices.unread ? `${ctx.notices.unread} yeni` : 'Yeni yok'}</Txt>
    </Hit>
    <Hit x={1331} y={16} w={48} h={48} label={`Hesap: ${ctx.me.displayName}`} onClick={() => ctx.modal('account')} className="avatar-hit">
      <Avatar me={ctx.me} size={48} />
    </Hit>
  </header>;
}

const MOBILE_TABS: Array<[string, View]> = [['Genel bakış', 'home'], ['Cihazlar', 'devices'], ['Olaylar', 'events'], ['Raporlar', 'reports']];
export function MobileHeader({ ctx }: { ctx: Ctx }) {
  const tab = section(ctx.route.view), strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = strip.current, on = el?.querySelector<HTMLElement>('[data-on]');
    if (el && on) el.scrollTo({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 });
  }, [tab]);
  return <header className="layer header">
    <Logo x={16} y={13} s={0.77} onClick={() => ctx.go({ view: 'home' })} />
    <ThemeMotion ctx={ctx} />
    <Hit x={240} y={7} w={44} h={44} label={`Bildirimler: ${ctx.notices.unread} okunmamış`} onClick={() => ctx.modal('notifications')} className="bell-hit">
      <Icon name="Bell" x={22} y={23} size={20} color={v('sea')} />
      {ctx.notices.unread > 0 && <span className="bell-badge" style={{ left: 24, top: 6 }}>{ctx.notices.unread > 99 ? '99+' : ctx.notices.unread}</span>}
    </Hit>
    <Hit x={290} y={9} w={40} h={40} label={`Hesap: ${ctx.me.displayName}`} onClick={() => ctx.modal('account')} className="avatar-hit"><Avatar me={ctx.me} size={36} /></Hit>
    <Hit x={340} y={6} w={45} h={46} label="Cihaz ara" onClick={() => ctx.modal('search')}><Icon name="Search" x={25} y={24} size={21} /></Hit>
    {/* Kaydırılabilir sekme şeridi: sekmeler ekrana sığmazsa yana kayar; seçili sekme görünür alana getirilir. */}
    <nav aria-label="Ana menü" className="mtabs" ref={strip}>
      {MOBILE_TABS.map(([s, key]) => {
        const on = key === tab;
        return <button key={key} type="button" className={'mtab' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined} data-on={on || undefined} onClick={() => ctx.go({ view: key })}>{s}</button>;
      })}
    </nav>
    <Line x={0} y={102.5} u={390} vv={102.5} />
  </header>;
}

export function Title({ a, b, x, y, size = 52 }: { a: string; b: string; x: number; y: number; size?: number }) {
  return <Row x={x} y={y} lead={{ size, f: 's' }} as="h1" gap={11}><Span size={size} f="s" ls={-2.1}>{a}</Span><Span size={size} f="i" ls={-2.2}>{b}</Span></Row>;
}
/** Tarih gezgini: önceki gün, takvim, sonraki gün. Olay listesinde son günden sonrası "Tüm günler"dir. */
export function DateNav({ ctx, compact = false }: { ctx: Ctx; compact?: boolean }) {
  const { latest, first, todayName } = ctx.model, list = ctx.route.view === 'events', all = list && !ctx.date;
  // Profilde ısı haritasından seçilen gün de geçerli tarihtir.
  const cur = ctx.route.view === 'profile' && ctx.day !== 14 ? ctx.model.days[ctx.day] ?? latest : ctx.date ?? latest;
  const set = (iso: string) => ctx.setDate(iso >= latest && !list ? null : iso);
  const next = () => (cur >= latest ? ctx.setDate(null) : set(shiftDay(cur, 1)));
  const canNext = all ? false : list || cur < latest, past = list ? !all : cur < latest;
  const label = all ? 'Tüm günler' : compact ? dayLabel(cur) : longDate(cur, true);
  return <div className={'date-nav' + (compact ? ' compact' : '')} role="group" aria-label="Tarih">
    {past && !compact && <button type="button" className="date-live" onClick={() => ctx.setDate(null)}>{list ? 'Tüm günler' : todayName}</button>}
    <button type="button" className="date-step" aria-label={all ? 'Son güne git' : 'Önceki gün'} title={all ? 'Son gün' : 'Önceki gün'} disabled={!all && cur <= first} onClick={() => (all ? ctx.setDate(latest) : set(shiftDay(cur, -1)))}><Icon name="ChevronLeft" size={17} color="currentColor" /></button>
    <button type="button" className={'date-pick' + (past ? ' past' : '')} aria-label={`Tarih seç: ${all ? 'tüm günler' : longDate(cur, true)}`} title="Takvimi aç" onClick={() => ctx.modal('calendar')}><Icon name="CalendarDays" size={compact ? 15 : 17} color="currentColor" /><time>{label}</time></button>
    <button type="button" className="date-step" aria-label="Sonraki gün" title="Sonraki gün" disabled={!canNext} onClick={next}><Icon name="ChevronRight" size={17} color="currentColor" /></button>
  </div>;
}
/** Sayfa başlığının sağı: grup ve tarih. */
export function Toolbar({ ctx }: { ctx: Ctx }) {
  return <div className="toolbar" style={{ right: -1376, top: 117 }}><Zones ctx={ctx} /><DateNav ctx={ctx} /></div>;
}
export function MobileToolbar({ ctx, zones = true }: { ctx: Ctx; zones?: boolean }) {
  return <div className="toolbar mobile" style={{ right: -374, top: zones ? 107 : 112 }}>
    {zones && <button type="button" className="mzone" aria-label={`Grup seç: ${ctx.zone}`} onClick={() => ctx.modal('zones')}><span>{ctx.zone}</span><Icon name="ChevronDown" size={15} color="currentColor" /></button>}
    <DateNav ctx={ctx} compact />
  </div>;
}
function Zones({ ctx }: { ctx: Ctx }) {
  return <button type="button" className="zones" onClick={() => ctx.modal('zones')} aria-label={`Grup seç: ${ctx.zone}`}>
    <Icon name="Layers" x={23} y={21} size={18} /><Txt x={42} y={26} size={14.5} f="b" fit={100}>{ctx.zone}</Txt><Icon name="ChevronDown" x={157} y={21} size={17} />
  </button>;
}
export function Foot({ ctx, y = 951 }: { ctx: Ctx; y?: number }) {
  // Parçalar yan yana: her biri bir öncekinin genişliğine göre yerleşir.
  const parts = [`Güncellendi ${ctx.model.updated}`, longDate(ctx.model.days[14]), 'Türkiye saati (UTC+3)'];
  const xs = parts.reduce<number[]>((a, t, i) => [...a, i ? a[i - 1]! + textWidth(parts[i - 1]!, 13) + 28 : 89], []);
  return <footer className="layer">
    <Line x={64} y={y + 0.5} u={1376} vv={y + 0.5} />
    <Icon name="Radio" x={73} y={y + 26} size={16} color={v('sea')} />
    {parts.map((t, i) => <span key={i}>{i > 0 && <Dot x={xs[i]! - 14} y={y + 26} r={1.7} color={v('muted')} />}<Txt x={xs[i]!} y={y + 31} size={13} color={v('sub')}>{t}</Txt></span>)}
    <Hit x={1160} y={y + 7} w={218} h={38} label="Puan nasıl hesaplanıyor?" onClick={() => ctx.modal('info')}>
      <Txt x={189} y={24} size={13} color={v('sub')} align="right">Puan nasıl hesaplanıyor?</Txt><Icon name="CircleHelp" x={206} y={19} size={16} color={v('sub')} />
    </Hit>
  </footer>;
}
export function Tabs({ ctx, x, y, items, count }: { ctx: Ctx; x: number; y: number; items: string[]; count?: (tab: string) => number }) {
  return <div className="tabs" role="tablist" aria-label="Durum filtresi" style={{ left: x, top: y }}>
    {items.map((t) => <button key={t} type="button" role="tab" aria-selected={ctx.filter === t} className={'tab' + (ctx.filter === t ? ' on' : '')} onClick={() => ctx.setFilter(t)}>{t}{count && <span className="tab-n">{count(t)}</span>}</button>)}
  </div>;
}
export function Pager({ ctx, x, y, pages }: { ctx: Ctx; x: number; y: number; pages: number }) {
  const cur = Math.min(ctx.page, pages - 1);
  return <>
    <Mono x={x - 100} y={y + 5} size={13.5} align="right">{`${cur + 1} / ${pages}`}</Mono>
    {[0, 1].map((j) => {
      const xx = x - 62 + j * 43, can = j ? cur + 1 < pages : cur > 0;
      return <button key={j} type="button" className="circle-btn" disabled={!can} aria-label={j ? 'Sonraki sayfa' : 'Önceki sayfa'} onClick={() => ctx.setPage(cur + (j ? 1 : -1))} style={{ left: xx - 18, top: y - 18, width: 36, height: 36 }}>
        <Icon name={j ? 'ChevronRight' : 'ChevronLeft'} size={17} color={can ? v('ink') : v('disabled')} />
      </button>;
    })}
  </>;
}
export function Breadcrumb({ label, onClick, x = 65, y = 120 }: { label: string; onClick: () => void; x?: number; y?: number }) {
  const w = textWidth(label, 14, 'b') + 38;
  return <Hit x={x - 4} y={y - 24} w={w} h={38} label={`${label} sayfasına dön`} onClick={onClick} className="crumb">
    <Icon name="ArrowLeft" x={12} y={20} size={17} color={v('sub')} /><Txt x={27} y={24} size={14} f="b" color={v('sub')}>{label}</Txt>
  </Hit>;
}
/** Kapanmış satırın kararı: üzerine gelince ya da klavyeyle odaklanınca görünür. */
export function DecisionTip({ e, x, y, up = false }: { e: AnomalySummary; x: number; y: number; up?: boolean }) {
  return <div className={'decision-tip' + (up ? ' up' : '')} role="tooltip" style={{ left: x, top: y }}>
    <b>{e.status}</b><span>{e.decision ? `${e.decision.by} · ${decidedText(e)}` : 'Karar kaydı yok'}</span>{e.decision?.note && <p>{e.decision.note}</p>}
  </div>;
}
export const page = <T,>(list: T[], count: number, p: number) => {
  const pages = Math.max(1, Math.ceil(list.length / count)), cur = Math.min(Math.max(0, p), pages - 1);
  return { pages, cur, rows: list.slice(cur * count, (cur + 1) * count) };
};
