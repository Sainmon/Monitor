import type {
  AssetAnalysisSummary,
  BalanceMode,
  CandleM1,
  CompatibilityReport,
  ConnectionStatus,
  DailyReportDateOption,
  DailyReportItem,
  DailyReportResponse,
  DailyResultStatus,
  IqOptionAsset,
  LiveWindowAnalysis,
  MonitorOverview,
  PatternFilters,
  PatternRecord,
} from '../src/types.ts';
import {
  analyzeSingleAsset,
  buildConfirmedPatternsForDate,
  buildMonitorOverview,
  computeLiveComparison,
  filterPatterns,
} from './analysisEngine.ts';
import { IqOptionClient, runCompatibilityCheck } from './iqoptionClient.ts';
import { MonitorStorage, type PersistedAppState } from './storage.ts';
import {
  addCalendarDays,
  DAY_NAMES_PT,
  DAY_NAMES_SHORT_PT,
  getCalendarDayOfWeek,
  getEquivalentDatesForWeekday,
  getZonedParts,
  isValidTimeZone,
} from './timeUtils.ts';

export type MonitorEventPayload =
  | { type: 'connection:status'; data: ConnectionStatus }
  | { type: 'assets:updated'; data: IqOptionAsset[] }
  | { type: 'analysis:progress'; data: AssetAnalysisSummary }
  | { type: 'overview:updated'; data: MonitorOverview }
  | { type: 'candle:live'; data: { assetId: number; candle: CandleM1; updatedPatterns: PatternRecord[] } };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class MonitorService {
  private storage: MonitorStorage;
  private state: PersistedAppState;
  private iqClient: IqOptionClient;
  private summaries = new Map<number, AssetAnalysisSummary>();
  private patternsByAsset = new Map<number, PatternRecord[]>();
  private latestCandles = new Map<number, CandleM1>();
  private syncingAssets = new Set<number>();
  private lastCompatibility: CompatibilityReport | null = null;
  private listeners = new Set<(event: MonitorEventPayload) => void>();
  private livePersistTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private recentCandleFetches = new Map<number, Promise<CandleM1[]>>();

  constructor() {
    this.storage = new MonitorStorage();
    this.state = this.storage.loadState();

    this.iqClient = new IqOptionClient({
      onStatusChange: (status) => {
        this.emit({ type: 'connection:status', data: status });
        if (status.state === 'connected') {
          void this.handlePostConnect();
        }
      },
      onAssetsDiscovered: (assets, replaceCatalog) => {
        this.mergeDiscoveredAssets(assets, Boolean(replaceCatalog));
      },
      onLiveCandle: (assetId, candle) => {
        this.handleLiveCandle(assetId, candle);
      },
    });

    this.hydrateCachedAnalyses();
  }

  public subscribe(listener: (event: MonitorEventPayload) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: MonitorEventPayload): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private hydrateCachedAnalyses(): void {
    const storedIds = this.storage.listStoredAssetIds();
    const todayDate = getZonedParts(Math.floor(Date.now() / 1000), this.state.timezone).date;

    for (const assetId of storedIds) {
      const cached = this.storage.loadAnalysis(assetId);
      if (!cached) continue;

      const asset = this.state.discoveredAssets.find((a) => a.id === assetId);
      if (
        cached.timezone === this.state.timezone &&
        cached.referenceDate === todayDate &&
        cached.weeksCount === this.state.weeksCount
      ) {
        this.summaries.set(assetId, {
          ...cached.summary,
          monitored: this.state.monitoredAssetIds.includes(assetId),
        });
        this.patternsByAsset.set(assetId, cached.patterns);
      } else if (asset) {
        const candles = this.storage.loadCandles(assetId);
        if (candles.size > 0) {
          this.recomputeAsset(asset, false);
        }
      }
    }
  }

  private async handlePostConnect(): Promise<void> {
    try {
      await this.iqClient.fetchAvailableAssets();
    } catch {
      // Non-fatal; initialization-data may already supply assets
    }

    if (this.state.monitoringActive && this.state.monitoredAssetIds.length > 0) {
      for (const assetId of this.state.monitoredAssetIds) {
        this.iqClient.subscribeLiveCandles(assetId);
      }
    }
  }

  private mergeDiscoveredAssets(incoming: IqOptionAsset[], replaceCatalog = false): void {
    const byId = new Map<number, IqOptionAsset>();
    const storedIds = new Set(this.storage.listStoredAssetIds());

    if (replaceCatalog) {
      // Preserve monitored assets or those with stored candles, marking absent ones as closed right now
      for (const existing of this.state.discoveredAssets) {
        if (this.state.monitoredAssetIds.includes(existing.id) || storedIds.has(existing.id)) {
          byId.set(existing.id, {
            ...existing,
            enabled: false,
            openMarkets: [],
            monitored: this.state.monitoredAssetIds.includes(existing.id),
          });
        }
      }
    } else {
      for (const existing of this.state.discoveredAssets) {
        byId.set(existing.id, existing);
      }
    }

    for (const item of incoming) {
      const monitored = this.state.monitoredAssetIds.includes(item.id);
      byId.set(item.id, { ...item, monitored });
    }

    this.state.discoveredAssets = Array.from(byId.values()).sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.symbol.localeCompare(b.symbol);
    });
    this.storage.saveState(this.state);
    this.emit({ type: 'assets:updated', data: this.state.discoveredAssets });
  }

  public getConnectionStatus(): ConnectionStatus {
    return this.iqClient.getStatus();
  }

  public getDiscoveredAssets(): IqOptionAsset[] {
    return this.state.discoveredAssets.map((a) => ({
      ...a,
      monitored: this.state.monitoredAssetIds.includes(a.id),
    }));
  }

  public getOverview(): MonitorOverview {
    const allPatterns = this.getAllPatterns();
    return buildMonitorOverview({
      timezone: this.state.timezone,
      config: {
        weeksCount: this.state.weeksCount,
        selectedWeekdays: [...this.state.selectedWeekdays],
        topHoursLimit: this.state.topHoursLimit,
        liveDurationMinutes: this.state.liveDurationMinutes,
      },
      monitoringActive: this.state.monitoringActive,
      lastUpdatedAt: this.state.lastUpdatedAt,
      totalAssetsDiscovered: this.state.discoveredAssets.length,
      summaries: Array.from(this.summaries.values()),
      allPatterns,
    });
  }

  public updateAnalysisConfig(patch: {
    weeksCount?: number;
    selectedWeekdays?: number[];
    topHoursLimit?: number;
    liveDurationMinutes?: number;
  }): MonitorOverview {
    const prevWeeks = this.state.weeksCount;

    if (patch.weeksCount !== undefined) {
      if (!Number.isInteger(patch.weeksCount) || patch.weeksCount < 2 || patch.weeksCount > 8) {
        throw new Error('Quantidade de semanas deve estar entre 2 e 8.');
      }
      this.state.weeksCount = patch.weeksCount;
      this.state.historyDays = Math.min(63, Math.max(28, patch.weeksCount * 7 + 7));
    }

    if (patch.selectedWeekdays !== undefined) {
      const cleaned = Array.from(
        new Set(patch.selectedWeekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
      ).sort((a, b) => a - b);
      if (cleaned.length === 0) {
        throw new Error('Selecione pelo menos um dia da semana.');
      }
      this.state.selectedWeekdays = cleaned;
    }

    if (patch.topHoursLimit !== undefined) {
      if (!Number.isInteger(patch.topHoursLimit) || patch.topHoursLimit < 1 || patch.topHoursLimit > 12) {
        throw new Error('O limite de melhores horários deve estar entre 1 e 12.');
      }
      this.state.topHoursLimit = patch.topHoursLimit;
    }

    if (patch.liveDurationMinutes !== undefined) {
      if (
        !Number.isInteger(patch.liveDurationMinutes) ||
        patch.liveDurationMinutes < 1 ||
        patch.liveDurationMinutes > 60
      ) {
        throw new Error('O limite de tempo em tempo real deve estar entre 1 e 60 minutos.');
      }
      this.state.liveDurationMinutes = patch.liveDurationMinutes;
    }

    this.storage.saveState(this.state);

    // Recompute stored assets locally if weeksCount changed (zero extra IQ Option requests)
    if (this.state.weeksCount !== prevWeeks) {
      const storedIds = new Set([...this.summaries.keys(), ...this.storage.listStoredAssetIds()]);
      for (const assetId of storedIds) {
        const asset =
          this.state.discoveredAssets.find((a) => a.id === assetId) ??
          (this.summaries.get(assetId)
            ? {
                id: assetId,
                symbol: this.summaries.get(assetId)!.assetSymbol,
                rawName: this.summaries.get(assetId)!.assetSymbol,
                category: this.summaries.get(assetId)!.category,
                isOtc: this.summaries.get(assetId)!.isOtc,
                enabled: true,
                monitored: this.state.monitoredAssetIds.includes(assetId),
              }
            : null);
        if (asset) {
          const candles = this.storage.loadCandles(assetId);
          if (candles.size > 0) {
            this.recomputeAsset(asset, true);
          }
        }
      }
    }

    const overview = this.getOverview();
    this.emit({ type: 'overview:updated', data: overview });
    return overview;
  }

  private getAllPatterns(): PatternRecord[] {
    const all: PatternRecord[] = [];
    for (const list of this.patternsByAsset.values()) {
      for (const p of list) all.push(p);
    }
    return all;
  }

  public getAssetDetail(assetId: number, dayOfWeek?: number): {
    summary: AssetAnalysisSummary | null;
    patterns: PatternRecord[];
  } {
    const summary = this.summaries.get(assetId) ?? null;
    const all = this.patternsByAsset.get(assetId) ?? [];
    const patterns =
      dayOfWeek !== undefined ? all.filter((p) => p.dayOfWeek === dayOfWeek) : all;
    return { summary, patterns };
  }

  public getRecentCandles(assetId: number, limit = 120): CandleM1[] {
    const safeLimit = Math.min(360, Math.max(10, Math.floor(limit)));
    const stored = this.storage.loadCandles(assetId);
    const merged = new Map<number, CandleM1>(stored);
    const latest = this.latestCandles.get(assetId);
    if (latest) {
      merged.set(latest.from, latest);
    }
    const sorted = Array.from(merged.values()).sort((a, b) => a.from - b.from);
    if (sorted.length <= safeLimit) return sorted;
    return sorted.slice(sorted.length - safeLimit);
  }

  public async fetchRecentCandles(assetId: number, limit = 160): Promise<CandleM1[]> {
    const safeLimit = Math.min(360, Math.max(10, Math.floor(limit)));
    const current = this.getRecentCandles(assetId, safeLimit);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const newestFrom = current.length > 0 ? current[current.length - 1].from : 0;
    const isStale = current.length < Math.min(safeLimit, 28) || nowSeconds - newestFrom > 180;

    if (!this.iqClient.isConnected() || !isStale) {
      return current;
    }

    const inFlight = this.recentCandleFetches.get(assetId);
    if (inFlight) {
      return inFlight;
    }

    const task = (async () => {
      try {
        const fetched = await this.iqClient.fetchCandlesBatch(
          assetId,
          nowSeconds,
          Math.max(safeLimit, 160),
        );
        if (fetched.length > 0) {
          this.storage.upsertCandles(assetId, fetched, true);
          const latestFetched = fetched.reduce((acc, c) => (c.from > acc.from ? c : acc), fetched[0]);
          const existingLatest = this.latestCandles.get(assetId);
          if (!existingLatest || latestFetched.from >= existingLatest.from) {
            this.latestCandles.set(assetId, latestFetched);
          }
          const summary = this.summaries.get(assetId);
          if (summary) {
            summary.lastCandleAt = Math.max(summary.lastCandleAt ?? 0, latestFetched.from);
            summary.candlesCount = this.storage.loadCandles(assetId).size;
          }
        }
        if (this.state.monitoringActive && this.state.monitoredAssetIds.includes(assetId)) {
          this.iqClient.subscribeLiveCandles(assetId);
        }
      } catch {
        // Fall back gracefully to stored real candles when live fetch fails or market is closed
      } finally {
        this.recentCandleFetches.delete(assetId);
      }
      return this.getRecentCandles(assetId, safeLimit);
    })();

    this.recentCandleFetches.set(assetId, task);
    return task;
  }

  public queryPatterns(filters: PatternFilters): { items: PatternRecord[]; total: number } {
    return filterPatterns(this.getAllPatterns(), filters);
  }

  private computeWindowAnalysis(
    p: PatternRecord,
    durationMinutes: number,
    nowSeconds: number,
  ): LiveWindowAnalysis {
    const safeDuration = Math.min(60, Math.max(1, Math.floor(durationMinutes)));
    const startTs = p.nextTimestamp;
    const endTs = startTs + safeDuration * 60;
    const closeTime = getZonedParts(endTs, this.state.timezone).timeSlot;
    const closed = nowSeconds >= endTs;

    const candlesMap = this.storage.loadCandles(p.assetId);
    const windowCandles: CandleM1[] = [];
    for (let ts = startTs; ts < endTs; ts += 60) {
      const c = candlesMap.get(ts);
      if (c) windowCandles.push(c);
    }

    if (windowCandles.length === 0) {
      return {
        durationMinutes: safeDuration,
        startTime: p.timeSlot,
        closeTime,
        endTimestamp: endTs,
        candlesCount: 0,
        closed,
        comparison: nowSeconds >= startTs && !closed ? 'forming' : 'waiting',
      };
    }

    const first = windowCandles[0];
    const last = windowCandles[windowCandles.length - 1];
    let min = first.min;
    let max = first.max;
    for (const c of windowCandles) {
      if (c.min < min) min = c.min;
      if (c.max > max) max = c.max;
    }

    const open = first.open;
    const close = last.close;
    const direction: 'up' | 'down' | 'doji' =
      close > open ? 'up' : close < open ? 'down' : 'doji';

    let comparison: PatternRecord['liveComparison'] = 'waiting';
    if (!closed) {
      comparison = 'forming';
    } else if (p.status === 'confirmed' && p.dominantDirection) {
      if (direction === p.dominantDirection) comparison = 'matched';
      else if (direction === 'doji') comparison = 'doji';
      else comparison = 'diverged';
    }

    return {
      durationMinutes: safeDuration,
      startTime: p.timeSlot,
      closeTime,
      endTimestamp: endTs,
      open,
      close,
      min,
      max,
      direction,
      candlesCount: windowCandles.length,
      closed,
      comparison,
    };
  }

  public getLiveWatchlist(): PatternRecord[] {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const durationMinutes = this.state.liveDurationMinutes ?? 1;
    const todayDow = getZonedParts(nowSeconds, this.state.timezone).dayOfWeek;
    const windowStart = nowSeconds - Math.max(30, durationMinutes + 15) * 60;
    const windowEnd = nowSeconds + 90 * 60;

    return this.getAllPatterns()
      .filter(
        (p) =>
          p.status === 'confirmed' &&
          p.dayOfWeek === todayDow &&
          p.nextTimestamp >= windowStart &&
          p.nextTimestamp <= windowEnd,
      )
      .sort((a, b) => a.nextTimestamp - b.nextTimestamp)
      .map((p) => {
        const windowAnalysis = this.computeWindowAnalysis(p, durationMinutes, nowSeconds);
        return {
          ...p,
          windowAnalysis,
          liveComparison: windowAnalysis.comparison,
        };
      });
  }

  public getDailyReport(params?: { date?: string; durationMinutes?: number }): DailyReportResponse {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const todayDate = getZonedParts(nowSeconds, this.state.timezone).date;
    const rawDate = params?.date;
    const targetDate =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayDate;

    const rawDuration = params?.durationMinutes ?? this.state.liveDurationMinutes ?? 1;
    const durationMinutes = Math.min(60, Math.max(1, Math.floor(rawDuration)));
    const weeksCount = this.state.weeksCount;
    const targetDow = getCalendarDayOfWeek(targetDate);
    const targetDayName = DAY_NAMES_PT[targetDow];
    const isToday = targetDate === todayDate;
    const isFuture = targetDate > todayDate;
    const { referenceDates } = getEquivalentDatesForWeekday(targetDate, targetDow, weeksCount);

    // Collect assets that have stored candles
    const assetIds = new Set<number>([...this.summaries.keys(), ...this.storage.listStoredAssetIds()]);
    const assetsList: Array<{ assetId: number; assetSymbol: string; candlesCount: number }> = [];
    const patternsForDay: PatternRecord[] = [];
    let minStoredDate: string | null = null;
    let maxStoredDate: string | null = null;

    for (const assetId of assetIds) {
      const candles = this.storage.loadCandles(assetId);
      if (candles.size === 0) continue;

      const summary = this.summaries.get(assetId);
      const discovered = this.state.discoveredAssets.find((a) => a.id === assetId);
      const assetSymbol = summary?.assetSymbol ?? discovered?.symbol ?? `ID ${assetId}`;
      assetsList.push({ assetId, assetSymbol, candlesCount: candles.size });

      if (summary?.oldestCandleDate) {
        if (!minStoredDate || summary.oldestCandleDate < minStoredDate) minStoredDate = summary.oldestCandleDate;
      }
      if (summary?.newestCandleDate) {
        if (!maxStoredDate || summary.newestCandleDate > maxStoredDate) maxStoredDate = summary.newestCandleDate;
      }

      if (isToday && this.patternsByAsset.has(assetId)) {
        const cached = this.patternsByAsset.get(assetId) ?? [];
        for (const p of cached) {
          if (p.status === 'confirmed' && p.dayOfWeek === targetDow && p.nextDate === targetDate) {
            patternsForDay.push(p);
          }
        }
      } else {
        const built = buildConfirmedPatternsForDate({
          assetId,
          assetSymbol,
          candles,
          targetDate,
          timeZone: this.state.timezone,
          weeksCount,
          nowSeconds,
        });
        for (const p of built.patterns) {
          patternsForDay.push(p);
        }
      }
    }

    assetsList.sort((a, b) => a.assetSymbol.localeCompare(b.assetSymbol));

    const items: DailyReportItem[] = patternsForDay
      .map((p) => {
        const windowAnalysis = this.computeWindowAnalysis(p, durationMinutes, nowSeconds);
        let resultStatus: DailyResultStatus;
        if (windowAnalysis.closed) {
          if (windowAnalysis.candlesCount === 0 || !windowAnalysis.direction) {
            resultStatus = 'no_data';
          } else {
            resultStatus = windowAnalysis.comparison === 'matched'
              ? 'matched'
              : windowAnalysis.comparison === 'doji'
                ? 'doji'
                : 'diverged';
          }
        } else if (nowSeconds >= p.nextTimestamp) {
          resultStatus = 'forming';
        } else {
          resultStatus = 'waiting';
        }
        return {
          ...p,
          windowAnalysis,
          liveComparison: windowAnalysis.comparison,
          resultStatus,
        };
      })
      .sort((a, b) => a.nextTimestamp - b.nextTimestamp || a.assetSymbol.localeCompare(b.assetSymbol));

    let matched = 0;
    let diverged = 0;
    let doji = 0;
    let noData = 0;
    let inProgress = 0;
    let waiting = 0;

    for (const item of items) {
      if (item.resultStatus === 'matched') matched++;
      else if (item.resultStatus === 'diverged') diverged++;
      else if (item.resultStatus === 'doji') doji++;
      else if (item.resultStatus === 'no_data') noData++;
      else if (item.resultStatus === 'forming') inProgress++;
      else waiting++;
    }

    const decided = matched + diverged;
    const hitRate = decided > 0 ? Math.round((matched / decided) * 100) : null;

    // Build quick selector for the last 10 days up to today
    const availableDates: DailyReportDateOption[] = [];
    for (let offset = 0; offset < 10; offset++) {
      const d = addCalendarDays(todayDate, -offset);
      const dow = getCalendarDayOfWeek(d);
      const short = DAY_NAMES_SHORT_PT[dow];
      const hasCandles =
        minStoredDate !== null &&
        maxStoredDate !== null &&
        d >= minStoredDate &&
        d <= maxStoredDate;
      availableDates.push({
        date: d,
        dayOfWeek: dow,
        dayShortName: short,
        label: offset === 0 ? 'Hoje' : offset === 1 ? 'Ontem' : short,
        isToday: offset === 0,
        hasCandles,
      });
    }

    return {
      date: targetDate,
      dayOfWeek: targetDow,
      dayName: targetDayName,
      isToday,
      isFuture,
      timezone: this.state.timezone,
      weeksCount,
      durationMinutes,
      referenceDates,
      generatedAt: Date.now(),
      assets: assetsList,
      availableDates,
      summary: {
        total: items.length,
        matched,
        diverged,
        doji,
        noData,
        inProgress,
        waiting,
        decided,
        hitRate,
      },
      items,
    };
  }

  public async checkCompatibility(): Promise<CompatibilityReport> {
    this.lastCompatibility = await runCompatibilityCheck(
      this.storage.isAccessible(),
      this.state.timezone,
    );
    return this.lastCompatibility;
  }

  public getLastCompatibility(): CompatibilityReport | null {
    return this.lastCompatibility;
  }

  public async connectWithCredentials(email: string, password: string, mode: BalanceMode): Promise<ConnectionStatus> {
    return this.iqClient.connectWithCredentials(email, password, mode);
  }

  public async verifyTwoFactor(code: string, mode: BalanceMode): Promise<ConnectionStatus> {
    return this.iqClient.verifyTwoFactor(code, mode);
  }

  public async connectWithSsid(ssid: string, mode: BalanceMode): Promise<ConnectionStatus> {
    return this.iqClient.connectWithSsid(ssid, mode);
  }

  public disconnect(): void {
    this.iqClient.disconnect();
  }

  public setBalanceMode(mode: BalanceMode): ConnectionStatus {
    this.iqClient.setMode(mode);
    return this.iqClient.getStatus();
  }

  public setMonitoringActive(active: boolean): MonitorOverview {
    this.state.monitoringActive = active;
    this.storage.saveState(this.state);

    if (this.iqClient.isConnected()) {
      for (const assetId of this.state.monitoredAssetIds) {
        if (active) this.iqClient.subscribeLiveCandles(assetId);
        else this.iqClient.unsubscribeLiveCandles(assetId);
      }
    }

    const overview = this.getOverview();
    this.emit({ type: 'overview:updated', data: overview });
    return overview;
  }

  public setTimezone(tz: string): MonitorOverview {
    if (!isValidTimeZone(tz)) {
      throw new Error('Fuso horário inválido.');
    }
    this.state.timezone = tz;
    this.storage.saveState(this.state);

    for (const assetId of this.state.monitoredAssetIds) {
      const asset = this.state.discoveredAssets.find((a) => a.id === assetId);
      if (asset) {
        this.recomputeAsset(asset, true);
      }
    }

    const overview = this.getOverview();
    this.emit({ type: 'overview:updated', data: overview });
    return overview;
  }

  public async setAssetMonitored(assetId: number, monitored: boolean): Promise<IqOptionAsset[]> {
    const asset = this.state.discoveredAssets.find((a) => a.id === assetId);
    if (!asset) {
      throw new Error('Ativo não encontrado na lista da IQ Option.');
    }

    const set = new Set(this.state.monitoredAssetIds);
    if (monitored) {
      set.add(assetId);
      asset.monitored = true;
      if (this.iqClient.isConnected() && this.state.monitoringActive) {
        this.iqClient.subscribeLiveCandles(assetId);
      }
    } else {
      set.delete(assetId);
      asset.monitored = false;
      if (this.iqClient.isConnected()) {
        this.iqClient.unsubscribeLiveCandles(assetId);
      }
    }

    this.state.monitoredAssetIds = Array.from(set);
    this.storage.saveState(this.state);

    const existingSummary = this.summaries.get(assetId);
    if (existingSummary) {
      existingSummary.monitored = monitored;
      this.summaries.set(assetId, existingSummary);
    }

    this.emit({ type: 'assets:updated', data: this.getDiscoveredAssets() });
    this.emit({ type: 'overview:updated', data: this.getOverview() });
    return this.getDiscoveredAssets();
  }

  public async refreshAssets(): Promise<IqOptionAsset[]> {
    if (!this.iqClient.isConnected()) {
      throw new Error('Conecte-se à IQ Option primeiro para atualizar a lista de ativos.');
    }
    return this.iqClient.fetchAvailableAssets();
  }

  /**
   * Collects historical M1 candles for the given asset covering the requested window (default 28 days)
   * using rate-limited backward pagination (max 1000 candles per call).
   * Prevents duplicate simultaneous syncs for the same asset.
   */
  public async syncAssetHistory(assetId: number, daysBack = 28): Promise<AssetAnalysisSummary> {
    if (!this.iqClient.isConnected()) {
      throw new Error('Conecte-se à IQ Option antes de coletar o histórico M1.');
    }
    if (this.syncingAssets.has(assetId)) {
      throw new Error('Sincronização já está em andamento para este ativo.');
    }

    const asset = this.state.discoveredAssets.find((a) => a.id === assetId);
    if (!asset) {
      throw new Error('Ativo não encontrado.');
    }

    this.syncingAssets.add(assetId);
    const neededDays = Math.max(daysBack, this.state.weeksCount * 7 + 7);
    const safeDays = Math.min(63, Math.max(14, neededDays));
    const targetFromSeconds = Math.floor(Date.now() / 1000) - safeDays * 24 * 60 * 60;
    const totalBatchesPlanned = Math.ceil((safeDays * 1440) / 1000);

    const baseSummary: AssetAnalysisSummary = this.summaries.get(assetId) ?? {
      assetId: asset.id,
      assetSymbol: asset.symbol,
      category: asset.category,
      isOtc: asset.isOtc,
      monitored: this.state.monitoredAssetIds.includes(asset.id),
      analysisState: 'syncing',
      candlesCount: this.storage.loadCandles(assetId).size,
      confirmedCount: 0,
      discardedCount: 0,
      incompleteCount: 0,
      confirmedUpCount: 0,
      confirmedDownCount: 0,
      confirmedDojiCount: 0,
      confirmedHours: [],
      nextConfirmedSlots: [],
      weekdaysSummary: [],
    };

    baseSummary.analysisState = 'syncing';
    baseSummary.analysisError = undefined;
    baseSummary.syncProgress = {
      collected: 0,
      batchesCompleted: 0,
      totalBatchesPlanned,
    };
    this.summaries.set(assetId, baseSummary);
    this.emit({ type: 'analysis:progress', data: { ...baseSummary } });

    try {
      let cursorTo = Math.floor(Date.now() / 1000);
      let totalCollected = 0;
      let batchesCompleted = 0;
      let consecutiveEmpty = 0;

      while (cursorTo > targetFromSeconds && batchesCompleted < totalBatchesPlanned + 5) {
        const batch = await this.iqClient.fetchCandlesBatch(assetId, cursorTo, 1000);
        batchesCompleted++;

        if (batch.length === 0) {
          consecutiveEmpty++;
          if (consecutiveEmpty >= 2) break;
          // Jump backward 1 day to pass weekend/holiday closure
          cursorTo -= 24 * 3600;
          await sleep(300);
          continue;
        }

        consecutiveEmpty = 0;
        this.storage.upsertCandles(assetId, batch, false);
        totalCollected += batch.length;

        const oldestInBatch = Math.min(...batch.map((c) => c.from));
        const oldestDateLabel = getZonedParts(oldestInBatch, this.state.timezone).date;

        baseSummary.syncProgress = {
          collected: totalCollected,
          batchesCompleted,
          totalBatchesPlanned,
          currentRangeLabel: oldestDateLabel,
        };
        this.emit({ type: 'analysis:progress', data: { ...baseSummary } });

        if (oldestInBatch >= cursorTo) {
          break;
        }
        cursorTo = oldestInBatch - 60;

        // Controlled pacing to respect IQ Option rate limits
        await sleep(350);
      }

      this.storage.saveCandles(assetId);
      const summary = this.recomputeAsset(asset, true);
      this.state.lastUpdatedAt = Date.now();
      this.storage.saveState(this.state);

      if (this.state.monitoringActive && this.state.monitoredAssetIds.includes(assetId)) {
        this.iqClient.subscribeLiveCandles(assetId);
      }

      this.emit({ type: 'overview:updated', data: this.getOverview() });
      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao coletar histórico M1.';
      baseSummary.analysisState = 'error';
      baseSummary.analysisError = msg;
      baseSummary.syncProgress = undefined;
      this.summaries.set(assetId, baseSummary);
      this.emit({ type: 'analysis:progress', data: { ...baseSummary } });
      throw err;
    } finally {
      this.syncingAssets.delete(assetId);
    }
  }

  private recomputeAsset(asset: IqOptionAsset, persist: boolean): AssetAnalysisSummary {
    const candles = this.storage.loadCandles(asset.id);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const referenceDate = getZonedParts(nowSeconds, this.state.timezone).date;

    const { summary, patterns } = analyzeSingleAsset({
      asset: { ...asset, monitored: this.state.monitoredAssetIds.includes(asset.id) },
      candles,
      referenceDate,
      timeZone: this.state.timezone,
      weeksCount: this.state.weeksCount,
      nowSeconds,
    });

    this.summaries.set(asset.id, summary);
    this.patternsByAsset.set(asset.id, patterns);

    if (persist) {
      this.storage.saveAnalysis({
        assetId: asset.id,
        timezone: this.state.timezone,
        referenceDate,
        weeksCount: this.state.weeksCount,
        computedAt: Date.now(),
        summary,
        patterns,
      });
    }

    return summary;
  }

  private handleLiveCandle(assetId: number, candle: CandleM1): void {
    this.latestCandles.set(assetId, candle);
    if (!this.state.monitoringActive) return;

    this.storage.upsertCandles(assetId, [candle], false);
    this.state.lastUpdatedAt = Date.now();

    // Debounce disk write per asset so high-frequency ticks never thrash disk I/O
    if (!this.livePersistTimers.has(assetId)) {
      const timer = setTimeout(() => {
        this.livePersistTimers.delete(assetId);
        this.storage.saveCandles(assetId);
      }, 5000);
      this.livePersistTimers.set(assetId, timer);
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const durationMinutes = this.state.liveDurationMinutes ?? 1;
    const patterns = this.patternsByAsset.get(assetId) ?? [];
    const updatedPatterns: PatternRecord[] = [];

    for (const p of patterns) {
      const endTs = p.nextTimestamp + durationMinutes * 60;
      const inDurationWindow = candle.from >= p.nextTimestamp && candle.from < endTs;
      if (!inDurationWindow) continue;

      if (p.nextTimestamp === candle.from) {
        const closed = nowSeconds >= candle.to;
        const currentCandle = {
          from: candle.from,
          open: candle.open,
          close: candle.close,
          min: candle.min,
          max: candle.max,
          direction: candle.direction,
          closed,
          updatedAt: Date.now(),
        };
        p.currentCandle = currentCandle;
        p.liveComparison = computeLiveComparison(p.dominantDirection, p.status, currentCandle);
      }

      if (p.status === 'confirmed') {
        const windowAnalysis = this.computeWindowAnalysis(p, durationMinutes, nowSeconds);
        updatedPatterns.push({
          ...p,
          windowAnalysis,
          liveComparison: windowAnalysis.comparison,
        });
      }
    }

    const summary = this.summaries.get(assetId);
    if (summary) {
      summary.lastCandleAt = candle.from;
      summary.candlesCount = this.storage.loadCandles(assetId).size;
    }

    this.emit({
      type: 'candle:live',
      data: { assetId, candle, updatedPatterns },
    });
  }

  public removeAssetData(assetId: number): MonitorOverview {
    this.storage.clearAssetData(assetId);
    this.summaries.delete(assetId);
    this.patternsByAsset.delete(assetId);
    this.latestCandles.delete(assetId);
    this.state.monitoredAssetIds = this.state.monitoredAssetIds.filter((id) => id !== assetId);
    this.storage.saveState(this.state);
    if (this.iqClient.isConnected()) {
      this.iqClient.unsubscribeLiveCandles(assetId);
    }
    const overview = this.getOverview();
    this.emit({ type: 'overview:updated', data: overview });
    return overview;
  }
}
