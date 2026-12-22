// API testleri için ortak yardımcılar: oturum çerezi ve CSRF belirteciyle istek.
import type { FastifyInstance } from 'fastify';
export const host = '127.0.0.1:4310', origin = 'http://127.0.0.1:4310';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Res = { statusCode: number; body: string; headers: Record<string, unknown>; json: () => any };
export type Client = { cookie: string; call: (method: string, url: string, payload?: unknown, ip?: string) => Promise<Res> };
const pick = (setCookie: unknown, name: string) => {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [String(setCookie)] : [];
  for (const c of list) { const [pair] = String(c).split(';'); if (pair?.startsWith(name + '=')) return pair; }
  return undefined;
};
export async function client(app: FastifyInstance): Promise<Client> {
  const t = await app.inject({ method: 'GET', url: '/api/security/csrf', headers: { host } });
  const csrf = t.json().token as string, csrfCookie = pick(t.headers['set-cookie'], 'izvelum_csrf')!;
  const c: Client = {
    cookie: '',
    call: async (method, url, payload, ip) => {
      const cookie = [csrfCookie, c.cookie].filter(Boolean).join('; ');
      const r = await app.inject({ method: method as 'GET', url, headers: { host, origin, cookie, 'x-csrf-token': csrf }, ...(payload !== undefined ? { payload: payload as object } : {}), ...(ip ? { remoteAddress: ip } : {}) });
      const s = pick(r.headers['set-cookie'], 'izvelum_session');
      if (s !== undefined) c.cookie = s.endsWith('=') ? '' : s;
      return r as unknown as Res;
    }
  };
  return c;
}
export const ADMIN = { username: 'yonetici', displayName: 'Test Yönetici', password: 'Guclu-Sifre-2026' };
