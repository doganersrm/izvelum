// Hizmet betiği için: https://127.0.0.1:<port>/api/health yanıt veriyor mu? (Yerel kontrol; sertifika zinciri doğrulanmaz.)
import https from 'node:https';

const port = Number(process.argv[2] ?? 4310);
const req = https.get({ host: '127.0.0.1', port, path: '/api/health', rejectUnauthorized: false, timeout: 3000 }, (res) => {
  res.resume(); process.exit(res.statusCode === 200 ? 0 : 1);
});
req.on('timeout', () => req.destroy());
req.on('error', () => process.exit(1));
