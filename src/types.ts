export type CandleDirection = 'up' | 'down' | 'doji' | 'missing';

export type PatternStatus = 'confirmed' | 'discarded' | 'incomplete';

export type LiveComparisonStatus =
  | 'waiting'
  | 'forming'
  | 'matched'
  | 'diverged'
  | 'doji';

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | '2fa_required'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type BalanceMode = 'PRACTICE' | 'REAL';

export interface CandleM1 {
  from: number; // Unix timestamp (seconds), start of minute
  to: number; // Unix timestamp (seconds), end of minute
  open: number;
  close: number;
  min: number;
  max: number;
  volume?: number;
  direction: 'up' | 'down' | 'doji';
}

export interface IqOptionAsset {
  id: number;
  symbol: string; // e.g., EUR/USD or EUR/USD-OTC
  rawName: string; // e.g., EURUSD
  category:
    | 'forex'
    | 'binary'
    | 'turbo'
    | 'blitz'
    | 'digital'
    | 'otc'
    | 'crypto'
    | 'stocks'
    | 'commodities'
    | 'indices'
    | 'etf'
    | 'other';
  marketTypes?: string[]; // e.g., ['binary', 'turbo', 'blitz', 'digital', 'forex', 'cfd', 'otc']
  openMarkets?: string[]; // subset of marketTypes actively open for trading right now
  isOtc: boolean;
  enabled: boolean; // true when tradable RIGHT NOW in at least one market
  monitored: boolean;
}

export interface BalanceInfo {
  id: number;
  type: number; // 4 = PRACTICE/DEMO, 1 = REAL
  currency: string;
  amount: number;
  mode: BalanceMode;
}

export interface ConnectionStatus {
  state: ConnectionState;
  mode: BalanceMode;
  accountEmailMasked?: string;
  profileName?: string;
  balances: BalanceInfo[];
  activeBalance?: BalanceInfo;
  message?: string;
  lastConnectedAt?: number;
  lastSyncAt?: number;
  reconnectAttempts: number;
  twoFactorTokenPresent?: boolean;
  endpointUsed?: string;
}

export interface CompatibilityReport {
  checkedAt: number;
  authEndpointReachable: boolean;
  authStatusCode?: number;
  authLatencyMs?: number;
  authError?: string;
  websocketModuleReady: boolean;
  websocketEndpointReachable: boolean;
  websocketLatencyMs?: number;
  websocketError?: string;
  storageReady: boolean;
  storagePathAccessible: boolean;
  serverTimezone: string;
  notes: string[];
}

export interface WeekObservation {
  date: string; // YYYY-MM-DD in selected timezone
  timestamp: number; // Unix timestamp (seconds)
  direction: CandleDirection;
  open?: number;
  close?: number;
  min?: number;
  max?: number;
  volume?: number;
}

export interface AnalysisConfig {
  weeksCount: number; // 2..8
  selectedWeekdays: number[]; // subset of 0..6
  topHoursLimit: number; // 1..12
  liveDurationMinutes?: number; // 1..60 (default 1)
}

export interface LiveWindowAnalysis {
  durationMinutes: number;
  startTime: string; // HH:MM
  closeTime: string; // HH:MM
  endTimestamp: number; // Unix seconds (start + durationMinutes * 60)
  open?: number;
  close?: number;
  min?: number;
  max?: number;
  direction?: 'up' | 'down' | 'doji';
  candlesCount: number;
  closed: boolean;
  comparison: LiveComparisonStatus;
}

export interface TopHourEntry {
  hour: number; // 0..23
  label: string; // e.g. "20h"
  confirmedCount: number;
  upCount: number;
  downCount: number;
  dojiCount: number;
}

export interface WeekdayTopHours {
  dayOfWeek: number;
  dayName: string;
  nextDate: string; // YYYY-MM-DD (today if matching current weekday, else next future occurrence)
  referenceDates: string[];
  topHours: TopHourEntry[];
}

export interface PatternRecord {
  id: string; // `${assetId}|${dayOfWeek}|${timeSlot}|${referenceDates.join(',')}`
  assetId: number;
  assetSymbol: string;
  dayOfWeek: number; // 0 (Dom) - 6 (Sáb)
  dayName: string;
  timeSlot: string; // HH:MM
  hour: number; // 0 - 23
  minute: number; // 0 - 59
  observations: WeekObservation[]; // [oldest (-N*7d), ..., newest (-7d)]
  requiredWeeks: number; // N configured weeks
  matchCount: number; // 0..N
  presentCount: number; // 0..N
  dominantDirection: 'up' | 'down' | 'doji' | null;
  status: PatternStatus;
  nextDate: string; // YYYY-MM-DD for next matching weekday
  nextTimestamp: number; // Unix seconds of that exact minute
  currentCandle?: {
    from: number;
    open: number;
    close: number;
    min: number;
    max: number;
    direction: 'up' | 'down' | 'doji';
    closed: boolean;
    updatedAt: number;
  };
  liveComparison: LiveComparisonStatus;
  windowAnalysis?: LiveWindowAnalysis;
}

export interface AssetAnalysisSummary {
  assetId: number;
  assetSymbol: string;
  category: IqOptionAsset['category'];
  marketTypes?: string[];
  openMarkets?: string[];
  enabled?: boolean;
  isOtc: boolean;
  monitored: boolean;
  analysisState: 'idle' | 'syncing' | 'analyzed' | 'partial' | 'error';
  analysisError?: string;
  syncProgress?: {
    collected: number;
    batchesCompleted: number;
    totalBatchesPlanned: number;
    currentRangeLabel?: string;
  };
  candlesCount: number;
  oldestCandleDate?: string;
  newestCandleDate?: string;
  lastAnalyzedAt?: number;
  lastCandleAt?: number;
  confirmedCount: number;
  discardedCount: number;
  incompleteCount: number;
  confirmedUpCount: number;
  confirmedDownCount: number;
  confirmedDojiCount: number;
  confirmedHours: number[]; // hours with at least one confirmed pattern for active/today weekday
  nextConfirmedSlots: Array<{
    dayOfWeek: number;
    dayName: string;
    date: string;
    timeSlot: string;
    direction: 'up' | 'down' | 'doji';
    timestamp: number;
  }>;
  weekdaysSummary: Array<{
    dayOfWeek: number;
    dayName: string;
    referenceDates: string[];
    confirmed: number;
    discarded: number;
    incomplete: number;
  }>;
}

export interface MonitorOverview {
  timezone: string;
  config: AnalysisConfig;
  referenceDate: string; // YYYY-MM-DD
  referenceWeekday: number;
  referenceWeekdayName: string;
  referenceDatesForToday: string[]; // [D-N*7, ..., D-7]
  monitoringActive: boolean;
  lastUpdatedAt: number | null;
  totalAssetsDiscovered: number;
  totalAssetsAnalyzed: number;
  totalConfirmedPatterns: number;
  totalDiscardedPatterns: number;
  totalIncompletePatterns: number;
  recurringHoursCount: number;
  hourlyDistribution: Array<{
    hour: string;
    up: number;
    down: number;
    doji: number;
    total: number;
  }>;
  topHoursOverall: TopHourEntry[];
  topHoursByWeekday: WeekdayTopHours[];
  assets: AssetAnalysisSummary[];
}

export interface PatternFilters {
  assetId?: number;
  dayOfWeek?: number;
  hour?: number;
  timeQuery?: string;
  date?: string;
  status?: PatternStatus | 'all';
  direction?: 'up' | 'down' | 'doji' | 'all';
  search?: string;
  limit?: number;
  offset?: number;
}

export type DailyResultStatus =
  | 'matched'
  | 'diverged'
  | 'doji'
  | 'forming'
  | 'waiting'
  | 'no_data';

export interface DailyReportItem extends PatternRecord {
  resultStatus: DailyResultStatus;
  windowAnalysis: LiveWindowAnalysis;
}

export interface DailyReportSummary {
  total: number;
  matched: number;
  diverged: number;
  doji: number;
  noData: number;
  inProgress: number;
  waiting: number;
  decided: number;
  hitRate: number | null;
}

export interface DailyReportDateOption {
  date: string; // YYYY-MM-DD
  dayOfWeek: number;
  dayShortName: string;
  label: string; // e.g. "Hoje", "Ontem", "Ter"
  isToday: boolean;
  hasCandles: boolean;
}

export interface DailyReportResponse {
  date: string; // YYYY-MM-DD
  dayOfWeek: number;
  dayName: string;
  isToday: boolean;
  isFuture: boolean;
  timezone: string;
  weeksCount: number;
  durationMinutes: number;
  referenceDates: string[]; // N equivalent prior dates used
  generatedAt: number;
  assets: Array<{ assetId: number; assetSymbol: string; candlesCount: number }>;
  availableDates: DailyReportDateOption[];
  summary: DailyReportSummary;
  items: DailyReportItem[];
}

