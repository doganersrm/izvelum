import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { AnomalySummary, DashboardResponse, IntervalsResponse, Me, NoticesResponse } from '../../shared/contracts.ts';
import { dashboard, intervals, decide, authState, onAuthLost, logout as apiLogout, notices as apiNotices, confirmNetwork } from './api.ts';
import { AuthGate, Shell, type Gate } from './auth.tsx';
import { AgentsPanel } from './agents.tsx';
import { buildModel, dayOf, focusSlot, type Dev } from './model.ts';
import { UiContext, type Ui } from './Stage.tsx';
import { setMotion } from './engine/motion.ts';
import { paletteVars, type ThemeName } from './engine/palette.ts';
import { Header, MobileHeader, type Ctx, type Carry, type Focus, type ModalKind, type Route, type View } from './screens/common.tsx';
import { Home, Inventory, Tray, Device, Incident } from './screens/desktop.tsx';
import { Reports } from './reports.tsx';
import { MobileHome, MobileList, MobileDevice, MobileIncident } from './screens/mobile.tsx';
import { Modal } from './modals.tsx';
import type { TrafficTarget } from './traffic.tsx';

const THEME_KEY = 'izvelum.theme';
const ROUTES: Record<string, View> = { '': 'home', cihazlar: 'devices', olaylar: 'events', cihaz: 'profile', olay: 'event', raporlar: 'reports' };
function parseHash(): Route {
  const [, name = '', id] = location.hash.replace(/^#/, '').split('/');
  const view = ROUTES[name] ?? 'home', n = Number(id);
  return Number.isInteger(n) && n > 0 ? { view, id: n } : { view };
}
const toHash = (r: Route) => '#/' + (Object.entries(ROUTES).find(([, v]) => v === r.view)?.[0] ?? '') + (r.id ? '/' + r.id : '');
const reducedQuery = () => matchMedia('(prefers-reduced-motion: reduce)');
/** Olay listesi açık olaylarla açılır; cihaz listesi hepsini gösterir. */
const defaultFilter = (view: View) => (view === 'events' ? 'Açık' : 'Tümü');
type ListState = { filter: string; page: number; query: string };
const isMobile = () => document.documentElement.clientWidth <= 1000;

export function App() {
  const [dash, setDash] = useState<DashboardResponse>();
  const [series, setSeries] = useState<IntervalsResponse>();
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<ThemeName>(() => (localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'));
  const [reduced, setReduced] = useState(() => reducedQuery().matches);
  const [motion, setMotionState] = useState(() => !reducedQuery().matches);
  const [route, setRoute] = useState<Route>(parseHash);
  const [zone, setZone] = useState('Tüm gruplar');
  const [filter, setFilter] = useState(() => defaultFilter(parseHash().view));
  const [query, setQueryState] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  // Gösterilen gün; null: canlı (son gün). Olay listesinde null bütün günler demektir.
  const [date, setDateState] = useState<string | null>(null);
  const [pageNo, setPage] = useState(0);
  const [slot, setSlot] = useState<number | null>(null);
  const [day, setDay] = useState(14);
  const [focus, setFocus] = useState<Focus | null>(null);
  const carry = useRef<Carry | null>(null);
  const [modal, setModal] = useState<ModalKind | null>(null);
  const [traffic, setTraffic] = useState<TrafficTarget | null>(null);
  const [reportH, setReportH] = useState(0);
  const [busy, setBusy] = useState(false);
  const [mobile, setMobile] = useState(isMobile);
  const [zoom, setZoom] = useState(1);
  const [me, setMe] = useState<Me | null>(null);
  const [gate, setGate] = useState<Gate | null | 'boot'>('boot');
  const [notes, setNotes] = useState<NoticesResponse>({ unread: 0, items: [] });
  const [flash, setFlash] = useState('');
  useEffect(() => { if (!flash) return; const t = window.setTimeout(() => setFlash(''), 6000); return () => window.clearTimeout(t); }, [flash]);

  // Oturum: ilk kurulum, giriş, 2FA ve zorunlu şifre değişimi bu kapıdan geçer.
  const enter = useCallback((m: Me | null, next?: Gate) => {
    if (!m) { setMe(null); setGate(next ?? 'login'); return; }
    setMe(m); setGate(m.mustChangePassword ? 'password' : next ?? null);
  }, []);
  useEffect(() => {
    onAuthLost(() => { setMe(null); setDash(undefined); setSeries(undefined); setModal(null); setGate('login'); });
    // Ağ ayarı değişince yeni adreste #/ag-onay/<belirteç> ile açılır: önce onayla, sonra normal akışa geç.
    const confirm = /^#\/ag-onay\/([\w-]{16,64})$/.exec(location.hash)?.[1];
    const first = confirm
      ? confirmNetwork(confirm).then(() => setFlash('Yeni ağ adresi onaylandı ve kaydedildi.'), (e: Error) => setFlash(e.message)).finally(() => history.replaceState(null, '', '#/'))
      : Promise.resolve();
    void first.then(() => authState()).then((s) => {
      if (s.setupRequired) setGate('setup');
      else if (s.account) enter(s.account);
      else setGate(s.mfaRequired ? 'mfa' : 'login');
    }).catch((cause: Error) => setError(cause.message));
  }, [enter]);
  const ready = gate === null && !!me;
  // Gün hızlı değiştirilirse yalnız en son istenen günün yanıtı kullanılır.
  const wanted = useRef(date); wanted.current = date;
  const pull = useCallback(async () => {
    const day = wanted.current, [d, s] = await Promise.all([dashboard(), intervals(day)]);
    if (wanted.current === day) { setDash(d); setSeries(s); }
  }, []);
  useEffect(() => {
    if (!ready) return;
    setError('');
    pull().catch((cause: Error) => { setError(cause.message); setFlash(cause.message); });
  }, [ready, date, pull]);
  const refresh = useCallback(async () => { setDash(await dashboard()); }, []);
  // Canlı izleme: ajanlar dakikada bir veri gönderir; sekme görünürken grafikler de dakikada bir yenilenir.
  useEffect(() => {
    if (!ready) return;
    const tick = () => { if (!document.hidden) void pull().catch(() => undefined); };
    const t = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [ready, pull]);
  const refreshNotices = useCallback(async () => { try { setNotes(await apiNotices()); } catch { /* oturum kapandıysa kapı devralır */ } }, []);
  useEffect(() => {
    if (!ready) return;
    void refreshNotices();
    const t = window.setInterval(() => { if (!document.hidden) void refreshNotices(); }, 60000);
    return () => window.clearInterval(t);
  }, [ready, refreshNotices]);
  const logout = useCallback(() => {
    void apiLogout().catch(() => undefined).finally(() => { setMe(null); setDash(undefined); setSeries(undefined); setModal(null); setNotes({ unread: 0, items: [] }); setGate('login'); });
  }, []);

  // Tema: palet CSS değişkenleri ve tarayıcı rengi.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    for (const [k, val] of Object.entries(paletteVars(theme))) root.style.setProperty(k, val);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#091f20' : '#f6f6f0');
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);
  useEffect(() => { setMotion(motion); }, [motion]);
  useEffect(() => {
    const q = reducedQuery(), on = (e: MediaQueryListEvent) => { setReduced(e.matches); setMotionState(!e.matches); };
    q.addEventListener('change', on); return () => q.removeEventListener('change', on);
  }, []);
  // Referans gibi sabit tasarım tuvalini pencere genişliğine ölçekle: masaüstü 1440 (en çok 1670), mobil 390 (en çok 515).
  useLayoutEffect(() => {
    const fit = () => {
      const w = document.documentElement.clientWidth, m = w <= 1000;
      setMobile(m); setZoom(m ? Math.min(w, 515) / 390 : Math.min(w, 1670) / 1440);
    };
    fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit);
  }, []);
  // Listeden ayrıntıya girip dönünce sekme, arama ve sayfa korunur; menüden girince liste varsayılanla açılır.
  const at = useRef({ view: route.view, filter, page: pageNo, query }); at.current = { view: route.view, filter, page: pageNo, query };
  const lists = useRef<Partial<Record<View, ListState>>>({});
  useEffect(() => {
    const on = () => {
      const c = carry.current; carry.current = null;
      const next = parseHash(), { view: from, ...state } = at.current;
      if (from === 'devices' || from === 'events') lists.current = { ...lists.current, [from]: state };
      else if (from !== 'event' && from !== 'profile') lists.current = {};
      const back = from === 'event' || from === 'profile' ? lists.current[next.view] : undefined;
      setRoute(next); setFilter(c?.filter ?? back?.filter ?? defaultFilter(next.view)); setQueryState(c?.filter ? '' : back?.query ?? ''); setSelected([]);
      if (c?.date !== undefined) setDateState(c.date);
      setPage(c?.filter ? 0 : back?.page ?? 0); setSlot(c?.slot ?? null); setDay(c?.day ?? 14); setFocus(c?.focus ?? null); setModal(null); window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !modal) { e.preventDefault(); setModal('search'); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [modal]);

  const model = useMemo(() => (dash && series ? buildModel(dash, series) : null), [dash, series]);
  // Son gün canlı görünümdür; gece yarısından sonra eski günde takılı kalmasın.
  useEffect(() => { if (route.view !== 'events' && date && date === series?.latest) setDateState(null); }, [route.view, date, series]);
  const loadingDay = !!series && (date ?? series.latest) !== series.days[14];

  const toggleTheme = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !reduced) doc.startViewTransition(() => flushSync(() => setTheme(next)));
    else setTheme(next);
  }, [theme, reduced]);

  const ctx = useMemo<Ctx | null>(() => {
    if (!model || !me || !model.devices.length) return null;
    const first = model.devices[0]!;
    const device = (id?: number): Dev => model.devices.find((d) => d.id === id) ?? first;
    const event = (id?: number): AnomalySummary | undefined => model.events.find((e) => e.id === id) ?? model.events[0];
    const zoneDevices = () => model.devices.filter((d) => zone === 'Tüm gruplar' || d.zone === zone);
    const relevant = () => model.events.filter((e) => zone === 'Tüm gruplar' || device(e.deviceId).zone === zone);
    const listed = () => (date ? relevant().filter((e) => dayOf(e) === date) : relevant());
    const go: Ctx['go'] = (r, c) => {
      if (toHash(r) === location.hash) {
        if (c) {
          if (c.date !== undefined) setDateState(c.date);
          if (c.filter !== undefined) setFilter(c.filter); if (c.slot !== undefined) setSlot(c.slot); if (c.day !== undefined) setDay(c.day); if (c.focus !== undefined) setFocus(c.focus);
        }
        window.scrollTo(0, 0); return;
      }
      carry.current = c ?? null; location.hash = toHash(r);
    };
    return {
      model, route, zone, filter, page: pageNo, slot, day, focus, busy, device, event, zoneDevices, relevant, listed, date, query, selected, go,
      setDate: (iso) => { setDateState(iso); setPage(0); setSlot(null); setDay(14); setFocus(null); setSelected([]); },
      setQuery: (q) => { setQueryState(q); setPage(0); }, setSelected,
      openProfile: (id, iso, k) => {
        // Gün görünen 15 gündeyse tarih değişmez, yalnız o günün satırı seçilir.
        const i = model.days.indexOf(iso);
        go({ view: 'profile', id }, i >= 0 ? { slot: k, day: i } : { slot: k, day: 14, date: iso });
      },
      nextOpen: (e) => {
        const open = listed().filter((x) => x.status === 'Açık' && x.id !== e.id);
        return open.find((x) => x.score <= e.score) ?? open[0];
      },
      modal: (k) => setModal(k), setFilter: (f) => { setFilter(f); setPage(0); setSelected([]); }, setPage, setSlot, setDay, setFocus,
      review: (e, status) => {
        setBusy(true);
        decide(e.id, status, '', e.decisionVersion).then(refresh).catch(async (err: Error) => { setError(''); console.warn(err.message); await refresh(); }).finally(() => setBusy(false));
      },
      toggleTheme, toggleMotion: () => setMotionState((m) => !m),
      openTraffic: (id, d, k, filter) => { setTraffic({ id, name: device(id).name, day: d, k, ...(filter ? { filter } : {}) }); setModal('traffic'); },
      me, setMe: (m) => setMe(m), logout, notices: notes, refreshNotices
    };
  }, [model, date, query, selected, route, zone, filter, pageNo, slot, day, focus, busy, toggleTheme, refresh, me, logout, notes, refreshNotices]);

  useEffect(() => {
    if (!ctx) return;
    const d = ctx.device(route.id), e = ctx.event(route.id);
    document.title = 'İzvelum · ' + ({ home: 'Ağın ritmi', devices: 'Cihazlar', events: 'Olaylar', profile: d.name, event: e?.code ?? 'Olay', reports: 'Raporlar' } as Record<View, string>)[route.view];
  }, [ctx, route]);

  const ui = useMemo<Ui>(() => ({ theme, mobile, motion, reduced }), [theme, mobile, motion, reduced]);
  const W = mobile ? 390 : 1440, H = route.view === 'reports' ? Math.max(mobile ? 936 : 1004, reportH)
    : mobile ? (route.view === 'home' ? 1000 : route.view === 'profile' ? 966 : 936) : 1004;

  const T = (node: ReactNode) => <>{node}{flash && <div className="toast" role="status">{flash}</div>}</>;
  if (gate === 'boot' && !error) return T(<main className="state" aria-live="polite"><div className="loader" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>İzvelum hazırlanıyor…</p></main>);
  if (gate && gate !== 'boot') return T(<AuthGate key={gate} gate={gate} me={me} done={enter} onTheme={toggleTheme} dark={theme === 'dark'} />);
  // Yönetici hiç cihaz yokken kilitlenmesin: ilk bilgisayarı eklemek için ajan kurulum ekranını doğrudan göster.
  if (model && me && !model.devices.length && me.role === 'admin') return T(<Shell onTheme={toggleTheme} dark={theme === 'dark'} wide title={<>İlk <i>bilgisayarı</i> ekle</>}
    lead="Henüz veri gönderen bilgisayar yok. Windows Key ile kurulum kodunu al ve bir bilgisayarda çalıştır.">
    <AgentsPanel />
    <div className="row-actions"><button type="button" className="commit" onClick={() => location.reload()}>Yenile</button><button type="button" className="commit ghost" onClick={logout}>Çıkış yap</button></div>
  </Shell>);
  if (model && me && !model.devices.length) return T(<main className="state" role="status"><h1>Sana atanmış cihaz yok</h1><p>Yöneticin sana bir cihaz veya cihaz grubu atadığında burada görünecek.</p><button type="button" className="commit" onClick={logout}>Çıkış yap</button></main>);
  if (error && !model) return T(<main className="state" role="alert"><h1>Veri yüklenemedi</h1><p>{error}</p><button type="button" className="commit" onClick={() => location.reload()}>Yeniden dene</button></main>);
  if (!ctx) return T(<main className="state" aria-live="polite"><div className="loader" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>İzvelum hazırlanıyor…</p></main>);

  const screen = mobile
    ? { home: MobileHome, devices: MobileList, events: MobileList, profile: MobileDevice, event: MobileIncident, reports: null }[route.view]
    : { home: Home, devices: Inventory, events: Tray, profile: Device, event: Incident, reports: null }[route.view];
  const Screen = screen;
  const k = route.view === 'profile' ? focusSlot(ctx.device(route.id), slot) : null;
  return T(<UiContext.Provider value={ui}>
    <div className="frame" style={{ width: W * zoom, height: H * zoom }}>
      <div className={'artboard' + (mobile ? ' mobile' : '')} style={{ width: W, height: H, zoom }}>
        {mobile ? <MobileHeader ctx={ctx} /> : <Header ctx={ctx} />}
        <main className={'page' + (loadingDay ? ' loading' : '')} aria-busy={loadingDay} key={route.view + ':' + (route.id ?? '') + ':' + mobile} aria-live="polite" data-slot={k ?? undefined}>
          {Screen ? <Screen ctx={ctx} /> : <Reports ctx={ctx} mobile={mobile} onHeight={setReportH} />}
        </main>
      </div>
    </div>
    <Modal kind={modal} close={() => setModal(null)} ctx={ctx} setZone={(z) => { setZone(z); setPage(0); setFilter(defaultFilter(route.view)); setSelected([]); setFocus(null); }} resetView={() => { setZone('Tüm gruplar'); setFilter(defaultFilter(route.view)); setQueryState(''); setSelected([]); setDateState(null); setPage(0); setSlot(null); setDay(14); setFocus(null); }} refresh={refresh} mobile={mobile} traffic={traffic} />
  </UiContext.Provider>);
}
