// Gerçek Windows hizmetiyle uçtan uca güncelleme denemesi: kurulum, kendini güncelleme, onay, geri dönüş, kaldırma.
// IzvelumAjan hizmetini kurup siler; yalnız boş bir makinede (GitHub Actions) yönetici olarak çalıştır:
//   node agent/deneme/hizmet.ts agent/target/release/izvelum-ajan.exe
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.CI) throw new Error('Bu deneme IzvelumAjan hizmetini kurup siler; yalnız CI ortamında çalışır.');
const source = resolve(process.argv[2]!), root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'izv-hizmet-')), served = join(tmp, 'sunucudaki.exe'), port = 4390;
const program = join(process.env.ProgramFiles!, 'IzvelumAjan'), data = join(process.env.ProgramData!, 'IzvelumAjan');
const exe = join(program, 'izvelum-ajan.exe'), old = join(program, 'izvelum-ajan.eski.exe'), stateFile = join(data, 'guncelleme.json'), conf = join(data, 'ayar.json');

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), steps: string[] = [];
const say = (s: string) => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)} sn] ${s}`; steps.push(line); console.log(line); };
const run = (cmd: string, args: string[], ok = [0]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (!ok.includes(r.status ?? -1)) throw new Error(`${cmd} ${args[0]}: ${r.status}\n${r.stdout}${r.stderr}`);
  return r.stdout;
};
const running = () => /RUNNING/.test(run('sc.exe', ['query', 'IzvelumAjan']));
const stopped = () => /STOPPED/.test(run('sc.exe', ['query', 'IzvelumAjan']));
type State = { pending: { sha: string; starts: number } | null; skipped: string[] };
const state = (): State => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) as State; } catch { return { pending: null, skipped: [] }; } };
const hash = () => { try { return sha(exe); } catch { return ''; } };
async function until(what: string, sec: number, fn: () => boolean) {
  const end = Date.now() + sec * 1000;
  while (!fn()) { if (Date.now() > end) throw new Error(`Olmadı (${sec} sn): ${what}`); await sleep(500); }
  say(what);
}
/** Aynı program, farklı özet: PE sonuna eklenen baytlar çalışmayı etkilemez. */
const variant = (name: string) => { const p = join(tmp, name + '.exe'); writeFileSync(p, Buffer.concat([readFileSync(source), Buffer.from(name)])); return p; };

const cookies = new Map<string, string>(); let csrf = '';
const call = (method: string, path: string, body?: unknown) => new Promise<any>((done, fail) => {
  const req = https.request({ host: '127.0.0.1', port, path, method, rejectUnauthorized: false,
    headers: { origin: `https://127.0.0.1:${port}`, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'x-csrf-token': csrf, ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => {
    let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => {
      for (const c of res.headers['set-cookie'] ?? []) { const [k, v] = c.split(';')[0]!.split(/=(.*)/s); cookies.set(k!, v!); }
      if (res.statusCode !== 200) fail(new Error(`${path}: HTTP ${res.statusCode} ${s}`)); else done(JSON.parse(s));
    });
  });
  req.on('error', fail); req.end(body ? JSON.stringify(body) : undefined);
});

const a = variant('a'), b = variant('b'), c = variant('c');
copyFileSync(a, served);
const server = spawn(process.execPath, [join(root, 'uygulama/backend/src/server.ts')], { stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, IZVELUM_DB: join(tmp, 'veri.sqlite'), IZVELUM_BIND: '127.0.0.1', IZVELUM_PORT: String(port), IZVELUM_HTTP_PORT: '0', IZVELUM_AJAN_EXE: served } });
let out = ''; server.stdout.on('data', (d) => { out += d; });
const serve = (p: string) => { copyFileSync(p, served + '.yeni'); renameSync(served + '.yeni', served); };
try {
  await until('sunucu hazır', 60, () => /tek kullanımlık\)[\s\S]*└/i.test(out) && /SHA-256: \S+/.test(out));
  const pin = /SHA-256: (\S+)/.exec(out)![1]!, token = /şifresi\r?\n\r?\n(\S+)/.exec(readFileSync(join(tmp, 'kurulum-sifresi.txt'), 'utf8'))![1]!;
  csrf = (await call('GET', '/api/security/csrf')).token;
  await call('POST', '/api/auth/setup', { username: 'yonetici', displayName: 'Deneme', password: 'Guclu-Sifre-2026', setupToken: token });
  csrf = (await call('GET', '/api/security/csrf')).token;
  const { key } = await call('POST', '/api/admin/agent-keys', { name: 'deneme' });

  say(run(a, ['kur', '--sunucu', `https://127.0.0.1:${port}`, '--parmakizi', pin, '--anahtar', key]).trim());
  await until('kurulan ajan sunucuya kaydoldu', 30, () => running() && /kaydolundu/.test(readFileSync(join(data, 'ajan.log'), 'utf8')));
  run('sc.exe', ['stop', 'IzvelumAjan']); await until('hizmet durdu', 30, stopped);
  writeFileSync(conf, JSON.stringify({ ...JSON.parse(readFileSync(conf, 'utf8')), updateSec: 20 }));
  run('sc.exe', ['start', 'IzvelumAjan']); await until('hizmet çalışıyor', 30, running);

  // 1. Sunucuya yeni dosya geldi: ajan kendiliğinden geçer ve onaylar.
  serve(b);
  await until('ajan yeni sürüme geçti', 60, () => hash() === sha(b) && state().pending?.sha === sha(b));
  await until('Windows hizmeti yeni sürümle başlattı', 120, () => running() && state().pending?.starts === 1);
  await until('yeni sürüm onaylandı', 60, () => state().pending === null && !existsSync(old) && running());

  // 2. Tutunamayan sürüm: üç başarısız açılıştan sonraki durum hazırlanır; hizmet eskisine kendisi döner.
  run('sc.exe', ['stop', 'IzvelumAjan']); await until('hizmet durdu', 30, stopped);
  copyFileSync(exe, old); copyFileSync(c, exe); serve(c);
  writeFileSync(stateFile, JSON.stringify({ pending: { sha: sha(c), starts: 3 }, skipped: [] }));
  run('sc.exe', ['start', 'IzvelumAjan'], [0, 1066]);
  await until('eski sürüme dönüldü', 30, () => hash() === sha(b) && state().skipped.includes(sha(c)));
  await until('Windows hizmeti eski sürümle başlattı', 120, running);
  await sleep(45_000);   // İki denetim aralığı: sunucuda hâlâ bozuk sürüm var.
  if (hash() !== sha(b) || state().pending || !running()) throw new Error('Bozuk sürüm yeniden kuruldu.');
  say('bozuk sürüm yeniden denenmedi');

  // Ajan ilk gönderimini açılıştan bir dakika sonra yapar; sunucu o zaman çevrim içi gösterir.
  for (let i = 0, rows: Array<{ status: string }> = []; ; i++, await sleep(5000)) {
    rows = await call('GET', '/api/admin/agents');
    if (rows.length === 1 && rows[0]!.status === 'çevrimiçi') break;
    if (i > 36) throw new Error('Ajan sunucuda çevrim içi değil: ' + JSON.stringify(rows));
  }
  say('ajan sunucuda çevrim içi');
  say(run(a, ['kaldir', '--veriyi-sil']).trim());
  if (existsSync(program) || existsSync(data)) throw new Error('Kaldırma dosya bıraktı.');
  say('TAMAM');
} catch (e) {
  const part = (name: string, fn: () => string) => { try { return `--- ${name}\n${fn().trim()}`; } catch (x) { return `--- ${name}: ${(x as Error).message}`; } };
  const report = [String(e), ...steps, part('ajan.log', () => readFileSync(join(data, 'ajan.log'), 'utf8')), part('durum', () => readFileSync(stateFile, 'utf8')),
    part('dosyalar', () => readdirSync(program).join(' ')), part('hizmet', () => run('sc.exe', ['query', 'IzvelumAjan'], [0, 1060]))].join('\n');
  // Hata notu olarak da yazılır: neden, kayıtlara girmeden görülebilsin.
  console.log('::error::' + report.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A')); process.exitCode = 1;
} finally { server.kill(); }
