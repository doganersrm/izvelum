// Yerel sertifika: İzvelum kendi kök sertifikasını (CA) bir kez üretir, sunucu sertifikasını onunla imzalar.
// CA tarayıcıya veya işletim sistemine bir kez eklenince, IP ya da ad değişse bile yeni sunucu sertifikaları güvenilir olur.
import * as x509 from '@peculiar/x509';
import { randomBytes, createHash, X509Certificate as NodeCert } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

x509.cryptoProvider.set(globalThis.crypto);
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const DAY = 86_400_000;
const CA_DAYS = 3650, LEAF_DAYS = 397, RENEW_BEFORE_DAYS = 30;

export type TlsMaterial = { key: string; cert: string; caCert: string };
import type { TlsInfo } from '../../shared/contracts.ts';
export type { TlsInfo };
export type SanSet = { dns: string[]; ips: string[] };

const pem = (label: string, der: ArrayBuffer) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;
const unpem = (text: string) => Buffer.from(text.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
const serial = () => { const b = randomBytes(16); b[0] = b[0]! & 0x7f; return b.toString('hex'); };
const writeSecret = (path: string, data: string) => { writeFileSync(path, data, { mode: 0o600 }); try { chmodSync(path, 0o600); } catch { /* Windows: ACL dosya sisteminden gelir */ } };

async function keyPem(key: CryptoKey) { return pem('PRIVATE KEY', await globalThis.crypto.subtle.exportKey('pkcs8', key)); }
async function importKey(text: string) { return globalThis.crypto.subtle.importKey('pkcs8', unpem(text), ALG, false, ['sign']); }

/** Kök sertifika: 10 yıl, yalnız sertifika imzalayabilir, ara CA üretemez (pathLen 0). */
export async function createCa(now = new Date()): Promise<{ key: string; cert: string }> {
  const keys = await globalThis.crypto.subtle.generateKey(ALG, true, ['sign', 'verify']) as CryptoKeyPair;
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serial(), name: 'CN=Izvelum Yerel Kok Sertifikasi, O=Izvelum',
    notBefore: new Date(now.getTime() - DAY), notAfter: new Date(now.getTime() + CA_DAYS * DAY), keys, signingAlgorithm: ALG,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey)
    ]
  });
  return { key: await keyPem(keys.privateKey), cert: cert.toString('pem') + '\n' };
}

/** Sunucu sertifikası: 397 gün, yalnız sunucu kimliği, verilen ad ve IP'ler için. */
export async function createLeaf(ca: { key: string; cert: string }, san: SanSet, now = new Date()): Promise<{ key: string; cert: string }> {
  const caCert = new x509.X509Certificate(ca.cert), caKey = await importKey(ca.key);
  const keys = await globalThis.crypto.subtle.generateKey(ALG, true, ['sign', 'verify']) as CryptoKeyPair;
  const names: x509.JsonGeneralName[] = [...san.dns.map((value) => ({ type: 'dns' as const, value })), ...san.ips.map((value) => ({ type: 'ip' as const, value }))];
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: serial(), subject: `CN=${san.dns[0] ?? 'izvelum'}, O=Izvelum`, issuer: caCert.subject,
    notBefore: new Date(now.getTime() - DAY), notAfter: new Date(now.getTime() + LEAF_DAYS * DAY),
    signingKey: caKey, publicKey: keys.publicKey, signingAlgorithm: ALG,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(names),
      await x509.AuthorityKeyIdentifierExtension.create(caCert),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey)
    ]
  });
  return { key: await keyPem(keys.privateKey), cert: cert.toString('pem') + '\n' };
}

/** Sertifikanın kapsadığı ad ve IP'ler (karşılaştırma için küçük harf). */
export function sanOf(certPem: string): SanSet {
  const alt = new NodeCert(certPem).subjectAltName ?? '';
  const dns: string[] = [], ips: string[] = [];
  for (const part of alt.split(/,\s*/)) {
    if (part.startsWith('DNS:')) dns.push(part.slice(4).toLowerCase());
    else if (part.startsWith('IP Address:')) ips.push(part.slice(11).toLowerCase());
  }
  return { dns, ips };
}
const normIp = (ip: string) => ip.toLowerCase();
/** Node, IPv6'yı sertifikadan açık yazımla okur (0:0:0:0:0:0:0:1); karşılaştırma için genişlet. */
export function expandIp(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const parts = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return parts.map((p) => p.replace(/^0+(?=.)/, '').toLowerCase()).join(':');
}
export function covers(certPem: string, want: SanSet): boolean {
  const have = sanOf(certPem), ips = new Set(have.ips.map((i) => expandIp(normIp(i))));
  return want.dns.every((d) => have.dns.includes(d.toLowerCase())) && want.ips.every((i) => ips.has(expandIp(normIp(i))));
}
export const fingerprint = (certPem: string) => new NodeCert(certPem).fingerprint256;

/** data/tls altındaki CA'yı yükler ya da üretir; sunucu sertifikası eksik, süresi yakın veya adları kapsamıyorsa yeniden imzalar. */
export async function ensureTls(dir: string, san: SanSet, force = false): Promise<TlsMaterial & { renewed: boolean }> {
  mkdirSync(dir, { recursive: true });
  const p = { caKey: join(dir, 'ca.key'), caCert: join(dir, 'ca.crt'), key: join(dir, 'server.key'), cert: join(dir, 'server.crt') };
  let ca: { key: string; cert: string };
  if (existsSync(p.caKey) && existsSync(p.caCert)) ca = { key: readFileSync(p.caKey, 'utf8'), cert: readFileSync(p.caCert, 'utf8') };
  else { ca = await createCa(); writeSecret(p.caKey, ca.key); writeFileSync(p.caCert, ca.cert); }
  let leaf = existsSync(p.key) && existsSync(p.cert) ? { key: readFileSync(p.key, 'utf8'), cert: readFileSync(p.cert, 'utf8') } : null;
  const stale = (c: string) => {
    const n = new NodeCert(c), ca2 = new NodeCert(ca.cert);
    return Date.parse(n.validTo) - Date.now() < RENEW_BEFORE_DAYS * DAY || !n.checkIssued(ca2) || !n.verify(ca2.publicKey) || !covers(c, san);
  };
  let renewed = false;
  if (force || !leaf || stale(leaf.cert)) { leaf = await createLeaf(ca, san); writeSecret(p.key, leaf.key); writeFileSync(p.cert, leaf.cert); renewed = true; }
  return { key: leaf.key, cert: leaf.cert, caCert: ca.cert, renewed };
}

export function tlsInfo(m: TlsMaterial): TlsInfo {
  const s = sanOf(m.cert);
  return { caFingerprint: fingerprint(m.caCert), caNotAfter: new Date(new NodeCert(m.caCert).validTo).toISOString(), serverNotAfter: new Date(new NodeCert(m.cert).validTo).toISOString(), serverNames: [...s.dns, ...s.ips.map((i) => (i === '0:0:0:0:0:0:0:1' ? '::1' : i))] };
}
export const sha256Base64 = (s: string) => createHash('sha256').update(s).digest('base64');
