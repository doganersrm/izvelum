// Arka plan çalıştırıcısı: sunucuyu alt süreç olarak başlatır, kapanırsa yeniden başlatır.
// Windows'ta Görev Zamanlayıcı bu dosyayı açılışta LOCAL SERVICE hesabıyla çalıştırır (scripts/izvelum.ps1).
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultDbPath } from '../../database/src/database.ts';
import { openLog, logPathArg, applyDbArg } from './log.ts';

const here = dirname(fileURLToPath(import.meta.url));
applyDbArg();
const dataDir = dirname(process.env.IZVELUM_DB || defaultDbPath);
const logPath = logPathArg() ?? join(dataDir, 'logs', 'izvelum.log');
const pidFile = join(dataDir, 'izvelum.pid');
const server = resolve(here, 'server.ts');
const log = openLog(logPath)!;
const note = (s: string) => log.write(`${new Date().toISOString()} [hizmet] ${s}\n`);

let child: ChildProcess | null = null, delay = 2000, stopping = false;
const savePids = () => writeFileSync(pidFile, JSON.stringify({ supervisor: process.pid, server: child?.pid ?? null }));

function run() {
  const started = Date.now();
  child = spawn(process.execPath, [server, '--log-file', logPath], { cwd: resolve(here, '../..'), stdio: 'ignore', windowsHide: true, env: process.env });
  savePids(); note(`Sunucu başlatıldı (pid ${child.pid}).`);
  child.on('exit', (code, signal) => {
    child = null; savePids();
    if (stopping) return;
    // Bir dakikadan uzun çalıştıysa sorun geçicidir; hızlı tekrar eden çöküşlerde bekleme 1 dakikaya kadar uzar.
    delay = Date.now() - started > 60_000 ? 2000 : Math.min(delay * 2, 60_000);
    note(`Sunucu kapandı (kod ${code ?? '-'}${signal ? ', sinyal ' + signal : ''}). ${delay / 1000} sn sonra yeniden başlatılacak.`);
    setTimeout(run, delay);
  });
}
const stop = () => { stopping = true; note('Hizmet durduruluyor.'); child?.kill(); rmSync(pidFile, { force: true }); setTimeout(() => process.exit(0), 500); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
note(`Hizmet başladı (pid ${process.pid}).`);
run();
