// Ağ ve sertifika: gerçek HTTPS dinleyici, sertifika sayfası, IP/port değişikliğinde onay ve geri alma.
import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { buildApp } from '../backend/src/app.ts';
import { NetworkManager, normalizeNetConfig, parseHost } from '../backend/src/network.ts';
import { ensureTls, covers, expandIp } from '../backend/src/tls.ts';
import { getSetting, setSetting } from '../backend/src/settings.ts';

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Got = { status: number; headers: http.IncomingHttpHeaders; body: string };
function get(scheme: 'https' | 'http', port: number, path: string, host: string, ca?: string): Promise<Got> {
  return new Promise((resolve, reject) => {
    const lib = scheme === 'https' ? https : http;
    const req = lib.request({ host: '127.0.0.1', port, path, method: 'GET', headers: { host }, ...(ca ? { ca, checkServerIdentity: (_h: string, cert: tls.PeerCertificate) => tls.checkServerIdentity('127.0.0.1', cert) } : {}), agent: false }, (res) => {
      let body = ''; res.setEncoding('utf8'); res.on('data', (c) => (body += c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject); req.end();
  });
}
const reachable = (port: number) => new Promise<boolean>((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });

const dir = mkdtempSync(join(tmpdir(), 'izvelum-net-'));
const db = openDatabase(':memory:'); await seedDemo(db);
const p1 = await freePort(), h1 = await freePort();
setSetting(db, 'network', { bind: 'ip', address: '127.0.0.1', httpsPort: p1, httpPort: h1, names: ['izvelum.test'] });
const mgr = new NetworkManager(db, join(dir, 'tls'), { confirmMs: 1500 });
let handler: Parameters<NetworkManager['start']>[0] | null = null;
const app = await buildApp(db, { serveUi: false, network: mgr, serverFactory: (h) => { handler = h; return http.createServer(); } });
await app.ready();
await mgr.start(handler!);
const ca = mgr.caPem;
test.after(async () => { await mgr.stop(); await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

test('ağ ayarı doğrulanır', () => {
  assert.deepEqual(normalizeNetConfig({ bind: 'all', httpsPort: 4310, httpPort: 4311, names: ['Izvelum.Sirket.Local.'] }), { bind: 'all', address: '', httpsPort: 4310, httpPort: 4311, names: ['izvelum.sirket.local'] });
  assert.equal(normalizeNetConfig({ bind: 'ip', address: '[::1]', httpsPort: 443, httpPort: 0, names: [] }).address, '::1');
  for (const bad of [{ bind: 'ip', address: '999.1.1.1', httpsPort: 1, httpPort: 0 }, { bind: 'all', httpsPort: 70000, httpPort: 0 }, { bind: 'all', httpsPort: 4310, httpPort: 4310 }, { bind: 'all', httpsPort: 1, httpPort: 0, names: ['kötü ad'] }, { bind: 'x', httpsPort: 1, httpPort: 0 }])
    assert.throws(() => normalizeNetConfig(bad));
  assert.deepEqual(parseHost('[::1]:4310'), { name: '::1', port: 4310 });
  assert.deepEqual(parseHost('Izvelum.Test'), { name: 'izvelum.test', port: null });
  assert.equal(parseHost('a:b:c'), null);
  assert.equal(expandIp('::1'), '0:0:0:0:0:0:0:1');
});

test('kök sertifika sunucu sertifikasını imzalar ve adresleri kapsar', async () => {
  const t = await ensureTls(join(dir, 'tls'), { dns: ['localhost'], ips: ['127.0.0.1'] });
  const leaf = new X509Certificate(t.cert), root = new X509Certificate(t.caCert);
  assert.ok(root.ca); assert.ok(!leaf.ca); assert.ok(leaf.checkIssued(root)); assert.ok(leaf.verify(root.publicKey));
  assert.ok(covers(t.cert, { dns: ['localhost', 'izvelum.test'], ips: ['127.0.0.1', '::1'] }));
  assert.deepEqual(leaf.keyUsage, ['1.3.6.1.5.5.7.3.1']);
});

test('HTTPS yalnız kendi Host adlarını kabul eder, çerezler Secure olur', async () => {
  const ok = await get('https', p1, '/api/health', `127.0.0.1:${p1}`, ca);
  assert.equal(ok.status, 200);
  assert.equal((await get('https', p1, '/api/health', `izvelum.test:${p1}`, ca)).status, 200);
  assert.equal((await get('https', p1, '/api/health', `evil.example:${p1}`, ca)).status, 400);
  assert.equal((await get('https', p1, '/api/health', `127.0.0.1:${p1 + 1}`, ca)).status, 400);
  assert.match(String((await get('https', p1, '/api/security/csrf', `127.0.0.1:${p1}`, ca)).headers['set-cookie']), /; Secure/);
  assert.equal((await get('https', p1, '/api/tls/ca.crt', `127.0.0.1:${p1}`, ca)).body, ca);
  assert.equal((await get('https', p1, '/api/admin/network', `127.0.0.1:${p1}`, ca)).status, 401);
});

test('sertifika sayfası CA indirir, diğer yolları HTTPS adresine yönlendirir', async () => {
  const page = await get('http', h1, '/', `127.0.0.1:${h1}`);
  assert.equal(page.status, 200); assert.match(page.body, /Kök sertifikayı indir/);
  assert.ok(page.body.includes(new X509Certificate(ca).fingerprint256));
  assert.match(String(page.headers['content-security-policy']), /default-src 'none'/);
  const file = await get('http', h1, '/izvelum-ca.crt', `127.0.0.1:${h1}`);
  assert.equal(file.body, ca); assert.equal(file.headers['content-type'], 'application/x-x509-ca-cert');
  const go = await get('http', h1, '/cihazlar', `127.0.0.1:${h1}`);
  assert.equal(go.status, 301); assert.equal(go.headers.location, `https://127.0.0.1:${p1}/cihazlar`);
  assert.equal((await get('http', h1, '/', `evil.example:${h1}`)).status, 400);
});

test('port değişikliği yeni adresten onaylanınca kalıcı olur', async () => {
  const p2 = await freePort(), h2 = await freePort();
  const r = await mgr.apply({ bind: 'ip', address: '127.0.0.1', httpsPort: p2, httpPort: h2, names: [] }, `127.0.0.1:${p1}`);
  assert.equal(r.deferred, false); assert.ok(r.confirmUrl.startsWith(`https://127.0.0.1:${p2}/#/ag-onay/`));
  assert.ok(await reachable(p1), 'eski adres onaya kadar açık kalır');
  assert.equal((await get('https', p2, '/api/health', `127.0.0.1:${p2}`, ca)).status, 200);
  await assert.rejects(mgr.apply({ bind: 'all', httpsPort: 9, httpPort: 0, names: [] }, undefined), /Onay bekleyen/);
  const token = r.confirmUrl.split('/').pop()!;
  assert.equal(await mgr.confirm(token, p1), false, 'eski porttan gelen onay geçmez');
  assert.equal(await mgr.confirm('x'.repeat(token.length), p2), false);
  assert.equal(await mgr.confirm(token, p2), true);
  await wait(400);
  assert.equal(await reachable(p1), false, 'onaydan sonra eski adres kapanır');
  assert.equal(getSetting<{ httpsPort: number }>(db, 'network')!.httpsPort, p2);
  assert.equal(mgr.config.httpsPort, p2);
});

test('onaylanmayan değişiklik süre dolunca geri alınır', async () => {
  const before = mgr.config, p3 = await freePort();
  await mgr.apply({ ...before, httpsPort: p3, httpPort: 0 }, undefined);
  assert.ok(await reachable(p3));
  await wait(1900);
  assert.equal(await reachable(p3), false);
  assert.ok(await reachable(before.httpsPort));
  assert.deepEqual(mgr.config, before); assert.deepEqual(getSetting(db, 'network'), before);
});

test('aynı port farklı adrese taşınınca eski kapatılıp yenisi açılır, onaysız kalırsa geri döner', async () => {
  const before = mgr.config;
  const r = await mgr.apply({ ...before, bind: 'all' }, `localhost:${before.httpsPort}`);
  assert.equal(r.deferred, true); assert.ok(r.confirmUrl.startsWith(`https://localhost:${before.httpsPort}/`));
  await wait(700);
  assert.ok(await reachable(before.httpsPort), 'yeni dinleyici aynı portta açıldı');
  await wait(1500);
  assert.ok(await reachable(before.httpsPort), 'geri alındıktan sonra eski adres yeniden açık');
  assert.deepEqual(mgr.config, before);
});

test('makinede olmayan IP reddedilir', async () => {
  await assert.rejects(mgr.apply({ ...mgr.config, bind: 'ip', address: '203.0.113.77' }, undefined), /bu makinenin bir adresi değil/);
});
