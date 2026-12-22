// Hizmet betiği için: kayıtlı HTTPS ve sertifika sayfası portlarını JSON olarak yazar (veritabanını salt okunur açar).
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { defaultDbPath } from '../database/src/database.ts';

const path = process.env.IZVELUM_DB || defaultDbPath;
const out = { httpsPort: 4310, httpPort: 4311 };
if (existsSync(path)) {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    const row = db.prepare("SELECT value FROM settings WHERE key='network'").get() as { value: string } | undefined;
    if (row) { const c = JSON.parse(row.value) as { httpsPort?: number; httpPort?: number }; out.httpsPort = c.httpsPort ?? out.httpsPort; out.httpPort = c.httpPort ?? out.httpPort; }
    db.close();
  } catch { /* tablo yoksa varsayılan */ }
}
process.stdout.write(JSON.stringify(out));
