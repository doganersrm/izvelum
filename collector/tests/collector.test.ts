import test from 'node:test';
import assert from 'node:assert/strict';
import { CollectorProcessor } from '../src/processor.ts';
import { TELEMETRY_SCHEMA_VERSION, type TelemetryEvent } from '../../uygulama/shared/contracts.ts';

const event = (sequenceNumber: number, eventId = `evt-${sequenceNumber}`): TelemetryEvent => ({
  schemaVersion: TELEMETRY_SCHEMA_VERSION, agentId: 'agent-demo', deviceId: 'DEPO-07', timestamp: '2026-12-18T11:15:00.000Z',
  eventId, sequenceNumber, eventType: 'network', sourceIp: '192.0.2.11', destinationIp: '203.0.113.42',
  sourcePort: 50_000, destinationPort: 8443, protocol: 'tcp', bytesSent: 480_000_000, bytesReceived: 2_000,
  droppedEventCount: 0, dataCompleteness: 'complete'
});
test('collector yinelenen olay kimliğini bir kez kabul eder', () => {
  const collector = new CollectorProcessor(); const result = collector.process([event(1), event(2), event(3, 'evt-2')]);
  assert.equal(result.accepted.length, 2); assert.equal(result.duplicateCount, 1);
});
test('collector eksik sıra numaralarını ve veri kaybını bildirir', () => {
  const collector = new CollectorProcessor(); collector.process([event(1)]); const third = event(3); third.droppedEventCount = 2;
  const result = collector.process([third]); assert.deepEqual(result.missingSequences, [2]); assert.equal(result.droppedEventCount, 2);
});
test('collector bozuk kaydı reddeder ve hassas içeriği hata metnine kopyalamaz', () => {
  const collector = new CollectorProcessor(); const result = collector.process([{ ...event(1), destinationPort: 70_000, username: 'gizli-kullanici' }]);
  assert.equal(result.accepted.length, 0); assert.match(result.errors[0]?.reasons.join(' ') ?? '', /destinationPort/); assert.doesNotMatch(JSON.stringify(result.errors), /gizli-kullanici/);
});
