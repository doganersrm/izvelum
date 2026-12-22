import { isIP } from 'node:net';
import { TELEMETRY_SCHEMA_VERSION, type TelemetryEvent } from '../../uygulama/shared/contracts.ts';

export type ValidationResult = { ok: true; event: TelemetryEvent } | { ok: false; reasons: string[] };
const types = new Set(['device_identity','user_identity','network','dns','dns_configuration','process','health','data_loss']);
const completeness = new Set(['complete','partial','unknown']);
export function validateTelemetry(input: unknown): ValidationResult {
  if (!input || typeof input !== 'object') return { ok: false, reasons: ['Kayıt nesne olmalı.'] };
  const event = input as Record<string, unknown>; const reasons: string[] = [];
  if (event.schemaVersion !== TELEMETRY_SCHEMA_VERSION) reasons.push('Desteklenmeyen şema sürümü.');
  for (const key of ['agentId','deviceId','eventId'] as const) if (typeof event[key] !== 'string' || event[key].length < 1 || event[key].length > 128) reasons.push(`${key} geçersiz.`);
  if (typeof event.timestamp !== 'string' || Number.isNaN(Date.parse(event.timestamp))) reasons.push('timestamp geçersiz.');
  if (!Number.isSafeInteger(event.sequenceNumber) || Number(event.sequenceNumber) < 1) reasons.push('sequenceNumber geçersiz.');
  if (typeof event.eventType !== 'string' || !types.has(event.eventType)) reasons.push('eventType geçersiz.');
  if (!Number.isSafeInteger(event.droppedEventCount) || Number(event.droppedEventCount) < 0) reasons.push('droppedEventCount geçersiz.');
  if (typeof event.dataCompleteness !== 'string' || !completeness.has(event.dataCompleteness)) reasons.push('dataCompleteness geçersiz.');
  for (const key of ['sourceIp','destinationIp','dnsServer'] as const) if (event[key] !== undefined && (typeof event[key] !== 'string' || isIP(event[key]) === 0)) reasons.push(`${key} geçersiz.`);
  for (const key of ['sourcePort','destinationPort'] as const) if (event[key] !== undefined && (!Number.isInteger(event[key]) || Number(event[key]) < 1 || Number(event[key]) > 65_535)) reasons.push(`${key} geçersiz.`);
  for (const key of ['bytesSent','bytesReceived','processId'] as const) if (event[key] !== undefined && (!Number.isSafeInteger(event[key]) || Number(event[key]) < 0)) reasons.push(`${key} geçersiz.`);
  if (event.eventType === 'network' && (typeof event.destinationIp !== 'string' || typeof event.destinationPort !== 'number' || typeof event.protocol !== 'string')) reasons.push('Ağ kaydı hedef IP, port ve protokol içermeli.');
  return reasons.length ? { ok: false, reasons } : { ok: true, event: input as TelemetryEvent };
}
