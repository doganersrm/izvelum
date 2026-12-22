// Arka planda (hizmet olarak) çalışırken kayıtlar dosyaya yazılır. 10 MB'ı geçen dosya bir kez yedeklenir (.1).
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, type WriteStream } from 'node:fs';
import { dirname, resolve } from 'node:path';

const MAX = 10 * 1024 * 1024;
export function openLog(path: string | undefined): WriteStream | null {
  if (!path) return null;
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path) && statSync(path).size > MAX) renameSync(path, path + '.1');
  return createWriteStream(path, { flags: 'a' });
}
/** "--ad <değer>" biçimindeki bağımsız değişkenin değeri. */
export function argValue(name: string, argv = process.argv): string | undefined {
  const i = argv.indexOf(name);
  return (i >= 0 ? argv[i + 1] : undefined) || undefined;
}
/** "--log-file <yol>" bağımsız değişkeni ya da IZVELUM_LOG ortam değişkeni. */
export function logPathArg(argv = process.argv): string | undefined {
  return argValue('--log-file', argv) || process.env.IZVELUM_LOG || undefined;
}
/** "--db <yol>" verilmişse IZVELUM_DB olarak ayarlar (alt süreçler de aynı veriyi kullanır). */
export function applyDbArg(argv = process.argv): void {
  const db = argValue('--db', argv);
  if (db) process.env.IZVELUM_DB = resolve(db);
}
