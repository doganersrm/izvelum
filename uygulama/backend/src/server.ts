import http from 'node:http';
import { dirname, join } from 'node:path';
import { writeFileSync, rmSync, chmodSync } from 'node:fs';
import { openDatabase, migrate, seedDemo, defaultDbPath } from '../../database/src/database.ts';
import { buildApp } from './app.ts';
import { NetworkManager, type NetConfig } from './network.ts';
import { issueSetupToken } from './settings.ts';
import { openLog, logPathArg, applyDbArg } from './log.ts';

// --db <yol> ya da IZVELUM_DB: veritabanı dosyasının yolu (varsayılan data/izvelum.sqlite). Sertifikalar ve kurulum şifresi aynı klasöre yazılır.
applyDbArg();
const dbPath = process.env.IZVELUM_DB || defaultDbPath;
const dataDir = dirname(dbPath);
const tokenFile = join(dataDir, 'kurulum-sifresi.txt');
const logFile = openLog(logPathArg());
const stamp = () => new Date().toISOString();
/** Konsola ve (varsa) kayıt dosyasına yazar. */
const say = (s: string) => { process.stdout.write(s + '\n'); logFile?.write(`${stamp()} ${s}\n`); };
/** Yalnız konsola: kurulum şifresi kayıt dosyasında kalmasın. */
const sayConsole = (s: string) => process.stdout.write(s + '\n');
const fatal = (what: string, e: unknown) => {
  const msg = `${what}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`;
  process.stderr.write(msg + '\n'); logFile?.write(`${stamp()} ${msg}\n`, () => process.exit(1));
  if (!logFile) process.exit(1);
};
process.on('uncaughtException', (e) => fatal('Beklenmeyen hata', e));
process.on('unhandledRejection', (e) => fatal('Yakalanmamış hata', e));

// Acil durum: IZVELUM_BIND (all | IP), IZVELUM_PORT, IZVELUM_HTTP_PORT (0 = kapalı) kayıtlı ağ ayarını geçersiz kılar.
function envOverride(): Partial<NetConfig> | undefined {
  const e = process.env, out: Partial<NetConfig> = {};
  if (e.IZVELUM_BIND) { if (e.IZVELUM_BIND === 'all') out.bind = 'all'; else { out.bind = 'ip'; out.address = e.IZVELUM_BIND; } }
  if (e.IZVELUM_PORT) out.httpsPort = Number(e.IZVELUM_PORT);
  if (e.IZVELUM_HTTP_PORT) out.httpPort = Number(e.IZVELUM_HTTP_PORT);
  return Object.keys(out).length ? out : undefined;
}

const db = openDatabase(dbPath);
try {
  migrate(db); await seedDemo(db);
  const env = envOverride();
  const net = new NetworkManager(db, join(dataDir, 'tls'), { ...(env ? { env } : {}), log: say });
  let handler: Parameters<NetworkManager['start']>[0] | null = null;
  const app = await buildApp(db, {
    network: net, maintenance: true, dbPath,
    // Ajan dosyası: güncelleme görevi GitHub Releases'ten veri klasörüne indirir. IZVELUM_AJAN_EXE ile başka yer gösterilebilir.
    agentExe: process.env.IZVELUM_AJAN_EXE || join(dataDir, 'ajan', 'izvelum-ajan.exe'),
    ...(logFile ? { logStream: logFile } : {}),
    // Fastify'ın yönlendiricisini alıp dinleyicileri NetworkManager'a bırak: adres/port çalışırken değişebilir.
    serverFactory: (h) => { handler = h; return http.createServer(); },
    onSetupDone: () => { rmSync(tokenFile, { force: true }); say('İlk yönetici oluşturuldu. Kurulum şifresi geçersiz kılındı ve dosyası silindi.'); }
  });
  await app.ready();
  const urls = await net.start(handler!);
  const shutdown = async () => { await net.stop(); await app.close(); db.close(); process.exit(0); };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

  const st = net.state();
  say('');
  say('İzvelum hazır:');
  for (const u of urls) say('  ' + u);
  if (st.certUrl) say(`Sertifika sayfası: ${st.certUrl}  (kök sertifikayı buradan indirip tarayıcına ekle)`);
  say(`Kök sertifika SHA-256: ${st.tls.caFingerprint}`);
  if (net.locked) say('Ağ ayarı ortam değişkenleriyle sabitlendi; arayüzden değiştirilemez.');
  const accounts = Number((db.prepare('SELECT count(*) n FROM accounts').get() as { n: number }).n);
  if (!accounts) {
    const token = issueSetupToken(db);
    writeFileSync(tokenFile, `İzvelum tek kullanımlık kurulum şifresi\n\n${token}\n\nİlk yönetici hesabı oluşturulunca bu şifre geçersiz olur ve dosya silinir.\nSunucu, kurulum tamamlanmadan yeniden başlatılırsa yeni bir şifre üretilir.\n`, { mode: 0o600 });
    try { chmodSync(tokenFile, 0o600); } catch { /* Windows */ }
    sayConsole('');
    sayConsole('┌──────────────────────────────────────────────────────────┐');
    sayConsole('│  İLK KURULUM ŞİFRESİ (tek kullanımlık)                   │');
    sayConsole(`│  ${token.padEnd(56)}│`);
    sayConsole('└──────────────────────────────────────────────────────────┘');
    say(`İlk kurulum bekleniyor. Tek kullanımlık kurulum şifresi ${tokenFile} dosyasında.`);
  }
} catch (error) {
  db.close();
  fatal('İzvelum başlatılamadı', error instanceof Error ? error.message : error);
}
