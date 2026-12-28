import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyServerFactory } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import staticPlugin from '@fastify/static';
import { randomBytes } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { CollectorProcessor } from '../../../collector/src/processor.ts';
import { registerAccountRoutes, resolveSession, visibleDevices, audit, requireAdmin, PUBLIC_API, PASSWORD_CHANGE_API } from './accounts.ts';
import type { NetworkManager } from './network.ts';
import { evaluateAlerts } from './alerts.ts';
import { analyseAgents } from './learning.ts';
import { median } from '../../analysis/src/engine.ts';
import { registerReportRoutes } from './reports.ts';
import { registerAgentRoutes, AGENT_PUBLIC_API } from './agents.ts';
import { runMaintenance, storageInfo, getRetention, setRetention } from './storage.ts';
import { removeDemo, removeDevices } from '../../database/src/database.ts';
import type { DashboardResponse, DeviceSummary, AnomalySummary, TelemetryEvent, IntervalsResponse, IntervalSeries, CalendarResponse, TrafficResponse, TrafficFlow } from '../../shared/contracts.ts';

const moduleDir = dirname(fileURLToPath(import.meta.url));
const readJson = (path: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { return null; } };
/** Çalışan sürüm: package.json sürümü ve güncelleyicinin yazdığı surum.json (kurulu sürüm klasörünün kökünde; geliştirmede yok). */
export function versionInfo(root = resolve(moduleDir, '../..')): { version: string; build: { ad: string; kanal: string | null; tarih: string | null } | null } {
  const pkg = readJson(resolve(root, 'package.json')), b = readJson(resolve(root, '..', 'surum.json'));
  return { version: String(pkg?.version ?? '?'),
    build: b && typeof b.ad === 'string' ? { ad: b.ad, kanal: typeof b.kanal === 'string' ? b.kanal : null, tarih: typeof b.tarih === 'string' ? b.tarih : null } : null };
}
// Ağ yöneticisi verilmezse (testler) yalnız yerel HTTP adresi kabul edilir.
const localHosts = new Set(['127.0.0.1:4310', '127.0.0.1', 'localhost']);
const cookies = (header?: string) => new Map((header ?? '').split(';').map((part) => part.trim().split('=', 2) as [string,string]).filter(([key]) => key));

const LOCAL_MS = 3 * 3_600_000, DAY_MS = 86_400_000;
const dayText = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
/** YYYY-AA-GG -> gün numarası; takvimde olmayan tarih null. */
const dayNumber = (s: string): number | null => { const ms = Date.parse(s + 'T00:00:00Z'); return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(s) ? ms / DAY_MS : null; };

export type AppOptions = { logStream?: NodeJS.WritableStream; serveUi?: boolean; network?: NetworkManager; serverFactory?: FastifyServerFactory; onSetupDone?: () => void;
  /** Gece bakımını zamanla (sunucu açılışından 2 dk sonra, sonra 6 saatte bir). */ maintenance?: boolean; dbPath?: string;
  /** Bilgisayarlara dağıtılacak ajan dosyası (izvelum-ajan.exe). */ agentExe?: string };
export async function buildApp(db: DatabaseSync, options: AppOptions = {}): Promise<FastifyInstance> {
  const net = options.network, scheme = net ? 'https' : 'http', secure = net ? '; Secure' : '';
  const orgs = () => (db.prepare('SELECT id FROM organizations').all() as Array<{ id: number }>).map((o) => o.id);
  // Panodaki "bugün": en son veri gelen yerel gün (UTC+3). İndeksli aralık sorgusu, tablo taraması yok.
  const dayRange = (): [string, string] => {
    const last = (db.prepare('SELECT max((SELECT max(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) v FROM devices d').get() as { v: string | null }).v;
    const off = 3 * 3_600_000, day = 86_400_000, ms = last ? Date.parse(last) : Date.now();
    const start = Math.floor((ms + off) / day) * day - off;
    return [new Date(start).toISOString(), new Date(start + day).toISOString()];
  };
  /** Verisi olan ilk ve son yerel gün (gün numarası); veri yoksa ikisi de bugün. */
  const daySpan = (): { first: number; latest: number } => {
    const r = db.prepare('SELECT min((SELECT min(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) a,max((SELECT max(start_utc) FROM time_intervals t WHERE t.device_id=d.id)) b FROM devices d').get() as { a: string | null; b: string | null };
    const num = (iso: string | null) => Math.floor(((iso ? Date.parse(iso) : Date.now()) + LOCAL_MS) / DAY_MS);
    return { first: num(r.a), latest: num(r.b) };
  };
  const app = Fastify({ logger: { redact: ['req.headers.authorization','req.headers.cookie','req.body','res.headers.set-cookie'], ...(options.logStream ? { stream: options.logStream } : {}) }, bodyLimit: 1_048_576, trustProxy: false, ...(options.serverFactory ? { serverFactory: options.serverFactory } : {}) });
  const collector = new CollectorProcessor();
  await app.register(helmet, { global: true, contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'"],
    connectSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"], upgradeInsecureRequests: null
  } }, strictTransportSecurity: false });
  await app.register(rateLimit, { max: 240, timeWindow: '1 minute', keyGenerator: (request) => request.ip });
  app.decorateRequest('session', null);
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host ?? '';
    if (net ? !net.hostOk(host) : !localHosts.has(host)) return reply.code(400).send({ error: 'Geçersiz Host başlığı.' });
    const origin = request.headers.origin;
    if (origin && origin !== `${scheme}://${host}`) return reply.code(403).send({ error: 'Origin kabul edilmedi.' });
    const agentPath = AGENT_PUBLIC_API.includes(request.url.split('?')[0] ?? '');
    // Ajan uçları tarayıcıdan değil, kendi anahtarıyla gelir: CSRF çerezi yoktur.
    if (!agentPath && !['GET','HEAD','OPTIONS'].includes(request.method)) {
      const cookie = cookies(request.headers.cookie).get('izvelum_csrf'); const token = request.headers['x-csrf-token'];
      if (!cookie || token !== cookie) return reply.code(403).send({ error: 'CSRF doğrulaması başarısız.' });
    }
    // Oturum: /api altındaki her yol, açıkça herkese açık olanlar dışında giriş ister.
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) return;
    request.session = resolveSession(db, request.headers.cookie);
    if (PUBLIC_API.has(path)) return;
    const s = request.session;
    if (!s || s.mfaPending) return reply.code(401).send({ error: 'Oturum açman gerekiyor.', code: 'auth_required' });
    if (s.mustChange && !PASSWORD_CHANGE_API.has(path)) return reply.code(403).send({ error: 'Devam etmeden önce şifreni değiştirmelisin.', code: 'password_change_required' });
  });
  app.setErrorHandler((error, request, reply) => {
    const safe = error as { code?: string; statusCode?: number; message?: string };
    request.log.error({ code: safe.code, statusCode: safe.statusCode }, 'İstek işlenemedi.');
    const status = safe.statusCode && safe.statusCode < 500 ? safe.statusCode : 500;
    const code = status < 500 && typeof safe.code === 'string' && !safe.code.startsWith('FST_') ? { code: safe.code } : {};
    reply.code(status).send({ error: status < 500 ? safe.message ?? 'Geçersiz istek.' : 'İstek güvenli biçimde tamamlanamadı.', ...code });
  });
  app.get('/api/security/csrf', async (_request, reply) => {
    const token = randomBytes(24).toString('base64url');
    reply.header('Set-Cookie', `izvelum_csrf=${token}; Path=/; SameSite=Strict; Max-Age=3600${secure}`);
    return { token };
  });
  const version = versionInfo();
  app.get('/api/version', async () => version);
  app.get('/api/health', async () => ({ status: 'ok', timeUtc: new Date().toISOString(), telemetry: false }));
  // Cihazın bölgesi: üyesi olduğu grup (birden çoksa adına göre ilki); grupta değilse kurulumdaki bölge (ajanlarda "Tanımsız").
  app.get('/api/dashboard', async (request): Promise<DashboardResponse> => {
    const visible = visibleDevices(db, request.session!), seen = (id: number) => !visible || visible.has(id);
    const deviceRows = db.prepare(`SELECT d.id,d.name,d.ip_address ip,COALESCE((SELECT g.name FROM device_group_members m JOIN device_groups g ON g.id=m.group_id WHERE m.device_id=d.id ORDER BY g.name LIMIT 1),s.name) zone,d.kind,
      (NOT EXISTS(SELECT 1 FROM baselines b WHERE b.device_id=d.id) OR EXISTS(SELECT 1 FROM baselines b WHERE b.device_id=d.id AND b.sample_count<10)) learning,
      COALESCE((SELECT sum(bytes_out) FROM time_intervals t WHERE t.device_id=d.id AND t.start_utc>=? AND t.start_utc<?),0) dailyBytes,
      EXISTS(SELECT 1 FROM anomalies a WHERE a.device_id=d.id AND a.status IN ('Açık','İncelemede')) openAnomaly FROM devices d JOIN sites s ON s.id=d.site_id ORDER BY d.id`).all(...dayRange()) as Array<Record<string, unknown>>;
    const devices: DeviceSummary[] = deviceRows.map((row) => ({ id:Number(row.id), name:String(row.name), ip:row.ip == null ? '—' : String(row.ip), zone:String(row.zone), kind:String(row.kind), learning:Boolean(row.learning), dailyBytes:Number(row.dailyBytes), status: Boolean(row.openAnomaly) ? 'İncelenecek' : Boolean(row.learning) ? 'Öğreniyor' : 'Olağan' }));
    const anomalyRows = db.prepare(`SELECT a.*,d.name device,d.ip_address ip,COALESCE((SELECT g.name FROM device_group_members m JOIN device_groups g ON g.id=m.group_id WHERE m.device_id=d.id ORDER BY g.name LIMIT 1),s.name) zone,
      COALESCE((SELECT max(version) FROM analyst_decisions ad WHERE ad.anomaly_id=a.id),0) decision_version,
      COALESCE(ld.decision,a.status) current_status,ld.analyst_label decided_by,ld.note decided_note,ld.decided_at_utc decided_at
      FROM anomalies a JOIN devices d ON d.id=a.device_id JOIN sites s ON s.id=a.site_id
      LEFT JOIN analyst_decisions ld ON ld.id=(SELECT max(ad.id) FROM analyst_decisions ad WHERE ad.anomaly_id=a.id) ORDER BY a.score DESC,a.code`).all() as Array<Record<string, unknown>>;
    const anomalies: AnomalySummary[] = anomalyRows.map((row) => ({ id:Number(row.id), code:String(row.code), deviceId:Number(row.device_id), device:String(row.device), ip:row.ip == null ? '—' : String(row.ip), zone:String(row.zone), slot:'', k:Math.floor(((Date.parse(String(row.observed_at_utc)) + 3 * 3_600_000) % 86_400_000) / 900_000), start:String(row.observed_at_utc), ref:Number(row.median_bytes), observed:Number(row.observed_bytes), score:Number(row.score), priority:String(row.priority) as AnomalySummary['priority'], facts:JSON.parse(String(row.facts_json)), flows:JSON.parse(String(row.flows_json)), status:String(row.current_status), decisionVersion:Number(row.decision_version), ...(row.rule_name == null ? {} : { rule: { name: String(row.rule_name), detail: String(row.detail ?? '') } }),
      ...(row.decided_at == null ? {} : { decision: { by: String(row.decided_by), at: String(row.decided_at), note: String(row.decided_note) } }) }));
    return { generatedAt: new Date().toISOString(), timezone: 'Europe/Istanbul', devices: devices.filter((d) => seen(d.id)), anomalies: anomalies.filter((a) => seen(a.deviceId)) };
  });
  // Salt okunur: grafikler için 15 yerel gün x 96 aralıklık gönderim serisi, medyanlar ve olay ham kayıtları.
  // day (YYYY-AA-GG) verilirse seri o günle biter; medyan o günden önceki 14 günden hesaplanır.
  app.get('/api/intervals', { schema: { querystring: { type: 'object', additionalProperties: false, properties: { day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } } } } }, async (request, reply): Promise<IntervalsResponse> => {
    const visible = visibleDevices(db, request.session!);
    const slotMs = 900_000, offsetMs = 3 * 3_600_000, dayMs = 86_400_000;
    const span = daySpan(), asked = (request.query as { day?: string }).day, askedDay = asked === undefined ? span.latest : dayNumber(asked);
    if (askedDay === null) return reply.code(400).send({ error: 'Geçersiz tarih.' }) as never;
    const anchorDay = Math.min(askedDay, span.latest), past = anchorDay < span.latest;
    const firstDay = anchorDay - 14;
    const fromUtc = new Date(firstDay * dayMs - offsetMs).toISOString(), toUtc = new Date((anchorDay + 1) * dayMs - offsetMs).toISOString();
    const days = Array.from({ length: 15 }, (_, d) => new Date((firstDay + d) * dayMs).toISOString().slice(0, 10));
    const ids = (db.prepare('SELECT id FROM devices ORDER BY id').all() as Array<{ id: number }>).map((row) => row.id).filter((id) => !visible || visible.has(id));
    const series = new Map<number, IntervalSeries>(ids.map((id) => [id, { deviceId: id, rows: Array.from({ length: 15 }, () => Array<number | null>(96).fill(null)), median: Array<number | null>(96).fill(null), counts: Array<number>(96).fill(0), knownTargets: 0, knownServices: [] }]));
    const known = new Map<number, { targets: Set<string>; services: Set<string> }>();
    const intervals = db.prepare('SELECT device_id,start_utc,complete,bytes_out,flows_json FROM time_intervals WHERE device_id IN (SELECT id FROM devices) AND start_utc>=? AND start_utc<?').all(fromUtc, toUtc) as Array<{ device_id: number; start_utc: string; complete: number; bytes_out: number | null; flows_json: string }>;
    for (const row of intervals) {
      const item = series.get(row.device_id); if (!item) continue;
      const local = Date.parse(row.start_utc) + offsetMs, d = Math.floor(local / dayMs) - firstDay, k = Math.floor((local % dayMs) / slotMs);
      if (d < 0 || d > 14 || k < 0 || k > 95) continue;
      item.rows[d]![k] = row.complete === 1 && row.bytes_out !== null ? Number(row.bytes_out) : null;
      if (d < 14 && row.complete === 1) {
        const set = known.get(row.device_id) ?? { targets: new Set<string>(), services: new Set<string>() }; known.set(row.device_id, set);
        for (const flow of JSON.parse(row.flows_json) as Array<{ dst: string; proto: string; port: number }>) { set.targets.add(flow.dst); set.services.add(`${flow.proto.toUpperCase()}/${flow.port}`); }
      }
    }
    if (past) for (const item of series.values()) for (let k = 0; k < 96; k += 1) {
      const seen = item.rows.slice(0, 14).map((row) => row[k]).filter((v): v is number => v !== null && v !== undefined);
      item.median[k] = median(seen); item.counts[k] = seen.length;
    }
    const baselines = past ? [] : db.prepare(`SELECT b.device_id,b.slot_index,b.median_bytes,b.sample_count FROM baselines b
      WHERE b.range_end_utc=(SELECT max(x.range_end_utc) FROM baselines x WHERE x.device_id=b.device_id)`).all() as Array<{ device_id: number; slot_index: number; median_bytes: number | null; sample_count: number }>;
    for (const row of baselines) {
      const item = series.get(row.device_id); if (!item) continue;
      item.median[row.slot_index] = row.median_bytes === null ? null : Number(row.median_bytes); item.counts[row.slot_index] = Number(row.sample_count);
    }
    for (const [id, set] of known) { const item = series.get(id)!; item.knownTargets = set.targets.size; item.knownServices = [...set.services].sort(); }
    const rawRows = db.prepare(`SELECT a.id anomaly_id,a.device_id,coalesce(t.source_event_id,'ajan-'||t.id) source_event_id,d.name device,t.start_utc,t.complete,t.flows_json FROM anomalies a
      JOIN time_intervals t ON t.id=a.source_interval_id JOIN devices d ON d.id=a.device_id`).all() as Array<{ anomaly_id: number; device_id: number; source_event_id: string; device: string; start_utc: string; complete: number; flows_json: string }>;
    const raw: IntervalsResponse['raw'] = {};
    for (const row of rawRows) {
      if (visible && !visible.has(row.device_id)) continue;
      const local = new Date(Date.parse(row.start_utc) + offsetMs).toISOString().slice(0, 19) + '+03:00';
      raw[row.anomaly_id] = { id: row.source_event_id, device: row.device, start: local, complete: row.complete === 1, flows: JSON.parse(row.flows_json) };
    }
    return { days, first: dayText(span.first), latest: dayText(span.latest), slotMinutes: 15, devices: [...series.values()], raw };
  });
  // Tarih seçici: ayın hangi günlerinde veri ve olay var.
  app.get('/api/calendar', { schema: { querystring: { type: 'object', additionalProperties: false, required: ['month'], properties: { month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' } } } } }, async (request, reply): Promise<CalendarResponse> => {
    const visible = visibleDevices(db, request.session!), { month } = request.query as { month: string };
    const start = dayNumber(month + '-01');
    if (start === null) return reply.code(400).send({ error: 'Geçersiz ay.' }) as never;
    const span = daySpan(), utc = (n: number) => new Date(n * DAY_MS - LOCAL_MS).toISOString();
    const ids = (db.prepare('SELECT id FROM devices').all() as Array<{ id: number }>).map((r) => r.id).filter((id) => !visible || visible.has(id));
    const has = db.prepare('SELECT 1 FROM time_intervals WHERE device_id=? AND start_utc>=? AND start_utc<? LIMIT 1');
    const events = db.prepare(`SELECT a.device_id,COALESCE((SELECT decision FROM analyst_decisions ad WHERE ad.anomaly_id=a.id ORDER BY ad.id DESC LIMIT 1),a.status) status
      FROM anomalies a WHERE a.observed_at_utc>=? AND a.observed_at_utc<?`);
    const days: CalendarResponse['days'] = [];
    for (let n = Math.max(start, span.first); n <= span.latest && dayText(n).startsWith(month); n += 1) {
      const from = utc(n), to = utc(n + 1);
      if (!ids.some((id) => has.get(id, from, to))) continue;
      const list = (events.all(from, to) as Array<{ device_id: number; status: string }>).filter((e) => !visible || visible.has(e.device_id));
      days.push({ day: dayText(n), events: list.length, open: list.filter((e) => e.status === 'Açık' || e.status === 'İncelemede').length });
    }
    return { month, first: dayText(span.first), latest: dayText(span.latest), days };
  });
  const decisionFields = { decision: { type: 'string', enum: ['İncelemede', 'Planlı işlem', 'Şüpheli', 'Yanlış alarm', 'Açık'] }, note: { type: 'string', maxLength: 500 } } as const;
  /** Kararları birlikte yazar: biri bile bulunamaz ya da başkası tarafından değiştirilmişse hiçbiri yazılmaz. */
  const decide = (session: NonNullable<FastifyRequest['session']>, items: Array<{ id: number; expectedVersion: number }>, decision: string, note: string): { version: number; decidedAtUtc: string } => {
    const visible = visibleDevices(db, session), stamp = new Date().toISOString();
    const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
    let version = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const { id, expectedVersion } of items) {
        const a = db.prepare('SELECT organization_id,site_id,device_id FROM anomalies WHERE id=?').get(id) as { organization_id: number; site_id: number; device_id: number } | undefined;
        if (!a || a.organization_id !== session.organizationId || (visible && !visible.has(a.device_id))) throw fail(404, 'Olay bulunamadı.');
        const current = Number((db.prepare('SELECT COALESCE(max(version),0) v FROM analyst_decisions WHERE anomaly_id=?').get(id) as { v: number }).v);
        if (current !== expectedVersion) throw fail(409, 'Karar başka bir işlem tarafından güncellendi.');
        version = current + 1;
        db.prepare('INSERT INTO analyst_decisions(organization_id,site_id,anomaly_id,analyst_label,decision,note,version,decided_at_utc) VALUES(?,?,?,?,?,?,?,?)').run(a.organization_id, a.site_id, id, session.displayName, decision, note, version, stamp);
        db.prepare('UPDATE anomalies SET status=? WHERE id=?').run(decision, id);
        db.prepare('INSERT INTO audit_logs(organization_id,site_id,actor_type,actor_id,action,entity_type,entity_id,occurred_at_utc,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)').run(a.organization_id, a.site_id, 'account', String(session.accountId), 'anomaly.decision', 'anomaly', String(id), stamp, JSON.stringify({ decision, version, ...(items.length > 1 ? { bulk: items.length } : {}) }));
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { version, decidedAtUtc: stamp };
  };
  app.post('/api/anomalies/:id/decisions', { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } },
    body: { type: 'object', additionalProperties: false, required: ['decision', 'note', 'expectedVersion'], properties: { ...decisionFields, expectedVersion: { type: 'integer', minimum: 0 } } } } }, async (request) => {
    const b = request.body as { decision: string; note: string; expectedVersion: number };
    return { ok: true, ...decide(request.session!, [{ id: (request.params as { id: number }).id, expectedVersion: b.expectedVersion }], b.decision, b.note) };
  });
  // Toplu karar: seçilen olayların hepsine aynı karar ve not.
  app.post('/api/anomalies/decisions', { schema: { body: { type: 'object', additionalProperties: false, required: ['decision', 'note', 'items'], properties: { ...decisionFields,
    items: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object', additionalProperties: false, required: ['id', 'expectedVersion'], properties: { id: { type: 'integer', minimum: 1 }, expectedVersion: { type: 'integer', minimum: 0 } } } } } } } }, async (request) => {
    const b = request.body as { decision: string; note: string; items: Array<{ id: number; expectedVersion: number }> };
    return { ok: true, count: b.items.length, decidedAtUtc: decide(request.session!, b.items, b.decision, b.note).decidedAtUtc };
  });
  app.post('/api/collector/v1/batches', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { body: { type:'array', maxItems:500, items:{type:'object'} } } }, async (request, reply) => {
    const result = collector.process(request.body); const events = result.accepted;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const event of events) persistTelemetry(db, event, result.missingSequences.length);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    if (events.length) for (const org of orgs()) evaluateAlerts(db, org);
    return reply.code(result.errors.length ? 207 : 202).send({ accepted: events.length, duplicates: result.duplicateCount, missingSequences: result.missingSequences, errors: result.errors });
  });
  registerAccountRoutes(app, db, { secure: !!net, ...(options.onSetupDone ? { onSetupDone: options.onSetupDone } : {}) });
  // Ağ ve sertifika: adres/port değişikliği 60 sn içinde yeni adresten onaylanmazsa geri alınır.
  // Cihaz trafiği: seçili aralıktaki bağlantılar (program, hedef, port, bayt) ve DNS sorguları. from/to: ISO zaman, en çok 31 gün.
  app.get('/api/devices/:id/traffic', { schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } },
    querystring: { type: 'object', required: ['from', 'to'], additionalProperties: false, properties: { from: { type: 'string', maxLength: 40 }, to: { type: 'string', maxLength: 40 } } }
  } }, async (request, reply): Promise<TrafficResponse> => {
    const id = (request.params as { id: number }).id, q = request.query as { from: string; to: string };
    const visible = visibleDevices(db, request.session!);
    const from = Date.parse(q.from), to = Date.parse(q.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 31 * 86_400_000) return reply.code(400).send({ error: 'Geçersiz zaman aralığı.' }) as never;
    if ((visible && !visible.has(id)) || !db.prepare('SELECT 1 FROM devices WHERE id=?').get(id)) return reply.code(404).send({ error: 'Cihaz bulunamadı.' }) as never;
    const a = Math.floor(from / 1000), b = Math.floor(to / 1000), iso = (sec: number) => new Date(sec * 1000).toISOString();
    let source: TrafficResponse['source'] = 'detail';
    let flows: TrafficFlow[] = (db.prepare(`SELECT process,dst,max(host) host,port,proto,sum(bytes_out) o,sum(bytes_in) i,sum(conns) c,min(slot) f,max(slot) l
      FROM flow_details WHERE device_id=? AND slot>=? AND slot<? GROUP BY process,dst,port,proto ORDER BY o DESC, i DESC LIMIT 500`).all(id, a, b) as Array<Record<string, unknown>>)
      .map((r) => ({ process: String(r.process), dst: String(r.dst), host: r.host == null ? null : String(r.host), port: Number(r.port), proto: String(r.proto),
        out: Number(r.o), in: Number(r.i), conns: Number(r.c), first: iso(Number(r.f)), last: iso(Number(r.l) + 900) }));
    if (!flows.length) {
      // Ayrıntı yoksa (örnek veri ya da ayrıntı süresi dolmuş) 15 dakikalık özetteki en büyük hedefler gösterilir; program bilgisi yoktur.
      const merged = new Map<string, TrafficFlow>();
      for (const row of db.prepare('SELECT start_utc,flows_json FROM time_intervals WHERE device_id=? AND start_utc>=? AND start_utc<?').all(id, iso(a), iso(b)) as Array<{ start_utc: string; flows_json: string }>) {
        let list: Array<{ dst?: string; proto?: string; port?: number; bytes_out?: number }> = [];
        try { list = JSON.parse(row.flows_json); } catch { /* bozuk özet atlanır */ }
        const end = new Date(Date.parse(row.start_utc) + 900_000).toISOString();
        for (const f of Array.isArray(list) ? list : []) {
          if (!f.dst) continue;
          const key = `${f.dst}|${f.port}|${f.proto}`, cur = merged.get(key);
          if (cur) { cur.out += Number(f.bytes_out ?? 0); cur.first = cur.first < row.start_utc ? cur.first : row.start_utc; cur.last = cur.last > end ? cur.last : end; }
          else merged.set(key, { process: '', dst: f.dst, host: null, port: Number(f.port ?? 0), proto: String(f.proto ?? 'tcp'), out: Number(f.bytes_out ?? 0), in: 0, conns: 0, first: row.start_utc, last: end });
        }
      }
      flows = [...merged.values()].sort((x, y) => y.out - x.out).slice(0, 500);
      source = flows.length ? 'summary' : 'none';
    }
    const dns = (db.prepare('SELECT name,sum(count) n FROM dns_details WHERE device_id=? AND slot>=? AND slot<? GROUP BY name ORDER BY n DESC LIMIT 300').all(id, a, b) as Array<{ name: string; n: number }>)
      .map((r) => ({ name: r.name, count: Number(r.n) }));
    const totals = flows.reduce((t, f) => ({ out: t.out + f.out, in: t.in + f.in, conns: t.conns + f.conns, flows: t.flows + 1 }), { out: 0, in: 0, conns: 0, flows: 0 });
    return { deviceId: id, from: iso(a), to: iso(b), source, flows, dns, totals };
  });
  app.get('/api/tls/ca.crt', async (_request, reply) => {
    if (!net) return reply.code(404).send({ error: 'Sertifika yok.' });
    return reply.header('content-type', 'application/x-x509-ca-cert').header('content-disposition', 'attachment; filename="izvelum-ca.crt"').send(net.caPem);
  });
  app.get('/api/admin/network', async (request, reply) => { requireAdmin(request); if (!net) return reply.code(404).send({ error: 'Ağ yönetimi bu modda kapalı.' }); return net.state(); });
  app.post('/api/admin/network', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', additionalProperties: false, required: ['bind', 'httpsPort', 'httpPort', 'names'], properties: {
    bind: { type: 'string', enum: ['all', 'ip'] }, address: { type: 'string', maxLength: 64 }, httpsPort: { type: 'integer' }, httpPort: { type: 'integer' }, names: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 253 } } } } } }, async (request, reply) => {
    const s = requireAdmin(request); if (!net) return reply.code(404).send({ error: 'Ağ yönetimi bu modda kapalı.' });
    const r = await net.apply(request.body, request.headers.host);
    audit(db, s, s.organizationId, 'network.apply_started', 'setting', 'network', { config: request.body });
    return r;
  });
  app.post('/api/network/confirm', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', additionalProperties: false, required: ['token'], properties: { token: { type: 'string', maxLength: 64 } } } } }, async (request, reply) => {
    if (!net || !(await net.confirm((request.body as { token: string }).token, request.socket.localPort))) return reply.code(404).send({ error: 'Onay bekleyen bir ağ değişikliği bulunamadı ya da süresi doldu.' });
    for (const org of orgs()) audit(db, null, org, 'network.confirmed', 'setting', 'network', { config: net.config });
    return { ok: true, urls: net.urls() };
  });
  app.post('/api/admin/tls/renew', async (request, reply) => {
    const s = requireAdmin(request); if (!net) return reply.code(404).send({ error: 'Ağ yönetimi bu modda kapalı.' });
    await net.renew(); audit(db, s, s.organizationId, 'tls.server_renewed', 'setting', 'tls');
    return net.state();
  });
  // Sunucu açılışında ve 5 dakikada bir: ajan cihazlarının olağan davranışını hesapla, alarmları kur.
  // Veri geldikçe de çalışır (ajan gönderiminden kısa süre sonra); süreli çalışma sessizleşen ajanı yakalar.
  const sweep = () => { for (const org of orgs()) { analyseAgents(db, org); evaluateAlerts(db, org); } };
  sweep();
  const sweepTimer = setInterval(() => { try { sweep(); } catch (error) { app.log.error(error, 'periyodik analiz başarısız'); } }, 5 * 60_000);
  sweepTimer.unref();
  app.addHook('onClose', async () => clearInterval(sweepTimer));
  app.get('/api/agents/health', async (request) => { if (request.session!.role !== 'admin') return []; return db.prepare(`SELECT a.id agentId,d.name device,a.status,a.last_sequence lastSequence,h.last_connection_utc lastConnectionUtc,h.dropped_event_count droppedEventCount,h.missing_sequence_count missingSequenceCount,h.data_completeness dataCompleteness FROM agents a JOIN devices d ON d.id=a.device_id LEFT JOIN agent_health h ON h.id=(SELECT id FROM agent_health WHERE agent_id=a.id ORDER BY id DESC LIMIT 1) ORDER BY d.name`).all(); });
  registerAgentRoutes(app, db, options.agentExe ?? '');
  registerReportRoutes(app, db);
  // Depolama: boyut, saklama süreleri, bakımı şimdi çalıştırma.
  app.get('/api/admin/storage', async (request) => { requireAdmin(request); return storageInfo(db, options.dbPath); });
  app.post('/api/admin/storage', { schema: { body: { type: 'object', additionalProperties: false, required: ['detailDays', 'summaryDays'], properties: { detailDays: { type: 'integer' }, summaryDays: { type: 'integer' } } } } }, async (request) => {
    const s = requireAdmin(request); const before = getRetention(db);
    const r = setRetention(db, request.body as { detailDays: number; summaryDays: number });
    audit(db, s, s.organizationId, 'storage.retention_changed', 'setting', 'storage', { before, after: r });
    return storageInfo(db, options.dbPath);
  });
  // Örnek verileri sil: yalnız sentetik cihazlar ve onlara bağlı kayıtlar; gerçek ajan verisi kalır.
  app.post('/api/admin/demo/remove', { schema: { body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: { const: 'SİL' } } } } }, async (request) => {
    const s = requireAdmin(request);
    const r = removeDemo(db);
    audit(db, s, s.organizationId, 'demo.removed', 'organization', s.organizationId, r);
    try { db.exec('PRAGMA incremental_vacuum'); } catch { /* boş alan bakımda geri kazanılır */ }
    return { ...r, storage: storageInfo(db, options.dbPath) };
  });
  // Tek cihazın verisini sil (KVKK silme talebi): yalnız erişimi iptal edilmiş ajan cihazları; önce iptal, sonra silme.
  app.post('/api/admin/devices/:id/delete', { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } },
    body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: { const: 'SİL' } } } } }, async (request, reply) => {
    const s = requireAdmin(request), id = (request.params as { id: number }).id;
    const dev = db.prepare(`SELECT d.name,(SELECT count(*) FROM agents a JOIN agent_credentials c ON c.agent_id=a.id WHERE a.device_id=d.id AND c.revoked_at_utc IS NULL) active
      FROM devices d WHERE d.id=? AND d.organization_id=?`).get(id, s.organizationId) as { name: string; active: number } | undefined;
    if (!dev) return reply.code(404).send({ error: 'Cihaz bulunamadı.' });
    if (Number(dev.active) > 0) return reply.code(409).send({ error: 'Önce cihazın ajanını iptal edin; çalışan ajanın verisi silinemez.' });
    const r = removeDevices(db, [id]);
    audit(db, s, s.organizationId, 'device.deleted', 'device', String(id), { name: dev.name, ...r });
    try { db.exec('PRAGMA incremental_vacuum'); } catch { /* boş alan bakımda geri kazanılır */ }
    return r;
  });
  app.post('/api/admin/storage/maintenance', { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (request) => {
    const s = requireAdmin(request); const report = runMaintenance(db);
    audit(db, s, s.organizationId, 'storage.maintenance', 'setting', 'storage', report);
    return storageInfo(db, options.dbPath);
  });
  if (options.maintenance) {
    const run = () => { try { const r = runMaintenance(db); app.log.info({ bakim: r }, 'Depolama bakımı tamamlandı.'); } catch (e) { app.log.error({ err: e }, 'Depolama bakımı başarısız.'); } };
    const first = setTimeout(run, 120_000), every = setInterval(run, 6 * 3_600_000);
    first.unref(); every.unref();
    app.addHook('onClose', async () => { clearTimeout(first); clearInterval(every); });
  }

  if (options.serveUi !== false) {
    await app.register(staticPlugin, { root: resolve(moduleDir, '../../frontend/dist'), prefix: '/' });
    await app.register(staticPlugin, { root: resolve(moduleDir, '../../../marka'), prefix: '/brand/', decorateReply: false });
    app.setNotFoundHandler((request, reply) => request.url.startsWith('/api/') ? reply.code(404).send({ error: 'API yolu bulunamadı.' }) : reply.sendFile('index.html'));
  }
  return app;
}

function persistTelemetry(db: DatabaseSync, event: TelemetryEvent, missingCount: number): void {
  const device = db.prepare('SELECT id,organization_id,site_id FROM devices WHERE external_id=?').get(event.deviceId) as {id:number;organization_id:number;site_id:number}|undefined;
  if (!device) throw Object.assign(new Error('Agent cihazı tanımlı değil.'), { statusCode: 422 });
  db.prepare(`INSERT INTO agents(id,organization_id,site_id,device_id,schema_version,platform,status,enrolled_at_utc,last_sequence) VALUES(?,?,?,?,?,'synthetic','test',?,?) ON CONFLICT(id) DO UPDATE SET last_sequence=max(last_sequence,excluded.last_sequence),status='test'`).run(event.agentId, device.organization_id, device.site_id, device.id, event.schemaVersion, event.timestamp, event.sequenceNumber);
  db.prepare('INSERT INTO agent_health(organization_id,site_id,agent_id,observed_at_utc,last_connection_utc,dropped_event_count,missing_sequence_count,data_completeness) VALUES(?,?,?,?,?,?,?,?)').run(device.organization_id, device.site_id, event.agentId, event.timestamp, new Date().toISOString(), event.droppedEventCount, missingCount, event.dataCompleteness);
  const retention = new Date(Date.now()+90*86_400_000).toISOString();
  if (event.eventType === 'device_identity') db.prepare('UPDATE devices SET last_seen_utc=max(last_seen_utc,?) WHERE id=?').run(event.timestamp, device.id);
  if (event.eventType === 'user_identity') {
    const externalId = event.userSid ?? event.username ?? event.eventId;
    db.prepare('INSERT OR IGNORE INTO users(organization_id,external_id,display_name,username,sid,domain,role,created_at_utc) VALUES(?,?,?,?,?,?,?,?)').run(device.organization_id, externalId, event.username ?? 'Bilinmeyen kullanıcı', event.username ?? null, event.userSid ?? null, event.domain ?? null, 'viewer', event.timestamp);
    const user = db.prepare('SELECT id FROM users WHERE organization_id=? AND external_id=?').get(device.organization_id, externalId) as {id:number};
    const exists = db.prepare('SELECT 1 ok FROM device_users WHERE device_id=? AND user_id=? AND valid_to_utc IS NULL').get(device.id,user.id);
    if (!exists) db.prepare('INSERT INTO device_users(organization_id,site_id,device_id,user_id,valid_from_utc,confidence) VALUES(?,?,?,?,?,?)').run(device.organization_id,device.site_id,device.id,user.id,event.timestamp,'unknown');
  }
  if (event.eventType === 'network') db.prepare(`INSERT OR IGNORE INTO network_flows(organization_id,site_id,device_id,agent_id,event_id,observed_at_utc,source_ip,destination_ip,source_port,destination_port,protocol,bytes_sent,bytes_received,data_completeness,retention_until_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(device.organization_id, device.site_id, device.id, event.agentId, event.eventId, event.timestamp, event.sourceIp ?? null, event.destinationIp ?? '', event.sourcePort ?? null, event.destinationPort ?? 0, event.protocol ?? '', event.bytesSent ?? null, event.bytesReceived ?? null, event.dataCompleteness, retention);
  if (event.eventType === 'dns') db.prepare('INSERT OR IGNORE INTO dns_queries(organization_id,site_id,device_id,agent_id,event_id,observed_at_utc,query,response,result_code,dns_server,retention_until_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(device.organization_id,device.site_id,device.id,event.agentId,event.eventId,event.timestamp,event.dnsQuery ?? '',event.dnsResponse ?? null,event.dnsResultCode ?? null,event.dnsServer ?? null,retention);
  if (event.eventType === 'dns_configuration') db.prepare('INSERT OR IGNORE INTO dns_configuration_changes(organization_id,site_id,device_id,agent_id,event_id,observed_at_utc,current_json,retention_until_utc) VALUES(?,?,?,?,?,?,?,?)').run(device.organization_id,device.site_id,device.id,event.agentId,event.eventId,event.timestamp,JSON.stringify({dnsServer:event.dnsServer ?? null}),retention);
  if (event.eventType === 'process') db.prepare('INSERT OR IGNORE INTO processes(organization_id,site_id,device_id,agent_id,event_id,observed_at_utc,process_name,process_id,username,user_sid,retention_until_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(device.organization_id,device.site_id,device.id,event.agentId,event.eventId,event.timestamp,event.processName ?? '',event.processId ?? 0,event.username ?? null,event.userSid ?? null,retention);
}
