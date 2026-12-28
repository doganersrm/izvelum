/** host: ajanın gördüğü alan adı (varsa). */
export type Flow = { dst: string; proto: string; port: number; bytes_out: number; host?: string };
/** bytes: aralığın toplam gönderimi; verilmezse akışların toplamı kullanılır (ajan yalnız en büyük 10 akışı saklar). */
export type Interval = { id: string; device: string; start: string; complete: boolean; flows: Flow[]; bytes?: number };
export type FactName = 'volume' | 'destination' | 'time' | 'service' | 'program';
export type AnalysisEvent = {
  device: string; slot: string; k: number; start: string; ref: number; observed: number;
  score: number; facts: Array<[FactName, number]>; flows: Flow[]; priority: 'Yüksek' | 'Orta' | 'Düşük';
};
export type DeviceSummary = {
  id: number; name: string; ip: string; zone: string; kind: string; learning: boolean;
  status: 'Olağan' | 'İncelenecek' | 'Öğreniyor'; dailyBytes: number;
};
export type AnomalySummary = AnalysisEvent & {
  id: number; code: string; deviceId: number; ip: string; zone: string; status: string; decisionVersion: number;
  /** Olay bir alarm kuralından açıldıysa kuralın adı ve eşleşmenin açıklaması. */
  rule?: { name: string; detail: string };
  /** Son karar: kim, ne zaman, hangi notla. Hiç karar verilmediyse yok. */
  decision?: { by: string; at: string; note: string };
};
export type DashboardResponse = { generatedAt: string; timezone: 'Europe/Istanbul'; devices: DeviceSummary[]; anomalies: AnomalySummary[] };

/** Bir cihazın 15 yerel günü (son gün güncel gün) x 96 adet 15 dakikalık aralığı. Eksik ya da tamamlanmamış aralık null. */
export type IntervalSeries = {
  deviceId: number; rows: Array<Array<number | null>>; median: Array<number | null>; counts: number[];
  knownTargets: number; knownServices: string[];
};
/** first/latest: verisi olan ilk ve son yerel gün; days[14] istenen gündür (istenmediyse latest). */
export type IntervalsResponse = { days: string[]; first: string; latest: string; slotMinutes: 15; devices: IntervalSeries[]; raw: Record<number, Interval> };
/** Bir ayın verisi olan günleri ve o günlerdeki olay sayıları (YYYY-AA-GG). open: Açık ya da İncelemede. */
export type CalendarResponse = { month: string; first: string; latest: string; days: Array<{ day: string; events: number; open: number }> };
/** Bir cihazın seçili zaman aralığındaki bağlantıları (program + hedef + port) ve alan adı sorguları. */
export type TrafficFlow = { process: string; dst: string; host: string | null; port: number; proto: string; out: number; in: number; conns: number; first: string; last: string };
export type TrafficResponse = {
  deviceId: number; from: string; to: string;
  /** detail: ajanın program düzeyindeki ayrıntısı; summary: yalnız 15 dakikalık özet (program bilgisi yok ya da ayrıntı süresi doldu). */
  source: 'detail' | 'summary' | 'none';
  flows: TrafficFlow[]; dns: Array<{ name: string; count: number }>; totals: { out: number; in: number; conns: number; flows: number };
};

export const TELEMETRY_SCHEMA_VERSION = '1.0.0' as const;
export type TelemetryEvent = {
  schemaVersion: typeof TELEMETRY_SCHEMA_VERSION;
  agentId: string; deviceId: string; timestamp: string; eventId: string; sequenceNumber: number;
  eventType: 'device_identity' | 'user_identity' | 'network' | 'dns' | 'dns_configuration' | 'process' | 'health' | 'data_loss';
  username?: string; userSid?: string; domain?: string; processName?: string; processId?: number;
  sourceIp?: string; destinationIp?: string; sourcePort?: number; destinationPort?: number;
  protocol?: string; bytesSent?: number; bytesReceived?: number; dnsQuery?: string; dnsResponse?: string;
  dnsResultCode?: string; dnsServer?: string; droppedEventCount: number; dataCompleteness: 'complete' | 'partial' | 'unknown';
};

// --- Hesaplar, gruplar, alarmlar ---
export type Role = 'admin' | 'analyst';
export type Me = {
  id: number; username: string; displayName: string; email: string | null; role: Role; avatar: string | null;
  mfaEnabled: boolean; mustChangePassword: boolean;
};
export type AuthState = { setupRequired: boolean; mfaRequired: boolean; account: Me | null };
export type AccountSummary = Me & { active: boolean; groups: number[]; devices: number[]; lastLogin: string | null; locked: boolean };
export type DeviceGroup = { id: number; name: string; description: string; devices: number[] };
export type AlertKind = 'passive_hours' | 'high_volume' | 'high_usage' | 'daily_total' | 'new_destination' | 'anomaly_score' | 'new_program' | 'agent_silent';
export type Severity = 'Düşük' | 'Orta' | 'Yüksek';
export type AlertParams = { from?: string; to?: string; minMB?: number; thresholdMB?: number; ratio?: number; minScore?: number; minutes?: number };
export type AlertRule = { id: number; name: string; kind: AlertKind; params: AlertParams; groupId: number | null; severity: Severity; enabled: boolean; updatedAt: string };
export type Notice = { id: number; ruleId: number; deviceId: number; device: string; day: string; slot: number; title: string; body: string; severity: Severity; createdAt: string; read: boolean };
export type NoticesResponse = { unread: number; items: Notice[] };
export type NetConfig = { bind: 'all' | 'ip'; address: string; httpsPort: number; httpPort: number; names: string[] };
export type NetInterface = { name: string; address: string; family: 'IPv4' | 'IPv6'; internal: boolean };
export type TlsInfo = { caFingerprint: string; caNotAfter: string; serverNotAfter: string; serverNames: string[] };
export type NetState = {
  config: NetConfig; locked: boolean; interfaces: NetInterface[]; urls: string[]; certUrl: string | null;
  pending: { config: NetConfig; deadline: string; confirmUrl: string } | null; tls: TlsInfo;
};
export type NetApply = { confirmUrl: string; deadline: string; deferred: boolean };

/** Seçili dönemin (son 7 ya da 30 yerel gün) ağ raporu. */
export type ReportResponse = {
  days: number; from: string; to: string;
  totals: { bytesOut: number; devices: number; activeDevices: number; events: number; decisions: number; notifications: number };
  /** top: o günün en çok gönderen 3 cihazı; devices: o gün veri gönderen cihaz sayısı. */
  daily: Array<{ day: string; bytes: number; events: number; devices: number; top: Array<{ id: number; name: string; bytes: number }> }>;
  /** Gün x 24 yerel saat gönderim toplamı (saatlik yoğunluk ısı haritası). */
  hours: number[][];
  /** Bir önceki eşit uzunluktaki dönem: değişim yüzdesi için. */
  previous: { bytesOut: number; events: number };
  topDevices: Array<{ id: number; name: string; zone: string; bytes: number; events: number }>;
  priorities: Array<{ priority: 'Yüksek' | 'Orta' | 'Düşük'; count: number }>;
  statuses: Array<{ status: string; count: number }>;
  topEvents: Array<{ id: number; code: string; device: string; title: string; score: number; priority: string; status: string; start: string }>;
  /** Ajan ayrıntısından (son 30 gün tutulur): en çok veri gönderen programlar ve alan adları. */
  programs: Array<{ name: string; bytes: number; devices: number }>;
  domains: Array<{ name: string; bytes: number; devices: number }>;
  /**
   * Pilot ölçümleri, dönemde açılan olaylar üzerinden. closed: son kararı Planlı işlem, Şüpheli ya da Yanlış alarm olanlar.
   * falseAlarmRate: yanlış alarm / closed (kapanan yoksa null). medianDecisionMin: olayın açılmasından ilk karara (Açık dışında) ortanca dakika.
   */
  pilot: { events: number; closed: number; falseAlarms: number; planned: number; suspicious: number; open: number; falseAlarmRate: number | null; medianDecisionMin: number | null };
};
