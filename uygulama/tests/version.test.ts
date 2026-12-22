// Sürüm bilgisi: package.json ve güncelleyicinin yazdığı surum.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { versionInfo } from '../backend/src/app.ts';

test('sürüm package.json’dan, yapı bilgisi surum.json’dan okunur', () => {
  const dir = mkdtempSync(join(tmpdir(), 'izv-surum-')), app = join(dir, 'uygulama');
  mkdirSync(app);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ version: '9.8.7' }));
  assert.deepEqual(versionInfo(app), { version: '9.8.7', build: null });
  writeFileSync(join(dir, 'surum.json'), '\uFEFF' + JSON.stringify({ ad: 'v9.8.7', sha: 'abc', kanal: 'kararli', tarih: '2026-12-22T10:00:00Z' }));
  assert.deepEqual(versionInfo(app).build, { ad: 'v9.8.7', kanal: 'kararli', tarih: '2026-12-22T10:00:00Z' });
  const real = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(versionInfo().version, real.version);
});
