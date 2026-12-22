// Raporun PDF dosyası: tarayıcının yazdırma penceresine ve ayarlarına bağlı değildir, doğrudan .pdf olarak indirilir.
// Ekranın kopyası değildir: A4 dikey sayfaya göre düzenlenmiş, basılı okumaya uygun bir rapor belgesidir.
// Her sayfada marka üst bilgisi (logo, rapor adı, dönem) ve alt bilgisi (kurum içi notu, hazırlanma zamanı, sayfa numarası) bulunur.
// Yazı tipleri (DM Sans, Fraunces) ve logo dosyaya gömülür; Türkçe karakterler her görüntüleyicide doğru çıkar.
import type { jsPDF as JsPdf } from 'jspdf';
import type { CellHookData, UserOptions } from 'jspdf-autotable';
import type { ReportResponse } from '../../shared/contracts.ts';
import { longDate, dayLabel, waitText } from './model.ts';
import { bytes } from './traffic.tsx';

// Adresler Vite'ın tanıyacağı biçimde doğrudan yazılır (yardımcı fonksiyonla yazılırsa paketlenmez).
const LOGO = new URL('../../../marka/izvelum-acik-zemin.png', import.meta.url).href;
const FONTS: Array<[string, string, string]> = [
  [new URL('../../../marka/fontlar/dm-sans/DMSans_400Regular.ttf', import.meta.url).href, 'DMSans', 'normal'],
  [new URL('../../../marka/fontlar/dm-sans/DMSans_700Bold.ttf', import.meta.url).href, 'DMSans', 'bold'],
  [new URL('../../../marka/fontlar/fraunces/Fraunces_400Regular.ttf', import.meta.url).href, 'Fraunces', 'normal'],
  [new URL('../../../marka/fontlar/fraunces/Fraunces_400Regular_Italic.ttf', import.meta.url).href, 'Fraunces', 'italic']
];

type RGB = [number, number, number];
const INK: RGB = [19, 48, 43], SUB: RGB = [93, 112, 106], LINE: RGB = [159, 178, 171], SOFT: RGB = [243, 247, 245];
const SEA: RGB = [47, 125, 105], ORANGE: RGB = [255, 96, 56], MINT: RGB = [167, 234, 208], WHITE: RGB = [255, 255, 255];
const PRIO: Record<string, RGB> = { 'Yüksek': [200, 68, 31], 'Orta': [201, 138, 20], 'Düşük': [47, 125, 105] };
const W = 210, H = 297, M = 14, CW = W - 2 * M, TOP = 27, BOTTOM = 22;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const stamp = (iso: string) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
const WEEKDAY = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

function base64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
async function image(url: string): Promise<{ data: string; ratio: number } | null> {
  try {
    const res = await fetch(url); if (!res.ok) return null;
    const blob = await res.blob();
    const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(blob); });
    const img = new Image(); img.src = data; await img.decode();
    return { data, ratio: img.naturalWidth / img.naturalHeight };
  } catch { return null; }
}

/** Raporu oluşturup indirir. */
export async function downloadReport(data: ReportResponse, by: string): Promise<void> {
  const [{ jsPDF, GState }, { autoTable }, logo, fonts] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), image(LOGO),
    Promise.all(FONTS.map(async ([url]) => { try { const r = await fetch(url); return r.ok ? base64(await r.arrayBuffer()) : null; } catch { return null; } }))
  ]);
  const doc: JsPdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const ok = fonts.every(Boolean);
  if (ok) FONTS.forEach(([, family, style], i) => { const file = `${family}-${style}.ttf`; doc.addFileToVFS(file, fonts[i]!); doc.addFont(file, family, style); });
  const SANS = ok ? 'DMSans' : 'helvetica', SERIF = ok ? 'Fraunces' : 'times';

  const t = data.totals, first = data.daily[0]?.day, last = data.daily[data.daily.length - 1]?.day ?? '';
  const period = `${longDate(first)} – ${longDate(last)}`;
  const generated = new Date().toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
  const fill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]), draw = (c: RGB) => doc.setDrawColor(c[0], c[1], c[2]), ink = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (size: number, style: 'normal' | 'bold' | 'italic' = 'normal', family = SANS) => { doc.setFont(family, style); doc.setFontSize(size); };
  const write = (s: string, x: number, y: number, size: number, color: RGB, opts: { style?: 'normal' | 'bold' | 'italic'; family?: string; align?: 'left' | 'right' | 'center'; space?: number } = {}) => {
    font(size, opts.style ?? 'normal', opts.family ?? SANS); ink(color);
    doc.text(s, x, y, { align: opts.align ?? 'left', ...(opts.space ? { charSpace: opts.space } : {}) });
  };
  let y = TOP;
  const room = (need: number) => { if (y + need > H - BOTTOM) { doc.addPage(); y = TOP; } };
  const title = (s: string, need = 30) => {
    room(need);
    fill(ORANGE); doc.roundedRect(M, y - 3.6, 1.3, 4.6, 0.6, 0.6, 'F');
    write(s, M + 3.4, y, 11.5, INK, { style: 'bold' }); y += 4.5;
  };
  const table = (opts: UserOptions) => {
    autoTable(doc, {
      startY: y, margin: { top: TOP, bottom: BOTTOM, left: M, right: M }, theme: 'grid',
      styles: { font: SANS, fontSize: 8.2, textColor: INK, lineColor: LINE, lineWidth: 0.22, cellPadding: { top: 1.9, bottom: 1.9, left: 2.3, right: 2.3 }, valign: 'middle' },
      headStyles: { fillColor: INK, textColor: WHITE, fontStyle: 'bold', fontSize: 7.2, lineColor: INK },
      footStyles: { fillColor: [227, 236, 232], textColor: INK, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: SOFT },
      ...opts
    });
    y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 8;
  };
  /** Hacim sütununa hücre altında oransal ince çubuk. */
  const barHook = (col: number, ratios: number[]) => (h: CellHookData) => {
    if (h.section !== 'body' || h.column.index !== col) return;
    const r = ratios[h.row.index] ?? 0, x = h.cell.x + 2.3, w = h.cell.width - 4.6, yy = h.cell.y + h.cell.height - 1.5;
    fill([225, 233, 230]); doc.rect(x, yy, w, 0.7, 'F');
    fill(SEA); doc.rect(x, yy, Math.max(0.6, w * r), 0.7, 'F');
  };

  // Kapak bandı
  fill(INK); doc.roundedRect(M, y, CW, 42, 3, 3, 'F');
  // Marka dalgaları: zeminle karıştırılmış turuncu, yazılardan uzakta sağ üstte.
  draw([92, 66, 46]); doc.setLineWidth(1.8); doc.setLineCap('round');
  for (let i = 0; i < 4; i++) doc.lines([[10, -6, 20, 7, 30, 0], [10, -7, 20, 6, 30, 0]], W - M - 70, y + 7 + i * 5.2, [1, 1], 'S', false);
  doc.setLineCap('butt');
  write('DÖNEM RAPORU', M + 8, y + 9, 7.5, [255, 154, 108], { style: 'bold', space: 0.9 });
  write('Ağ', M + 8, y + 21, 26, WHITE, { family: SERIF });
  font(26, 'normal', SERIF); const agW = doc.getTextWidth('Ağ ');
  write('raporu', M + 8 + agW, y + 21, 26, MINT, { family: SERIF, style: 'italic' });
  const meta: Array<[string, string]> = [['Dönem', period], ['Kapsam', `${t.devices} cihaz · ${data.days} gün`], ['Hazırlayan', by], ['Saat dilimi', 'Türkiye (UTC+3)']];
  let mx = M + 8;
  for (const [k, v] of meta) {
    write(k, mx, y + 31, 7, [201, 218, 211]); write(v, mx, y + 36, 8.6, WHITE, { style: 'bold' });
    font(8.6, 'bold'); mx += Math.max(30, doc.getTextWidth(v) + 9);
  }
  y += 50;

  // Özet paragrafı
  const high = data.priorities.find((p) => p.priority === 'Yüksek')?.count ?? 0;
  const change = (cur: number, prev: number) => prev > 0 ? `${cur >= prev ? '+' : '−'}%${Math.abs(Math.round(((cur - prev) / prev) * 100))} önceki döneme göre` : 'önceki dönemde veri yok';
  const busiest = [...data.daily].sort((a, b) => b.bytes - a.bytes)[0];
  const hourTotals = Array.from({ length: 24 }, (_, h) => data.hours.reduce((s, row) => s + (row[h] ?? 0), 0)), peak = hourTotals.indexOf(Math.max(...hourTotals));
  const summary = `${period} arasında izlenen ${t.devices} cihazdan ${t.activeDevices} tanesi veri gönderdi; toplam gönderim ${bytes(t.bytesOut)} (${change(t.bytesOut, data.previous.bytesOut)}). `
    + (busiest && busiest.bytes ? `En yoğun gün ${longDate(busiest.day)} (${bytes(busiest.bytes)}); gün içinde en yoğun saat ${String(peak).padStart(2, '0')}:00–${String(peak + 1).padStart(2, '0')}:00. ` : '')
    + `Dönemde ${t.events} olay açıldı${high ? `, ${high} tanesi yüksek öncelikli` : ''}; ${t.decisions} analist kararı verildi, ${t.notifications} bildirim gönderildi.`;
  font(9.2); const lines = doc.splitTextToSize(summary, CW - 10) as string[], sh = lines.length * 4.4 + 6;
  fill(SOFT); doc.rect(M, y, CW, sh, 'F'); fill(ORANGE); doc.rect(M, y, 1.2, sh, 'F');
  ink(INK); doc.text(lines, M + 5, y + 5.6, { lineHeightFactor: 1.45 });
  y += sh + 6;

  // Göstergeler
  const stats: Array<[string, string, string]> = [
    ['TOPLAM GÖNDERİM', bytes(t.bytesOut), change(t.bytesOut, data.previous.bytesOut)], ['VERİ GÖNDEREN CİHAZ', `${t.activeDevices} / ${t.devices}`, 'en az bir aralıkta'],
    ['AÇILAN OLAY', String(t.events), `${high} yüksek öncelikli`], ['ANALİST KARARI', String(t.decisions), `olayların %${pct(t.decisions, t.events)}'i`], ['BİLDİRİM', String(t.notifications), 'alarm kurallarından']
  ];
  const bw = CW / stats.length;
  draw(LINE); doc.setLineWidth(0.25); doc.roundedRect(M, y, CW, 21, 2, 2, 'S');
  stats.forEach(([l, v, s], i) => {
    const x = M + i * bw;
    if (i) doc.line(x, y, x, y + 21);
    write(l, x + 3, y + 5.2, 6.4, SUB, { style: 'bold', space: 0.2 });
    write(v, x + 3, y + 13, 15, INK, { family: SERIF });
    font(6.8); const sub = (doc.splitTextToSize(s, bw - 5) as string[])[0] ?? '';
    write(sub, x + 3, y + 18, 6.8, SUB);
  });
  y += 29;

  // Günlük gönderim grafiği
  title('Günlük gönderim', 80);
  const ch = 58, left = M + 18, cw2 = CW - 22, base = y + ch - 9, top = y + 7;
  draw([201, 213, 209]); doc.setLineWidth(0.25); doc.roundedRect(M, y, CW, ch, 2, 2, 'S');
  const max = Math.max(1, ...data.daily.map((d) => d.bytes)), Y = (v: number) => base - ((base - top) * v) / max;
  for (const f of [0.25, 0.5, 0.75, 1]) {
    draw([214, 223, 220]); doc.setLineWidth(0.2); doc.setLineDashPattern([0.8, 0.8], 0); doc.line(left, Y(max * f), M + CW - 3, Y(max * f)); doc.setLineDashPattern([], 0);
    write(bytes(Math.round(max * f)), left - 2, Y(max * f) + 1, 6.3, SUB, { align: 'right' });
  }
  draw([125, 144, 138]); doc.setLineWidth(0.3); doc.line(left, base, M + CW - 3, base);
  const n = data.daily.length, step = cw2 / n, bar = Math.min(13, step * 0.62), every = n > 10 ? 5 : 1;
  data.daily.forEach((d, i) => {
    const x = left + i * step + (step - bar) / 2, h = base - Y(d.bytes);
    fill(SEA); if (h > 0.2) doc.roundedRect(x, Y(d.bytes), bar, h, Math.min(0.8, h / 2), Math.min(0.8, h / 2), 'F');
    if (d.events) { fill(ORANGE); doc.circle(x + bar / 2, Y(d.bytes) - 3.2, 2.3, 'F'); write(String(d.events), x + bar / 2, Y(d.bytes) - 2.3, 6.2, WHITE, { style: 'bold', align: 'center' }); }
    if (i % every === 0 || i === n - 1) write(dayLabel(d.day), x + bar / 2, base + 4.6, 6.4, SUB, { align: 'center' });
  });
  y += ch + 4;
  fill(SEA); doc.rect(M, y - 2.2, 3, 2.4, 'F'); write('Gönderim', M + 4.5, y, 7, SUB);
  fill(ORANGE); doc.circle(M + 24, y - 1, 1.3, 'F'); write('O gün açılan olay sayısı', M + 26.5, y, 7, SUB);
  y += 8;

  // Günlük döküm
  title('Günlük döküm');
  table({
    head: [['Gün', 'Gönderim', 'Pay', 'Cihaz', 'Olay', 'En çok gönderen']],
    body: data.daily.map((d) => [`${dayLabel(d.day)}  ${WEEKDAY[new Date(d.day + 'T12:00:00Z').getUTCDay()]}`, bytes(d.bytes), `%${pct(d.bytes, t.bytesOut)}`, String(d.devices), d.events ? String(d.events) : '–', d.top[0] ? `${d.top[0].name}  (${bytes(d.top[0].bytes)})` : '–']),
    foot: [['Toplam', bytes(t.bytesOut), '%100', String(t.activeDevices), String(t.events), '']],
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    didParseCell: (h) => { if (h.section === 'foot' && h.column.index > 0 && h.column.index < 5) h.cell.styles.halign = 'right'; }
  });

  // Saatlik yoğunluk
  title('Saatlik yoğunluk', 24 + data.hours.length * (data.hours.length > 10 ? 3 : 5));
  const cellMax = Math.max(1, ...data.hours.flat());
  const shade = (b: number): RGB => {
    if (!b) return WHITE;
    const f = b / cellMax; if (f > 0.7) return ORANGE;
    const a = Math.min(1, 0.12 + f * 0.95); return [Math.round(255 - (255 - SEA[0]) * a), Math.round(255 - (255 - SEA[1]) * a), Math.round(255 - (255 - SEA[2]) * a)];
  };
  table({
    head: [['', ...Array.from({ length: 24 }, (_, h) => (h % 3 === 0 ? String(h).padStart(2, '0') : ''))]],
    body: data.hours.map((row, r) => [dayLabel(data.daily[r]!.day), ...row.map(() => '')]),
    styles: { font: SANS, fontSize: 6.2, textColor: INK, lineColor: [214, 223, 220], lineWidth: 0.15, cellPadding: 0.4, minCellHeight: data.hours.length > 10 ? 3 : 4.6, valign: 'middle' },
    headStyles: { fillColor: WHITE, textColor: SUB, fontStyle: 'normal', fontSize: 6, lineColor: [214, 223, 220] },
    alternateRowStyles: {},
    columnStyles: { 0: { cellWidth: 16, textColor: SUB } },
    didParseCell: (h) => { if (h.section === 'body' && h.column.index > 0) h.cell.styles.fillColor = shade(data.hours[h.row.index]?.[h.column.index - 1] ?? 0); }
  });
  y -= 5;
  ([[WHITE, 'gönderim yok'], [[196, 221, 214], 'düşük'], [SEA, 'yüksek'], [ORANGE, 'en yoğun saatler']] as Array<[RGB, string]>).reduce((x, [col, label]) => {
    fill(col); draw(LINE); doc.setLineWidth(0.2); doc.rect(x, y - 2.3, 3.2, 2.6, 'FD'); write(label, x + 4.4, y, 7, SUB);
    font(7); return x + 4.4 + doc.getTextWidth(label) + 6;
  }, M);
  y += 8;

  // Olay önceliği ve karar durumu yan yana
  title('Olay önceliği ve karar durumu', 40);
  const prioTotal = Math.max(1, data.priorities.reduce((s, p) => s + p.count, 0)), half = (CW - 6) / 2, startY = y;
  let sx = M;
  for (const p of data.priorities) { const w = (p.count / prioTotal) * half; if (w > 0) { fill(PRIO[p.priority]!); doc.rect(sx, y, w, 3, 'F'); sx += w; } }
  draw(LINE); doc.setLineWidth(0.2); doc.rect(M, y, half, 3, 'S');
  y += 5;
  table({
    head: [['Öncelik', 'Olay', 'Pay']], body: data.priorities.map((p) => [p.priority, String(p.count), `%${pct(p.count, prioTotal)}`]),
    margin: { top: TOP, bottom: BOTTOM, left: M, right: M + half + 6 }, tableWidth: half,
    columnStyles: { 0: { cellPadding: { top: 1.9, bottom: 1.9, left: 6, right: 2.3 } }, 1: { halign: 'right' }, 2: { halign: 'right' } },
    didDrawCell: (h) => { if (h.section === 'body' && h.column.index === 0) { fill(PRIO[data.priorities[h.row.index]!.priority]!); doc.circle(h.cell.x + 3, h.cell.y + h.cell.height / 2, 1, 'F'); } }
  });
  const afterPrio = y; y = startY;
  table({
    head: [['Karar durumu', 'Olay']], body: data.statuses.length ? data.statuses.map((s) => [s.status, String(s.count)]) : [['Olay yok', '–']],
    margin: { top: TOP, bottom: BOTTOM, left: M + half + 6, right: M }, tableWidth: half, columnStyles: { 1: { halign: 'right' } }
  });
  y = Math.max(y, afterPrio);

  // Pilot ölçümleri
  title('Pilot ölçümleri', 40);
  const pm = data.pilot;
  table({
    head: [['Ölçüm', 'Değer', 'Açıklama']],
    body: pm.events ? [
      ['İncelenip kapanan olay', `${pm.closed} / ${pm.events}`, `Son kararı Planlı işlem, Şüpheli ya da Yanlış alarm olanlar. ${pm.open} olay açık ya da incelemede.`],
      ['Yanlış alarm oranı', pm.falseAlarmRate === null ? '–' : `%${Math.round(pm.falseAlarmRate * 100)}`, pm.closed ? `Kapanan ${pm.closed} olayın ${pm.falseAlarms} tanesi yanlış alarm.` : 'Henüz kapanan olay yok.'],
      ['Ortanca karar süresi', waitText(pm.medianDecisionMin), 'Olayın açılmasından ilk analist kararına kadar geçen sürenin ortancası.'],
      ['Şüpheli / Planlı işlem', `${pm.suspicious} / ${pm.planned}`, 'Kapanan olaylardan şüpheli bulunan ve planlı bir işlemle açıklanan.']
    ] : [[{ content: 'Bu dönemde olay yok; ölçüm için olay ve analist kararı gerekir.', colSpan: 3, styles: { textColor: SUB } }]],
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 48 }, 1: { halign: 'right', cellWidth: 28 }, 2: { textColor: SUB, fontSize: 7.6 } }
  });

  // Sıralı listeler
  const ranked = (name: string, head: string, rows: Array<{ name: string; sub: string; extra?: string; bytes: number }>) => {
    title(name);
    const mx2 = Math.max(1, ...rows.map((r) => r.bytes)), extra = rows.some((r) => r.extra !== undefined);
    const col = extra ? 4 : 3, bars = barHook(col, rows.map((r) => r.bytes / mx2));
    table({
      head: [['#', head, ...(extra ? ['Olay'] : []), 'Pay', 'Gönderim']],
      body: rows.length ? rows.map((r, i) => [String(i + 1), r.name, ...(extra ? [r.extra ?? ''] : []), `%${pct(r.bytes, t.bytesOut)}`, bytes(r.bytes)])
        : [[{ content: 'Bu dönemde veri yok.', colSpan: extra ? 5 : 4, styles: { textColor: SUB, fontStyle: 'normal' } }]],
      columnStyles: { 0: { cellWidth: 8, halign: 'center', textColor: SUB }, [col - 1]: { halign: 'right', cellWidth: 18 }, [col]: { halign: 'right', cellWidth: 36 }, ...(extra ? { 2: { halign: 'right', cellWidth: 16 } } : {}) },
      didParseCell: (h) => {
        if (h.section !== 'body' || !rows.length) return;
        h.cell.styles.minCellHeight = 10.5;
        if (h.column.index === 1) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.valign = 'top'; }
      },
      didDrawCell: (h) => {
        bars(h);
        // Alt bilgi (grup, cihaz sayısı) adın altında küçük ve gri.
        const r = rows[h.row.index];
        if (r && h.section === 'body' && h.column.index === 1) write(r.sub, h.cell.x + 2.3, h.cell.y + 8.2, 6.9, SUB);
      }
    });
  };
  ranked('En çok gönderen cihazlar', 'Cihaz / grup', data.topDevices.map((d) => ({ name: d.name, sub: d.zone, extra: String(d.events), bytes: d.bytes })));
  ranked('Programlar', 'Program', data.programs.map((p) => ({ name: p.name, sub: `${p.devices} cihazda`, bytes: p.bytes })));
  ranked('Alan adları', 'Alan adı', data.domains.map((p) => ({ name: p.name, sub: `${p.devices} cihazdan`, bytes: p.bytes })));

  // Öne çıkan olaylar
  title('Öne çıkan olaylar');
  table({
    head: [['Kod', 'Cihaz', 'Olay', 'Öncelik', 'Puan', 'Durum', 'Zaman']],
    body: data.topEvents.length ? data.topEvents.map((e) => [e.code, e.device, e.title, e.priority, String(e.score), e.status, stamp(e.start)])
      : [[{ content: 'Bu dönemde olay yok.', colSpan: 7, styles: { textColor: SUB } }]],
    columnStyles: { 0: { cellWidth: 19, textColor: SUB }, 1: { fontStyle: 'bold' }, 3: { cellPadding: { top: 1.9, bottom: 1.9, left: 6, right: 2.3 }, cellWidth: 22 }, 4: { halign: 'right', cellWidth: 13 }, 6: { halign: 'right', cellWidth: 25 } },
    didDrawCell: (h) => { const e = data.topEvents[h.row.index]; if (e && h.section === 'body' && h.column.index === 3) { fill(PRIO[e.priority] ?? SUB); doc.circle(h.cell.x + 3, h.cell.y + h.cell.height / 2, 1, 'F'); } }
  });
  font(7.2); ink(SUB);
  const note = doc.splitTextToSize('Hacimler 15 dakikalık aralıkların toplamıdır ve yalnız raporu hazırlayan hesabın görebildiği cihazları kapsar. Program ve alan adı bilgisi ajanlı bilgisayarlardan gelir ve ayrıntı saklama süresi kadar (varsayılan 30 gün) tutulur. Pay sütunu dönemin toplam gönderimine oranıdır.', CW) as string[];
  room(note.length * 3.4 + 4); draw(LINE); doc.setLineWidth(0.2); doc.line(M, y - 3, M + CW, y - 3); doc.text(note, M, y + 1);

  // Üst ve alt bilgi: her sayfada
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    if (logo) doc.addImage(logo.data, 'PNG', M, 9.2, 7.4 * logo.ratio, 7.4, 'logo', 'FAST');
    else write('izvelum', M, 15, 14, INK, { style: 'bold' });
    write('Ağ davranış raporu', W - M, 12.6, 8.8, INK, { style: 'bold', align: 'right' });
    write(`${period} · son ${data.days} gün`, W - M, 16.8, 7.2, SUB, { align: 'right' });
    draw(INK); doc.setLineWidth(0.45); doc.line(M, 20, W - M, 20);
    draw([185, 199, 194]); doc.setLineWidth(0.2); doc.line(M, H - 14, W - M, H - 14);
    fill(ORANGE); doc.rect(M, H - 14.4, 34, 0.8, 'F');
    write('İzvelum · Ağ davranış raporu · Kurum içi kullanım', M, H - 9.6, 7, SUB);
    write(`Hazırlanma: ${generated}`, W / 2 + 8, H - 9.6, 7, SUB, { align: 'center' });
    write(`Sayfa ${i} / ${pages}`, W - M, H - 9.6, 7, INK, { style: 'bold', align: 'right' });
  }
  doc.setProperties({ title: `İzvelum ağ raporu ${last} (${data.days} gün)`, subject: `${period} ağ davranış raporu`, author: by, creator: 'İzvelum' });
  doc.save(`izvelum-ag-raporu-${last}-${data.days}-gun.pdf`);
}
