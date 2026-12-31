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
    | 'digital'
    | 'otc'
    | 'crypto'
    | 'stocks'
    | 'commodities'
    | 'indices'
    | 'etf'
    | 'other';
  marketTypes?: string[]; // e.g., ['binary', 'turbo', 'digital', 'forex', 'cfd']
  isOtc: boolean;
  enabled: boolean;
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
}

export interface AssetAnalysisSummary {
  assetId: number;
  assetSymbol: string;
  category: IqOptionAsset['category'];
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

export type SignalDirection = 'CALL' | 'PUT';

export type SignalLifecycleStatus =
  | 'pattern_identified'
  | 'waiting_time'
  | 'opportunity_identified'
  | 'entry_emitted'
  | 'in_progress'
  | 'exit_emitted'
  | 'result_recorded'
  | 'cancelled_unstable';

export type SignalOutcome = 'pending' | 'win' | 'loss' | 'draw' | 'no_data';

export interface OperationalSignal {
  id: string; // Deterministic `${assetId}|${dayOfWeek}|${scheduledDate}|${entryTime}|${direction}`
  patternId: string;
  assetId: number;
  assetSymbol: string;
  dayOfWeek: number;
  dayName: string;
  direction: SignalDirection;
  status: SignalLifecycleStatus;
  patternLabel: string;
  patternMatchCount: number;
  patternPresentCount: number;
  referenceDates: string[];
  identifiedAt: number; // ms
  scheduledDate: string; // YYYY-MM-DD
  entryTime: string; // HH:MM
  exitTime: string; // HH:MM
  hour: number; // 0..23
  durationMinutes: number; // 1 for M1 validated strategy
  entryTimestamp: number; // Unix seconds
  exitTimestamp: number; // Unix seconds
  referencePrice?: number;
  entryPrice?: number;
  exitPrice?: number;
  entryEmittedAt?: number; // ms
  exitEmittedAt?: number; // ms
  resultRecordedAt?: number; // ms
  outcome: SignalOutcome;
  statusNote?: string;
}

export interface SignalBreakdownRow {
  key: string;
  label: string;
  total: number;
  callCount: number;
  putCount: number;
  wins: number;
  losses: number;
  draws: number;
  noData: number;
  winRatePercent: number | null;
}

export interface SignalPerformanceSummary {
  totalSignals: number;
  callCount: number;
  putCount: number;
  activeCount: number;
  closedCount: number;
  wins: number;
  losses: number;
  draws: number;
  noData: number;
  winRatePercent: number | null;
  byAsset: SignalBreakdownRow[];
  byWeekday: SignalBreakdownRow[];
  byHour: SignalBreakdownRow[];
}

export interface SignalAlertEvent {
  kind: 'opportunity' | 'entry' | 'exit' | 'result' | 'cancelled';
  signal: OperationalSignal;
  timestamp: number;
}

