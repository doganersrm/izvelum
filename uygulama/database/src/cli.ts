import { openDatabase, migrate, seedDemo } from './database.ts';
const command = process.argv[2] ?? 'migrate';
const db = openDatabase();
try {
  migrate(db);
  if (command === 'seed') await seedDemo(db);
  process.stdout.write(command === 'seed' ? 'Demo verisi hazır.\n' : 'Migration tamamlandı.\n');
} finally { db.close(); }
