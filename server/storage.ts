import fs from 'node:fs';
import path from 'node:path';
import type {
  AssetAnalysisSummary,
  CandleM1,
  IqOptionAsset,
  OperationalSignal,
  PatternRecord,
} from '../src/types.ts';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const CANDLES_DIR = path.join(DATA_ROOT, 'candles');
const ANALYSIS_DIR = path.join(DATA_ROOT, 'analysis');
const STATE_FILE = path.join(DATA_ROOT, 'state.json');
const SIGNALS_FILE = path.join(DATA_ROOT, 'signals.json');

export interface PersistedAppState {
  timezone: string;
  monitoringActive: boolean;
  discoveredAssets: IqOptionAsset[];
  monitoredAssetIds: number[];
  lastUpdatedAt: number | null;
  historyDays: number;
  weeksCount: number;
  selectedWeekdays: number[];
  topHoursLimit: number;
}

export interface PersistedAssetAnalysis {
  assetId: number;
  timezone: string;
  referenceDate: string;
  weeksCount: number;
  computedAt: number;
  summary: AssetAnalysisSummary;
  patterns: PatternRecord[];
}

const DEFAULT_STATE: PersistedAppState = {
  timezone: 'America/Sao_Paulo',
  monitoringActive: true,
  discoveredAssets: [],
  monitoredAssetIds: [],
  lastUpdatedAt: null,
  historyDays: 28,
  weeksCount: 3,
  selectedWeekdays: [0, 1, 2, 3, 4, 5, 6],
  topHoursLimit: 3,
};

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function assertSafeChildPath(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!resolved.startsWith(normalizedBase)) {
    throw new Error('Caminho de arquivo inválido.');
  }
  return resolved;
}

function validateAssetId(assetId: number): string {
  if (!Number.isInteger(assetId) || assetId <= 0 || assetId > 1_000_000_000) {
    throw new Error('ID de ativo inválido.');
  }
  return String(assetId);
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data), 'utf8');
  fs.renameSync(tempPath, filePath);
}

export class MonitorStorage {
  private candleCache = new Map<number, Map<number, CandleM1>>();

  constructor() {
    ensureDir(DATA_ROOT);
    ensureDir(CANDLES_DIR);
    ensureDir(ANALYSIS_DIR);
  }

  public isAccessible(): boolean {
    try {
      ensureDir(DATA_ROOT);
      fs.accessSync(DATA_ROOT, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  public loadState(): PersistedAppState {
    try {
      if (!fs.existsSync(STATE_FILE)) {
        return { ...DEFAULT_STATE };
      }
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
      const rawWeekdays = Array.isArray(parsed.selectedWeekdays)
        ? Array.from(
            new Set(
              parsed.selectedWeekdays.filter(
                (d): d is number => Number.isInteger(d) && d >= 0 && d <= 6,
              ),
            ),
          ).sort((a, b) => a - b)
        : DEFAULT_STATE.selectedWeekdays;

      return {
        timezone: typeof parsed.timezone === 'string' && parsed.timezone ? parsed.timezone : DEFAULT_STATE.timezone,
        monitoringActive: typeof parsed.monitoringActive === 'boolean' ? parsed.monitoringActive : DEFAULT_STATE.monitoringActive,
        discoveredAssets: Array.isArray(parsed.discoveredAssets) ? parsed.discoveredAssets : [],
        monitoredAssetIds: Array.isArray(parsed.monitoredAssetIds)
          ? parsed.monitoredAssetIds.filter((id): id is number => Number.isInteger(id) && id > 0)
          : [],
        lastUpdatedAt: typeof parsed.lastUpdatedAt === 'number' ? parsed.lastUpdatedAt : null,
        historyDays: typeof parsed.historyDays === 'number' && parsed.historyDays >= 14 ? parsed.historyDays : DEFAULT_STATE.historyDays,
        weeksCount:
          typeof parsed.weeksCount === 'number' && Number.isInteger(parsed.weeksCount) && parsed.weeksCount >= 2 && parsed.weeksCount <= 8
            ? parsed.weeksCount
            : DEFAULT_STATE.weeksCount,
        selectedWeekdays: rawWeekdays.length > 0 ? rawWeekdays : [...DEFAULT_STATE.selectedWeekdays],
        topHoursLimit:
          typeof parsed.topHoursLimit === 'number' && Number.isInteger(parsed.topHoursLimit) && parsed.topHoursLimit >= 1 && parsed.topHoursLimit <= 12
            ? parsed.topHoursLimit
            : DEFAULT_STATE.topHoursLimit,
      };
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  public saveState(state: PersistedAppState): void {
    writeJsonAtomic(STATE_FILE, state);
  }

  /**
   * Loads deduplicated M1 candles for a single asset into memory cache.
   * Keyed by `from` Unix timestamp (floored to 60s boundary).
   */
  public loadCandles(assetId: number): Map<number, CandleM1> {
    const cached = this.candleCache.get(assetId);
    if (cached) return cached;

    const idStr = validateAssetId(assetId);
    const filePath = assertSafeChildPath(CANDLES_DIR, `${idStr}.json`);
    const map = new Map<number, CandleM1>();

    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const list = JSON.parse(raw) as CandleM1[];
        if (Array.isArray(list)) {
          for (const c of list) {
            if (c && typeof c.from === 'number' && typeof c.open === 'number' && typeof c.close === 'number') {
              const flooredFrom = Math.floor(c.from / 60) * 60;
              map.set(flooredFrom, {
                from: flooredFrom,
                to: flooredFrom + 60,
                open: c.open,
                close: c.close,
                min: typeof c.min === 'number' ? c.min : Math.min(c.open, c.close),
                max: typeof c.max === 'number' ? c.max : Math.max(c.open, c.close),
                volume: typeof c.volume === 'number' ? c.volume : undefined,
                direction: c.close > c.open ? 'up' : c.close < c.open ? 'down' : 'doji',
              });
            }
          }
        }
      } catch {
        // Corrupt file falls back cleanly to empty map
      }
    }

    this.candleCache.set(assetId, map);
    return map;
  }

  /**
   * Upserts candles for a single asset with strict deduplication by `from` timestamp.
   * Returns the count of newly added or updated candles.
   */
  public upsertCandles(assetId: number, incoming: CandleM1[], persist = true): number {
    const map = this.loadCandles(assetId);
    let changed = 0;

    for (const c of incoming) {
      if (!c || !Number.isFinite(c.from) || !Number.isFinite(c.open) || !Number.isFinite(c.close)) {
        continue;
      }
      const flooredFrom = Math.floor(c.from / 60) * 60;
      const normalized: CandleM1 = {
        from: flooredFrom,
        to: flooredFrom + 60,
        open: c.open,
        close: c.close,
        min: Number.isFinite(c.min) ? c.min : Math.min(c.open, c.close),
        max: Number.isFinite(c.max) ? c.max : Math.max(c.open, c.close),
        volume: typeof c.volume === 'number' && Number.isFinite(c.volume) ? c.volume : undefined,
        direction: c.close > c.open ? 'up' : c.close < c.open ? 'down' : 'doji',
      };

      const existing = map.get(flooredFrom);
      if (
        !existing ||
        existing.open !== normalized.open ||
        existing.close !== normalized.close ||
        existing.min !== normalized.min ||
        existing.max !== normalized.max ||
        existing.volume !== normalized.volume
      ) {
        map.set(flooredFrom, normalized);
        changed++;
      }
    }

    // Keep last 70 days of M1 candles to support up to 8-week comparisons cleanly
    const cutoffSeconds = Math.floor(Date.now() / 1000) - 70 * 24 * 60 * 60;
    for (const key of map.keys()) {
      if (key < cutoffSeconds) {
        map.delete(key);
      }
    }

    if (persist && changed > 0) {
      this.saveCandles(assetId);
    }

    return changed;
  }

  public saveCandles(assetId: number): void {
    const idStr = validateAssetId(assetId);
    const map = this.candleCache.get(assetId);
    if (!map) return;
    const sorted = Array.from(map.values()).sort((a, b) => a.from - b.from);
    const filePath = assertSafeChildPath(CANDLES_DIR, `${idStr}.json`);
    writeJsonAtomic(filePath, sorted);
  }

  public loadAnalysis(assetId: number): PersistedAssetAnalysis | null {
    try {
      const idStr = validateAssetId(assetId);
      const filePath = assertSafeChildPath(ANALYSIS_DIR, `${idStr}.json`);
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw) as PersistedAssetAnalysis;
    } catch {
      return null;
    }
  }

  public saveAnalysis(analysis: PersistedAssetAnalysis): void {
    const idStr = validateAssetId(analysis.assetId);
    const filePath = assertSafeChildPath(ANALYSIS_DIR, `${idStr}.json`);
    writeJsonAtomic(filePath, analysis);
  }

  public listStoredAssetIds(): number[] {
    try {
      if (!fs.existsSync(ANALYSIS_DIR)) return [];
      return fs
        .readdirSync(ANALYSIS_DIR)
        .filter((name) => /^\d+\.json$/.test(name))
        .map((name) => Number(name.replace('.json', '')))
        .filter((id) => Number.isInteger(id) && id > 0);
    } catch {
      return [];
    }
  }

  public clearAssetData(assetId: number): void {
    const idStr = validateAssetId(assetId);
    this.candleCache.delete(assetId);
    const candleFile = assertSafeChildPath(CANDLES_DIR, `${idStr}.json`);
    const analysisFile = assertSafeChildPath(ANALYSIS_DIR, `${idStr}.json`);
    if (fs.existsSync(candleFile)) fs.unlinkSync(candleFile);
    if (fs.existsSync(analysisFile)) fs.unlinkSync(analysisFile);
  }

  public loadSignals(): OperationalSignal[] {
    try {
      if (!fs.existsSync(SIGNALS_FILE)) return [];
      const raw = fs.readFileSync(SIGNALS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as OperationalSignal[]) : [];
    } catch {
      return [];
    }
  }

  public saveSignals(signals: OperationalSignal[]): void {
    // Keep the most recent 2,000 signals to bound file size cleanly while retaining full real history
    const trimmed = [...signals]
      .sort((a, b) => b.entryTimestamp - a.entryTimestamp)
      .slice(0, 2000);
    writeJsonAtomic(SIGNALS_FILE, trimmed);
  }
}
