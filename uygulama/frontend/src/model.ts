// /api/dashboard ve /api/intervals yanıtlarını ekranların kullandığı cihaz modeline dönüştürür.
// Değerler veritabanından gelir; burada yalnızca gruplama ve biçimlendirme yapılır.
import type { AnomalySummary, DashboardResponse, IntervalsResponse, Interval } from '../../shared/contracts.ts';
import { MB } from './engine/core.ts';

export type Dev = {
  id: number; i: number; name: string; ip: string; zone: string; kind: string; learning: boolean;
  rows: Array<Array<number | null>>; send: Array<number | null>; levels: Array<number | null>; counts: number[];
  knownTargets: number; knownServices: string[];
  /** Durumu belirleyen olaylar: canlı görünümde hepsi, geçmiş bir günde yalnız o günün olayları. */
  events: AnomalySummary[];
  /** Gösterilen günün olayları (grafik işaretleri). */
  dayEvents: AnomalySummary[];
  /** Son 15 günden veri gelen gün sayısı (taban çizgisinden bağımsız). */
  dataDays: number;
};
/** nowK: bugünün kaçıncı 15 dakikasındayız (kesirli, Türkiye saati); gösterilen gün bugün değilse null. updated: verinin alındığı saat. */
export type Model = { devices: Dev[]; events: AnomalySummary[]; days: string[]; raw: Record<number, Interval>; zones: string[]; nowK: number | null; updated: string;
  /** Verisi olan ilk ve son gün; live: son gün gösteriliyor; todayName: son günün düğmedeki adı. */
  first: string; latest: string; live: boolean; todayName: 'Bugün' | 'Son gün' };

const TRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Türkiye saatine göre tarih (YYYY-AA-GG) ve günün dakikası. */
export function localNow(at: Date = new Date()): { day: string; minute: number } {
  const p = Object.fromEntries(TRT.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

export function buildModel(dash: DashboardResponse, series: IntervalsResponse): Model {
  const byId = new Map(series.devices.map((s) => [s.deviceId, s]));
  const shown = series.days[14] ?? series.latest, live = shown === series.latest;
  const events = [...dash.anomalies].sort((a, b) => b.score - a.score || a.device.localeCompare(b.device));
  const devices = dash.devices.map((d, i): Dev => {
    const s = byId.get(d.id);
    const mine = events.filter((e) => e.deviceId === d.id), dayEvents = mine.filter((e) => dayOf(e) === shown);
    const rows = s?.rows ?? Array.from({ length: 15 }, () => Array<number | null>(96).fill(null));
    return {
      id: d.id, i, name: d.name, ip: d.ip, zone: d.zone, kind: d.kind, learning: live ? d.learning : (s?.counts ?? [0]).some((n) => n < 10),
      rows, send: rows[14] ?? Array<number | null>(96).fill(null), levels: s?.median ?? Array<number | null>(96).fill(null),
      counts: s?.counts ?? Array<number>(96).fill(0), knownTargets: s?.knownTargets ?? 0, knownServices: s?.knownServices ?? [],
      events: live ? mine : dayEvents, dayEvents, dataDays: rows.filter((row) => row.some((x) => x !== null)).length
    };
  });
  const zones = ['Tüm gruplar', ...new Set(devices.map((d) => d.zone))];
  const at = new Date(dash.generatedAt), now = localNow(Number.isNaN(at.getTime()) ? new Date() : at);
  const nowK = now.day === series.days[14] ? now.minute / 15 : null;
  const updated = String(Math.floor(now.minute / 60)).padStart(2, '0') + ':' + String(now.minute % 60).padStart(2, '0');
  return { devices, events, days: series.days, raw: series.raw, zones, nowK, updated, first: series.first, latest: series.latest, live, todayName: now.day === series.latest ? 'Bugün' : 'Son gün' };
}

/** Olayın yerel günü (YYYY-AA-GG, UTC+3). */
export const dayOf = (e: { start: string }): string => new Date(Date.parse(e.start) + 3 * 3_600_000).toISOString().slice(0, 10);
/** Tarihi n gün kaydırır. */
export const shiftDay = (iso: string, n: number): string => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
/** Karar anı: "22 Aralık 2026 14:05". */
export function decidedText(e: AnomalySummary): string {
  if (!e.decision) return '';
  const t = localNow(new Date(e.decision.at));
  return `${longDate(t.day)} ${String(Math.floor(t.minute / 60)).padStart(2, '0')}:${String(t.minute % 60).padStart(2, '0')}`;
}
export const fold = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Olay araması: kod, cihaz, IP, grup, değişim, karar, hedef ve port. */
export function eventMatches(e: AnomalySummary, q: string): boolean {
  const t = fold(q.trim());
  return !t || fold([e.code, e.device, e.ip, e.zone, short(e), e.status, e.decision?.by, e.decision?.note, ...e.flows.flatMap((f) => [f.host, f.dst, `${f.proto}/${f.port}`])].filter(Boolean).join(' ')).includes(t);
}

/** Gösterilen güne göre ana ekranın olayları: canlıda bütün bekleyenler, geçmişte o günün hepsi (bekleyenler önce). */
export function homeEvents(m: Model, relevant: AnomalySummary[]): { list: AnomalySummary[]; top: AnomalySummary | undefined; older: number } {
  const shown = m.days[14], ofDay = relevant.filter((e) => dayOf(e) === shown), active = relevant.filter(isActive);
  if (m.live) { const top = active.find((e) => dayOf(e) === shown); return { list: active, top, older: active.filter((e) => dayOf(e) !== shown).length }; }
  const list = [...ofDay.filter(isActive), ...ofDay.filter((e) => !isActive(e))];
  return { list, top: list[0], older: 0 };
}
/** Olayın kendi gününün gönderim satırı; gün görünen pencerede değilse undefined. */
export const rowOf = (m: Model, d: Dev, e: AnomalySummary): Array<number | null> | undefined => { const i = m.days.indexOf(dayOf(e)); return i < 0 ? undefined : d.rows[i]; };
/** Liste için kısa an: "22 Ara 14:30". */
export const whenText = (e: AnomalySummary): string => `${dayLabel(dayOf(e))} ${clock(e.k)}`;

export const ACTIVE = ['Açık', 'İncelemede'];
export const isActive = (e: AnomalySummary): boolean => ACTIVE.includes(e.status);
export const isClosed = (e: AnomalySummary): boolean => !isActive(e);
export type Group = 'Öğreniyor' | 'İncelenecek' | 'İncelendi' | 'Olağan';
export function group(d: Dev): Group {
  if (d.events.some(isActive)) return 'İncelenecek';
  if (d.learning) return 'Öğreniyor';
  if (d.events.length) return 'İncelendi';
  return 'Olağan';
}
export const deviceTabs = ['Tümü', 'İncelenecek', 'Olağan', 'Öğreniyor', 'İncelendi'];
export const eventTabs = ['Tümü', 'Açık', 'İncelemede', 'Planlı işlem', 'Şüpheli', 'Yanlış alarm'];

/** Sekmenin olay sayısı. */
export const inTab = (e: AnomalySummary, tab: string): boolean => tab === 'Tümü' || tab === e.status;

export function short(e: AnomalySummary): string {
  if (e.rule) return e.rule.name;
  const f = new Set(e.facts.map(([name]) => name));
  if (f.has('volume')) return 'Gönderim hacmi arttı';
  if (f.has('time')) return 'Alışılmadık saatte bağlantı';
  if (f.has('destination')) return 'İlk kez görülen hedef';
  if (f.has('program')) return 'Yeni program';
  return 'Yeni servis kullanıldı';
}
export const deviceIcon = (d: { kind: string }): string =>
  ({ 'İş istasyonu': 'Monitor', 'Dizüstü': 'Laptop', 'Yazıcı': 'Printer', 'Sunucu': 'Server', 'El terminali': 'Smartphone' } as Record<string, string>)[d.kind] ?? 'Monitor';

export function reasons(e: AnomalySummary): Array<[string, string, string, number]> {
  const f = e.flows[0], vol = (n: number) => volumeText(n);
  const dict: Record<string, [string, string, string]> = {
    volume: ['Gönderim hacmi', `${vol(e.ref)} yerine ${vol(e.observed)} gönderildi.`, 'TrendingUp'],
    destination: ['Yeni hedef', `Önceki 14 günde ${f?.host ?? 'bu IP'} ile bağlantı yok.`, 'Target'],
    service: ['Yeni servis', `${(f?.proto ?? 'tcp').toUpperCase()}/${f?.port ?? ''} bu cihazda ilk kez görüldü.`, 'Cable'],
    time: ['Alışılmadık saat', 'Bu aralıkta önceki 14 gün sessizdi.', 'Clock3'],
    program: ['Yeni program', 'Bu bilgisayarda ilk kez ağa çıkan program.', 'Layers']
  };
  if (e.rule) {
    // Kural açıklaması cümle cümle satırlara bölünür; puan ilk satırda gösterilir (0 = puan yok).
    const [first = '', ...rest] = e.rule.detail.split(/(?<=\.)\s+(?=[A-ZÇĞİÖŞÜ0-9])/);
    return [['Alarm kuralı', first, e.facts[0]?.[0] === 'time' ? 'Clock3' : 'Bell', e.score], ...(rest.length ? [['En yoğun aralık', rest.join(' '), 'TrendingUp', 0] as [string, string, string, number]] : [])];
  }
  return e.facts.map(([key, n]) => [...(dict[key] ?? [key, '', 'Info']), n]);
}
const trn = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
export const volumeText = (n: number | null | undefined): string => (n === null || n === undefined ? 'Veri yok' : trn(n / MB) + ' MB');
export const clock = (k: number): string => String(Math.floor(k / 4) % 24).padStart(2, '0') + ':' + String((k % 4) * 15).padStart(2, '0');
export const dt = (k: number): string => clock(k) + '–' + clock(k + 1);

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
export function longDate(iso: string | undefined, weekday = false): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const text = `${d} ${MONTHS[m - 1]} ${y}`;
  return weekday ? `${text}, ${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}` : text;
}
export const monthLabel = (month: string): string => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export function dayLabel(iso: string): string { const [, m, d] = iso.split('-').map(Number) as [number, number, number]; return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]!.slice(0, 3)}`; }
export function rangeLabel(days: string[]): string {
  const a = days[0], b = days[days.length - 1]; if (!a || !b) return '';
  const [, am, ad] = a.split('-').map(Number) as [number, number, number];
  const [by, bm, bd] = b.split('-').map(Number) as [number, number, number];
  return am === bm ? `${ad}–${bd} ${MONTHS[bm - 1]} ${by}` : `${ad} ${MONTHS[am - 1]} – ${bd} ${MONTHS[bm - 1]} ${by}`;
}
export function focusSlot(d: Dev, slot: number | null): number {
  if (slot !== null) return slot;
  if (d.dayEvents[0]) return d.dayEvents[0].k;
  let best = 0; d.send.forEach((v, k) => { if ((v ?? -1) > (d.send[best] ?? -1)) best = k; });
  return best;
}

/** Cihazın seçili gündeki en yoğun 15 dakikası; saat verilirse yalnızca o saatin içinden. */
export function peakSlot(row: Array<number | null> | undefined, hour?: number): number {
  const from = hour === undefined ? 0 : hour * 4, to = hour === undefined ? 96 : hour * 4 + 4;
  let best = from;
  for (let k = from; k < to; k++) if ((row?.[k] ?? -1) > (row?.[best] ?? -1)) best = k;
  return best;
}

/** Ana sayfa özeti: açık olay, seçilen cihaz ya da seçilen aralıktaki tüm ağ. */
export type Hero =
  | { kind: 'event' }
  | { kind: 'device'; dev: Dev; k: number; v: number | null; ref: number | null; event: AnomalySummary | undefined }
  | { kind: 'slot'; k: number; total: number; active: number; top: Dev | null; topV: number };
export function hero(devices: Dev[], focus: { id: number | null; k: number } | null, byId: (id: number) => Dev): Hero {
  if (!focus) return { kind: 'event' };
  const { k } = focus;
  if (focus.id !== null) {
    const dev = byId(focus.id);
    return { kind: 'device', dev, k, v: dev.send[k] ?? null, ref: dev.levels[k] ?? null, event: dev.dayEvents.find((e) => e.k === k) };
  }
  let total = 0, active = 0, top: Dev | null = null, topV = 0;
  for (const d of devices) {
    const v = d.send[k] ?? 0;
    total += v; if (v > 0) active++;
    if (v > topV) { topV = v; top = d; }
  }
  return { kind: 'slot', k, total, active, top, topV };
}
/** Akışın hedefi: alan adı biliniyorsa o, değilse IP. */
export const target = (f: { dst: string; host?: string } | undefined): string => f?.host ?? f?.dst ?? '';

/** Dakikayı okunur süreye çevirir: 42 dk, 3,5 sa, 2,1 gün. */
export const waitText = (min: number | null) => min === null ? '—' : min < 60 ? `${min} dk` : min < 1440 ? `${(min / 60).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sa` : `${(min / 1440).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} gün`;
