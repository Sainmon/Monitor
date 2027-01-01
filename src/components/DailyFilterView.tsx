import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type {
  DailyReportItem,
  DailyReportResponse,
  DailyResultStatus,
  MonitorOverview,
} from '../types.ts';
import {
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatDateBR,
  formatDateShortBR,
  formatPrice,
} from '../utils/format.ts';
import { DropdownSelect, type DropdownOption } from './DropdownSelect.tsx';

type ResultFilter = 'all' | DailyResultStatus;

interface DailyFilterViewProps {
  overview: MonitorOverview;
  fetchDailyReport: (params?: { date?: string; durationMinutes?: number }) => Promise<DailyReportResponse>;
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

const RESULT_FILTERS: Array<{ value: ResultFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'matched', label: 'Bateram' },
  { value: 'diverged', label: 'Não bateram' },
  { value: 'doji', label: 'Doji' },
  { value: 'forming', label: 'Em andamento' },
  { value: 'waiting', label: 'Aguardando' },
  { value: 'no_data', label: 'Sem dados' },
];

function addDaysISO(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function DailyFilterView({ overview, fetchDailyReport }: DailyFilterViewProps) {
  const [selectedDate, setSelectedDate] = useState<string>(overview.referenceDate);
  const [durationMinutes, setDurationMinutes] = useState<number>(
    overview.config.liveDurationMinutes ?? 1,
  );
  const [selectedAssetId, setSelectedAssetId] = useState<string>('all');
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(200);

  const [report, setReport] = useState<DailyReportResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [nowSeconds, setNowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const refreshedClosuresRef = useRef<Set<string>>(new Set());

  const loadReport = useCallback(
    async (date: string, duration: number, silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const data = await fetchDailyReport({ date, durationMinutes: duration });
        setReport(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao carregar relatório do dia.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [fetchDailyReport],
  );

  useEffect(() => {
    void loadReport(selectedDate, durationMinutes);
  }, [selectedDate, durationMinutes, overview.config.weeksCount, overview.timezone, loadReport]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSeconds(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Re-evaluate live rows when viewing today so the hit rate updates right after a window closes
  useEffect(() => {
    if (!report?.isToday) return;
    let shouldRefresh = false;
    for (const item of report.items) {
      const endTs = item.windowAnalysis.endTimestamp;
      const key = `${item.id}|${durationMinutes}|${endTs}`;
      if (
        item.resultStatus === 'forming' &&
        nowSeconds >= endTs &&
        !refreshedClosuresRef.current.has(key)
      ) {
        refreshedClosuresRef.current.add(key);
        shouldRefresh = true;
      }
    }
    if (shouldRefresh) {
      void loadReport(selectedDate, durationMinutes, true);
    }
  }, [report, nowSeconds, durationMinutes, selectedDate, loadReport]);

  const assetOptions: Array<DropdownOption<string>> = useMemo(() => {
    const base: Array<DropdownOption<string>> = [
      { value: 'all', label: 'Todos os ativos' },
    ];
    for (const a of report?.assets ?? []) {
      base.push({ value: String(a.assetId), label: a.assetSymbol });
    }
    return base;
  }, [report?.assets]);

  // Scope items by asset first so the 5 summary cards accurately show the day rate for All or the chosen asset
  const scopedItems: DailyReportItem[] = useMemo(() => {
    const all = report?.items ?? [];
    if (selectedAssetId === 'all') return all;
    const idNum = Number(selectedAssetId);
    return all.filter((item) => item.assetId === idNum);
  }, [report?.items, selectedAssetId]);

  const stats = useMemo(() => {
    let matched = 0;
    let diverged = 0;
    let doji = 0;
    let noData = 0;
    let inProgress = 0;
    let waiting = 0;

    for (const item of scopedItems) {
      if (item.resultStatus === 'matched') matched++;
      else if (item.resultStatus === 'diverged') diverged++;
      else if (item.resultStatus === 'doji') doji++;
      else if (item.resultStatus === 'no_data') noData++;
      else if (item.resultStatus === 'forming') inProgress++;
      else waiting++;
    }

    const decided = matched + diverged;
    const hitRate = decided > 0 ? Math.round((matched / decided) * 100) : null;

    return {
      total: scopedItems.length,
      matched,
      diverged,
      doji,
      noData,
      inProgress,
      waiting,
      decided,
      hitRate,
    };
  }, [scopedItems]);

  const filterCounts = useMemo<Record<ResultFilter, number>>(
    () => ({
      all: stats.total,
      matched: stats.matched,
      diverged: stats.diverged,
      doji: stats.doji,
      forming: stats.inProgress,
      waiting: stats.waiting,
      no_data: stats.noData,
    }),
    [stats],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = scopedItems.filter((item) => {
      if (resultFilter !== 'all' && item.resultStatus !== resultFilter) return false;
      if (
        q &&
        !item.assetSymbol.toLowerCase().includes(q) &&
        !item.timeSlot.includes(q) &&
        !item.windowAnalysis.closeTime.includes(q)
      ) {
        return false;
      }
      return true;
    });

    // Identify the next upcoming slot when viewing today
    let nextStartTs: number | null = null;
    if (report?.isToday) {
      for (const item of scopedItems) {
        if (item.resultStatus === 'waiting' && item.nextTimestamp > nowSeconds) {
          if (nextStartTs === null || item.nextTimestamp < nextStartTs) {
            nextStartTs = item.nextTimestamp;
          }
        }
      }
    }

    return list.map((item) => ({
      item,
      isNext:
        nextStartTs !== null &&
        item.resultStatus === 'waiting' &&
        item.nextTimestamp === nextStartTs,
    }));
  }, [scopedItems, resultFilter, searchQuery, report?.isToday, nowSeconds]);

  const handleSelectDate = (date: string) => {
    if (!date) return;
    setSelectedDate(date);
    setVisibleCount(200);
  };

  const canGoNext = selectedDate < overview.referenceDate;

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Filtro do dia inteiro · {report ? `${report.dayName}, ${formatDateBR(report.date)}` : formatDateBR(selectedDate)}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {report?.isToday
              ? `Todos os resultados de hoje (00:00 às 23:59) usando a base de ${report.weeksCount}/${report.weeksCount} semanas e limite de ${durationMinutes} min.`
              : `Relatório completo de ${formatDateBR(selectedDate)} (00:00 às 23:59) comparado com ${report?.referenceDates.map(formatDateShortBR).join(', ') ?? 'as semanas anteriores'}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2 shrink-0">
          <DropdownSelect
            label="Limite de tempo"
            value={durationMinutes}
            options={DURATION_OPTIONS}
            onChange={(val) => {
              setDurationMinutes(val);
              setVisibleCount(200);
            }}
            minWidthClass="min-w-[145px]"
          />
          <DropdownSelect
            label="Ativo"
            value={selectedAssetId}
            options={assetOptions}
            onChange={(val) => {
              setSelectedAssetId(val);
              setVisibleCount(200);
            }}
            minWidthClass="min-w-[165px]"
            align="right"
          />
          <button
            type="button"
            onClick={() => void loadReport(selectedDate, durationMinutes)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar relatório
          </button>
        </div>
      </div>

      {/* Day Picker Buttons */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            Escolher dia do relatório
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectDate(addDaysISO(selectedDate, -1))}
              className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Dia anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <input
              type="date"
              value={selectedDate}
              max={overview.referenceDate}
              onChange={(e) => handleSelectDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
              aria-label="Selecionar data específica"
            />
            <button
              type="button"
              disabled={!canGoNext}
              onClick={() => handleSelectDate(addDaysISO(selectedDate, 1))}
              className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Próximo dia"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(report?.availableDates ?? []).map((opt) => {
            const isSelected = selectedDate === opt.date;
            return (
              <button
                key={opt.date}
                type="button"
                onClick={() => handleSelectDate(opt.date)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-600 dark:border-sky-500 dark:text-white'
                    : opt.hasCandles
                      ? 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      : 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                {opt.isToday && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full motion-safe:animate-pulse shrink-0 ${
                      isSelected ? 'bg-emerald-300' : 'bg-emerald-500'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{opt.label}</span>
                <span className="font-mono text-[11px] opacity-80">
                  {formatDateShortBR(opt.date)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs rounded-md px-4 py-3">
          {error}
        </div>
      )}

      {/* Full-day Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#111827] divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Total no dia</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-slate-900 dark:text-slate-100">
            {loading && !report ? '—' : stats.total}
          </span>
          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
            00:00 → 23:59 · {durationMinutes}m
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Bateram ({durationMinutes}m)</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-emerald-600 dark:text-emerald-400">
            {loading && !report ? '—' : stats.matched}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            Confirmados no fechamento
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Não bateram ({durationMinutes}m)</span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-rose-600 dark:text-rose-400">
            {loading && !report ? '—' : stats.diverged}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            {stats.doji > 0 ? `${stats.doji} doji / empate` : 'Divergências no dia'}
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {report?.isToday ? 'Taxa de hoje até agora' : 'Taxa do dia'}
          </span>
          <span className="font-mono tabular-nums text-xl font-semibold mt-1 text-slate-900 dark:text-slate-100">
            {loading && !report ? '—' : stats.hitRate !== null ? `${stats.hitRate}%` : '—'}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            {stats.decided} decidido(s)
          </span>
        </div>
        <div className="p-4 flex flex-col">
          <span className="text-xs text-slate-500 dark:text-slate-400">Em aberto / Sem dados</span>
          <span className="inline-flex items-center gap-2 font-mono tabular-nums text-xl font-semibold mt-1 text-slate-900 dark:text-slate-100">
            {stats.inProgress > 0 && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0"
                aria-hidden="true"
              />
            )}
            {loading && !report ? '—' : stats.inProgress + stats.waiting}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
            {stats.noData > 0 ? `${stats.noData} sem candle` : `${stats.inProgress} em andamento`}
          </span>
        </div>
      </div>

      {/* Results Table with Status Filters */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {RESULT_FILTERS.map((rf) => {
              const active = resultFilter === rf.value;
              return (
                <button
                  key={rf.value}
                  type="button"
                  onClick={() => {
                    setResultFilter(rf.value);
                    setVisibleCount(200);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap font-mono tabular-nums ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <span className="font-sans">{rf.label}</span> ({filterCounts[rf.value]})
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleCount(200);
            }}
            placeholder="Filtrar horário ou ativo..."
            className="px-3 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 w-full lg:w-52"
          />
        </div>

        <div className="overflow-x-auto">
          {loading && !report ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              Calculando relatório real do dia {formatDateBR(selectedDate)}...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              {stats.total === 0
                ? 'Nenhum padrão confirmado encontrado com os candles históricos armazenados para este dia. Colete o histórico M1 na aba Conexão IQ Option.'
                : 'Nenhum resultado corresponde ao filtro selecionado.'}
            </div>
          ) : (
            <>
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
                  {filteredItems.slice(0, visibleCount).map(({ item, isNext }) => {
                    const wa = item.windowAnalysis;
                    const inProgress = item.resultStatus === 'forming';
                    const isHighlighted = Boolean(report?.isToday) && (inProgress || isNext);
                    const cellBorderClass = isHighlighted
                      ? 'border-y border-sky-400/70 dark:border-sky-500/60'
                      : '';
                    const secondsLeft = wa.endTimestamp - nowSeconds;
                    const secondsToStart = item.nextTimestamp - nowSeconds;

                    return (
                      <tr
                        key={item.id}
                        className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                          isHighlighted ? 'bg-sky-50/45 dark:bg-sky-950/25' : ''
                        }`}
                      >
                        <td
                          className={`py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap ${cellBorderClass} ${
                            isHighlighted ? 'border-l-2 border-l-sky-500 dark:border-l-sky-400' : ''
                          }`}
                        >
                          <div className="inline-flex items-center gap-2">
                            <span>
                              {wa.startTime} <span className="text-slate-400 font-normal">→</span> {wa.closeTime}
                            </span>
                            {report?.isToday && inProgress && (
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
                        <td className={`py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap ${cellBorderClass}`}>
                          {item.assetSymbol}
                        </td>
                        <td className={`py-2.5 px-3 font-medium whitespace-nowrap ${directionTextClass(item.dominantDirection)} ${cellBorderClass}`}>
                          {directionSymbol(item.dominantDirection)} {directionLabel(item.dominantDirection)} ({item.matchCount}/{item.requiredWeeks})
                        </td>
                        <td className={`py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap ${cellBorderClass}`}>
                          {wa.open !== undefined && wa.close !== undefined ? (
                            <span>
                              {formatPrice(wa.open)} / {formatPrice(wa.close)}
                              {durationMinutes > 1 && (
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({wa.candlesCount}/{durationMinutes}c)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">
                              {item.resultStatus === 'waiting' ? 'Aguardando' : 'Sem candle'}
                            </span>
                          )}
                        </td>
                        <td className={`py-2.5 px-3 font-medium whitespace-nowrap ${directionTextClass(wa.direction ?? null)} ${cellBorderClass}`}>
                          {wa.direction ? `${directionSymbol(wa.direction)} ${directionLabel(wa.direction)}` : '—'}
                        </td>
                        <td className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${cellBorderClass}`}>
                          {inProgress ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              Falta {formatCountdown(secondsLeft)}
                            </span>
                          ) : wa.closed ? (
                            <span className="text-slate-500 dark:text-slate-400">
                              Fechou {wa.closeTime}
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
                          className={`py-2.5 px-4 text-right whitespace-nowrap font-medium ${cellBorderClass} ${
                            isHighlighted ? 'border-r border-r-sky-400/70 dark:border-r-sky-500/60' : ''
                          }`}
                        >
                          {item.resultStatus === 'matched' && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              Bateu ({durationMinutes}m)
                            </span>
                          )}
                          {item.resultStatus === 'diverged' && (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              Não bateu
                            </span>
                          )}
                          {item.resultStatus === 'doji' && (
                            <span className="text-amber-600 dark:text-amber-400">
                              Doji / Empate
                            </span>
                          )}
                          {item.resultStatus === 'forming' && (
                            <span className="text-amber-600 dark:text-amber-400">
                              Em andamento
                            </span>
                          )}
                          {item.resultStatus === 'no_data' && (
                            <span className="text-slate-400 dark:text-slate-500">
                              Sem dados
                            </span>
                          )}
                          {item.resultStatus === 'waiting' && (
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

              {filteredItems.length > visibleCount && (
                <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Exibindo {visibleCount} de {filteredItems.length} horário(s)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((c) => c + 200)}
                      className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Mostrar +200
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleCount(filteredItems.length)}
                      className="px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
                    >
                      Mostrar todos ({filteredItems.length})
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Nota: a taxa exibida considera exclusivamente os resultados reais encerrados com direção definida (Bateram ÷ [Bateram + Não bateram]) no dia {formatDateBR(selectedDate)}, dentro da janela de {durationMinutes} min.
      </p>
    </div>
  );
}
