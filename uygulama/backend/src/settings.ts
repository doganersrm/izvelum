// Anahtar/değer sunucu ayarları.
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export function getSetting<T>(db: DatabaseSync, key: string): T | null {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) as T : null;
}
export function setSetting(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare('INSERT INTO settings(key,value,updated_at_utc) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at_utc=excluded.updated_at_utc')
    .run(key, JSON.stringify(value), new Date().toISOString());
}
export function deleteSetting(db: DatabaseSync, key: string): void { db.prepare('DELETE FROM settings WHERE key=?').run(key); }

// Tek kullanımlık kurulum şifresi: yalnız hiç hesap yokken geçerlidir, ilk yönetici oluşunca silinir.
const SETUP_KEY = 'setup_token_sha256';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const digest = (t: string) => createHash('sha256').update(t.trim()).digest('hex');
/** 5 x 5 karakter (~145 bit). Düz metin saklanmaz; yalnız SHA-256 özeti tutulur. */
export function issueSetupToken(db: DatabaseSync): string {
  const token = Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-');
  setSetting(db, SETUP_KEY, digest(token));
  return token;
}
export function checkSetupToken(db: DatabaseSync, token: string): boolean {
  const want = getSetting<string>(db, SETUP_KEY);
  if (!want || typeof token !== 'string' || token.length > 64) return false;
  return timingSafeEqual(Buffer.from(want, 'hex'), Buffer.from(digest(token), 'hex'));
}
export function clearSetupToken(db: DatabaseSync): void { deleteSetting(db, SETUP_KEY); }
