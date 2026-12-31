import type {
  CandleM1,
  OperationalSignal,
  PatternRecord,
  SignalAlertEvent,
  SignalBreakdownRow,
  SignalDirection,
  SignalLifecycleStatus,
  SignalOutcome,
  SignalPerformanceSummary,
} from '../src/types.ts';
import { DAY_NAMES_PT } from './timeUtils.ts';

const OPPORTUNITY_LEAD_SECONDS = 60; // Yellow alert 60s before entry
const ENTRY_GRACE_SECONDS = 10; // Window to emit entry signal at scheduled minute
const EXIT_RESULT_GRACE_SECONDS = 25; // Time allowed after exit to receive final closed candle
const STALE_FEED_THRESHOLD_MS = 120_000; // 2 min max without any server/broker sync

function formatNextMinute(timeSlot: string): string {
  const [hhStr, mmStr] = timeSlot.split(':');
  const total = Number(hhStr) * 60 + Number(mmStr) + 1;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function buildSignalId(
  assetId: number,
  dayOfWeek: number,
  scheduledDate: string,
  entryTime: string,
  direction: SignalDirection,
): string {
  return `${assetId}|${dayOfWeek}|${scheduledDate}|${entryTime}|${direction}`;
}

function resolveOutcome(direction: SignalDirection, candle: CandleM1): SignalOutcome {
  if (candle.close === candle.open) return 'draw';
  if (direction === 'CALL') return candle.close > candle.open ? 'win' : 'loss';
  return candle.close < candle.open ? 'win' : 'loss';
}

function isTerminalStatus(status: SignalLifecycleStatus): boolean {
  return status === 'result_recorded' || status === 'cancelled_unstable';
}

function calcWinRate(wins: number, losses: number): number | null {
  const decided = wins + losses;
  if (decided === 0) return null;
  return Math.round((wins / decided) * 1000) / 10;
}

export class SignalEngine {
  private signals = new Map<string, OperationalSignal>();

  constructor(initialSignals: OperationalSignal[] = []) {
    for (const s of initialSignals) {
      if (s && typeof s.id === 'string') {
        this.signals.set(s.id, s);
      }
    }
  }

  public getAll(): OperationalSignal[] {
    return Array.from(this.signals.values()).sort((a, b) => b.entryTimestamp - a.entryTimestamp);
  }

  public getById(id: string): OperationalSignal | undefined {
    return this.signals.get(id);
  }

  /**
   * Synchronizes upcoming operational signals strictly from confirmed directional 3/3 patterns.
   * Never creates CALL/PUT signals from incomplete, discarded, or Doji patterns.
   * Never overwrites already-emitted, closed, or result-recorded historical signals.
   */
  public syncFromConfirmedPatterns(
    patterns: PatternRecord[],
    nowSeconds: number,
    allowedWeekdays?: number[],
  ): { changed: boolean; createdCount: number } {
    let changed = false;
    let createdCount = 0;

    const allowedSet = allowedWeekdays && allowedWeekdays.length > 0 ? new Set(allowedWeekdays) : null;
    // Only register signals within the next 48 hours so the lifecycle queue stays clean & accurate
    const horizonEnd = nowSeconds + 48 * 3600;

    for (const p of patterns) {
      if (allowedSet && !allowedSet.has(p.dayOfWeek)) continue;
      if (p.status !== 'confirmed') continue;
      if (p.presentCount !== p.requiredWeeks || p.matchCount !== p.requiredWeeks) continue;
      if (p.dominantDirection !== 'up' && p.dominantDirection !== 'down') continue;
      if (p.nextTimestamp < nowSeconds - 5 || p.nextTimestamp > horizonEnd) continue;

      const direction: SignalDirection = p.dominantDirection === 'up' ? 'CALL' : 'PUT';
      const id = buildSignalId(p.assetId, p.dayOfWeek, p.nextDate, p.timeSlot, direction);

      if (this.signals.has(id)) {
        continue;
      }

      const initialStatus: SignalLifecycleStatus =
        p.nextTimestamp - nowSeconds <= OPPORTUNITY_LEAD_SECONDS && p.nextTimestamp > nowSeconds
          ? 'opportunity_identified'
          : p.nextTimestamp <= nowSeconds
            ? 'waiting_time'
            : 'pattern_identified';

      const signal: OperationalSignal = {
        id,
        patternId: p.id,
        assetId: p.assetId,
        assetSymbol: p.assetSymbol,
        dayOfWeek: p.dayOfWeek,
        dayName: p.dayName,
        direction,
        status: initialStatus,
        patternLabel: 'Repetição histórica confirmada',
        patternMatchCount: p.requiredWeeks,
        patternPresentCount: p.requiredWeeks,
        referenceDates: p.observations.map((o) => o.date),
        identifiedAt: Date.now(),
        scheduledDate: p.nextDate,
        entryTime: p.timeSlot,
        exitTime: formatNextMinute(p.timeSlot),
        hour: p.hour,
        durationMinutes: 1,
        entryTimestamp: p.nextTimestamp,
        exitTimestamp: p.nextTimestamp + 60,
        outcome: 'pending',
      };

      this.signals.set(id, signal);
      changed = true;
      createdCount++;
    }

    return { changed, createdCount };
  }

  /**
   * Advances signal lifecycle states deterministically based on wall clock,
   * real IQ Option connection health, and actual received M1 candles.
   */
  public tick(params: {
    nowSeconds: number;
    nowMs: number;
    monitoringActive: boolean;
    brokerConnected: boolean;
    lastBrokerSyncAt?: number;
    getCandle: (assetId: number, fromSeconds: number) => CandleM1 | undefined;
    getLatestCandle: (assetId: number) => CandleM1 | undefined;
  }): { changed: boolean; alerts: SignalAlertEvent[] } {
    const { nowSeconds, nowMs, monitoringActive, brokerConnected, lastBrokerSyncAt, getCandle, getLatestCandle } = params;
    const isFeedFresh =
      brokerConnected &&
      typeof lastBrokerSyncAt === 'number' &&
      nowMs - lastBrokerSyncAt <= STALE_FEED_THRESHOLD_MS;

    let changed = false;
    const alerts: SignalAlertEvent[] = [];

    for (const signal of this.signals.values()) {
      if (isTerminalStatus(signal.status)) continue;

      const deltaToEntry = signal.entryTimestamp - nowSeconds;
      const entryCandle = getCandle(signal.assetId, signal.entryTimestamp);
      const latestCandle = getLatestCandle(signal.assetId);

      // Update live reference / entry / exit prices from REAL candles only
      if (deltaToEntry > 0 && latestCandle && signal.referencePrice !== latestCandle.close) {
        signal.referencePrice = latestCandle.close;
        changed = true;
      }

      if (entryCandle) {
        if (signal.entryPrice !== entryCandle.open) {
          signal.entryPrice = entryCandle.open;
          if (!signal.referencePrice) signal.referencePrice = entryCandle.open;
          changed = true;
        }
        if (signal.exitPrice !== entryCandle.close) {
          signal.exitPrice = entryCandle.close;
          changed = true;
        }
      }

      // 1) Before entry time
      if (nowSeconds < signal.entryTimestamp) {
        if (deltaToEntry <= OPPORTUNITY_LEAD_SECONDS && signal.status !== 'opportunity_identified') {
          if (monitoringActive && brokerConnected && isFeedFresh) {
            signal.status = 'opportunity_identified';
            signal.statusNote = 'Aguardando horário de entrada (dados estáveis).';
            changed = true;
            alerts.push({ kind: 'opportunity', signal: { ...signal }, timestamp: nowMs });
          } else if (signal.status === 'pattern_identified') {
            signal.status = 'waiting_time';
            signal.statusNote = !monitoringActive
              ? 'Monitoramento pausado.'
              : 'Aguardando conexão estável com a IQ Option.';
            changed = true;
          }
        } else if (deltaToEntry > OPPORTUNITY_LEAD_SECONDS && deltaToEntry <= 3600 && signal.status === 'pattern_identified') {
          signal.status = 'waiting_time';
          changed = true;
        }
        continue;
      }

      // 2) At entry window [entryTimestamp, entryTimestamp + ENTRY_GRACE_SECONDS]
      if (
        (signal.status === 'pattern_identified' ||
          signal.status === 'waiting_time' ||
          signal.status === 'opportunity_identified') &&
        nowSeconds >= signal.entryTimestamp
      ) {
        if (nowSeconds <= signal.entryTimestamp + ENTRY_GRACE_SECONDS) {
          if (!monitoringActive) {
            signal.status = 'cancelled_unstable';
            signal.outcome = 'no_data';
            signal.statusNote = 'Monitoramento pausado no horário da entrada.';
            changed = true;
            alerts.push({ kind: 'cancelled', signal: { ...signal }, timestamp: nowMs });
          } else if (!isFeedFresh) {
            signal.status = 'cancelled_unstable';
            signal.outcome = 'no_data';
            signal.statusNote = 'Sinal não emitido: conexão com a IQ Option indisponível ou instável.';
            changed = true;
            alerts.push({ kind: 'cancelled', signal: { ...signal }, timestamp: nowMs });
          } else {
            signal.status = 'entry_emitted';
            signal.entryEmittedAt = nowMs;
            signal.statusNote = 'Oportunidade de entrada identificada com base no padrão histórico 3/3.';
            changed = true;
            alerts.push({ kind: 'entry', signal: { ...signal }, timestamp: nowMs });
          }
        } else {
          // Missed entry window (e.g. server was offline or disconnected during the exact minute)
          signal.status = 'cancelled_unstable';
          signal.outcome = 'no_data';
          signal.statusNote = 'Janela de entrada encerrada sem conexão ativa.';
          changed = true;
        }
        continue;
      }

      // 3) Transition from entry_emitted to in_progress (after 3s so user sees the entry highlight clearly)
      if (signal.status === 'entry_emitted' && nowSeconds >= signal.entryTimestamp + 3 && nowSeconds < signal.exitTimestamp) {
        signal.status = 'in_progress';
        signal.statusNote = 'Operação em acompanhamento até o encerramento do candle M1.';
        changed = true;
        continue;
      }

      // 4) At or past exitTimestamp: emit EXIT signal (validated M1 expiry rule: entry + 1 min)
      if ((signal.status === 'entry_emitted' || signal.status === 'in_progress') && nowSeconds >= signal.exitTimestamp) {
        signal.status = 'exit_emitted';
        signal.exitEmittedAt = nowMs;
        signal.statusNote = 'Momento de encerramento atingido (expiração M1).';
        changed = true;
        alerts.push({ kind: 'exit', signal: { ...signal }, timestamp: nowMs });
        continue;
      }

      // 5) Record real outcome strictly after candle closes and real OHLC exists
      if (signal.status === 'exit_emitted') {
        if (entryCandle && nowSeconds >= signal.exitTimestamp + 2) {
          signal.entryPrice = entryCandle.open;
          signal.exitPrice = entryCandle.close;
          signal.outcome = resolveOutcome(signal.direction, entryCandle);
          signal.status = 'result_recorded';
          signal.resultRecordedAt = nowMs;
          signal.statusNote =
            signal.outcome === 'win'
              ? 'Resultado real positivo conforme fechamento do candle M1.'
              : signal.outcome === 'loss'
                ? 'Resultado real negativo conforme fechamento do candle M1.'
                : 'Empate (Doji): fechamento igual à abertura.';
          changed = true;
          alerts.push({ kind: 'result', signal: { ...signal }, timestamp: nowMs });
        } else if (nowSeconds >= signal.exitTimestamp + EXIT_RESULT_GRACE_SECONDS) {
          signal.outcome = 'no_data';
          signal.status = 'result_recorded';
          signal.resultRecordedAt = nowMs;
          signal.statusNote = 'Candle final não recebido pela corretora dentro do prazo de validação.';
          changed = true;
        }
      }
    }

    return { changed, alerts };
  }

  public removeAssetSignals(assetId: number): boolean {
    let changed = false;
    for (const [id, signal] of this.signals.entries()) {
      if (signal.assetId === assetId && !isTerminalStatus(signal.status)) {
        this.signals.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  public computePerformance(): SignalPerformanceSummary {
    const all = this.getAll();
    let callCount = 0;
    let putCount = 0;
    let activeCount = 0;
    let closedCount = 0;
    let wins = 0;
    let losses = 0;
    let draws = 0;
    let noData = 0;

    const byAssetMap = new Map<string, SignalBreakdownRow>();
    const byWeekdayMap = new Map<number, SignalBreakdownRow>();
    const byHourMap = new Map<number, SignalBreakdownRow>();

    const touchRow = <K extends string | number>(
      map: Map<K, SignalBreakdownRow>,
      key: K,
      label: string,
      s: OperationalSignal,
    ) => {
      let row = map.get(key);
      if (!row) {
        row = {
          key: String(key),
          label,
          total: 0,
          callCount: 0,
          putCount: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          noData: 0,
          winRatePercent: null,
        };
        map.set(key, row);
      }
      row.total++;
      if (s.direction === 'CALL') row.callCount++;
      else row.putCount++;
      if (s.outcome === 'win') row.wins++;
      else if (s.outcome === 'loss') row.losses++;
      else if (s.outcome === 'draw') row.draws++;
      else if (s.outcome === 'no_data') row.noData++;
      row.winRatePercent = calcWinRate(row.wins, row.losses);
    };

    for (const s of all) {
      if (s.direction === 'CALL') callCount++;
      else putCount++;

      if (
        s.status === 'opportunity_identified' ||
        s.status === 'entry_emitted' ||
        s.status === 'in_progress' ||
        s.status === 'exit_emitted'
      ) {
        activeCount++;
      }

      if (s.status === 'result_recorded' || s.status === 'cancelled_unstable') {
        closedCount++;
      }

      if (s.outcome === 'win') wins++;
      else if (s.outcome === 'loss') losses++;
      else if (s.outcome === 'draw') draws++;
      else if (s.outcome === 'no_data') noData++;

      touchRow(byAssetMap, String(s.assetId), s.assetSymbol, s);
      touchRow(byWeekdayMap, s.dayOfWeek, DAY_NAMES_PT[s.dayOfWeek] ?? s.dayName, s);
      touchRow(byHourMap, s.hour, `${String(s.hour).padStart(2, '0')}h`, s);
    }

    return {
      totalSignals: all.length,
      callCount,
      putCount,
      activeCount,
      closedCount,
      wins,
      losses,
      draws,
      noData,
      winRatePercent: calcWinRate(wins, losses),
      byAsset: Array.from(byAssetMap.values()).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label)),
      byWeekday: Array.from(byWeekdayMap.values()).sort((a, b) => Number(a.key) - Number(b.key)),
      byHour: Array.from(byHourMap.values()).sort((a, b) => Number(a.key) - Number(b.key)),
    };
  }
}
