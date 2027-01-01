import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CandleM1, ConnectionStatus, MonitorOverview, PatternRecord } from '../types.ts';
import {
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatPrice,
  formatTimestampBR,
} from '../utils/format.ts';
import { DropdownSelect, type DropdownOption } from './DropdownSelect.tsx';

interface LiveTickEntry {
  assetId: number;
  assetSymbol: string;
  candle: CandleM1;
  receivedAt: number;
}

interface LiveMonitorViewProps {
  connection: ConnectionStatus;
  overview: MonitorOverview;
  liveWatchlist: PatternRecord[];
  liveTicks: LiveTickEntry[];
  onToggleMonitoring: (active: boolean) => void;
  onRefreshLive: () => Promise<void> | void;
  onUpdateConfig: (patch: { liveDurationMinutes?: number }) => void;
  onNavigateConnection: () => void;
}

const DURATION_OPTIONS: Array<DropdownOption<number>> = [
  { value: 1, label: '1 minuto', hint: 'M1' },
  { value: 2, label: '2 minutos', hint: 'M2' },
  { value: 3, label: '3 minutos', hint: 'M3' },
  { value: 5, label: '5 minutos', hint: 'M5' },
  { value: 10, label: '10 minutos', hint: 'M10' },
  { value: 15, label: '15 minutos', hint: 'M15' },
  { value: 30, label: '30 minutos', hint: 'M30' },
  { value: 60, label: '60 minutos', hint: 'H1' },
];

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function formatCloseSlotFromStart(startTime: string, durationMinutes: number): string {
  const [hStr, mStr] = startTime.split(':');
  const totalMinutes = (Number(hStr) * 60 + Number(mStr) + durationMinutes) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function evaluateRowResult(params: {
  p: PatternRecord;
  durationMinutes: number;
  nowSeconds: number;
}): {
  startTime: string;
  closeTime: string;
  endTs: number;
  open?: number;
  close?: number;
  direction?: 'up' | 'down' | 'doji';
  candlesCount: number;
  closed: boolean;
  inProgress: boolean;
  comparison: 'waiting' | 'forming' | 'matched' | 'diverged' | 'doji' | 'no_data';
} {
  const { p, durationMinutes, nowSeconds } = params;
  const wa = p.windowAnalysis && p.windowAnalysis.durationMinutes === durationMinutes ? p.windowAnalysis : undefined;
  const startTs = p.nextTimestamp;
  const endTs = wa?.endTimestamp ?? startTs + durationMinutes * 60;
  const closeTime = wa?.closeTime ?? formatCloseSlotFromStart(p.timeSlot, durationMinutes);
  const closed = nowSeconds >= endTs;
  const inProgress = nowSeconds >= startTs && !closed;

  const open = wa?.open ?? p.currentCandle?.open;
  const close = wa?.close ?? p.currentCandle?.close;
  const direction = wa?.direction ?? p.currentCandle?.direction;
  const candlesCount = wa?.candlesCount ?? (p.currentCandle ? 1 : 0);

  let comparison: 'waiting' | 'forming' | 'matched' | 'diverged' | 'doji' | 'no_data' = 'waiting';
  if (inProgress) {
    comparison = 'forming';
  } else if (closed) {
    if (candlesCount === 0 || !direction) {
      comparison = 'no_data';
    } else if (p.dominantDirection && direction === p.dominantDirection) {
      comparison = 'matched';
    } else if (direction === 'doji') {
      comparison = 'doji';
    } else {
      comparison = 'diverged';
    }
  }

  return {
    startTime: p.timeSlot,
    closeTime,
    endTs,
    open,
    close,
    direction,
    candlesCount,
    closed,
    inProgress,
    comparison,
  };
}

export function LiveMonitorView({
  connection,
  overview,
  liveWatchlist,
  liveTicks,
  onToggleMonitoring,
  onRefreshLive,
  onUpdateConfig,
  onNavigateConnection,
}: LiveMonitorViewProps) {
  const isConnected = connection.state === 'connected';
  const durationMinutes = overview.config.liveDurationMinutes ?? 1;
  const weeksCount = overview.config.weeksCount;

  const [nowSeconds, setNowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const [refreshing, setRefreshing] = useState(false);
  const refreshedClosuresRef = useRef<Set<string>>(new Set());

  const handleManualRefresh = async () => {
    setRefreshing(true);
    const start = Date.now();
    try {
      await onRefreshLive();
    } finally {
      const elapsed = Date.now() - start;
      const remaining = Math.max(0, 450 - elapsed);
      window.setTimeout(() => setRefreshing(false), remaining);
    }
  };

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSeconds(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const evaluatedRows = useMemo(() => {
    const raw = liveWatchlist.map((p) => ({
      pattern: p,
      state: evaluateRowResult({ p, durationMinutes, nowSeconds }),
    }));
    let nextStartTs: number | null = null;
    for (const { pattern, state } of raw) {
      if (!state.inProgress && !state.closed && pattern.nextTimestamp > nowSeconds) {
        if (nextStartTs === null || pattern.nextTimestamp < nextStartTs) {
          nextStartTs = pattern.nextTimestamp;
        }
      }
    }
    return raw.map((row) => ({
      ...row,
      isNext:
        nextStartTs !== null &&
        !row.state.inProgress &&
        !row.state.closed &&
        row.pattern.nextTimestamp === nextStartTs,
    }));
  }, [liveWatchlist, durationMinutes, nowSeconds]);

  // Automatically fetch updated server candle close the moment a window expires
  useEffect(() => {
    let shouldRefresh = false;
    for (const { pattern, state } of evaluatedRows) {
      const key = `${pattern.id}|${durationMinutes}|${state.endTs}`;
      if (state.closed && !refreshedClosuresRef.current.has(key) && nowSeconds <= state.endTs + 15) {
        refreshedClosuresRef.current.add(key);
        shouldRefresh = true;
      }
    }
    if (shouldRefresh) {
      onRefreshLive();
    }
  }, [evaluatedRows, durationMinutes, nowSeconds, onRefreshLive]);

  const stats = useMemo(() => {
    let inProgress = 0;
    let matched = 0;
    let diverged = 0;
    let doji = 0;
    let noData = 0;
    for (const { state } of evaluatedRows) {
      if (state.inProgress) inProgress++;
      if (state.comparison === 'matched') matched++;
      else if (state.comparison === 'diverged') diverged++;
      else if (state.comparison === 'doji') doji++;
      else if (state.comparison === 'no_data') noData++;
    }
    const decided = matched + diverged;
    const hitRate = decided > 0 ? Math.round((matched / decided) * 100) : null;
    return {
      total: evaluatedRows.length,
      inProgress,
      matched,
      diverged,
      doji,
      noData,
      hitRate,
    };
  }, [evaluatedRows]);

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Monitoramento em tempo real · {overview.referenceWeekdayName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanha candles M1 recebidos da IQ Option e verifica automaticamente se o padrão ({weeksCount}/{weeksCount}) bateu ao fechar o tempo escolhido.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2 shrink-0">
          <DropdownSelect
            label="Limite de tempo"
            value={durationMinutes}
            options={DURATION_OPTIONS}
            onChange={(minutes) => onUpdateConfig({ liveDurationMinutes: minutes })}
            minWidthClass="min-w-[155px]"
            align="right"
          />
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Atualizando...' : 'Atualizar janela'}
          </button>
          <button
            type="button"
            onClick={() => onToggleMonitoring(!overview.monitoringActive)}
            className={`px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              overview.monitoringActive
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {overview.monitoringActive ? 'Pausar monitor' : 'Retomar monitor'}
          </button>
        </div>
      </div>

      {!isConnected && (
        <div className="border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/20 rounded-md px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <span>
            A conexão WebSocket com a IQ Option não está ativa no momento. Conecte sua conta para receber novos candles M1 em tempo real.
          </span>
          <button
            type="button"
            onClick={onNavigateConnection}
            className="self-start sm:self-auto font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Conectar agora
          </button>
        </div>
      )}

      {/* Real-time Window Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#111827] divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Na janela</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-slate-900 dark:text-slate-100">
            {stats.total}
          </span>
          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
            Fechamento: {durationMinutes} min
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Em andamento</span>
          <span className="inline-flex items-center gap-2 font-mono tabular-nums text-xl font-semibold mt-1 text-emerald-600 dark:text-emerald-400">
            {stats.inProgress > 0 && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0"
                aria-hidden="true"
              />
            )}
            {stats.inProgress}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Aguardando fechar
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Bateram ({durationMinutes}m)</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-emerald-600 dark:text-emerald-400">
            {stats.matched}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Confirmados ao fechar
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Não bateram ({durationMinutes}m)</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-rose-600 dark:text-rose-400">
            {stats.diverged}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            {stats.doji > 0 ? `${stats.doji} doji` : 'Divergências reais'}
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Taxa real ({durationMinutes}m)</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-slate-900 dark:text-slate-100">
            {stats.hitRate !== null ? `${stats.hitRate}%` : '—'}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            {stats.matched + stats.diverged} encerrado(s)
          </span>
        </div>
      </div>

      {/* Active Confirmed Watchlist */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Análises em acompanhamento (limite de {durationMinutes} min)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Mostra abertura, fechamento exato ({durationMinutes} min após o início), contagem regressiva e se a análise bateu · fuso {overview.timezone}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {evaluatedRows.length} horário(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          {evaluatedRows.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              Nenhum padrão confirmado ({weeksCount}/{weeksCount}) está previsto para esta janela horária de hoje.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 text-left font-medium">Horário (Início → Fech.)</th>
                  <th className="py-2.5 px-3 text-left font-medium">Ativo</th>
                  <th className="py-2.5 px-3 text-left font-medium">Base histórica</th>
                  <th className="py-2.5 px-3 text-left font-medium">Abertura / Fech.</th>
                  <th className="py-2.5 px-3 text-left font-medium">Direção</th>
                  <th className="py-2.5 px-3 text-right font-medium">Tempo / Status</th>
                  <th className="py-2.5 px-4 text-right font-medium">Resultado ({durationMinutes}m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {evaluatedRows.map(({ pattern: p, state, isNext }) => {
                  const secondsLeft = state.endTs - nowSeconds;
                  const secondsToStart = p.nextTimestamp - nowSeconds;
                  const isHighlighted = state.inProgress || isNext;
                  const cellBorderClass = isHighlighted
                    ? 'border-y border-sky-400/70 dark:border-sky-500/60'
                    : '';
                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                        isHighlighted ? 'bg-sky-50/45 dark:bg-sky-950/25' : ''
                      }`}
                    >
                      <td
                        className={`py-3 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap ${cellBorderClass} ${
                          isHighlighted ? 'border-l-2 border-l-sky-500 dark:border-l-sky-400' : ''
                        }`}
                      >
                        <div className="inline-flex items-center gap-2">
                          <span>
                            {state.startTime} <span className="text-slate-400 font-normal">→</span> {state.closeTime}
                          </span>
                          {state.inProgress && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse"
                                aria-hidden="true"
                              />
                              Atual
                            </span>
                          )}
                          {isNext && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-600 dark:text-sky-400">
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0"
                                aria-hidden="true"
                              />
                              Próximo
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`py-3 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap ${cellBorderClass}`}>
                        {p.assetSymbol}
                      </td>
                      <td className={`py-3 px-3 font-medium whitespace-nowrap ${directionTextClass(p.dominantDirection)} ${cellBorderClass}`}>
                        {directionSymbol(p.dominantDirection)} {directionLabel(p.dominantDirection)} ({p.matchCount}/{p.requiredWeeks})
                      </td>
                      <td className={`py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap ${cellBorderClass}`}>
                        {state.open !== undefined && state.close !== undefined ? (
                          <span>
                            {formatPrice(state.open)} / {formatPrice(state.close)}
                            {durationMinutes > 1 && (
                              <span className="ml-1.5 text-[10px] text-slate-400">
                                ({state.candlesCount}/{durationMinutes}c)
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">Aguardando abertura</span>
                        )}
                      </td>
                      <td className={`py-3 px-3 font-medium whitespace-nowrap ${directionTextClass(state.direction ?? null)} ${cellBorderClass}`}>
                        {state.direction
                          ? `${directionSymbol(state.direction)} ${directionLabel(state.direction)}`
                          : '—'}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${cellBorderClass}`}>
                        {state.inProgress ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            Falta {formatCountdown(secondsLeft)}
                          </span>
                        ) : state.closed ? (
                          <span className="text-slate-500 dark:text-slate-400">
                            Fechou {state.closeTime}
                          </span>
                        ) : secondsToStart > 0 ? (
                          <span className="text-slate-500 dark:text-slate-400">
                            Em {Math.ceil(secondsToStart / 60)} min
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-right whitespace-nowrap font-medium ${cellBorderClass} ${
                          isHighlighted ? 'border-r border-r-sky-400/70 dark:border-r-sky-500/60' : ''
                        }`}
                      >
                        {state.comparison === 'matched' && (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            Bateu ({durationMinutes}m)
                          </span>
                        )}
                        {state.comparison === 'diverged' && (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">
                            Não bateu
                          </span>
                        )}
                        {state.comparison === 'doji' && (
                          <span className="text-amber-600 dark:text-amber-400">
                            Doji / Empate
                          </span>
                        )}
                        {state.comparison === 'forming' && (
                          <span className="text-amber-600 dark:text-amber-400">
                            Em andamento
                          </span>
                        )}
                        {state.comparison === 'no_data' && (
                          <span className="text-slate-400 dark:text-slate-500">
                            Sem dados
                          </span>
                        )}
                        {state.comparison === 'waiting' && (
                          <span className="text-slate-400 dark:text-slate-500">
                            Aguardando
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Live M1 Feed */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Candles M1 recebidos nesta sessão
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {liveTicks.length} registro(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          {liveTicks.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
              Aguardando eventos <span className="font-mono">candle-generated</span> da IQ Option para os ativos monitorados.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 text-left font-medium">Recebido</th>
                  <th className="py-2 px-3 text-left font-medium">Ativo</th>
                  <th className="py-2 px-3 text-left font-medium">Status M1</th>
                  <th className="py-2 px-3 text-right font-medium">Abertura</th>
                  <th className="py-2 px-3 text-right font-medium">Fechamento / Atual</th>
                  <th className="py-2 px-3 text-right font-medium">Mín / Máx</th>
                  <th className="py-2 px-4 text-right font-medium">Direção</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {liveTicks.slice(0, 20).map((t) => {
                  const isClosed = nowSeconds >= t.candle.to;
                  return (
                    <tr key={`${t.assetId}-${t.candle.from}`}>
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatTimestampBR(t.receivedAt, overview.timezone)}
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                        {t.assetSymbol}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {isClosed ? (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Fechado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse"
                              aria-hidden="true"
                            />
                            Aberto ({formatCountdown(t.candle.to - nowSeconds)})
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatPrice(t.candle.open)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
                        {formatPrice(t.candle.close)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatPrice(t.candle.min)} / {formatPrice(t.candle.max)}
                      </td>
                      <td className={`py-2 px-4 text-right font-medium ${directionTextClass(t.candle.direction)}`}>
                        {directionSymbol(t.candle.direction)} {directionLabel(t.candle.direction)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Nota: a análise de fechamento ({durationMinutes} min) usa exclusivamente os candles M1 reais recebidos da IQ Option entre o início e o limite de tempo selecionado. Repetições históricas nunca garantem repetição efetiva no mercado atual.
      </p>
    </div>
  );
}
