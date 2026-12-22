import type { AnalysisEvent, Flow, Interval } from '../../shared/contracts.ts';

export const MB = 1_000_000;
export function median(series: number[]): number | null {
  const sorted = [...series].sort((a, b) => a - b);
  const n = sorted.length;
  return n ? ((sorted[(n - 1) >> 1] ?? 0) + (sorted[n >> 1] ?? 0)) / 2 : null;
}
export const total = (slot: Interval): number => slot.bytes ?? slot.flows.reduce((sum, flow) => sum + flow.bytes_out, 0);
const service = (flow: Flow): string => `${flow.proto}/${flow.port}`;

export type AnalysisResult = { levels: Array<number | null>; send: Array<number | null>; counts: number[]; events: AnalysisEvent[]; learning: boolean };

/** target: hedefin kimliği (ajan verisinde alan adı, yoksa IP). minScore: olay açmak için en düşük puan. */
export type AnalysisOptions = { target?: (flow: Flow) => string; minScore?: number };

export function analyse(rows: Array<Array<Interval | null>>, options: AnalysisOptions = {}): AnalysisResult {
  const target = options.target ?? ((flow: Flow) => flow.dst), minScore = options.minScore ?? 15;
  if (rows.length !== 15) throw new Error('Analiz için 14 geçmiş gün ve bir seçili gün gerekir.');
  const base = rows.slice(0, 14);
  const today = rows[14];
  if (!today) throw new Error('Seçili gün bulunamadı.');
  const good = (row: Interval | null | undefined): row is Interval => Boolean(row?.complete === true);
  const historyFlows = base.flat().filter(good).flatMap((row) => row.flows);
  const targets = new Set(historyFlows.map(target));
  const ports = new Set(historyFlows.map(service));
  const events: AnalysisEvent[] = [];
  const levels: Array<number | null> = [];
  const counts: number[] = [];
  const send: Array<number | null> = [];

  for (let k = 0; k < 96; k += 1) {
    const past = base.map((day) => day[k]).filter(good).map(total);
    const now = today[k];
    const ref = median(past);
    const observed = good(now) ? total(now) : null;
    levels.push(ref); counts.push(past.length); send.push(observed);
    if (past.length < 10 || observed === null || !now || now.flows.length === 0) continue;
    const facts: AnalysisEvent['facts'] = [];
    if (ref !== null && ref > 0 && observed >= 100 * MB && observed >= ref * 5) facts.push(['volume', 40]);
    if (now.flows.some((flow) => !targets.has(target(flow)))) facts.push(['destination', 25]);
    if (past.filter((value) => value > 0).length <= 1 && observed > 0) facts.push(['time', 20]);
    if (now.flows.some((flow) => !ports.has(service(flow)))) facts.push(['service', 15]);
    const score = facts.reduce((sum, [, value]) => sum + value, 0);
    if (score >= minScore) events.push({
      device: now.device, slot: now.id, k, start: now.start, ref: ref ?? 0, observed, score, facts, flows: now.flows,
      priority: score >= 70 ? 'Yüksek' : score >= 40 ? 'Orta' : 'Düşük'
    });
  }
  return { levels, send, counts, events, learning: counts.some((count) => count < 10) };
}
