import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { MonitorOverview, PatternFilters, PatternRecord, PatternStatus } from '../types.ts';
import {
  DAY_NAMES_PT,
  directionLabel,
  directionSymbol,
  directionTextClass,
  exportPatternsCsv,
  formatDateShortBR,
  liveComparisonLabel,
  liveComparisonTextClass,
  statusLabel,
  statusTextClass,
} from '../utils/format.ts';

interface PatternsExplorerViewProps {
  overview: MonitorOverview;
  initialDayOfWeek?: number | 'all';
  initialHour?: number | 'all';
  fetchPatterns: (filters: PatternFilters) => Promise<{ items: PatternRecord[]; total: number }>;
  onSelectAsset: (assetId: number) => void;
}

const PAGE_SIZE = 100;

export function PatternsExplorerView({
  overview,
  initialDayOfWeek = 'all',
  initialHour = 'all',
  fetchPatterns,
  onSelectAsset,
}: PatternsExplorerViewProps) {
  const [assetId, setAssetId] = useState<string>('all');
  const [dayOfWeek, setDayOfWeek] = useState<string>(initialDayOfWeek === 'all' ? 'all' : String(initialDayOfWeek));
  const [hour, setHour] = useState<string>(initialHour === 'all' ? 'all' : String(initialHour));
  const [timeQuery, setTimeQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [status, setStatus] = useState<PatternStatus | 'all'>('confirmed');
  const [direction, setDirection] = useState<'up' | 'down' | 'doji' | 'all'>('all');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setDayOfWeek(initialDayOfWeek === 'all' ? 'all' : String(initialDayOfWeek));
    setHour(initialHour === 'all' ? 'all' : String(initialHour));
    setOffset(0);
  }, [initialDayOfWeek, initialHour]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<PatternRecord[]>([]);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      fetchPatterns({
        assetId: assetId === 'all' ? undefined : Number(assetId),
        dayOfWeek: dayOfWeek === 'all' ? undefined : Number(dayOfWeek),
        hour: hour === 'all' ? undefined : Number(hour),
        timeQuery: timeQuery.trim() || undefined,
        date: dateFilter || undefined,
        status,
        direction,
        search: search.trim() || undefined,
        limit: PAGE_SIZE,
        offset,
      })
        .then((res) => {
          if (cancelled) return;
          setItems(res.items);
          setTotal(res.total);
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Erro ao consultar padrões.');
          setLoading(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [assetId, dayOfWeek, hour, timeQuery, dateFilter, status, direction, search, offset, fetchPatterns, overview.lastUpdatedAt]);

  const resetFilters = () => {
    setAssetId('all');
    setDayOfWeek('all');
    setHour('all');
    setTimeQuery('');
    setDateFilter('');
    setStatus('confirmed');
    setDirection('all');
    setSearch('');
    setOffset(0);
  };

  return (
    <div className="space-y-5">
      {/* Filter Controls */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Ativo</label>
            <select
              value={assetId}
              onChange={(e) => {
                setAssetId(e.target.value);
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            >
              <option value="all">Todos os ativos</option>
              {overview.assets.map((a) => (
                <option key={a.assetId} value={String(a.assetId)}>
                  {a.assetSymbol}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Dia da semana</label>
            <select
              value={dayOfWeek}
              onChange={(e) => {
                setDayOfWeek(e.target.value);
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            >
              <option value="all">Todos os dias</option>
              {DAY_NAMES_PT.map((name, idx) => (
                <option key={name} value={String(idx)}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as PatternStatus | 'all');
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            >
              <option value="confirmed">Confirmados (3/3)</option>
              <option value="discarded">Descartados (divergentes)</option>
              <option value="incomplete">Incompletos (ausentes)</option>
              <option value="all">Todos os registros</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Direção do candle</label>
            <select
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value as 'up' | 'down' | 'doji' | 'all');
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            >
              <option value="all">Todas as direções</option>
              <option value="up">Subiu (Alta)</option>
              <option value="down">Desceu (Baixa)</option>
              <option value="doji">Doji (Estável)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Faixa horária</label>
            <select
              value={hour}
              onChange={(e) => {
                setHour(e.target.value);
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            >
              <option value="all">Todas as horas</option>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={String(h)}>
                  {String(h).padStart(2, '0')}:00 – {String(h).padStart(2, '0')}:59
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Horário específico</label>
            <input
              type="text"
              value={timeQuery}
              onChange={(e) => {
                setTimeQuery(e.target.value);
                setOffset(0);
              }}
              placeholder="Ex.: 09:15"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Data</label>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setOffset(0);
              }}
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Busca livre</label>
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="EUR/USD, Quarta..."
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {total.toLocaleString('pt-BR')} padrões encontrados
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Limpar filtros
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => exportPatternsCsv(items)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs rounded-md px-4 py-3">
          {error}
        </div>
      )}

      {/* Results Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800/60 rounded animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              Nenhum padrão corresponde aos filtros aplicados.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 text-left font-medium">Ativo</th>
                  <th className="py-2.5 px-3 text-left font-medium">Dia</th>
                  <th className="py-2.5 px-3 text-left font-medium">Horário</th>
                  <th className="py-2.5 px-3 text-left font-medium">Semanas ({overview.config.weeksCount})</th>
                  <th className="py-2.5 px-3 text-right font-medium">Corresp.</th>
                  <th className="py-2.5 px-3 text-left font-medium">Resultado</th>
                  <th className="py-2.5 px-3 text-left font-medium">Próx. Data</th>
                  <th className="py-2.5 px-4 text-right font-medium">Atual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {items.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onSelectAsset(p.assetId)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {p.assetSymbol}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {p.dayName}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {p.timeSlot}
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                      {p.observations.map((obs, idx) => (
                        <span key={idx} className={directionTextClass(obs.direction)}>
                          {directionSymbol(obs.direction)}
                          {idx < p.observations.length - 1 ? ' ' : ''}
                        </span>
                      ))}
                      <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                        ({p.observations.map((o) => formatDateShortBR(o.date)).join(' · ')})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {p.matchCount}/{p.requiredWeeks}
                    </td>
                    <td className={`py-2.5 px-3 whitespace-nowrap ${statusTextClass(p.status)}`}>
                      {statusLabel(p.status)}{' '}
                      {p.dominantDirection && p.status === 'confirmed' ? `· ${directionLabel(p.dominantDirection)}` : ''}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatDateShortBR(p.nextDate)}
                    </td>
                    <td className={`py-2.5 px-4 text-right whitespace-nowrap ${liveComparisonTextClass(p.liveComparison)}`}>
                      {liveComparisonLabel(p.liveComparison)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {total > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} de {total}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
                className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Próxima
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
