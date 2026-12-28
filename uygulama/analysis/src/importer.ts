import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { isIP } from 'node:net';
import type { Flow, Interval } from '../../shared/contracts.ts';

export type ImportIssue = { line: number; reason: string };
export type ImportResult = { records: Interval[]; duplicates: number; issues: ImportIssue[] };
const quarterMinute = new Set([0, 15, 30, 45]);

function validateFlow(value: unknown): value is Flow {
  if (!value || typeof value !== 'object') return false;
  const flow = value as Record<string, unknown>;
  return typeof flow.dst === 'string' && isIP(flow.dst) !== 0 && typeof flow.proto === 'string' && flow.proto.length > 0 &&
    Number.isInteger(flow.port) && Number(flow.port) >= 1 && Number(flow.port) <= 65_535 &&
    Number.isSafeInteger(flow.bytes_out) && Number(flow.bytes_out) >= 0;
}
export function validateInterval(value: unknown): value is Interval {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  const date = typeof row.start === 'string' ? new Date(row.start) : new Date(Number.NaN);
  return typeof row.id === 'string' && row.id.length <= 128 && typeof row.device === 'string' && row.device.length <= 128 &&
    !Number.isNaN(date.valueOf()) && quarterMinute.has(date.getMinutes()) && date.getSeconds() === 0 &&
    typeof row.complete === 'boolean' && Array.isArray(row.flows) && row.flows.every(validateFlow);
}
/** Satır satır JSON okur; .gz dosyaları açarak okur. */
export async function importJsonl(path: string, maxLines = 100_000): Promise<ImportResult> {
  const records: Interval[] = []; const issues: ImportIssue[] = []; const ids = new Map<string, string>(); let duplicates = 0; let lineNo = 0;
  const file = createReadStream(path), input = path.endsWith('.gz') ? file.pipe(createGunzip()) : file;
  file.on('error', (error) => input.destroy(error));
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    lineNo += 1;
    if (lineNo > maxLines) throw new Error('Dosya izin verilen satır sınırını aşıyor.');
    if (line.length > 64 * 1024) { issues.push({ line: lineNo, reason: 'Satır boyutu sınırı aşıldı.' }); continue; }
    try {
      const parsed: unknown = JSON.parse(line);
      if (!validateInterval(parsed)) { issues.push({ line: lineNo, reason: 'Şema doğrulaması başarısız.' }); continue; }
      const canonical = JSON.stringify(parsed);
      const prior = ids.get(parsed.id);
      if (prior === canonical) { duplicates += 1; continue; }
      if (prior) { issues.push({ line: lineNo, reason: 'Aynı kimlikte farklı içerik.' }); continue; }
      ids.set(parsed.id, canonical); records.push(parsed);
    } catch { issues.push({ line: lineNo, reason: 'Geçersiz JSON.' }); }
  }
  return { records, duplicates, issues };
}

export function groupForAnalysis(records: Interval[]): Map<string, Array<Array<Interval | null>>> {
  const result = new Map<string, Array<Array<Interval | null>>>();
  const dates = [...new Set(records.map((row) => row.start.slice(0, 10)))].sort();
  const dateIndex = new Map(dates.map((date, index) => [date, index]));
  for (const row of records) {
    const day = dateIndex.get(row.start.slice(0, 10));
    if (day === undefined || day > 14) continue;
    const date = new Date(row.start); const local = new Date(date.toLocaleString('en-US', { timeZone: 'Europe/Istanbul' }));
    const slot = local.getHours() * 4 + local.getMinutes() / 15;
    let grid = result.get(row.device);
    if (!grid) { grid = Array.from({ length: 15 }, () => Array<Interval | null>(96).fill(null)); result.set(row.device, grid); }
    grid[day]![slot] = row;
  }
  return result;
}
