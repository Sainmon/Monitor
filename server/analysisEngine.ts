import type {
  AnalysisConfig,
  AssetAnalysisSummary,
  CandleDirection,
  CandleM1,
  IqOptionAsset,
  LiveComparisonStatus,
  MonitorOverview,
  PatternFilters,
  PatternRecord,
  PatternStatus,
  TopHourEntry,
  WeekdayTopHours,
  WeekObservation,
} from '../src/types.ts';
import {
  DAY_NAMES_PT,
  getEquivalentDatesForWeekday,
  getZonedParts,
  zonedDateTimeToUnix,
} from './timeUtils.ts';

export function computeLiveComparison(
  expected: 'up' | 'down' | 'doji' | null,
  status: PatternStatus,
  currentCandle?: PatternRecord['currentCandle'],
): LiveComparisonStatus {
  if (!currentCandle) return 'waiting';
  if (!currentCandle.closed) return 'forming';
  if (status !== 'confirmed' || !expected) return 'waiting';
  if (currentCandle.direction === expected) return 'matched';
  if (currentCandle.direction === 'doji') return 'doji';
  return 'diverged';
}

function classifyObservations(
  observations: WeekObservation[],
  requiredWeeks: number,
): {
  status: PatternStatus;
  matchCount: number;
  presentCount: number;
  dominantDirection: 'up' | 'down' | 'doji' | null;
} {
  let upCount = 0;
  let downCount = 0;
  let dojiCount = 0;

  for (const obs of observations) {
    if (obs.direction === 'up') upCount++;
    else if (obs.direction === 'down') downCount++;
    else if (obs.direction === 'doji') dojiCount++;
  }

  const presentCount = upCount + downCount + dojiCount;
  const maxCount = Math.max(upCount, downCount, dojiCount);

  // Strict rule: missing data NEVER counts as confirmation
  if (presentCount < requiredWeeks) {
    return {
      status: 'incomplete',
      matchCount: maxCount,
      presentCount,
      dominantDirection: null,
    };
  }

  // Strict N/N confirmation rule across all configured weeks
  if (upCount === requiredWeeks) {
    return { status: 'confirmed', matchCount: requiredWeeks, presentCount: requiredWeeks, dominantDirection: 'up' };
  }
  if (downCount === requiredWeeks) {
    return { status: 'confirmed', matchCount: requiredWeeks, presentCount: requiredWeeks, dominantDirection: 'down' };
  }
  if (dojiCount === requiredWeeks) {
    return { status: 'confirmed', matchCount: requiredWeeks, presentCount: requiredWeeks, dominantDirection: 'doji' };
  }

  // Divergent pattern: retained in history as discarded
  let dominantDirection: 'up' | 'down' | 'doji' | null = null;
  if (upCount > downCount && upCount > dojiCount) dominantDirection = 'up';
  else if (downCount > upCount && downCount > dojiCount) dominantDirection = 'down';
  else if (dojiCount > upCount && dojiCount > downCount) dominantDirection = 'doji';

  return {
    status: 'discarded',
    matchCount: maxCount,
    presentCount,
    dominantDirection,
  };
}

/**
 * Analyzes M1 candles strictly for a single asset.
 * Separates data by weekday (0..6), exact N equivalent dates, and minute slot (HH:MM).
 */
export function analyzeSingleAsset(params: {
  asset: IqOptionAsset;
  candles: Map<number, CandleM1>;
  referenceDate: string; // YYYY-MM-DD in timeZone
  timeZone: string;
  weeksCount?: number;
  nowSeconds?: number;
  analysisState?: AssetAnalysisSummary['analysisState'];
  analysisError?: string;
}): { summary: AssetAnalysisSummary; patterns: PatternRecord[] } {
  const { asset, candles, referenceDate, timeZone } = params;
  const weeksCount = Math.min(8, Math.max(2, Math.floor(params.weeksCount ?? 3)));
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);

  // Build strict date|HH:MM index for THIS asset only
  const index = new Map<string, CandleM1>();
  let minTs = Infinity;
  let maxTs = -Infinity;

  for (const c of candles.values()) {
    const parts = getZonedParts(c.from, timeZone);
    index.set(`${parts.date}|${parts.timeSlot}`, c);
    if (c.from < minTs) minTs = c.from;
    if (c.from > maxTs) maxTs = c.from;
  }

  const patterns: PatternRecord[] = [];
  const weekdaysSummary: AssetAnalysisSummary['weekdaysSummary'] = [];

  let confirmedCount = 0;
  let discardedCount = 0;
  let incompleteCount = 0;
  let confirmedUpCount = 0;
  let confirmedDownCount = 0;
  let confirmedDojiCount = 0;

  const refParts = getZonedParts(zonedDateTimeToUnix(referenceDate, '12:00', timeZone), timeZone);
  const confirmedHoursToday = new Set<number>();

  for (let dow = 0; dow < 7; dow++) {
    const { referenceDates, nextDate } = getEquivalentDatesForWeekday(referenceDate, dow, weeksCount);

    let dowConfirmed = 0;
    let dowDiscarded = 0;
    let dowIncomplete = 0;

    for (let hour = 0; hour < 24; hour++) {
      const hh = String(hour).padStart(2, '0');
      for (let minute = 0; minute < 60; minute++) {
        const mm = String(minute).padStart(2, '0');
        const timeSlot = `${hh}:${mm}`;

        let anyPresent = false;
        const observations: WeekObservation[] = [];

        for (const d of referenceDates) {
          const candle = index.get(`${d}|${timeSlot}`);
          if (candle) {
            anyPresent = true;
            observations.push({
              date: d,
              timestamp: candle.from,
              direction: candle.direction,
              open: candle.open,
              close: candle.close,
              min: candle.min,
              max: candle.max,
              volume: candle.volume,
            });
          } else {
            observations.push({
              date: d,
              timestamp: zonedDateTimeToUnix(d, timeSlot, timeZone),
              direction: 'missing' as CandleDirection,
            });
          }
        }

        if (!anyPresent) continue;

        const { status, matchCount, presentCount, dominantDirection } = classifyObservations(observations, weeksCount);

        if (status === 'confirmed') {
          dowConfirmed++;
          confirmedCount++;
          if (dominantDirection === 'up') confirmedUpCount++;
          else if (dominantDirection === 'down') confirmedDownCount++;
          else if (dominantDirection === 'doji') confirmedDojiCount++;
          if (dow === refParts.dayOfWeek) {
            confirmedHoursToday.add(hour);
          }
        } else if (status === 'discarded') {
          dowDiscarded++;
          discardedCount++;
        } else {
          dowIncomplete++;
          incompleteCount++;
        }

        const nextTimestamp = zonedDateTimeToUnix(nextDate, timeSlot, timeZone);
        const liveCandleRaw = index.get(`${nextDate}|${timeSlot}`);
        const currentCandle = liveCandleRaw
          ? {
              from: liveCandleRaw.from,
              open: liveCandleRaw.open,
              close: liveCandleRaw.close,
              min: liveCandleRaw.min,
              max: liveCandleRaw.max,
              direction: liveCandleRaw.direction,
              closed: nowSeconds >= liveCandleRaw.to,
              updatedAt: Date.now(),
            }
          : undefined;

        patterns.push({
          id: `${asset.id}|${dow}|${timeSlot}|${referenceDates.join(',')}`,
          assetId: asset.id,
          assetSymbol: asset.symbol,
          dayOfWeek: dow,
          dayName: DAY_NAMES_PT[dow],
          timeSlot,
          hour,
          minute,
          observations,
          requiredWeeks: weeksCount,
          matchCount,
          presentCount,
          dominantDirection,
          status,
          nextDate,
          nextTimestamp,
          currentCandle,
          liveComparison: computeLiveComparison(dominantDirection, status, currentCandle),
        });
      }
    }

    weekdaysSummary.push({
      dayOfWeek: dow,
      dayName: DAY_NAMES_PT[dow],
      referenceDates,
      confirmed: dowConfirmed,
      discarded: dowDiscarded,
      incomplete: dowIncomplete,
    });
  }

  const upcomingCutoff = nowSeconds - 120;
  const nextConfirmedSlots = patterns
    .filter(
      (p) =>
        p.status === 'confirmed' &&
        p.dominantDirection !== null &&
        p.nextTimestamp >= upcomingCutoff,
    )
    .sort((a, b) => a.nextTimestamp - b.nextTimestamp)
    .slice(0, 12)
    .map((p) => ({
      dayOfWeek: p.dayOfWeek,
      dayName: p.dayName,
      date: p.nextDate,
      timeSlot: p.timeSlot,
      direction: p.dominantDirection as 'up' | 'down' | 'doji',
      timestamp: p.nextTimestamp,
    }));

  const minRequiredSpanSeconds = (weeksCount * 7 - 1) * 24 * 3600;
  const hasMinSpan = Number.isFinite(minTs) && Number.isFinite(maxTs) && maxTs - minTs >= minRequiredSpanSeconds;
  const defaultState: AssetAnalysisSummary['analysisState'] =
    candles.size === 0 ? 'idle' : hasMinSpan ? 'analyzed' : 'partial';

  const summary: AssetAnalysisSummary = {
    assetId: asset.id,
    assetSymbol: asset.symbol,
    category: asset.category,
    marketTypes: asset.marketTypes,
    openMarkets: asset.openMarkets,
    enabled: asset.enabled,
    isOtc: asset.isOtc,
    monitored: asset.monitored,
    analysisState: params.analysisState ?? defaultState,
    analysisError: params.analysisError,
    candlesCount: candles.size,
    oldestCandleDate: Number.isFinite(minTs) ? getZonedParts(minTs, timeZone).date : undefined,
    newestCandleDate: Number.isFinite(maxTs) ? getZonedParts(maxTs, timeZone).date : undefined,
    lastAnalyzedAt: Date.now(),
    lastCandleAt: Number.isFinite(maxTs) ? maxTs : undefined,
    confirmedCount,
    discardedCount,
    incompleteCount,
    confirmedUpCount,
    confirmedDownCount,
    confirmedDojiCount,
    confirmedHours: Array.from(confirmedHoursToday).sort((a, b) => a - b),
    nextConfirmedSlots,
    weekdaysSummary,
  };

  return { summary, patterns };
}

function rankTopHours(buckets: TopHourEntry[], limit: number): TopHourEntry[] {
  return buckets
    .filter((b) => b.confirmedCount > 0)
    .sort((a, b) => b.confirmedCount - a.confirmedCount || a.hour - b.hour)
    .slice(0, limit);
}

function emptyHourBuckets(): TopHourEntry[] {
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}h`,
    confirmedCount: 0,
    upCount: 0,
    downCount: 0,
    dojiCount: 0,
  }));
}

export function buildMonitorOverview(params: {
  timezone: string;
  config: AnalysisConfig;
  monitoringActive: boolean;
  lastUpdatedAt: number | null;
  totalAssetsDiscovered: number;
  summaries: AssetAnalysisSummary[];
  allPatterns: PatternRecord[];
}): MonitorOverview {
  const { config } = params;
  const selectedSet = new Set(config.selectedWeekdays);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const todayParts = getZonedParts(nowSeconds, params.timezone);
  const { referenceDates } = getEquivalentDatesForWeekday(
    todayParts.date,
    todayParts.dayOfWeek,
    config.weeksCount,
  );

  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour: `${String(hour).padStart(2, '0')}h`,
    up: 0,
    down: 0,
    doji: 0,
    total: 0,
  }));

  const overallTopBuckets = emptyHourBuckets();
  const weekdayTopBuckets = new Map<number, TopHourEntry[]>();
  for (const dow of config.selectedWeekdays) {
    weekdayTopBuckets.set(dow, emptyHourBuckets());
  }

  const recurringHours = new Set<string>();
  let totalConfirmed = 0;
  let totalDiscarded = 0;
  let totalIncomplete = 0;

  for (const p of params.allPatterns) {
    // Strictly respect selected weekdays across totals, chart, and rankings
    if (!selectedSet.has(p.dayOfWeek)) continue;

    if (p.status === 'confirmed') {
      totalConfirmed++;
      const ovBucket = overallTopBuckets[p.hour];
      const dowBuckets = weekdayTopBuckets.get(p.dayOfWeek);
      const dwBucket = dowBuckets?.[p.hour];

      if (p.dominantDirection === 'up') {
        hourlyBuckets[p.hour].up++;
        ovBucket.upCount++;
        if (dwBucket) dwBucket.upCount++;
      } else if (p.dominantDirection === 'down') {
        hourlyBuckets[p.hour].down++;
        ovBucket.downCount++;
        if (dwBucket) dwBucket.downCount++;
      } else if (p.dominantDirection === 'doji') {
        hourlyBuckets[p.hour].doji++;
        ovBucket.dojiCount++;
        if (dwBucket) dwBucket.dojiCount++;
      }
      hourlyBuckets[p.hour].total++;
      ovBucket.confirmedCount++;
      if (dwBucket) dwBucket.confirmedCount++;
      recurringHours.add(`${p.assetId}:${p.dayOfWeek}:${p.hour}`);
    } else if (p.status === 'discarded') {
      totalDiscarded++;
    } else {
      totalIncomplete++;
    }
  }

  const topHoursByWeekday: WeekdayTopHours[] = [...config.selectedWeekdays]
    .sort((a, b) => a - b)
    .map((dow) => {
      const { referenceDates: dowRefDates, nextDate: dowNextDate } = getEquivalentDatesForWeekday(
        todayParts.date,
        dow,
        config.weeksCount,
      );
      return {
        dayOfWeek: dow,
        dayName: DAY_NAMES_PT[dow],
        nextDate: dowNextDate,
        referenceDates: dowRefDates,
        topHours: rankTopHours(weekdayTopBuckets.get(dow) ?? [], config.topHoursLimit),
      };
    });

  let totalAnalyzed = 0;
  for (const s of params.summaries) {
    if (s.candlesCount > 0) totalAnalyzed++;
  }

  return {
    timezone: params.timezone,
    config,
    referenceDate: todayParts.date,
    referenceWeekday: todayParts.dayOfWeek,
    referenceWeekdayName: DAY_NAMES_PT[todayParts.dayOfWeek],
    referenceDatesForToday: referenceDates,
    monitoringActive: params.monitoringActive,
    lastUpdatedAt: params.lastUpdatedAt,
    totalAssetsDiscovered: params.totalAssetsDiscovered,
    totalAssetsAnalyzed: totalAnalyzed,
    totalConfirmedPatterns: totalConfirmed,
    totalDiscardedPatterns: totalDiscarded,
    totalIncompletePatterns: totalIncomplete,
    recurringHoursCount: recurringHours.size,
    hourlyDistribution: hourlyBuckets,
    topHoursOverall: rankTopHours(overallTopBuckets, config.topHoursLimit),
    topHoursByWeekday,
    assets: [...params.summaries].sort(
      (a, b) => b.confirmedCount - a.confirmedCount || a.assetSymbol.localeCompare(b.assetSymbol),
    ),
  };
}

export function filterPatterns(patterns: PatternRecord[], filters: PatternFilters): { items: PatternRecord[]; total: number } {
  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const timeQuery = filters.timeQuery?.trim() ?? '';

  const matched = patterns.filter((p) => {
    if (filters.assetId !== undefined && p.assetId !== filters.assetId) return false;
    if (filters.dayOfWeek !== undefined && p.dayOfWeek !== filters.dayOfWeek) return false;
    if (filters.hour !== undefined && p.hour !== filters.hour) return false;
    if (filters.status && filters.status !== 'all' && p.status !== filters.status) return false;
    if (filters.direction && filters.direction !== 'all' && p.dominantDirection !== filters.direction) return false;
    if (timeQuery && !p.timeSlot.includes(timeQuery)) return false;
    if (filters.date) {
      const matchesDate =
        p.nextDate === filters.date || p.observations.some((obs) => obs.date === filters.date);
      if (!matchesDate) return false;
    }
    if (searchLower) {
      const haystack = `${p.assetSymbol} ${p.dayName} ${p.timeSlot} ${p.nextDate}`.toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }
    return true;
  });

  matched.sort((a, b) => {
    const statusOrder = { confirmed: 0, discarded: 1, incomplete: 2 };
    const diffStatus = statusOrder[a.status] - statusOrder[b.status];
    if (diffStatus !== 0) return diffStatus;
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.timeSlot !== b.timeSlot) return a.timeSlot.localeCompare(b.timeSlot);
    return a.assetSymbol.localeCompare(b.assetSymbol);
  });

  const offset = Math.max(0, filters.offset ?? 0);
  const limit = Math.min(500, Math.max(1, filters.limit ?? 100));

  return {
    items: matched.slice(offset, offset + limit),
    total: matched.length,
  };
}

/**
 * Evaluates all confirmed N/N repetition patterns for a single target date (YYYY-MM-DD)
 * against its exact N equivalent prior weekdays using only real stored M1 candles.
 */
export function buildConfirmedPatternsForDate(params: {
  assetId: number;
  assetSymbol: string;
  candles: Map<number, CandleM1>;
  targetDate: string; // YYYY-MM-DD in timeZone
  timeZone: string;
  weeksCount: number;
  nowSeconds: number;
}): {
  dayOfWeek: number;
  dayName: string;
  referenceDates: string[];
  patterns: PatternRecord[];
} {
  const { assetId, assetSymbol, candles, targetDate, timeZone, nowSeconds } = params;
  const weeksCount = Math.min(8, Math.max(2, Math.floor(params.weeksCount)));
  const targetDow = getZonedParts(zonedDateTimeToUnix(targetDate, '12:00', timeZone), timeZone).dayOfWeek;
  const { referenceDates } = getEquivalentDatesForWeekday(targetDate, targetDow, weeksCount);
  const targetSet = new Set<string>([...referenceDates, targetDate]);

  // Index only candles falling on the target date or its N reference dates
  const index = new Map<string, CandleM1>();
  for (const c of candles.values()) {
    const parts = getZonedParts(c.from, timeZone);
    if (targetSet.has(parts.date)) {
      index.set(`${parts.date}|${parts.timeSlot}`, c);
    }
  }

  const patterns: PatternRecord[] = [];
  for (let hour = 0; hour < 24; hour++) {
    const hh = String(hour).padStart(2, '0');
    for (let minute = 0; minute < 60; minute++) {
      const mm = String(minute).padStart(2, '0');
      const timeSlot = `${hh}:${mm}`;

      const observations: WeekObservation[] = [];
      let anyPresent = false;
      for (const d of referenceDates) {
        const candle = index.get(`${d}|${timeSlot}`);
        if (candle) {
          anyPresent = true;
          observations.push({
            date: d,
            timestamp: candle.from,
            direction: candle.direction,
            open: candle.open,
            close: candle.close,
            min: candle.min,
            max: candle.max,
            volume: candle.volume,
          });
        } else {
          observations.push({
            date: d,
            timestamp: zonedDateTimeToUnix(d, timeSlot, timeZone),
            direction: 'missing' as CandleDirection,
          });
        }
      }
      if (!anyPresent) continue;

      const { status, matchCount, presentCount, dominantDirection } = classifyObservations(observations, weeksCount);
      if (status !== 'confirmed') continue;

      const nextTimestamp = zonedDateTimeToUnix(targetDate, timeSlot, timeZone);
      const liveCandleRaw = index.get(`${targetDate}|${timeSlot}`);
      const currentCandle = liveCandleRaw
        ? {
            from: liveCandleRaw.from,
            open: liveCandleRaw.open,
            close: liveCandleRaw.close,
            min: liveCandleRaw.min,
            max: liveCandleRaw.max,
            direction: liveCandleRaw.direction,
            closed: nowSeconds >= liveCandleRaw.to,
            updatedAt: Date.now(),
          }
        : undefined;

      patterns.push({
        id: `${assetId}|${targetDow}|${timeSlot}|${referenceDates.join(',')}`,
        assetId,
        assetSymbol,
        dayOfWeek: targetDow,
        dayName: DAY_NAMES_PT[targetDow],
        timeSlot,
        hour,
        minute,
        observations,
        requiredWeeks: weeksCount,
        matchCount,
        presentCount,
        dominantDirection,
        status,
        nextDate: targetDate,
        nextTimestamp,
        currentCandle,
        liveComparison: computeLiveComparison(dominantDirection, status, currentCandle),
      });
    }
  }

  return {
    dayOfWeek: targetDow,
    dayName: DAY_NAMES_PT[targetDow],
    referenceDates,
    patterns,
  };
}

