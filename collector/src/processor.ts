import type { TelemetryEvent } from '../../uygulama/shared/contracts.ts';
import { validateTelemetry } from './validator.ts';

export type BatchError = { index: number; eventId?: string; reasons: string[] };
export type BatchResult = { accepted: TelemetryEvent[]; duplicateCount: number; missingSequences: number[]; errors: BatchError[]; lastSequence: number; droppedEventCount: number };

export class CollectorProcessor {
  readonly #eventIds = new Set<string>();
  readonly #lastSequence = new Map<string, number>();
  process(input: unknown): BatchResult {
    if (!Array.isArray(input)) throw new Error('Batch bir dizi olmalı.');
    if (input.length > 500) throw new Error('Batch en fazla 500 kayıt içerebilir.');
    const accepted: TelemetryEvent[] = []; const errors: BatchError[] = []; const missingSequences: number[] = [];
    let duplicateCount = 0; let droppedEventCount = 0; let highest = 0;
    input.forEach((candidate, index) => {
      const validation = validateTelemetry(candidate);
      if (!validation.ok) { errors.push({ index, ...(typeof (candidate as Record<string, unknown>)?.eventId === 'string' ? { eventId: String((candidate as Record<string, unknown>).eventId) } : {}), reasons: validation.reasons }); return; }
      const event = validation.event;
      if (this.#eventIds.has(event.eventId)) { duplicateCount += 1; return; }
      const prior = this.#lastSequence.get(event.agentId) ?? 0;
      if (event.sequenceNumber > prior + 1) for (let seq = prior + 1; seq < event.sequenceNumber; seq += 1) missingSequences.push(seq);
      if (event.sequenceNumber <= prior) { errors.push({ index, eventId: event.eventId, reasons: ['Sıra numarası geriye gidemez.'] }); return; }
      this.#eventIds.add(event.eventId); this.#lastSequence.set(event.agentId, event.sequenceNumber);
      highest = Math.max(highest, event.sequenceNumber); droppedEventCount += event.droppedEventCount; accepted.push(event);
    });
    return { accepted, duplicateCount, missingSequences, errors, lastSequence: highest, droppedEventCount };
  }
}
