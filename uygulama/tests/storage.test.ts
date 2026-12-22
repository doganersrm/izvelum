// Saklama: günlük özet doğru toplar, olay kanıtı silinmez, süreler doğrulanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, seedDemo } from '../database/src/database.ts';
import { runMaintenance, setRetention, getRetention, DEFAULT_RETENTION } from '../backend/src/storage.ts';

test('günlük özet 15 dakikalık özetlerin toplamına eşittir; olay kanıtı silinmez', async () => {
  const db = openDatabase(':memory:');
  try {
    await seedDemo(db);
    const total = (db.prepare('SELECT sum(coalesce(bytes_out,0)) v FROM time_intervals').get() as { v: number }).v;
    const evidence = (db.prepare('SELECT count(*) n FROM anomalies').get() as { n: number }).n;
    runMaintenance(db, Date.parse('2026-12-21T12:00:00Z'));
    const days = db.prepare('SELECT count(*) n, sum(bytes_out) v FROM device_days').get() as { n: number; v: number };
    assert.equal(days.v, total);
    const expected = (db.prepare("SELECT count(*) n FROM (SELECT DISTINCT device_id, date(start_utc,'+3 hours') FROM time_intervals)").get() as { n: number }).n;
    assert.equal(days.n, expected);   // Veri olan her cihaz-gün için bir satır
    // 2 yıl sonra: özetler silinir, olay kanıtı ve günlük özetler kalır.
    const r = runMaintenance(db, Date.parse('2028-12-21T12:00:00Z'));
    assert.ok(r.deletedIntervals > 0);
    assert.equal((db.prepare('SELECT count(*) n FROM time_intervals').get() as { n: number }).n, evidence);
    assert.equal((db.prepare('SELECT count(*) n FROM anomalies a JOIN time_intervals t ON t.id=a.source_interval_id').get() as { n: number }).n, evidence);
    assert.equal((db.prepare('SELECT sum(bytes_out) v FROM device_days').get() as { v: number }).v, total);
  } finally { db.close(); }
});

test('saklama süreleri doğrulanır', () => {
  const db = openDatabase(':memory:');
  try {
    await_migrate(db);
    assert.deepEqual(getRetention(db), DEFAULT_RETENTION);
    assert.throws(() => setRetention(db, { detailDays: 0, summaryDays: 395 }));
    assert.throws(() => setRetention(db, { detailDays: 90, summaryDays: 60 }));
    assert.deepEqual(setRetention(db, { detailDays: 90, summaryDays: 395 }), { detailDays: 90, summaryDays: 395 });
    assert.equal(getRetention(db).detailDays, 90);
  } finally { db.close(); }
});
import { migrate } from '../database/src/database.ts';
function await_migrate(db: Parameters<typeof migrate>[0]) { migrate(db); }
