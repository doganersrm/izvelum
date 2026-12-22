// Hesaplar, oturumlar, iki adımlı doğrulama, cihaz grupları, atamalar, alarm kuralları ve bildirimler.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import type { AccountSummary, AlertKind, AlertRule, AuthState, DeviceGroup, Me, Notice, NoticesResponse, Role, Severity } from '../../shared/contracts.ts';
import { hashPassword, verifyPassword, passwordProblem, newToken, tokenId, newTotpSecret, verifyTotp, otpauthUrl } from './security.ts';
import { evaluateAlerts, normalizeParams, toRule, KINDS, DEFAULT_RULES } from './alerts.ts';
import { checkSetupToken, clearSetupToken } from './settings.ts';

export type Session = { sid: string; accountId: number; organizationId: number; role: Role; username: string; displayName: string; mfaPending: boolean; mustChange: boolean };
declare module 'fastify' { interface FastifyRequest { session: Session | null } }

const COOKIE = 'izvelum_session';
const SESSION_MS = 12 * 3_600_000, IDLE_MS = 2 * 3_600_000, LOCK_MS = 15 * 60_000, MAX_FAILS = 5;
const now = () => new Date().toISOString();
const err = (statusCode: number, message: string, code?: string) => Object.assign(new Error(message), { statusCode, code });
const cookieValue = (header: string | undefined, name: string) => {
  for (const part of (header ?? '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return v.join('='); }
  return undefined;
};
// HTTPS üzerinden çalışırken çerezler yalnız şifreli bağlantıda gönderilir.
let secureFlag = '';
const setSessionCookie = (reply: FastifyReply, token: string | null) =>
  reply.header('Set-Cookie', token ? `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secureFlag}` : `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag}`);
// Bilinmeyen kullanıcı adında da aynı sürede yanıt vermek için sabit bir özet.
let dummyHash: Promise<string> | null = null;

type AccountRow = {
  id: number; organization_id: number; username: string; display_name: string; email: string | null; role: Role; password_hash: string;
  must_change_password: number; totp_secret: string | null; totp_enabled: number; totp_pending: string | null; totp_last_step: number;
  avatar: string | null; active: number; failed_logins: number; locked_until_utc: string | null; last_login_utc: string | null;
};
const toMe = (a: AccountRow): Me => ({ id: a.id, username: a.username, displayName: a.display_name, email: a.email, role: a.role, avatar: a.avatar, mfaEnabled: a.totp_enabled === 1, mustChangePassword: a.must_change_password === 1 });

/** Hesabın görebileceği cihazlar; yönetici için null (tümü). */
export function visibleDevices(db: DatabaseSync, s: Session): Set<number> | null {
  if (s.role === 'admin') return null;
  const rows = db.prepare(`SELECT device_id FROM account_devices WHERE account_id=?
    UNION SELECT m.device_id FROM account_groups g JOIN device_group_members m ON m.group_id=g.group_id WHERE g.account_id=?`).all(s.accountId, s.accountId) as Array<{ device_id: number }>;
  return new Set(rows.map((r) => r.device_id));
}

export function audit(db: DatabaseSync, s: { organizationId: number; accountId: number } | null, orgId: number, action: string, entityType: string, entityId: string | number, meta: Record<string, unknown> = {}): void {
  db.prepare('INSERT INTO audit_logs(organization_id,actor_type,actor_id,action,entity_type,entity_id,occurred_at_utc,metadata_json) VALUES(?,?,?,?,?,?,?,?)')
    .run(s?.organizationId ?? orgId, s ? 'account' : 'anonymous', String(s?.accountId ?? '-'), action, entityType, String(entityId), now(), JSON.stringify(meta));
}

/** Çerezden oturumu çözer. Süresi dolmuş, boşta kalmış ya da pasif hesaba ait oturum geçersizdir. */
export function resolveSession(db: DatabaseSync, cookieHeader: string | undefined): Session | null {
  const token = cookieValue(cookieHeader, COOKIE);
  if (!token) return null;
  const sid = tokenId(token);
  const row = db.prepare(`SELECT s.id sid,s.mfa_pending,s.expires_at_utc,s.last_seen_utc,a.id,a.organization_id,a.role,a.username,a.display_name,a.active,a.must_change_password
    FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.id=?`).get(sid) as { sid: string; mfa_pending: number; expires_at_utc: string; last_seen_utc: string; id: number; organization_id: number; role: Role; username: string; display_name: string; active: number; must_change_password: number } | undefined;
  if (!row) return null;
  const t = Date.now();
  if (row.active !== 1 || Date.parse(row.expires_at_utc) < t || t - Date.parse(row.last_seen_utc) > IDLE_MS) { db.prepare('DELETE FROM sessions WHERE id=?').run(sid); return null; }
  if (t - Date.parse(row.last_seen_utc) > 60_000) db.prepare('UPDATE sessions SET last_seen_utc=? WHERE id=?').run(now(), sid);
  return { sid, accountId: row.id, organizationId: row.organization_id, role: row.role, username: row.username, displayName: row.display_name, mfaPending: row.mfa_pending === 1, mustChange: row.must_change_password === 1 };
}

function startSession(db: DatabaseSync, reply: FastifyReply, accountId: number, mfaPending: boolean): void {
  const token = newToken(), stamp = now();
  db.prepare('DELETE FROM sessions WHERE expires_at_utc<?').run(stamp);
  db.prepare('INSERT INTO sessions(id,account_id,mfa_pending,created_at_utc,expires_at_utc,last_seen_utc) VALUES(?,?,?,?,?,?)')
    .run(tokenId(token), accountId, mfaPending ? 1 : 0, stamp, new Date(Date.now() + SESSION_MS).toISOString(), stamp);
  setSessionCookie(reply, token);
}

const account = (db: DatabaseSync, id: number) => db.prepare('SELECT * FROM accounts WHERE id=?').get(id) as AccountRow | undefined;
const need = (req: FastifyRequest): Session => { if (!req.session || req.session.mfaPending) throw err(401, 'Oturum açman gerekiyor.', 'auth_required'); return req.session; };
const admin = (req: FastifyRequest): Session => { const s = need(req); if (s.role !== 'admin') throw err(403, 'Bu işlem için yönetici yetkisi gerekiyor.'); return s; };
const activeAdmins = (db: DatabaseSync, org: number) => Number((db.prepare("SELECT count(*) n FROM accounts WHERE organization_id=? AND role='admin' AND active=1").get(org) as { n: number }).n);

const usernameRe = /^[A-Za-z0-9._-]{3,32}$/, emailRe = /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,}$/;
const avatarRe = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
function checkProfile(b: { displayName?: string; email?: string | null; avatar?: string | null }): void {
  if (b.displayName !== undefined && !b.displayName.trim()) throw err(400, 'Görünen ad boş olamaz.');
  if (b.email && !emailRe.test(b.email)) throw err(400, 'E-posta adresi geçerli değil.');
  if (b.avatar && (!avatarRe.test(b.avatar) || b.avatar.length > 200_000)) throw err(400, 'Profil fotoğrafı PNG, JPEG veya WEBP olmalı ve 150 KB’ı aşmamalı.');
}
const idList = { type: 'array', maxItems: 5000, items: { type: 'integer', minimum: 1 } } as const;
const severities: Severity[] = ['Düşük', 'Orta', 'Yüksek'];
const tight = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } } as const;

export { admin as requireAdmin };
export function registerAccountRoutes(app: FastifyInstance, db: DatabaseSync, opts: { secure?: boolean; onSetupDone?: () => void } = {}): void {
  secureFlag = opts.secure ? '; Secure' : '';
  dummyHash ??= hashPassword('izvelum-zamanlama-dengesi-0');
  const orgId = () => Number((db.prepare('SELECT id FROM organizations ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id ?? 0);
  const hasAccounts = () => Number((db.prepare('SELECT count(*) n FROM accounts').get() as { n: number }).n) > 0;

  app.get('/api/auth/state', async (req): Promise<AuthState> => {
    const s = req.session, a = s ? account(db, s.accountId) : undefined;
    return { setupRequired: !hasAccounts(), mfaRequired: !!s?.mfaPending, account: s && !s.mfaPending && a ? toMe(a) : null };
  });

  // Tek kullanımlık kurulum şifresi: sunucu konsolunda ve data/kurulum-sifresi.txt dosyasında yazar.
  app.post('/api/auth/setup/check', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['setupToken'], properties: { setupToken: { type: 'string', maxLength: 64 } } } } }, async (req) => {
    if (hasAccounts()) throw err(409, 'Kurulum zaten tamamlanmış.');
    if (!checkSetupToken(db, (req.body as { setupToken: string }).setupToken)) { audit(db, null, orgId(), 'setup.token_rejected', 'setup', 'token'); throw err(401, 'Kurulum şifresi yanlış.'); }
    return { ok: true };
  });
  app.post('/api/auth/setup', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['setupToken', 'username', 'displayName', 'password'], properties: { setupToken: { type: 'string', maxLength: 64 }, username: { type: 'string' }, displayName: { type: 'string', maxLength: 64 }, password: { type: 'string', maxLength: 128 } } } } }, async (req, reply) => {
    const b = req.body as { setupToken: string; username: string; displayName: string; password: string };
    if (hasAccounts()) throw err(409, 'Kurulum zaten tamamlanmış.');
    if (!checkSetupToken(db, b.setupToken)) { audit(db, null, orgId(), 'setup.token_rejected', 'setup', 'token'); throw err(401, 'Kurulum şifresi yanlış.'); }
    if (!usernameRe.test(b.username)) throw err(400, 'Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullanılabilir.');
    checkProfile(b); const problem = passwordProblem(b.password); if (problem) throw err(400, problem);
    const hash = await hashPassword(b.password), org = orgId(), stamp = now();
    if (!org) throw err(409, 'Kuruluş verisi hazır değil.');
    db.exec('BEGIN IMMEDIATE');
    let id = 0;
    try {
      if (hasAccounts()) throw err(409, 'Kurulum zaten tamamlanmış.');
      id = Number(db.prepare('INSERT INTO accounts(organization_id,username,display_name,role,password_hash,created_at_utc,updated_at_utc,last_login_utc) VALUES(?,?,?,?,?,?,?,?)').run(org, b.username, b.displayName.trim(), 'admin', hash, stamp, stamp, stamp).lastInsertRowid);
      const rule = db.prepare('INSERT INTO alert_rules(organization_id,name,kind,params_json,severity,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,?)');
      if (!Number((db.prepare('SELECT count(*) n FROM alert_rules WHERE organization_id=?').get(org) as { n: number }).n))
        for (const r of DEFAULT_RULES) rule.run(org, r.name, r.kind, JSON.stringify(normalizeParams(r.kind, r.params)), r.severity, stamp, stamp);
      audit(db, { organizationId: org, accountId: id }, org, 'setup.admin_created', 'account', id);
      clearSetupToken(db);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    opts.onSetupDone?.();
    evaluateAlerts(db, org);
    startSession(db, reply, id, false);
    return { account: toMe(account(db, id)!) };
  });

  app.post('/api/auth/login', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['username', 'password'], properties: { username: { type: 'string', maxLength: 64 }, password: { type: 'string', maxLength: 128 } } } } }, async (req, reply) => {
    const b = req.body as { username: string; password: string };
    const a = db.prepare('SELECT * FROM accounts WHERE username=? AND active=1').get(b.username.trim()) as AccountRow | undefined;
    const fail = 'Kullanıcı adı veya şifre hatalı.';
    if (!a) { await verifyPassword(b.password, await dummyHash!); audit(db, null, orgId(), 'auth.login_failed', 'account', b.username.slice(0, 32)); throw err(401, fail); }
    if (a.locked_until_utc && Date.parse(a.locked_until_utc) > Date.now()) {
      const min = Math.ceil((Date.parse(a.locked_until_utc) - Date.now()) / 60_000);
      throw err(423, `Çok sayıda hatalı deneme. Hesap ${min} dakika kilitli.`);
    }
    if (!(await verifyPassword(b.password, a.password_hash))) {
      const fails = a.failed_logins + 1, lock = fails >= MAX_FAILS;
      db.prepare('UPDATE accounts SET failed_logins=?,locked_until_utc=? WHERE id=?').run(lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MS).toISOString() : a.locked_until_utc, a.id);
      audit(db, null, a.organization_id, lock ? 'auth.locked' : 'auth.login_failed', 'account', a.id);
      throw err(401, lock ? 'Çok sayıda hatalı deneme. Hesap 15 dakika kilitlendi.' : fail);
    }
    db.prepare('UPDATE accounts SET failed_logins=0,locked_until_utc=NULL WHERE id=?').run(a.id);
    const mfa = a.totp_enabled === 1;
    if (!mfa) { db.prepare('UPDATE accounts SET last_login_utc=? WHERE id=?').run(now(), a.id); audit(db, { organizationId: a.organization_id, accountId: a.id }, a.organization_id, 'auth.login', 'account', a.id); }
    startSession(db, reply, a.id, mfa);
    return mfa ? { mfaRequired: true } : { account: toMe(account(db, a.id)!) };
  });

  app.post('/api/auth/mfa', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', maxLength: 12 } } } } }, async (req, reply) => {
    const s = req.session; if (!s?.mfaPending) throw err(401, 'Önce kullanıcı adı ve şifreyle giriş yap.');
    const a = account(db, s.accountId)!;
    if (a.locked_until_utc && Date.parse(a.locked_until_utc) > Date.now()) throw err(423, 'Çok sayıda hatalı deneme. Hesap geçici olarak kilitli.');
    const step = a.totp_secret ? verifyTotp(a.totp_secret, (req.body as { code: string }).code, a.totp_last_step) : null;
    if (step === null) {
      const fails = a.failed_logins + 1, lock = fails >= MAX_FAILS;
      db.prepare('UPDATE accounts SET failed_logins=?,locked_until_utc=? WHERE id=?').run(lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MS).toISOString() : null, a.id);
      if (lock) { db.prepare('DELETE FROM sessions WHERE id=?').run(s.sid); setSessionCookie(reply, null); }
      audit(db, null, a.organization_id, 'auth.mfa_failed', 'account', a.id);
      throw err(401, lock ? 'Çok sayıda hatalı deneme. Hesap 15 dakika kilitlendi.' : 'Doğrulama kodu hatalı ya da süresi geçmiş.');
    }
    db.prepare('UPDATE accounts SET failed_logins=0,totp_last_step=?,last_login_utc=? WHERE id=?').run(step, now(), a.id);
    db.prepare('DELETE FROM sessions WHERE id=?').run(s.sid);
    startSession(db, reply, a.id, false);
    audit(db, { organizationId: a.organization_id, accountId: a.id }, a.organization_id, 'auth.login', 'account', a.id, { mfa: true });
    return { account: toMe(account(db, a.id)!) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.session) db.prepare('DELETE FROM sessions WHERE id=?').run(req.session.sid);
    setSessionCookie(reply, null); return { ok: true };
  });

  // --- Profil ---
  app.get('/api/me', async (req) => toMe(account(db, need(req).accountId)!));
  app.patch('/api/me', { schema: { body: { type: 'object', additionalProperties: false, properties: { displayName: { type: 'string', maxLength: 64 }, email: { type: ['string', 'null'], maxLength: 120 }, avatar: { type: ['string', 'null'], maxLength: 200000 } } } } }, async (req) => {
    const s = need(req), b = req.body as { displayName?: string; email?: string | null; avatar?: string | null };
    checkProfile(b);
    const a = account(db, s.accountId)!;
    db.prepare('UPDATE accounts SET display_name=?,email=?,avatar=?,updated_at_utc=? WHERE id=?').run(b.displayName?.trim() ?? a.display_name, b.email === undefined ? a.email : b.email || null, b.avatar === undefined ? a.avatar : b.avatar, now(), s.accountId);
    audit(db, s, s.organizationId, 'account.profile_updated', 'account', s.accountId, { avatar: b.avatar !== undefined });
    return toMe(account(db, s.accountId)!);
  });
  app.post('/api/me/password', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['current', 'next'], properties: { current: { type: 'string', maxLength: 128 }, next: { type: 'string', maxLength: 128 } } } } }, async (req) => {
    const s = need(req), b = req.body as { current: string; next: string }, a = account(db, s.accountId)!;
    if (!(await verifyPassword(b.current, a.password_hash))) throw err(400, 'Mevcut şifre hatalı.');
    const problem = passwordProblem(b.next); if (problem) throw err(400, problem);
    if (b.next === b.current) throw err(400, 'Yeni şifre eskisiyle aynı olamaz.');
    db.prepare('UPDATE accounts SET password_hash=?,must_change_password=0,updated_at_utc=? WHERE id=?').run(await hashPassword(b.next), now(), s.accountId);
    db.prepare('DELETE FROM sessions WHERE account_id=? AND id!=?').run(s.accountId, s.sid);
    audit(db, s, s.organizationId, 'account.password_changed', 'account', s.accountId);
    return toMe(account(db, s.accountId)!);
  });
  app.post('/api/me/mfa/setup', async (req) => {
    const s = need(req), secret = newTotpSecret(), url = otpauthUrl(secret, s.username);
    db.prepare('UPDATE accounts SET totp_pending=? WHERE id=?').run(secret, s.accountId);
    const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#0b2525', light: '#ffffff' } });
    return { secret, url, qr: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') };
  });
  app.post('/api/me/mfa/enable', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', maxLength: 12 } } } } }, async (req) => {
    const s = need(req), a = account(db, s.accountId)!;
    if (!a.totp_pending) throw err(400, 'Önce QR kodunu oluştur.');
    const step = verifyTotp(a.totp_pending, (req.body as { code: string }).code, 0);
    if (step === null) throw err(400, 'Kod doğrulanamadı. Uygulamadaki güncel 6 haneli kodu gir; telefonun saatinin doğru olduğundan emin ol.');
    db.prepare('UPDATE accounts SET totp_secret=totp_pending,totp_pending=NULL,totp_enabled=1,totp_last_step=?,updated_at_utc=? WHERE id=?').run(step, now(), s.accountId);
    audit(db, s, s.organizationId, 'account.mfa_enabled', 'account', s.accountId);
    return toMe(account(db, s.accountId)!);
  });
  app.post('/api/me/mfa/disable', { ...tight, schema: { body: { type: 'object', additionalProperties: false, required: ['password'], properties: { password: { type: 'string', maxLength: 128 } } } } }, async (req) => {
    const s = need(req), a = account(db, s.accountId)!;
    if (!(await verifyPassword((req.body as { password: string }).password, a.password_hash))) throw err(400, 'Şifre hatalı.');
    db.prepare('UPDATE accounts SET totp_secret=NULL,totp_pending=NULL,totp_enabled=0,updated_at_utc=? WHERE id=?').run(now(), s.accountId);
    audit(db, s, s.organizationId, 'account.mfa_disabled', 'account', s.accountId);
    return toMe(account(db, s.accountId)!);
  });

  // --- Yönetim: hesaplar ---
  const summary = (a: AccountRow): AccountSummary => ({
    ...toMe(a), active: a.active === 1, lastLogin: a.last_login_utc, locked: !!a.locked_until_utc && Date.parse(a.locked_until_utc) > Date.now(),
    groups: (db.prepare('SELECT group_id FROM account_groups WHERE account_id=? ORDER BY group_id').all(a.id) as Array<{ group_id: number }>).map((r) => r.group_id),
    devices: (db.prepare('SELECT device_id FROM account_devices WHERE account_id=? ORDER BY device_id').all(a.id) as Array<{ device_id: number }>).map((r) => r.device_id)
  });
  const setLinks = (table: 'account_groups' | 'account_devices', col: 'group_id' | 'device_id', accountId: number, ids: number[] | undefined, org: number) => {
    if (!ids) return;
    const valid = new Set((db.prepare(`SELECT id FROM ${table === 'account_groups' ? 'device_groups' : 'devices'} WHERE organization_id=?`).all(org) as Array<{ id: number }>).map((r) => r.id));
    db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run(accountId);
    const ins = db.prepare(`INSERT OR IGNORE INTO ${table}(account_id,${col}) VALUES(?,?)`);
    for (const id of ids) { if (!valid.has(id)) throw err(400, 'Seçilen grup ya da cihaz bulunamadı.'); ins.run(accountId, id); }
  };
  app.get('/api/admin/accounts', async (req) => { const s = admin(req); return (db.prepare('SELECT * FROM accounts WHERE organization_id=? ORDER BY role,username').all(s.organizationId) as AccountRow[]).map(summary); });
  app.post('/api/admin/accounts', { schema: { body: { type: 'object', additionalProperties: false, required: ['username', 'displayName', 'role', 'password'], properties: {
    username: { type: 'string' }, displayName: { type: 'string', maxLength: 64 }, email: { type: ['string', 'null'], maxLength: 120 }, role: { type: 'string', enum: ['admin', 'analyst'] },
    password: { type: 'string', maxLength: 128 }, groups: idList, devices: idList } } } }, async (req) => {
    const s = admin(req), b = req.body as { username: string; displayName: string; email?: string | null; role: Role; password: string; groups?: number[]; devices?: number[] };
    if (!usernameRe.test(b.username)) throw err(400, 'Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullanılabilir.');
    checkProfile(b); const problem = passwordProblem(b.password); if (problem) throw err(400, problem);
    if (db.prepare('SELECT 1 FROM accounts WHERE username=?').get(b.username)) throw err(409, 'Bu kullanıcı adı kullanılıyor.');
    const hash = await hashPassword(b.password), stamp = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      const id = Number(db.prepare('INSERT INTO accounts(organization_id,username,display_name,email,role,password_hash,must_change_password,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,1,?,?)').run(s.organizationId, b.username, b.displayName.trim(), b.email || null, b.role, hash, stamp, stamp).lastInsertRowid);
      setLinks('account_groups', 'group_id', id, b.groups, s.organizationId); setLinks('account_devices', 'device_id', id, b.devices, s.organizationId);
      audit(db, s, s.organizationId, 'account.created', 'account', id, { role: b.role, groups: b.groups?.length ?? 0, devices: b.devices?.length ?? 0 });
      db.exec('COMMIT');
      return summary(account(db, id)!);
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  });
  app.patch('/api/admin/accounts/:id', { schema: { params: { type: 'object', properties: { id: { type: 'integer', minimum: 1 } } }, body: { type: 'object', additionalProperties: false, properties: {
    displayName: { type: 'string', maxLength: 64 }, email: { type: ['string', 'null'], maxLength: 120 }, role: { type: 'string', enum: ['admin', 'analyst'] }, active: { type: 'boolean' },
    password: { type: 'string', maxLength: 128 }, resetMfa: { type: 'boolean' }, unlock: { type: 'boolean' }, groups: idList, devices: idList } } } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id), a = account(db, id);
    if (!a || a.organization_id !== s.organizationId) throw err(404, 'Hesap bulunamadı.');
    const b = req.body as { displayName?: string; email?: string | null; role?: Role; active?: boolean; password?: string; resetMfa?: boolean; unlock?: boolean; groups?: number[]; devices?: number[] };
    checkProfile(b);
    const demotes = (b.role && b.role !== 'admin' && a.role === 'admin') || (b.active === false && a.role === 'admin' && a.active === 1);
    if (demotes && activeAdmins(db, s.organizationId) <= 1) throw err(409, 'En az bir etkin yönetici kalmalı.');
    if (id === s.accountId && (b.active === false || (b.role && b.role !== 'admin'))) throw err(409, 'Kendi yönetici yetkini ya da hesabını kapatamazsın.');
    if (b.password !== undefined) { const problem = passwordProblem(b.password); if (problem) throw err(400, problem); }
    const hash = b.password !== undefined ? await hashPassword(b.password) : null;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE accounts SET display_name=?,email=?,role=?,active=?,updated_at_utc=? WHERE id=?').run(b.displayName?.trim() ?? a.display_name, b.email === undefined ? a.email : b.email || null, b.role ?? a.role, b.active === undefined ? a.active : b.active ? 1 : 0, now(), id);
      if (hash) db.prepare('UPDATE accounts SET password_hash=?,must_change_password=1,failed_logins=0,locked_until_utc=NULL WHERE id=?').run(hash, id);
      if (b.resetMfa) db.prepare('UPDATE accounts SET totp_secret=NULL,totp_pending=NULL,totp_enabled=0 WHERE id=?').run(id);
      if (b.unlock) db.prepare('UPDATE accounts SET failed_logins=0,locked_until_utc=NULL WHERE id=?').run(id);
      if (hash || b.active === false || b.resetMfa || (b.role && b.role !== a.role)) db.prepare('DELETE FROM sessions WHERE account_id=? AND id!=?').run(id, s.sid);
      setLinks('account_groups', 'group_id', id, b.groups, s.organizationId); setLinks('account_devices', 'device_id', id, b.devices, s.organizationId);
      audit(db, s, s.organizationId, 'account.updated', 'account', id, { fields: Object.keys(b).filter((k) => k !== 'password'), password: !!hash });
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return summary(account(db, id)!);
  });
  app.delete('/api/admin/accounts/:id', { schema: { params: { type: 'object', properties: { id: { type: 'integer', minimum: 1 } } } } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id), a = account(db, id);
    if (!a || a.organization_id !== s.organizationId) throw err(404, 'Hesap bulunamadı.');
    if (id === s.accountId) throw err(409, 'Kendi hesabını silemezsin.');
    if (a.role === 'admin' && a.active === 1 && activeAdmins(db, s.organizationId) <= 1) throw err(409, 'En az bir etkin yönetici kalmalı.');
    db.prepare('DELETE FROM accounts WHERE id=?').run(id);
    audit(db, s, s.organizationId, 'account.deleted', 'account', id, { username: a.username });
    return { ok: true };
  });

  // --- Cihaz grupları ---
  const groups = (org: number): DeviceGroup[] => (db.prepare('SELECT id,name,description FROM device_groups WHERE organization_id=? ORDER BY name').all(org) as Array<{ id: number; name: string; description: string }>)
    .map((g) => ({ ...g, devices: (db.prepare('SELECT device_id FROM device_group_members WHERE group_id=? ORDER BY device_id').all(g.id) as Array<{ device_id: number }>).map((r) => r.device_id) }));
  const setMembers = (groupId: number, ids: number[] | undefined, org: number) => {
    if (!ids) return;
    const valid = new Set((db.prepare('SELECT id FROM devices WHERE organization_id=?').all(org) as Array<{ id: number }>).map((r) => r.id));
    db.prepare('DELETE FROM device_group_members WHERE group_id=?').run(groupId);
    const ins = db.prepare('INSERT OR IGNORE INTO device_group_members(group_id,device_id) VALUES(?,?)');
    for (const id of ids) { if (!valid.has(id)) throw err(400, 'Seçilen cihaz bulunamadı.'); ins.run(groupId, id); }
  };
  const groupBody = { type: 'object', additionalProperties: false, properties: { name: { type: 'string', minLength: 1, maxLength: 48 }, description: { type: 'string', maxLength: 200 }, devices: idList } } as const;
  const groupId = { type: 'object', properties: { id: { type: 'integer', minimum: 1 } } } as const;
  app.get('/api/groups', async (req) => groups(need(req).organizationId));
  app.post('/api/admin/groups', { schema: { body: { ...groupBody, required: ['name'] } } }, async (req) => {
    const s = admin(req), b = req.body as { name: string; description?: string; devices?: number[] };
    if (!b.name.trim()) throw err(400, 'Grup adı boş olamaz.');
    if (db.prepare('SELECT 1 FROM device_groups WHERE organization_id=? AND name=?').get(s.organizationId, b.name.trim())) throw err(409, 'Bu adda bir grup var.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const id = Number(db.prepare('INSERT INTO device_groups(organization_id,name,description,created_at_utc) VALUES(?,?,?,?)').run(s.organizationId, b.name.trim(), b.description?.trim() ?? '', now()).lastInsertRowid);
      setMembers(id, b.devices, s.organizationId);
      audit(db, s, s.organizationId, 'group.created', 'device_group', id, { devices: b.devices?.length ?? 0 });
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    evaluateAlerts(db, s.organizationId);
    return groups(s.organizationId);
  });
  app.patch('/api/admin/groups/:id', { schema: { params: groupId, body: groupBody } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id), b = req.body as { name?: string; description?: string; devices?: number[] };
    const g = db.prepare('SELECT * FROM device_groups WHERE id=? AND organization_id=?').get(id, s.organizationId) as { name: string; description: string } | undefined;
    if (!g) throw err(404, 'Grup bulunamadı.');
    if (b.name !== undefined && !b.name.trim()) throw err(400, 'Grup adı boş olamaz.');
    if (b.name && db.prepare('SELECT 1 FROM device_groups WHERE organization_id=? AND name=? AND id!=?').get(s.organizationId, b.name.trim(), id)) throw err(409, 'Bu adda bir grup var.');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE device_groups SET name=?,description=? WHERE id=?').run(b.name?.trim() ?? g.name, b.description?.trim() ?? g.description, id);
      setMembers(id, b.devices, s.organizationId);
      audit(db, s, s.organizationId, 'group.updated', 'device_group', id, { devices: b.devices?.length });
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    // Kapsamı bu grup olan kuralların bildirimleri yeniden kurulur.
    for (const r of db.prepare('SELECT id FROM alert_rules WHERE group_id=?').all(id) as Array<{ id: number }>) { db.prepare('DELETE FROM notifications WHERE rule_id=?').run(r.id); evaluateAlerts(db, s.organizationId, r.id); }
    return groups(s.organizationId);
  });
  app.delete('/api/admin/groups/:id', { schema: { params: groupId } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id);
    if (!Number(db.prepare('DELETE FROM device_groups WHERE id=? AND organization_id=?').run(id, s.organizationId).changes)) throw err(404, 'Grup bulunamadı.');
    audit(db, s, s.organizationId, 'group.deleted', 'device_group', id);
    return groups(s.organizationId);
  });

  // --- Alarm kuralları ---
  const rules = (org: number): AlertRule[] => (db.prepare('SELECT * FROM alert_rules WHERE organization_id=? ORDER BY id').all(org) as Parameters<typeof toRule>[0][]).map(toRule);
  const ruleBody = { type: 'object', additionalProperties: false, properties: {
    name: { type: 'string', minLength: 1, maxLength: 64 }, kind: { type: 'string', enum: Object.keys(KINDS) }, params: { type: 'object', maxProperties: 8 },
    groupId: { type: ['integer', 'null'], minimum: 1 }, severity: { type: 'string', enum: severities }, enabled: { type: 'boolean' } } } as const;
  const checkGroup = (org: number, gid: number | null | undefined) => { if (gid && !db.prepare('SELECT 1 FROM device_groups WHERE id=? AND organization_id=?').get(gid, org)) throw err(400, 'Seçilen grup bulunamadı.'); };
  app.get('/api/alerts/rules', async (req) => rules(need(req).organizationId));
  app.post('/api/admin/alerts/rules', { schema: { body: { ...ruleBody, required: ['name', 'kind', 'severity'] } } }, async (req) => {
    const s = admin(req), b = req.body as { name: string; kind: AlertKind; params?: Record<string, unknown>; groupId?: number | null; severity: Severity; enabled?: boolean };
    if (!b.name.trim()) throw err(400, 'Kural adı boş olamaz.');
    checkGroup(s.organizationId, b.groupId);
    const params = normalizeParams(b.kind, b.params), stamp = now();
    const id = Number(db.prepare('INSERT INTO alert_rules(organization_id,name,kind,params_json,group_id,severity,enabled,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(s.organizationId, b.name.trim(), b.kind, JSON.stringify(params), b.groupId ?? null, b.severity, b.enabled === false ? 0 : 1, stamp, stamp).lastInsertRowid);
    audit(db, s, s.organizationId, 'alert_rule.created', 'alert_rule', id, { kind: b.kind });
    evaluateAlerts(db, s.organizationId, id);
    return rules(s.organizationId);
  });
  app.patch('/api/admin/alerts/rules/:id', { schema: { params: groupId, body: ruleBody } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id);
    const row = db.prepare('SELECT * FROM alert_rules WHERE id=? AND organization_id=?').get(id, s.organizationId) as Parameters<typeof toRule>[0] | undefined;
    if (!row) throw err(404, 'Kural bulunamadı.');
    const cur = toRule(row), b = req.body as Partial<{ name: string; kind: AlertKind; params: Record<string, unknown>; groupId: number | null; severity: Severity; enabled: boolean }>;
    if (b.name !== undefined && !b.name.trim()) throw err(400, 'Kural adı boş olamaz.');
    checkGroup(s.organizationId, b.groupId);
    const kind = b.kind ?? cur.kind, params = normalizeParams(kind, b.params ?? (b.kind && b.kind !== cur.kind ? {} : cur.params as Record<string, unknown>));
    db.prepare('UPDATE alert_rules SET name=?,kind=?,params_json=?,group_id=?,severity=?,enabled=?,updated_at_utc=? WHERE id=?')
      .run(b.name?.trim() ?? cur.name, kind, JSON.stringify(params), b.groupId === undefined ? cur.groupId : b.groupId, b.severity ?? cur.severity, (b.enabled ?? cur.enabled) ? 1 : 0, now(), id);
    db.prepare('DELETE FROM notifications WHERE rule_id=?').run(id);
    audit(db, s, s.organizationId, 'alert_rule.updated', 'alert_rule', id, { fields: Object.keys(b) });
    evaluateAlerts(db, s.organizationId, id);
    return rules(s.organizationId);
  });
  app.delete('/api/admin/alerts/rules/:id', { schema: { params: groupId } }, async (req) => {
    const s = admin(req), id = Number((req.params as { id: number }).id);
    if (!Number(db.prepare('DELETE FROM alert_rules WHERE id=? AND organization_id=?').run(id, s.organizationId).changes)) throw err(404, 'Kural bulunamadı.');
    audit(db, s, s.organizationId, 'alert_rule.deleted', 'alert_rule', id);
    return rules(s.organizationId);
  });

  // --- Bildirimler ---
  app.get('/api/notifications', async (req): Promise<NoticesResponse> => {
    const s = need(req), visible = visibleDevices(db, s);
    const rows = db.prepare(`SELECT n.*,d.name device,(r.account_id IS NOT NULL) is_read FROM notifications n JOIN devices d ON d.id=n.device_id
      LEFT JOIN notification_reads r ON r.notification_id=n.id AND r.account_id=? WHERE n.organization_id=?
      ORDER BY n.local_day DESC, CASE n.severity WHEN 'Yüksek' THEN 0 WHEN 'Orta' THEN 1 ELSE 2 END, n.id DESC`).all(s.accountId, s.organizationId) as Array<{ id: number; rule_id: number; device_id: number; device: string; local_day: string; slot_index: number; title: string; body: string; severity: Severity; created_at_utc: string; is_read: number }>;
    const items: Notice[] = rows.filter((r) => !visible || visible.has(r.device_id)).slice(0, 200)
      .map((r) => ({ id: r.id, ruleId: r.rule_id, deviceId: r.device_id, device: r.device, day: r.local_day, slot: r.slot_index, title: r.title, body: r.body, severity: r.severity, createdAt: r.created_at_utc, read: r.is_read === 1 }));
    return { unread: items.filter((n) => !n.read).length, items };
  });
  app.post('/api/notifications/read', { schema: { body: { type: 'object', additionalProperties: false, properties: { ids: idList, all: { type: 'boolean' } } } } }, async (req) => {
    const s = need(req), b = req.body as { ids?: number[]; all?: boolean }, visible = visibleDevices(db, s), stamp = now();
    const targets = b.all ? (db.prepare('SELECT id,device_id FROM notifications WHERE organization_id=?').all(s.organizationId) as Array<{ id: number; device_id: number }>)
      : (b.ids ?? []).map((id) => db.prepare('SELECT id,device_id FROM notifications WHERE id=? AND organization_id=?').get(id, s.organizationId) as { id: number; device_id: number } | undefined).filter((x): x is { id: number; device_id: number } => !!x);
    const ins = db.prepare('INSERT OR IGNORE INTO notification_reads(notification_id,account_id,read_at_utc) VALUES(?,?,?)');
    db.exec('BEGIN IMMEDIATE');
    try { for (const t of targets) if (!visible || visible.has(t.device_id)) ins.run(t.id, s.accountId, stamp); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    return { ok: true };
  });
}

/** Oturum gerektirmeyen API yolları. */
export const PUBLIC_API = new Set(['/api/health', '/api/security/csrf', '/api/auth/state', '/api/auth/setup', '/api/auth/setup/check', '/api/network/confirm', '/api/tls/ca.crt', '/api/auth/login', '/api/auth/mfa', '/api/auth/logout', '/api/agent/v1/kayit', '/api/agent/v1/telemetry',
  '/api/agent/v1/kur.ps1', '/api/agent/v1/ajan.exe', '/api/agent/v1/ajan.sha256']);
/** Şifre değiştirme zorunluyken izin verilen yollar. */
export const PASSWORD_CHANGE_API = new Set(['/api/me', '/api/me/password']);
