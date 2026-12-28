// Sunucu istemcisi. Oturum HttpOnly çerezdedir; yazma isteklerinde CSRF belirteci gönderilir.
import type {
  DashboardResponse, IntervalsResponse, CalendarResponse, TrafficResponse, ReportResponse, AuthState, Me, AccountSummary, DeviceGroup, AlertRule, AlertKind, AlertParams, Severity, NoticesResponse, Role, NetConfig, NetState, NetApply
} from '../../shared/contracts.ts';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
let csrfToken = '';
let authLost: (() => void) | null = null;
/** Oturum düştüğünde (401) çağrılır; uygulama giriş ekranına döner. */
export const onAuthLost = (fn: () => void) => { authLost = fn; };

async function csrf(fresh = false): Promise<string> {
  if (csrfToken && !fresh) return csrfToken;
  const response = await fetch('/api/security/csrf', { credentials: 'same-origin' });
  csrfToken = ((await response.json()) as { token: string }).token;
  return csrfToken;
}

async function call<T>(method: string, url: string, body?: unknown, retry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') { headers['x-csrf-token'] = await csrf(); if (body !== undefined) headers['content-type'] = 'application/json'; }
  const response = await fetch(url, { method, headers, credentials: 'same-origin', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!response.ok) {
    // CSRF çerezinin süresi dolduysa belirteci yenileyip bir kez daha dene.
    if (response.status === 403 && /CSRF/.test(data.error ?? '') && retry) { await csrf(true); return call<T>(method, url, body, false); }
    if (response.status === 401 && data.code === 'auth_required') authLost?.();
    throw new ApiError(data.error ?? 'İstek tamamlanamadı.', response.status, data.code);
  }
  return data as T;
}

export const reports = (days: 7 | 30) => call<ReportResponse>('GET', `/api/reports?days=${days}`);
export const dashboard = () => call<DashboardResponse>('GET', '/api/dashboard');
/** day (YYYY-AA-GG): seri o günle biter; verilmezse son gün. */
export const intervals = (day?: string | null) => call<IntervalsResponse>('GET', '/api/intervals' + (day ? `?day=${day}` : ''));
export const calendar = (month: string) => call<CalendarResponse>('GET', `/api/calendar?month=${month}`);
export const traffic = (deviceId: number, from: string, to: string) =>
  call<TrafficResponse>('GET', `/api/devices/${deviceId}/traffic?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
export const decide = (id: number, decision: string, note: string, expectedVersion: number) =>
  call<{ version: number }>('POST', `/api/anomalies/${id}/decisions`, { decision, note, expectedVersion });
export const decideMany = (items: Array<{ id: number; expectedVersion: number }>, decision: string, note: string) =>
  call<{ count: number }>('POST', '/api/anomalies/decisions', { items, decision, note });

// Oturum
export const authState = () => call<AuthState>('GET', '/api/auth/state');
export const setupCheck = (setupToken: string) => call<{ ok: boolean }>('POST', '/api/auth/setup/check', { setupToken });
export const setup = (b: { setupToken: string; username: string; displayName: string; password: string }) => call<{ account: Me }>('POST', '/api/auth/setup', b);
export const network = () => call<NetState>('GET', '/api/admin/network');
export const applyNetwork = (b: Omit<NetConfig, 'address'> & { address?: string }) => call<NetApply>('POST', '/api/admin/network', b);
export const confirmNetwork = (token: string) => call<{ ok: boolean; urls: string[] }>('POST', '/api/network/confirm', { token });
export const renewTls = () => call<NetState>('POST', '/api/admin/tls/renew');
export const login = (username: string, password: string) => call<{ account?: Me; mfaRequired?: boolean }>('POST', '/api/auth/login', { username, password });
export const verifyMfa = (code: string) => call<{ account: Me }>('POST', '/api/auth/mfa', { code });
export const logout = () => call<{ ok: boolean }>('POST', '/api/auth/logout');

// Profil
export const updateMe = (b: { displayName?: string; email?: string | null; avatar?: string | null }) => call<Me>('PATCH', '/api/me', b);
export const changePassword = (current: string, next: string) => call<Me>('POST', '/api/me/password', { current, next });
export const mfaSetup = () => call<{ secret: string; url: string; qr: string }>('POST', '/api/me/mfa/setup');
export const mfaEnable = (code: string) => call<Me>('POST', '/api/me/mfa/enable', { code });
export const mfaDisable = (password: string) => call<Me>('POST', '/api/me/mfa/disable', { password });

// Yönetim
export type AccountInput = { username?: string; displayName?: string; email?: string | null; role?: Role; password?: string; active?: boolean; resetMfa?: boolean; unlock?: boolean; groups?: number[]; devices?: number[] };
export const accounts = () => call<AccountSummary[]>('GET', '/api/admin/accounts');
export const createAccount = (b: AccountInput) => call<AccountSummary>('POST', '/api/admin/accounts', b);
export const updateAccount = (id: number, b: AccountInput) => call<AccountSummary>('PATCH', `/api/admin/accounts/${id}`, b);
export const deleteAccount = (id: number) => call<{ ok: boolean }>('DELETE', `/api/admin/accounts/${id}`);
export const groups = () => call<DeviceGroup[]>('GET', '/api/groups');
export const saveGroup = (id: number | null, b: { name: string; description: string; devices: number[] }) =>
  call<DeviceGroup[]>(id ? 'PATCH' : 'POST', id ? `/api/admin/groups/${id}` : '/api/admin/groups', b);
export const deleteGroup = (id: number) => call<DeviceGroup[]>('DELETE', `/api/admin/groups/${id}`);
export type RuleInput = { name: string; kind: AlertKind; params: AlertParams; groupId: number | null; severity: Severity; enabled: boolean };
export const rules = () => call<AlertRule[]>('GET', '/api/alerts/rules');
export const saveRule = (id: number | null, b: Partial<RuleInput>) => call<AlertRule[]>(id ? 'PATCH' : 'POST', id ? `/api/admin/alerts/rules/${id}` : '/api/admin/alerts/rules', b);
export const deleteRule = (id: number) => call<AlertRule[]>('DELETE', `/api/admin/alerts/rules/${id}`);

// Bildirimler
export const notices = () => call<NoticesResponse>('GET', '/api/notifications');
export const readNotices = (b: { ids?: number[]; all?: boolean }) => call<{ ok: boolean }>('POST', '/api/notifications/read', b);

// Ajanlar ve depolama
export type AgentRow = { agentId: string; deviceId: number; device: string; ip: string | null; site: string; hostname: string | null; os: string | null; agentVersion: string | null;
  lastSeenUtc: string | null; lastIp: string | null; droppedTotal: number; enrolledAtUtc: string; revokedAtUtc: string | null; status: 'çevrimiçi' | 'çevrimdışı' | 'iptal' };
export type AgentKeyRow = { id: number; name: string; prefix: string; site: string; createdAtUtc: string; expiresAtUtc: string | null; revokedAtUtc: string | null; useCount: number; lastUsedUtc: string | null };
export type StorageInfo = { retention: { detailDays: number; summaryDays: number }; dbBytes: number; freeBytes: number; walBytes: number;
  oldest: { detail: string | null; summary: string | null; daily: string | null }; counts: { devices: number; agents: number; onlineAgents: number; demoDevices: number };
  lastRun: { atUtc: string; ms: number } | null };
export const agents = () => call<AgentRow[]>('GET', '/api/admin/agents');
export const revokeAgent = (id: string) => call<{ ok: boolean }>('POST', `/api/admin/agents/${id}/revoke`);
export const restoreAgent = (id: string) => call<{ ok: boolean }>('POST', `/api/admin/agents/${id}/restore`);
export const agentKeys = () => call<AgentKeyRow[]>('GET', '/api/admin/agent-keys');
export const createAgentKey = (b: { name: string; expiresDays?: number }) => call<{ id: number; key: string }>('POST', '/api/admin/agent-keys', b);
export const revokeAgentKey = (id: number) => call<{ ok: boolean }>('POST', `/api/admin/agent-keys/${id}/revoke`);
export const storage = () => call<StorageInfo>('GET', '/api/admin/storage');
export const setRetention = (b: { detailDays: number; summaryDays: number }) => call<StorageInfo>('POST', '/api/admin/storage', b);
export const runMaintenance = () => call<StorageInfo>('POST', '/api/admin/storage/maintenance');
export type AgentBinary = { available: boolean; path: string; size: number; sha256: string | null; modifiedUtc: string | null };
export const agentBinary = () => call<AgentBinary>('GET', '/api/admin/agent-binary');
export type VersionInfo = { version: string; build: { ad: string; kanal: string | null; tarih: string | null } | null };
export const version = () => call<VersionInfo>('GET', '/api/version');
export const removeDevice = (id: number) => call<{ devices: number; intervals: number; anomalies: number }>('POST', `/api/admin/devices/${id}/delete`, { confirm: 'SİL' });
export const removeDemo = () => call<{ devices: number; intervals: number; anomalies: number }>('POST', '/api/admin/demo/remove', { confirm: 'SİL' });
export const deleteAgentKey = (id: number) => call<{ ok: boolean }>('POST', `/api/admin/agent-keys/${id}/delete`);
