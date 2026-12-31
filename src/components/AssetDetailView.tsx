import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type {
  AssetAnalysisSummary,
  ConnectionStatus,
  MonitorOverview,
  PatternRecord,
  PatternStatus,
} from '../types.ts';
import {
  DAY_NAMES_PT,
  DAY_NAMES_SHORT_PT,
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatDateBR,
  formatDateShortBR,
  liveComparisonLabel,
  liveComparisonTextClass,
  statusLabel,
  statusTextClass,
} from '../utils/format.ts';
import { CandleComparisonSvg } from './CandleComparisonSvg.tsx';

interface AssetDetailViewProps {
  overview: MonitorOverview;
  connection: ConnectionStatus;
  selectedAssetId: number | null;
  onSelectAsset: (assetId: number) => void;
  fetchAssetDetail: (assetId: number, dayOfWeek?: number) => Promise<{
    summary: AssetAnalysisSummary | null;
    patterns: PatternRecord[];
  }>;
  syncAssetHistory: (assetId: number, daysBack?: number) => Promise<AssetAnalysisSummary>;
  onNavigateConnection: () => void;
}

export function AssetDetailView({
  overview,
  connection,
  selectedAssetId,
  onSelectAsset,
  fetchAssetDetail,
  syncAssetHistory,
  onNavigateConnection,
}: AssetDetailViewProps) {
  const effectiveAssetId = selectedAssetId ?? overview.assets[0]?.assetId ?? null;
  const [activeWeekday, setActiveWeekday] = useState<number>(overview.referenceWeekday);
  const [statusFilter, setStatusFilter] = useState<PatternStatus | 'all'>('confirmed');
  const [hourFilter, setHourFilter] = useState<string>('all');
  const [timeQuery, setTimeQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<AssetAnalysisSummary | null>(null);
  const [patterns, setPatterns] = useState<PatternRecord[]>([]);

  useEffect(() => {
    if (!effectiveAssetId) {
      setSummary(null);
      setPatterns([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchAssetDetail(effectiveAssetId, activeWeekday)
      .then((res) => {
        if (cancelled) return;
        setSummary(res.summary);
        setPatterns(res.patterns);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Erro ao carregar detalhes do ativo.');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveAssetId, activeWeekday, fetchAssetDetail, overview.lastUpdatedAt]);

  const weeksCount = overview.config.weeksCount;
  const handleSync = async () => {
    if (!effectiveAssetId) return;
    setSyncing(true);
    setError(null);
    try {
      await syncAssetHistory(effectiveAssetId, Math.min(63, Math.max(28, weeksCount * 7 + 7)));
      const res = await fetchAssetDetail(effectiveAssetId, activeWeekday);
      setSummary(res.summary);
      setPatterns(res.patterns);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao sincronizar ativo.');
    } finally {
      setSyncing(false);
    }
  };

  const weekdayInfo = summary?.weekdaysSummary.find((w) => w.dayOfWeek === activeWeekday);
  const refDates = weekdayInfo?.referenceDates;

  const filtered = useMemo(() => {
    return patterns.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (hourFilter !== 'all' && p.hour !== Number(hourFilter)) return false;
      if (timeQuery.trim() && !p.timeSlot.includes(timeQuery.trim())) return false;
      return true;
    });
  }, [patterns, statusFilter, hourFilter, timeQuery]);

  if (overview.assets.length === 0) {
    return (
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-8">
        <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Nenhum ativo analisado
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
          Conecte-se à IQ Option e colete o histórico M1 de pelo menos um ativo para inspecionar a matriz comparativa das 3 semanas.
        </p>
        <button
          type="button"
          onClick={onNavigateConnection}
          className="mt-5 px-4 py-2 text-sm font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer"
        >
          Ir para Conexão IQ Option
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Asset selector & sync header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <label htmlFor="asset-select" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Ativo selecionado (análise isolada)
            </label>
            <select
              id="asset-select"
              value={effectiveAssetId ?? ''}
              onChange={(e) => {
                onSelectAsset(Number(e.target.value));
                setExpandedId(null);
              }}
              className="px-3 py-2 text-sm font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 min-w-[200px]"
            >
              {overview.assets.map((a) => (
                <option key={a.assetId} value={a.assetId}>
                  {a.assetSymbol} ({a.confirmedCount} conf.)
                </option>
              ))}
            </select>
          </div>
          {summary && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-4 font-mono tabular-nums">
              <span>{summary.candlesCount.toLocaleString('pt-BR')} candles M1</span>
              <span aria-hidden="true">·</span>
              <span>
                Período: {formatDateBR(summary.oldestCandleDate)} a {formatDateBR(summary.newestCandleDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                {summary.confirmedCount} confirmados ({weeksCount}/{weeksCount})
              </span>
              <span aria-hidden="true">·</span>
              <span>{summary.discardedCount} descartados</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleSync}
          disabled={syncing || connection.state !== 'connected'}
          className="self-start lg:self-end inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Sincronizando M1...' : 'Atualizar histórico (28d)'}
        </button>
      </div>

      {error && (
        <div className="border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs rounded-md px-4 py-3">
          {error}
        </div>
      )}

      {/* Weekday tabs showing equivalent counts */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
        {DAY_NAMES_SHORT_PT.map((short, idx) => {
          const info = summary?.weekdaysSummary.find((w) => w.dayOfWeek === idx);
          const isActive = activeWeekday === idx;
          return (
            <button
              key={short}
              type="button"
              onClick={() => {
                setActiveWeekday(idx);
                setExpandedId(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {short}{' '}
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({info?.confirmed ?? 0})
              </span>
            </button>
          );
        })}
      </div>

      {/* Filters bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'confirmed', label: `Confirmados (${weekdayInfo?.confirmed ?? 0})` },
              { id: 'discarded', label: `Descartados (${weekdayInfo?.discarded ?? 0})` },
              { id: 'incomplete', label: `Incompletos (${weekdayInfo?.incomplete ?? 0})` },
              { id: 'all', label: 'Todos' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar por hora"
            value={hourFilter}
            onChange={(e) => setHourFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-200 font-mono"
          >
            <option value="all">Todas as horas</option>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={String(h)}>
                {String(h).padStart(2, '0')}:00 – {String(h).padStart(2, '0')}:59
              </option>
            ))}
          </select>
          <input
            type="text"
            value={timeQuery}
            onChange={(e) => setTimeQuery(e.target.value)}
            placeholder="Buscar HH:MM"
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-200 font-mono w-32 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>
      </div>

      {/* 3-Week Matrix Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-slate-800 dark:text-slate-200">
            Comparação de {DAY_NAMES_PT[activeWeekday]} ({weeksCount} sem.)
            {refDates && (
              <span className="ml-2 font-mono text-slate-500 dark:text-slate-400">
                {refDates.map((d) => formatDateShortBR(d)).join(' · ')}
              </span>
            )}
          </span>
          <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Exibindo {Math.min(filtered.length, 300)} de {filtered.length} horários
          </span>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800/60 rounded animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              Nenhum registro encontrado para os filtros selecionados neste dia da semana.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 text-left font-medium w-8" />
                  <th className="py-2.5 px-3 text-left font-medium">Horário</th>
                  {(refDates ?? Array.from({ length: weeksCount }, (_, idx) => `S-${weeksCount - idx}`)).map((d, i) => (
                    <th key={`hdr-${i}`} className="py-2.5 px-3 text-left font-medium font-mono">
                      {d.includes('-') && d.length === 10 ? formatDateShortBR(d) : d}
                    </th>
                  ))}
                  <th className="py-2.5 px-3 text-right font-medium">Corresp.</th>
                  <th className="py-2.5 px-3 text-left font-medium">Resultado</th>
                  <th className="py-2.5 px-4 text-right font-medium">Próximo / Atual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filtered.slice(0, 300).map((p) => {
                  const isOpen = expandedId === p.id;
                  const obsCols = p.observations.length;
                  const gridTemplate = `2rem 5rem repeat(${obsCols}, minmax(5.2rem, 1fr)) 4.5rem 6.5rem 8.5rem`;
                  return (
                    <tr key={p.id} className="group">
                      <td colSpan={obsCols + 5} className="p-0">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : p.id)}
                          style={{ gridTemplateColumns: gridTemplate }}
                          className="w-full grid items-center text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer min-w-[680px]"
                        >
                          <span className="py-2.5 px-3 text-slate-400">
                            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </span>
                          <span className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {p.timeSlot}
                          </span>
                          {p.observations.map((obs, i) => (
                            <span
                              key={`${p.id}-obs-${i}`}
                              className={`py-2.5 px-3 font-medium whitespace-nowrap ${directionTextClass(obs.direction)}`}
                            >
                              {directionSymbol(obs.direction)} {directionLabel(obs.direction)}
                            </span>
                          ))}
                          <span className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {p.matchCount}/{p.requiredWeeks}
                          </span>
                          <span className={`py-2.5 px-3 ${statusTextClass(p.status)}`}>
                            {statusLabel(p.status)}
                          </span>
                          <span className={`py-2.5 px-4 text-right font-mono tabular-nums ${liveComparisonTextClass(p.liveComparison)}`}>
                            {p.currentCandle
                              ? liveComparisonLabel(p.liveComparison)
                              : formatDateShortBR(p.nextDate)}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="px-6 pb-4 bg-slate-50/40 dark:bg-slate-900/30 border-t border-slate-200/70 dark:border-slate-800/70">
                            <CandleComparisonSvg pattern={p} />
                          </div>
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
    </div>
  );
}
