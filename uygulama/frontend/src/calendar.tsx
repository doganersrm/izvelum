// Tarih seçici: verisi olan günler seçilebilir, olaylı günler noktayla işaretlenir.
import { useEffect, useState } from 'react';
import type { CalendarResponse } from '../../shared/contracts.ts';
import { calendar } from './api.ts';
import { longDate, monthLabel, shiftDay } from './model.ts';
import type { Ctx } from './screens/common.tsx';
import { Icon } from './ui.tsx';

const shiftMonth = (month: string, n: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
export function Calendar({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const { first, latest, todayName } = ctx.model, list = ctx.route.view === 'events';
  const chosen = ctx.date ?? (list ? null : ctx.route.view === 'profile' ? ctx.model.days[ctx.day] ?? latest : latest);
  const [month, setMonth] = useState((chosen ?? latest).slice(0, 7));
  const [data, setData] = useState<CalendarResponse | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let live = true; setError('');
    calendar(month).then((r) => { if (live) setData(r); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [month]);
  const pick = (iso: string | null) => { ctx.setDate(iso === latest && !list ? null : iso); close(); };
  const start = `${month}-01`, offset = (new Date(start + 'T00:00:00Z').getUTCDay() + 6) % 7, count = Number(shiftDay(`${shiftMonth(month, 1)}-01`, -1).slice(8));
  const info = new Map((data?.month === month ? data.days : []).map((d) => [d.day, d]));
  return <div className="cal">
    <div className="cal-head">
      <button type="button" aria-label="Önceki ay" disabled={month <= first.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, -1))}><Icon name="ChevronLeft" size={18} color="currentColor" /></button>
      <b aria-live="polite">{monthLabel(month)}</b>
      <button type="button" aria-label="Sonraki ay" disabled={month >= latest.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><Icon name="ChevronRight" size={18} color="currentColor" /></button>
    </div>
    <div className="cal-grid">
      {['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'].map((d) => <span key={d} aria-hidden="true">{d}</span>)}
      {Array.from({ length: count }, (_, i) => {
        const iso = `${month}-${String(i + 1).padStart(2, '0')}`, d = info.get(iso), n = d?.events ?? 0;
        const text = longDate(iso, true) + (!d ? ': veri yok' : n ? `: ${n} olay` + (d.open ? `, ${d.open} açık` : ', hepsi kapandı') : ': olay yok');
        return <button key={iso} type="button" disabled={!d} className={(iso === chosen ? 'on ' : '') + (iso === latest ? 'last' : '')} aria-pressed={iso === chosen} aria-label={text} title={text}
          style={i ? undefined : { gridColumnStart: offset + 1 }} onClick={() => pick(iso)}>{i + 1}{n > 0 && <i className={d!.open ? 'open' : ''} />}</button>;
      })}
    </div>
    <p className="small cal-key"><i className="open" />Bekleyen olay var<i />Hepsi kapandı</p>
    <div className="commit-row"><button type="button" className="commit" onClick={() => pick(null)}>{list ? 'Tüm günler' : todayName}</button></div>
    {error && <p role="status">{error}</p>}
  </div>;
}
