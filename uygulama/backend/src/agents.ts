// Gerçek ajanlar: kayıt, kimlik doğrulama ve özet veri alma.
//
// 1. Yönetici bir kurulum anahtarı üretir (GPO ile bütün bilgisayarlara dağıtılır).
// 2. Ajan ilk açılışta POST /api/agent/v1/kayit ile kendini kaydeder; sunucu ona özel bir ajan anahtarı verir.
// 3. Ajan dakikada bir POST /api/agent/v1/telemetry ile 1 dakikalık özetleri gönderir (gzip olabilir).
//    Ham bağlantı gelmez: ajan aynı süreç + hedef + port için baytları toplar.
// Anahtarların yalnız SHA-256 özeti saklanır; ajan iptal edilince bir daha veri gönderemez.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { createGunzip } from 'node:zlib';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { createReadStream, statSync, readFileSync } from 'node:fs';
import { audit, requireAdmin } from './accounts.ts';
import { scheduleAlerts } from './alerts.ts';

export const AGENT_PUBLIC_API = ['/api/agent/v1/kayit', '/api/agent/v1/telemetry'];
/** Kurulum kodu ve ajan dosyası: bilgisayarlar oturumsuz indirir (içlerinde sır yoktur). */
export const AGENT_DOWNLOAD_API = ['/api/agent/v1/kur.ps1', '/api/agent/v1/ajan.exe', '/api/agent/v1/ajan.sha256'];

// Ajan dosyasının bilgisi; dosya değişmedikçe özet yeniden hesaplanmaz.
export type AgentBinary = { available: boolean; path: string; size: number; sha256: string | null; modifiedUtc: string | null };
let binCache: { key: string; sha256: string } | null = null;
export function agentBinary(path: string): AgentBinary {
  try {
    const st = statSync(path), key = `${path}|${st.size}|${st.mtimeMs}`;
    if (!st.isFile() || st.size < 1024) throw new Error('geçersiz');
    if (binCache?.key !== key) binCache = { key, sha256: createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase() };
    return { available: true, path, size: st.size, sha256: binCache.sha256, modifiedUtc: st.mtime.toISOString() };
  } catch { return { available: false, path, size: 0, sha256: null, modifiedUtc: null }; }
}

/**
 * Bilgisayarda çalışan kurulum betiği. Panelin verdiği tek satır $s (sunucu), $f (parmak izi), $k (kurulum anahtarı)
 * değişkenlerini ve sertifika denetimini kurup bunu indirir. Yalnız ASCII: WebClient sistem kod sayfasıyla okur.
 * Ajan kurulu, dosyası sunucudakiyle aynı ve aynı sunucuya bağlıysa hiçbir şey yapmaz. Dosya farklıysa yenisini kurar;
 * sunucu adresi ya da parmak izi değiştiyse (yeni sunucuya taşıma) ajan yeniden kaydolur.
 * Ajanın kendi güncellemesinde vazgeçtiği dosya (geri dönülen ya da daha eski sürüm) GPO ile yeniden kurulmaz.
 */
export const INSTALL_PS1 = [
  "$ErrorActionPreference = 'Stop'",
  "$exe = Join-Path $env:ProgramFiles 'IzvelumAjan\\izvelum-ajan.exe'",
  "$wc = New-Object Net.WebClient",
  "try { $want = $wc.DownloadString($s + '/api/agent/v1/ajan.sha256').Trim().ToUpper() }",
  "catch { throw ('Izvelum sunucusunda dagitilacak ajan dosyasi yok. Panelde Ajanlar ve depolama ekranina bak. (' + $_.Exception.Message + ')') }",
  "$svc = Get-Service IzvelumAjan -ErrorAction SilentlyContinue",
  "$cfg = $null; $cf = Join-Path $env:ProgramData 'IzvelumAjan\\ayar.json'",
  "if (Test-Path $cf) { try { $cfg = Get-Content $cf -Raw | ConvertFrom-Json } catch { $cfg = $null } }",
  "$same = $cfg -and $cfg.server -eq $s.TrimEnd('/') -and $cfg.caFingerprint -eq $f",
  "if ($same -and $svc -and (Test-Path $exe) -and (Get-FileHash $exe -Algorithm SHA256).Hash -eq $want) {",
  "  if ($svc.Status -ne 'Running') { Start-Service IzvelumAjan }",
  "  Write-Output 'Izvelum ajani kurulu ve guncel.'; return",
  "}",
  "$skip = $false; $uf = Join-Path $env:ProgramData 'IzvelumAjan\\guncelleme.json'",
  "if (Test-Path $uf) { try { $skip = @((Get-Content $uf -Raw | ConvertFrom-Json).skipped) -contains $want } catch { } }",
  "if ($same -and $svc -and $skip -and (Test-Path $exe)) {",
  "  if ($svc.Status -ne 'Running') { Start-Service IzvelumAjan }",
  "  Write-Output 'Izvelum ajani calisiyor. Sunucudaki surum bu bilgisayarda daha once denendi ya da daha eski; gecilmedi.'; return",
  "}",
  "$tmp = Join-Path $env:TEMP ('izvelum-ajan-' + [guid]::NewGuid().ToString('N') + '.exe')",
  "try {",
  "  $wc.DownloadFile($s + '/api/agent/v1/ajan.exe', $tmp)",
  "  if ((Get-FileHash $tmp -Algorithm SHA256).Hash -ne $want) { throw 'Indirilen ajan dosyasi bozuk (SHA-256 tutmadi).' }",
  "  & $tmp kur --sunucu $s --parmakizi $f --anahtar $k",
  "  if ($LASTEXITCODE) { throw ('Ajan kurulamadi, cikis kodu ' + $LASTEXITCODE) }",
  "} finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }",
  ""
].join('\r\n');

const SLOT = 900, now = () => new Date().toISOString();
/** IPv4 bağlantıları çift yığın soketinde ::ffff:1.2.3.4 olarak gelir; düz IPv4 olarak saklanır. */
export const plainIp = (ip: string) => ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const err = (statusCode: number, message: string, code?: string) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

type EnrollBody = { enrollmentKey: string; machineId: string; hostname: string; domain?: string; os?: string; agentVersion?: string; chassis?: 'laptop' | 'desktop' | 'server'; ips?: string[] };
export type AgentFlow = { p: string; d: string; h?: string; port: number; proto: string; o: number; i: number; c: number };
export type AgentWindow = { t: number; flows: AgentFlow[]; dns?: Array<{ n: string; c: number }> };
export type TelemetryBody = { seq: number; dropped?: number; hostname?: string; ips?: string[]; os?: string; agentVersion?: string; windows: AgentWindow[] };

const str = (max: number) => ({ type: 'string', minLength: 1, maxLength: max }) as const;
const u64 = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } as const;
const ipList = { type: 'array', maxItems: 32, items: { type: 'string', maxLength: 45 } } as const;
const enrollSchema = { type: 'object', additionalProperties: false, required: ['enrollmentKey', 'machineId', 'hostname'], properties: {
  enrollmentKey: str(128), machineId: str(128), hostname: str(255), domain: { type: 'string', maxLength: 255 }, os: { type: 'string', maxLength: 255 },
  agentVersion: { type: 'string', maxLength: 64 }, chassis: { type: 'string', enum: ['laptop', 'desktop', 'server'] }, ips: ipList } } as const;
const telemetrySchema = { type: 'object', additionalProperties: false, required: ['seq', 'windows'], properties: {
  seq: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, dropped: u64, hostname: { type: 'string', maxLength: 255 }, ips: ipList,
  os: { type: 'string', maxLength: 255 }, agentVersion: { type: 'string', maxLength: 64 },
  windows: { type: 'array', maxItems: 180, items: { type: 'object', additionalProperties: false, required: ['t', 'flows'], properties: {
    t: { type: 'integer', minimum: 0 },
    flows: { type: 'array', maxItems: 5000, items: { type: 'object', additionalProperties: false, required: ['p', 'd', 'port', 'proto', 'o', 'i', 'c'], properties: {
      p: str(260), d: str(45), h: { type: 'string', maxLength: 255 }, port: { type: 'integer', minimum: 0, maximum: 65535 }, proto: { type: 'string', enum: ['tcp', 'udp'] }, o: u64, i: u64, c: u64 } } },
    dns: { type: 'array', maxItems: 5000, items: { type: 'object', additionalProperties: false, required: ['n', 'c'], properties: { n: str(255), c: u64 } } }
  } } } } } as const;

type Cred = { agent_id: string; key_hash: string; revoked_at_utc: string | null; last_seq: number; device_id: number; organization_id: number; site_id: number };

/** "Bearer <ajanId>.<anahtar>" başlığını doğrular. */
function authAgent(db: DatabaseSync, req: FastifyRequest): Cred {
  const m = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,128})$/.exec(String(req.headers.authorization ?? ''));
  if (!m) throw err(401, 'Ajan kimliği yok.', 'unknown');
  const c = db.prepare(`SELECT c.agent_id,c.key_hash,c.revoked_at_utc,c.last_seq,a.device_id,a.organization_id,a.site_id
    FROM agent_credentials c JOIN agents a ON a.id=c.agent_id WHERE c.agent_id=?`).get(m[1]!) as Cred | undefined;
  if (!c || !sameHash(c.key_hash, sha(m[2]!))) throw err(401, 'Ajan tanınmadı.', 'unknown');
  if (c.revoked_at_utc) throw err(401, 'Bu ajan iptal edildi.', 'revoked');
  return c;
}

const kindOf = (b: { chassis?: string; os?: string }) => b.chassis === 'server' || /server/i.test(b.os ?? '') ? 'Sunucu' : b.chassis === 'laptop' ? 'Dizüstü' : 'İş istasyonu';
const firstIp = (ips?: string[]) => (ips ?? []).find((ip) => isIP(ip) && !/^(127\.|169\.254\.|::1$|fe80:)/i.test(ip)) ?? null;
/** Cihaz IP'si: ajanın bildirdiği adres, yoksa bağlantının geldiği adres (DHCP ile değişirse güncellenir). */
const deviceIp = (ips: string[] | undefined, conn: string) => firstIp(ips) ?? firstIp([conn]);

export function enrollAgent(db: DatabaseSync, b: EnrollBody, ip: string): { agentId: string; agentKey: string; intervalSec: number } {
  const key = db.prepare(`SELECT id,organization_id,site_id FROM agent_enrollment_keys WHERE key_hash=? AND revoked_at_utc IS NULL
    AND (expires_at_utc IS NULL OR expires_at_utc>?)`).get(sha(b.enrollmentKey), now()) as { id: number; organization_id: number; site_id: number } | undefined;
  if (!key) throw err(403, 'Kurulum anahtarı geçersiz, süresi dolmuş ya da iptal edilmiş.');
  const stamp = now(), externalId = 'ajan:' + b.machineId.toLowerCase(), agentKey = randomBytes(32).toString('base64url');
  db.exec('BEGIN IMMEDIATE');
  try {
    let dev = db.prepare('SELECT id,site_id FROM devices WHERE organization_id=? AND external_id=?').get(key.organization_id, externalId) as { id: number; site_id: number } | undefined;
    if (!dev) {
      const id = Number(db.prepare('INSERT INTO devices(organization_id,site_id,external_id,name,ip_address,kind,first_seen_utc,last_seen_utc) VALUES(?,?,?,?,?,?,?,?)')
        .run(key.organization_id, key.site_id, externalId, b.hostname, deviceIp(b.ips, ip), kindOf(b), stamp, stamp).lastInsertRowid);
      dev = { id, site_id: key.site_id };
    } else db.prepare('UPDATE devices SET name=?,ip_address=coalesce(?,ip_address),kind=?,last_seen_utc=? WHERE id=?').run(b.hostname, deviceIp(b.ips, ip), kindOf(b), stamp, dev.id);
    // Aynı bilgisayar yeniden kurulursa ajan kimliği korunur, eski anahtar geçersiz olur.
    const existing = db.prepare('SELECT id FROM agents WHERE organization_id=? AND device_id=?').get(key.organization_id, dev.id) as { id: string } | undefined;
    // İptal edilmiş ajan kurulum anahtarıyla kendini yeniden kaydedemez; yönetici ekrandan geri almalı.
    if (existing && (db.prepare('SELECT 1 x FROM agent_credentials WHERE agent_id=? AND revoked_at_utc IS NOT NULL').get(existing.id))) throw err(403, 'Bu bilgisayarın ajanı iptal edilmiş. Yönetici ekranından geri alınmalı.', 'revoked');
    const agentId = existing?.id ?? randomUUID();
    if (existing) db.prepare("UPDATE agents SET status='aktif',platform=?,enrolled_at_utc=? WHERE id=?").run(b.os ?? 'windows', stamp, agentId);
    else db.prepare("INSERT INTO agents(id,organization_id,site_id,device_id,schema_version,platform,status,enrolled_at_utc) VALUES(?,?,?,?,'agent-v1',?,'aktif',?)")
      .run(agentId, key.organization_id, dev.site_id, dev.id, b.os ?? 'windows', stamp);
    db.prepare(`INSERT INTO agent_credentials(agent_id,key_hash,enrollment_key_id,created_at_utc,last_ip,agent_version,os,hostname) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(agent_id) DO UPDATE SET key_hash=excluded.key_hash,enrollment_key_id=excluded.enrollment_key_id,created_at_utc=excluded.created_at_utc,
      revoked_at_utc=NULL,last_seq=0,last_ip=excluded.last_ip,agent_version=excluded.agent_version,os=excluded.os,hostname=excluded.hostname`)
      .run(agentId, sha(agentKey), key.id, stamp, ip, b.agentVersion ?? null, b.os ?? null, b.hostname);
    db.prepare('UPDATE agent_enrollment_keys SET use_count=use_count+1,last_used_utc=? WHERE id=?').run(stamp, key.id);
    db.prepare("INSERT INTO audit_logs(organization_id,site_id,actor_type,actor_id,action,entity_type,entity_id,occurred_at_utc,metadata_json) VALUES(?,?,'agent',?,?,?,?,?,?)")
      .run(key.organization_id, dev.site_id, agentId, existing ? 'agent.reenrolled' : 'agent.enrolled', 'device', String(dev.id), stamp, JSON.stringify({ hostname: b.hostname, ip, enrollmentKeyId: key.id }));
    db.exec('COMMIT');
    return { agentId, agentKey: `${agentId}.${agentKey}`, intervalSec: 60 };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** 1 dakikalık pencereleri 15 dakikalık dilimlere toplar: ayrıntı tablosu + cihaz özeti. */
export function ingestTelemetry(db: DatabaseSync, c: Cred, b: TelemetryBody, ip: string): { accepted: number; duplicate: boolean } {
  if (b.seq <= c.last_seq) return { accepted: 0, duplicate: true };   // Ajan yanıtı alamayıp tekrar gönderdi.
  const nowSec = Math.floor(Date.now() / 1000), oldest = nowSec - 30 * 86_400;
  const flowUp = db.prepare(`INSERT INTO flow_details(device_id,slot,process,dst,port,proto,host,bytes_out,bytes_in,conns) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET bytes_out=bytes_out+excluded.bytes_out,bytes_in=bytes_in+excluded.bytes_in,conns=conns+excluded.conns,host=coalesce(excluded.host,host)`);
  const dnsUp = db.prepare('INSERT INTO dns_details(device_id,slot,name,count) VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET count=count+excluded.count');
  const top = db.prepare(`SELECT dst,proto,port,max(host) host,sum(bytes_out) bytes_out FROM flow_details WHERE device_id=? AND slot=? GROUP BY dst,proto,port ORDER BY 5 DESC LIMIT 10`);
  const progUp = db.prepare(`INSERT INTO device_programs(device_id,process,first_slot,last_slot) VALUES(?,?,?,?)
    ON CONFLICT DO UPDATE SET first_slot=min(first_slot,excluded.first_slot),last_slot=max(last_slot,excluded.last_slot)`);
  const updSlot = db.prepare('UPDATE time_intervals SET bytes_out=coalesce(bytes_out,0)+?,flows_json=?,complete=1 WHERE device_id=? AND start_utc=?');
  const insSlot = db.prepare('INSERT INTO time_intervals(organization_id,site_id,device_id,start_utc,complete,bytes_out,flows_json) VALUES(?,?,?,?,1,?,?)');
  const added = new Map<number, number>();
  let accepted = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const w of b.windows) {
      if (w.t > nowSec + 300 || w.t < oldest) continue;   // Saati bozuk ya da çok eski pencere
      const slot = w.t - (w.t % SLOT);
      let sum = added.get(slot) ?? 0;
      for (const f of w.flows) {
        if (!isIP(f.d)) continue;
        flowUp.run(c.device_id, slot, f.p.toLowerCase(), f.d, f.port, f.proto, f.h || null, f.o, f.i, f.c);
        progUp.run(c.device_id, f.p.toLowerCase(), slot, slot);
        sum += f.o; accepted += 1;
      }
      for (const d of w.dns ?? []) dnsUp.run(c.device_id, slot, d.n.toLowerCase(), d.c);
      added.set(slot, sum);
    }
    for (const [slot, sum] of added) {
      const start = new Date(slot * 1000).toISOString();
      const flows = JSON.stringify((top.all(c.device_id, slot) as Array<{ dst: string; proto: string; port: number; host: string | null; bytes_out: number }>)
        .map((f) => ({ dst: f.dst, proto: f.proto, port: f.port, bytes_out: Number(f.bytes_out), ...(f.host ? { host: f.host } : {}) })));
      if (!Number(updSlot.run(sum, flows, c.device_id, start).changes))
        insSlot.run(c.organization_id, c.site_id, c.device_id, start, sum, flows);
    }
    const stamp = now();
    db.prepare(`UPDATE agent_credentials SET last_seq=?,last_seen_utc=?,last_ip=?,dropped_total=dropped_total+?,
      agent_version=coalesce(?,agent_version),os=coalesce(?,os),hostname=coalesce(?,hostname) WHERE agent_id=?`)
      .run(b.seq, stamp, ip, b.dropped ?? 0, b.agentVersion ?? null, b.os ?? null, b.hostname ?? null, c.agent_id);
    db.prepare('UPDATE devices SET last_seen_utc=?,ip_address=coalesce(?,ip_address),name=coalesce(?,name) WHERE id=?').run(stamp, deviceIp(b.ips, ip), b.hostname ?? null, c.device_id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { accepted, duplicate: false };
}

export function registerAgentRoutes(app: FastifyInstance, db: DatabaseSync, agentExe = ''): void {
  // Tek satırlık kurulum: bilgisayar betiği ve ajanı doğrudan İzvelum'dan indirir. TLS kök parmak iziyle doğrulanır.
  const missing = () => err(404, 'Ajan dosyası sunucuda yok. Güncelleme görevi GitHub Releases\'ten indirir ya da dosyayı elle koy.', 'agent_binary_missing');
  app.get('/api/agent/v1/kur.ps1', async (_req, reply) => reply.type('text/plain; charset=utf-8').header('cache-control', 'no-store').send(INSTALL_PS1));
  app.get('/api/agent/v1/ajan.sha256', async (_req, reply) => {
    const b = agentBinary(agentExe); if (!b.available) throw missing();
    return reply.type('text/plain; charset=utf-8').header('cache-control', 'no-store').send(b.sha256);
  });
  app.get('/api/agent/v1/ajan.exe', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const b = agentBinary(agentExe); if (!b.available) throw missing();
    return reply.type('application/octet-stream').header('content-length', b.size).header('x-sha256', b.sha256)
      .header('content-disposition', 'attachment; filename="izvelum-ajan.exe"').header('cache-control', 'no-store').send(createReadStream(b.path));
  });
  app.get('/api/admin/agent-binary', async (req) => { requireAdmin(req); const b = agentBinary(agentExe); return { ...b, path: b.path }; });

  app.post('/api/agent/v1/kayit', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { body: enrollSchema } },
    async (req) => enrollAgent(db, req.body as EnrollBody, plainIp(req.ip)));

  app.post('/api/agent/v1/telemetry', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, bodyLimit: 4 * 1024 * 1024, schema: { body: telemetrySchema },
    // gzip gövde açılır; boyut sınırı açılmış veri üzerinde uygulanır (sıkıştırma bombasına karşı).
    preParsing: async (req, _reply, payload) => {
      if (String(req.headers['content-encoding'] ?? '').toLowerCase() !== 'gzip') return payload;
      delete req.headers['content-length'];
      return payload.pipe(createGunzip());
    }
  }, async (req) => {
    const cred = authAgent(db, req);
    const r = ingestTelemetry(db, cred, req.body as TelemetryBody, plainIp(req.ip));
    if (r.accepted) scheduleAlerts(db, cred.organization_id);
    return { ok: true, ...r, config: { intervalSec: 60 } };
  });

  // Yönetim: kurulum anahtarları ve ajan listesi.
  // İptal edilen ya da süresi dolan anahtar tutulmaz: onunla kurulan ajanlar etkilenmez (bağlantı NULL olur), kayıt denetim günlüğünde kalır.
  const purgeKeys = (org: number) => db.prepare('DELETE FROM agent_enrollment_keys WHERE organization_id=? AND (revoked_at_utc IS NOT NULL OR (expires_at_utc IS NOT NULL AND expires_at_utc<=?))').run(org, now());
  app.get('/api/admin/agent-keys', async (req) => {
    const s = requireAdmin(req);
    purgeKeys(s.organizationId);
    return db.prepare(`SELECT k.id,k.name,k.prefix,s.name site,k.created_at_utc createdAtUtc,k.expires_at_utc expiresAtUtc,k.revoked_at_utc revokedAtUtc,
      k.use_count useCount,k.last_used_utc lastUsedUtc FROM agent_enrollment_keys k JOIN sites s ON s.id=k.site_id WHERE k.organization_id=? ORDER BY k.id DESC`).all(s.organizationId);
  });
  app.post('/api/admin/agent-keys', { schema: { body: { type: 'object', additionalProperties: false, required: ['name'], properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 }, siteId: { type: 'integer', minimum: 1 }, expiresDays: { type: 'integer', minimum: 1, maximum: 3650 } } } } }, async (req) => {
    const s = requireAdmin(req), b = req.body as { name: string; siteId?: number; expiresDays?: number };
    // Bölge seçilmezse cihazlar "Tanımsız" bölgesine eklenir (yoksa oluşturulur).
    if (!b.siteId) db.prepare("INSERT INTO sites(organization_id,name,timezone,created_at_utc) VALUES(?,'Tanımsız','Europe/Istanbul',?) ON CONFLICT DO NOTHING").run(s.organizationId, now());
    const site = (b.siteId ? db.prepare('SELECT id FROM sites WHERE id=? AND organization_id=?').get(b.siteId, s.organizationId)
      : db.prepare("SELECT id FROM sites WHERE organization_id=? AND name='Tanımsız'").get(s.organizationId)) as { id: number } | undefined;
    if (!site) throw err(400, 'Bölge bulunamadı.');
    const key = 'izv_' + randomBytes(32).toString('base64url');
    const expires = b.expiresDays ? new Date(Date.now() + b.expiresDays * 86_400_000).toISOString() : null;
    const id = Number(db.prepare('INSERT INTO agent_enrollment_keys(organization_id,site_id,name,key_hash,prefix,created_by,created_at_utc,expires_at_utc) VALUES(?,?,?,?,?,?,?,?)')
      .run(s.organizationId, site.id, b.name.trim(), sha(key), key.slice(0, 10), s.accountId, now(), expires).lastInsertRowid);
    audit(db, s, s.organizationId, 'agent_key.created', 'agent_key', id, { name: b.name, siteId: site.id, expires });
    return { id, key };   // Anahtar yalnız bu yanıtta görünür.
  });
  // İptal: anahtar silinir, onunla yeni kurulum yapılamaz. Kurulu ajanlar kendi anahtarlarıyla çalışmaya devam eder.
  const removeKey = async (req: FastifyRequest) => {
    const s = requireAdmin(req), id = (req.params as { id: number }).id;
    const k = db.prepare('SELECT name FROM agent_enrollment_keys WHERE id=? AND organization_id=?').get(id, s.organizationId) as { name: string } | undefined;
    if (!k) throw err(404, 'Anahtar bulunamadı.');
    db.prepare('DELETE FROM agent_enrollment_keys WHERE id=?').run(id);
    audit(db, s, s.organizationId, 'agent_key.revoked', 'agent_key', id, { name: k.name });
    return { ok: true };
  };
  const idParams = { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } } } };
  app.post('/api/admin/agent-keys/:id/revoke', idParams, removeKey);
  app.post('/api/admin/agent-keys/:id/delete', idParams, removeKey);
  app.get('/api/admin/agents', async (req) => {
    const s = requireAdmin(req), online = new Date(Date.now() - 3 * 60_000).toISOString();
    return (db.prepare(`SELECT a.id agentId,d.id deviceId,d.name device,d.ip_address ip,s.name site,c.hostname,c.os,c.agent_version agentVersion,
      c.last_seen_utc lastSeenUtc,c.last_ip lastIp,c.dropped_total droppedTotal,c.created_at_utc enrolledAtUtc,c.revoked_at_utc revokedAtUtc
      FROM agent_credentials c JOIN agents a ON a.id=c.agent_id JOIN devices d ON d.id=a.device_id JOIN sites s ON s.id=a.site_id
      WHERE a.organization_id=? ORDER BY d.name`).all(s.organizationId) as Array<Record<string, unknown>>)
      .map((r) => ({ ...r, lastIp: typeof r.lastIp === 'string' ? plainIp(r.lastIp) : r.lastIp, status: r.revokedAtUtc ? 'iptal' : r.lastSeenUtc && String(r.lastSeenUtc) >= online ? 'çevrimiçi' : 'çevrimdışı' }));
  });
  app.post('/api/admin/agents/:id/restore', { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[0-9a-f-]{36}$' } } } } }, async (req) => {
    const s = requireAdmin(req), id = (req.params as { id: string }).id;
    const n = db.prepare('UPDATE agent_credentials SET revoked_at_utc=NULL WHERE agent_id=? AND revoked_at_utc IS NOT NULL AND agent_id IN (SELECT id FROM agents WHERE organization_id=?)').run(id, s.organizationId).changes;
    if (!n) throw err(404, 'İptal edilmiş ajan bulunamadı.');
    db.prepare("UPDATE agents SET status='aktif' WHERE id=?").run(id);
    audit(db, s, s.organizationId, 'agent.restored', 'agent', id);
    return { ok: true };
  });
  app.post('/api/admin/agents/:id/revoke', { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[0-9a-f-]{36}$' } } } } }, async (req) => {
    const s = requireAdmin(req), id = (req.params as { id: string }).id;
    const n = db.prepare('UPDATE agent_credentials SET revoked_at_utc=? WHERE agent_id=? AND revoked_at_utc IS NULL AND agent_id IN (SELECT id FROM agents WHERE organization_id=?)').run(now(), id, s.organizationId).changes;
    if (!n) throw err(404, 'Ajan bulunamadı.');
    db.prepare("UPDATE agents SET status='iptal' WHERE id=?").run(id);
    audit(db, s, s.organizationId, 'agent.revoked', 'agent', id);
    return { ok: true };
  });
}
