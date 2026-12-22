// Ağ yönetimi: HTTPS dinleyici, sertifika sayfası (HTTP), IP/port değişikliğinde 60 saniyelik onay ve geri alma.
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import { isIP } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ensureTls, expandIp, tlsInfo, sha256Base64, type SanSet, type TlsMaterial } from './tls.ts';
import { getSetting, setSetting } from './settings.ts';

import type { NetConfig, NetInterface as Iface, NetState, NetApply } from '../../shared/contracts.ts';
export type { NetConfig, NetState };
export const DEFAULT_NET: NetConfig = { bind: 'all', address: '', httpsPort: 4310, httpPort: 4311, names: [] };
const SETTING = 'network';
const bad = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const NAME_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** Bu makinenin IP adresleri (bağlantı-yerel IPv6 hariç). */
export function interfaces(): Iface[] {
  const out: Iface[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list ?? []) {
    if (a.family === 'IPv6' && (a.address.toLowerCase().startsWith('fe80') || a.scopeid)) continue;
    out.push({ name, address: a.address, family: a.family as 'IPv4' | 'IPv6', internal: a.internal });
  }
  // Sıra: gerçek IPv4, IPv6, otomatik (169.254) adresler, en son yalnız bu makine.
  const rank = (i: Iface) => (i.internal ? 3 : i.address.startsWith('169.254.') ? 2 : i.family === 'IPv6' ? 1 : 0);
  return out.sort((x, y) => rank(x) - rank(y));
}

/** Gelen ayarı doğrular ve sadeleştirir. */
export function normalizeNetConfig(raw: unknown): NetConfig {
  const r = (raw ?? {}) as Record<string, unknown>;
  const port = (v: unknown, label: string, allowZero = false) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > 65535) throw bad(`${label} 1 ile 65535 arasında bir sayı olmalı.`);
    return n;
  };
  const bind = r.bind === 'ip' ? 'ip' : r.bind === 'all' ? 'all' : null;
  if (!bind) throw bad('Adres seçimi "all" ya da "ip" olmalı.');
  let address = '';
  if (bind === 'ip') {
    address = String(r.address ?? '').trim().replace(/^\[|\]$/g, '').toLowerCase();
    if (!isIP(address)) throw bad('Geçerli bir IPv4 ya da IPv6 adresi gir.');
  }
  const httpsPort = port(r.httpsPort, 'HTTPS portu'), httpPort = port(r.httpPort ?? 0, 'Sertifika sayfası portu', true);
  if (httpPort === httpsPort) throw bad('HTTPS portu ile sertifika sayfası portu farklı olmalı.');
  const names = [...new Set((Array.isArray(r.names) ? r.names : []).map((n) => String(n).trim().toLowerCase().replace(/\.$/, '')).filter(Boolean))];
  if (names.length > 10) throw bad('En fazla 10 alan adı eklenebilir.');
  for (const n of names) if (!NAME_RE.test(n) || isIP(n)) throw bad(`"${n}" geçerli bir alan adı değil.`);
  return { bind, address, httpsPort, httpPort, names };
}

const sameConfig = (a: NetConfig, b: NetConfig) => JSON.stringify(a) === JSON.stringify(b);
const bracket = (h: string) => (h.includes(':') ? `[${h}]` : h);
const urlFor = (host: string, port: number, scheme = 'https') => `${scheme}://${bracket(host)}${(scheme === 'https' && port === 443) || (scheme === 'http' && port === 80) ? '' : ':' + port}`;
/** "ad:port", "[v6]:port" ya da yalnız ad. */
export function parseHost(header: string): { name: string; port: number | null } | null {
  const m = /^\[([0-9a-fA-F:.]+)\](?::(\d{1,5}))?$/.exec(header) ?? /^([^:\[\]]+)(?::(\d{1,5}))?$/.exec(header);
  if (!m) return null;
  return { name: m[1]!.toLowerCase().replace(/\.$/, ''), port: m[2] ? Number(m[2]) : null };
}
const listenError = (e: NodeJS.ErrnoException, port: number, address: string) => bad(
  e.code === 'EADDRINUSE' ? `${port} portu başka bir uygulama tarafından kullanılıyor.`
    : e.code === 'EACCES' ? `${port} portunu açmak için yönetici yetkisi gerekiyor. 1024 üzeri bir port seç.`
    : e.code === 'EADDRNOTAVAIL' ? `${address} bu makinenin bir adresi değil.`
    : `Dinleme başlatılamadı (${e.code ?? 'bilinmeyen hata'}).`, 409);

type Listeners = { cfg: NetConfig; https: https.Server; http: http.Server | null };
type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
type Pending = { cfg: NetConfig; token: string; deadline: number; confirmUrl: string; timer: NodeJS.Timeout; next: Listeners | null; prev: Listeners; prevClosed: boolean };

export class NetworkManager {
  private handler: Handler | null = null;
  private material!: TlsMaterial;
  private active: Listeners | null = null;
  private pending: Pending | null = null;
  private ifaceCache: { at: number; list: Iface[] } = { at: 0, list: [] };
  readonly locked: boolean;
  private cfg: NetConfig;

  private db: DatabaseSync; private tlsDir: string; private opts: { env?: Partial<NetConfig>; confirmMs?: number; log?: (msg: string) => void };
  constructor(db: DatabaseSync, tlsDir: string, opts: { env?: Partial<NetConfig>; confirmMs?: number; log?: (msg: string) => void } = {}) {
    this.db = db; this.tlsDir = tlsDir; this.opts = opts;
    const stored = getSetting<NetConfig>(db, SETTING);
    let cfg = DEFAULT_NET;
    try { if (stored) cfg = normalizeNetConfig(stored); } catch { /* bozuk ayar: varsayılan */ }
    this.locked = !!opts.env && Object.keys(opts.env).length > 0;
    this.cfg = this.locked ? normalizeNetConfig({ ...cfg, ...opts.env }) : cfg;
  }
  private log(m: string) { this.opts.log?.(m); }
  get config(): NetConfig { return this.cfg; }
  get caPem(): string { return this.material.caCert; }
  /** Sunucu sertifikası + kök sertifika: ajanlar zinciri kurup kökün parmak izini sabitleyebilsin. */
  private chain(): string { return this.material.cert.trimEnd() + '\n' + this.material.caCert; }

  private ifaces(): Iface[] {
    if (Date.now() - this.ifaceCache.at > 10_000) this.ifaceCache = { at: Date.now(), list: interfaces() };
    return this.ifaceCache.list;
  }
  /** Sertifikanın kapsaması gereken adlar: bu makinenin adı, eklenen alan adları ve tüm IP'ler. */
  private san(extra: NetConfig[] = []): SanSet {
    const cfgs = [this.cfg, ...extra];
    const dns = [...new Set(['localhost', os.hostname().toLowerCase(), ...cfgs.flatMap((c) => c.names)])].filter((n) => NAME_RE.test(n));
    const ips = [...new Set(['127.0.0.1', '::1', ...interfaces().map((i) => i.address), ...cfgs.filter((c) => c.bind === 'ip').map((c) => c.address)])];
    return { dns, ips };
  }
  private async syncTls(extra: NetConfig[] = [], force = false) {
    this.material = await ensureTls(this.tlsDir, this.san(extra), force);
    const ctx = { key: this.material.key, cert: this.chain() };
    for (const l of [this.active, this.pending?.next]) l?.https.setSecureContext(ctx);
  }

  /** Host başlığı bu sunucuya ait mi? (DNS rebinding koruması) */
  hostOk(header: string | undefined): boolean {
    const h = parseHost(header ?? '');
    if (!h) return false;
    const ports = new Set([this.active?.cfg.httpsPort, this.pending?.cfg.httpsPort].filter((p): p is number => !!p));
    if (h.port === null ? !ports.has(443) : !ports.has(h.port)) return false;
    return this.nameOk(h.name);
  }
  private nameOk(name: string): boolean {
    const names = new Set(['localhost', os.hostname().toLowerCase(), ...this.cfg.names, ...(this.pending?.cfg.names ?? [])]);
    if (names.has(name)) return true;
    if (!isIP(name)) return false;
    const want = expandIp(name);
    return ['127.0.0.1', '::1', ...this.ifaces().map((i) => i.address)].some((a) => expandIp(a.toLowerCase()) === want);
  }

  private listen(server: http.Server | https.Server, port: number, cfg: NetConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = (e: NodeJS.ErrnoException) => { server.off('listening', ok); reject(listenError(e, port, cfg.address)); };
      const ok = () => { server.off('error', fail); resolve(); };
      server.once('error', fail); server.once('listening', ok);
      if (cfg.bind === 'ip') server.listen({ port, host: cfg.address }); else server.listen({ port });
    });
  }
  private async open(cfg: NetConfig): Promise<Listeners> {
    const s = https.createServer({ key: this.material.key, cert: this.chain(), minVersion: 'TLSv1.2' }, this.handler!);
    await this.listen(s, cfg.httpsPort, cfg);
    let h: http.Server | null = null;
    if (cfg.httpPort) {
      h = http.createServer((req, res) => this.certPage(req, res));
      try { await this.listen(h, cfg.httpPort, cfg); } catch (e) { await close(s); throw e; }
    }
    return { cfg, https: s, http: h };
  }

  async start(handler: Handler): Promise<string[]> {
    this.handler = handler;
    await this.syncTls();
    try { this.active = await this.open(this.cfg); }
    catch (e) {
      if (this.locked || sameConfig(this.cfg, DEFAULT_NET)) throw e;
      // Kayıtlı ayar açılamıyorsa (ör. IP değişti) varsayılana dön ki erişim kaybolmasın.
      this.log(`Kayıtlı ağ ayarı açılamadı (${(e as Error).message}). Varsayılan ayarla başlatılıyor.`);
      this.cfg = DEFAULT_NET; await this.syncTls(); this.active = await this.open(this.cfg);
    }
    return this.urls(this.cfg);
  }
  async stop() {
    if (this.pending) clearTimeout(this.pending.timer);
    for (const l of [this.active, this.pending?.next]) if (l) await closeAll(l);
  }

  urls(cfg = this.cfg): string[] {
    if (cfg.bind === 'ip') return [urlFor(cfg.address, cfg.httpsPort), ...cfg.names.map((n) => urlFor(n, cfg.httpsPort))];
    const ext = this.ifaces().filter((i) => !i.internal).map((i) => urlFor(i.address, cfg.httpsPort));
    return [...ext, ...cfg.names.map((n) => urlFor(n, cfg.httpsPort)), urlFor('127.0.0.1', cfg.httpsPort)];
  }
  state(): NetState {
    const c = this.cfg, certHost = c.bind === 'ip' ? c.address : this.ifaces().find((i) => !i.internal && i.family === 'IPv4')?.address ?? '127.0.0.1';
    return {
      config: c, locked: this.locked, interfaces: this.ifaces(), urls: this.urls(),
      certUrl: c.httpPort ? urlFor(certHost, c.httpPort, 'http') : null,
      pending: this.pending ? { config: this.pending.cfg, deadline: new Date(this.pending.deadline).toISOString(), confirmUrl: this.pending.confirmUrl } : null,
      tls: tlsInfo(this.material)
    };
  }

  /** Yeni ayarı dener. Portlar çakışmıyorsa eski adres onaylanana kadar açık kalır. Çakışıyorsa yanıt gittikten sonra geçiş yapılır. */
  async apply(raw: unknown, viaHost: string | undefined): Promise<NetApply> {
    if (this.locked) throw bad('Ağ ayarı ortam değişkenleriyle sabitlenmiş. Değiştirmek için sunucuyu bu değişkenler olmadan başlat.', 409);
    if (this.pending) throw bad('Onay bekleyen bir değişiklik var. Önce onu tamamla ya da süresinin dolmasını bekle.', 409);
    const cfg = normalizeNetConfig(raw), prev = this.active!;
    if (sameConfig(cfg, prev.cfg)) throw bad('Ayarlar zaten bu şekilde.');
    if (cfg.bind === 'ip' && !interfaces().some((i) => expandIp(i.address.toLowerCase()) === expandIp(cfg.address))) throw bad(`${cfg.address} bu makinenin bir adresi değil.`);
    await this.syncTls([cfg]);
    const oldPorts = [prev.cfg.httpsPort, prev.cfg.httpPort].filter(Boolean), clash = [cfg.httpsPort, cfg.httpPort].some((p) => p && oldPorts.includes(p));
    let next: Listeners | null = null;
    if (!clash) next = await this.open(cfg);
    const via = parseHost(viaHost ?? '')?.name;
    const host = cfg.bind === 'ip' ? cfg.address : via && this.nameOk(via) ? via : '127.0.0.1';
    const token = randomBytes(24).toString('base64url'), ms = this.opts.confirmMs ?? 60_000;
    const confirmUrl = `${urlFor(host, cfg.httpsPort)}/#/ag-onay/${token}`;
    this.pending = { cfg, token, deadline: Date.now() + ms, confirmUrl, next, prev, prevClosed: false, timer: setTimeout(() => void this.rollback('Süre doldu'), ms) };
    this.log(`Ağ ayarı deneniyor: ${this.urls(cfg).join(', ')}. ${ms / 1000} saniye içinde onaylanmazsa geri alınacak.`);
    if (clash) setTimeout(() => void this.swap(), 400);
    return { confirmUrl, deadline: new Date(this.pending.deadline).toISOString(), deferred: clash };
  }
  /** Çakışan portlarda: eskiyi kapat, yeniyi aç; açılamazsa eskiyi hemen geri aç. */
  private async swap() {
    const p = this.pending; if (!p) return;
    await closeAll(p.prev); p.prevClosed = true;
    try { p.next = await this.open(p.cfg); }
    catch (e) { this.log(`Yeni adres açılamadı: ${(e as Error).message}`); await this.rollback('Açılamadı'); }
  }
  private async rollback(why: string) {
    const p = this.pending; if (!p) return;
    clearTimeout(p.timer); this.pending = null;
    if (p.next) await closeAll(p.next);
    if (p.prevClosed) this.active = await this.open(p.prev.cfg);
    this.log(`Ağ değişikliği geri alındı (${why}). Adres: ${this.urls().join(', ')}`);
  }
  /** Onay yalnız yeni HTTPS portundan gelen istekle kabul edilir. */
  async confirm(token: string, localPort: number | undefined): Promise<boolean> {
    const p = this.pending;
    if (!p || !p.next || typeof token !== 'string' || token.length !== p.token.length || localPort !== p.cfg.httpsPort) return false;
    if (!timingSafeEqual(Buffer.from(token), Buffer.from(p.token))) return false;
    clearTimeout(p.timer); this.pending = null;
    this.cfg = p.cfg; this.active = p.next;
    setSetting(this.db, SETTING, p.cfg);
    if (!p.prevClosed) setTimeout(() => void closeAll(p.prev), 200);
    this.log(`Ağ ayarı onaylandı: ${this.urls().join(', ')}`);
    return true;
  }
  async renew() { await this.syncTls([], true); }

  /** Sertifika sayfası: CA indirme ve kurulum adımları; diğer her şey HTTPS'e yönlenir. */
  private certPage(req: http.IncomingMessage, res: http.ServerResponse) {
    const h = parseHost(req.headers.host ?? '');
    if (!h || !this.nameOk(h.name)) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Geçersiz Host başlığı.'); return; }
    const path = (req.url ?? '/').split('?')[0]!, app = urlFor(h.name, this.cfg.httpsPort);
    const common = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, common); res.end(); return; }
    if (path === '/izvelum-ca.crt') {
      res.writeHead(200, { ...common, 'content-type': 'application/x-x509-ca-cert', 'content-disposition': 'attachment; filename="izvelum-ca.crt"' });
      res.end(this.material.caCert); return;
    }
    if (path !== '/') { res.writeHead(301, { ...common, location: app + (path.startsWith('/') && !path.startsWith('//') ? path : '/') }); res.end(); return; }
    const info = tlsInfo(this.material), css = CERT_CSS;
    res.writeHead(200, { ...common, 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; style-src 'sha256-${sha256Base64(css)}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
    res.end(certHtml(css, app, info.caFingerprint, info.caNotAfter.slice(0, 10)));
  }
}

function close(s: http.Server | https.Server): Promise<void> {
  return new Promise((resolve) => { if (!s.listening) { resolve(); return; } s.close(() => resolve()); s.closeAllConnections(); });
}
const closeAll = async (l: Listeners) => { await close(l.https); if (l.http) await close(l.http); };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const CERT_CSS = `body{margin:0;background:#091f20;color:#f3f7ed;font:16px/1.6 system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:48px 22px}
h1{font:400 40px/1.1 Georgia,serif;margin:0 0 8px}h1 i{color:#ff7044}h2{font-size:15px;text-transform:uppercase;letter-spacing:.08em;color:#92dfbe;margin:34px 0 8px}
p,li{color:#dbe9df}.lead{color:#aec6bd}a.btn{display:inline-block;margin:6px 8px 6px 0;padding:12px 22px;border-radius:26px;font-weight:700;text-decoration:none}
.go{background:#a7ead0;color:#0b2525}.dl{background:#ff7044;color:#142321}code{font:13px/1.5 ui-monospace,monospace;background:#102f30;border:1px solid #345754;border-radius:8px;padding:2px 7px;word-break:break-all}
ol{padding-left:22px}li{margin:6px 0}.card{background:#102f30;border:1px solid #345754;border-radius:18px;padding:6px 22px;margin:14px 0}small{color:#819f96}`;
function certHtml(css: string, app: string, fp: string, until: string): string {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>İzvelum · Sertifika</title><style>${css}</style></head><body><main>
<h1>İzvelum <i>sertifikası</i></h1>
<p class="lead">İzvelum, bağlantıyı şifrelemek için kendi kök sertifikasını (CA) üretir. Bu sertifikayı tarayıcına ya da bilgisayarına bir kez eklersen İzvelum'u uyarı görmeden açarsın. IP adresi ya da port değişse bile yeniden eklemen gerekmez.</p>
<p><a class="btn dl" href="/izvelum-ca.crt" download>Kök sertifikayı indir</a><a class="btn go" href="${esc(app)}/">İzvelum'u aç</a></p>
<p><small>SHA-256 parmak izi</small><br><code>${esc(fp)}</code><br><small>Geçerlilik: ${esc(until)} tarihine kadar. Eklemeden önce parmak izinin İzvelum'daki Ağ ve sertifika ekranıyla aynı olduğunu kontrol et.</small></p>
<h2>Windows · Chrome ve Edge</h2><div class="card"><ol>
<li>İndirdiğin <code>izvelum-ca.crt</code> dosyasını çift tıkla ve <b>Sertifika Yükle</b>'yi seç.</li>
<li><b>Geçerli Kullanıcı</b>'yı seç, sonra <b>Tüm sertifikaları aşağıdaki depolama alanına yerleştir</b> seçeneğini işaretle.</li>
<li><b>Gözat</b> → <b>Güvenilen Kök Sertifika Yetkilileri</b> → <b>Tamam</b> → <b>Son</b>. Gelen uyarıyı onayla.</li>
<li>Tarayıcıyı tamamen kapatıp yeniden aç.</li></ol></div>
<h2>Firefox</h2><div class="card"><ol>
<li><b>Ayarlar</b> → <b>Gizlilik ve Güvenlik</b> → en alttaki <b>Sertifikaları göster</b>.</li>
<li><b>Yetkililer</b> sekmesi → <b>İçe aktar</b> → <code>izvelum-ca.crt</code>.</li>
<li><b>Web sitelerini tanımlamak için bu CA'ya güven</b> kutusunu işaretle ve <b>Tamam</b>'a bas.</li></ol></div>
<h2>macOS</h2><div class="card"><ol>
<li>Dosyayı çift tıkla. <b>Anahtar Zinciri Erişimi</b> açılır, sertifika <b>Sistem</b> anahtar zincirine eklenir.</li>
<li>Sertifikayı çift tıkla → <b>Güven</b> → <b>Bu sertifikayı kullanırken</b>: <b>Her Zaman Güven</b>.</li></ol></div>
<h2>Linux · Chrome</h2><div class="card"><ol>
<li><code>chrome://certificate-manager</code> → <b>Yerel sertifikalar</b> → <b>Özel</b> → <b>Güvenilen sertifikalar</b> → <b>İçe aktar</b>.</li></ol></div>
<p><small>Bu kök sertifika yalnız bu İzvelum kurulumuna aittir. Özel anahtarı sunucudaki <code>data/tls/ca.key</code> dosyasındadır ve hiçbir yere gönderilmez. Sunucuya erişimi olan herkes bu anahtarla sertifika üretebileceği için dosyayı koru. Artık İzvelum kullanmıyorsan sertifikayı tarayıcından kaldır.</small></p>
</main></body></html>`;
}
