import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, PlugZap, RefreshCw } from 'lucide-react';
import type { ConnectionStatus, MonitorOverview, PatternRecord } from '../types.ts';
import {
  analysisStateLabel,
  connectionStateLabel,
  DAY_NAMES_PT,
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatDateBR,
  formatDateShortBR,
  formatTimestampBR,
  liveComparisonLabel,
  liveComparisonTextClass,
} from '../utils/format.ts';
import { DropdownSelect, type DropdownOption } from './DropdownSelect.tsx';
import { useZonedClock } from '../hooks/useZonedClock.ts';

interface OverviewViewProps {
  connection: ConnectionStatus;
  overview: MonitorOverview;
  liveWatchlist: PatternRecord[];
  darkMode: boolean;
  onSelectAsset: (assetId: number) => void;
  onNavigate: (tab: 'overview' | 'signals' | 'performance' | 'asset' | 'patterns' | 'live' | 'connection') => void;
  onToggleMonitoring: (active: boolean) => void;
  onUpdateConfig: (patch: { weeksCount?: number; selectedWeekdays?: number[]; topHoursLimit?: number }) => void;
  onInspectHour: (dayOfWeek: number | 'all', hour: number) => void;
}

const WEEK_DROPDOWN_OPTIONS: Array<DropdownOption<number>> = [
  { value: 2, label: '2 semanas', hint: '2/2' },
  { value: 3, label: '3 semanas', hint: '3/3' },
  { value: 4, label: '4 semanas', hint: '4/4' },
  { value: 5, label: '5 semanas', hint: '5/5' },
  { value: 6, label: '6 semanas', hint: '6/6' },
  { value: 8, label: '8 semanas', hint: '8/8' },
];

const DAY_PRESET_OPTIONS: Array<DropdownOption<string>> = [
  { value: 'all', label: 'Todos os dias', hint: '7 dias' },
  { value: 'weekdays', label: 'Segunda a sexta', hint: '5 dias' },
  { value: '1', label: DAY_NAMES_PT[1] },
  { value: '2', label: DAY_NAMES_PT[2] },
  { value: '3', label: DAY_NAMES_PT[3] },
  { value: '4', label: DAY_NAMES_PT[4] },
  { value: '5', label: DAY_NAMES_PT[5] },
  { value: '6', label: DAY_NAMES_PT[6] },
  { value: '0', label: DAY_NAMES_PT[0] },
];

const TOP_HOUR_DROPDOWN_OPTIONS: Array<DropdownOption<number>> = [1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => ({
  value: n,
  label: n === 1 ? '1 melhor horário' : `${n} melhores horários`,
}));

const MARKET_FILTER_OPTIONS: Array<DropdownOption<string>> = [
  { value: 'all', label: 'Todos os mercados' },
  { value: 'forex', label: 'Forex' },
  { value: 'otc', label: 'OTC' },
  { value: 'binary', label: 'Binárias / Turbo' },
  { value: 'digital', label: 'Digitais' },
  { value: 'crypto', label: 'Cripto' },
  { value: 'stocks', label: 'Ações' },
  { value: 'commodities', label: 'Commodities' },
  { value: 'indices', label: 'Índices' },
  { value: 'etf', label: 'ETFs' },
  { value: 'other', label: 'Outros' },
];

function getWeekdaySelectValue(selected: number[]): string {
  const sorted = [...selected].sort((a, b) => a - b);
  if (sorted.length === 7) return 'all';
  if (sorted.length === 5 && sorted.join(',') === '1,2,3,4,5') return 'weekdays';
  if (sorted.length === 1) return String(sorted[0]);
  return 'all';
}

function formatHourShort(hour: number): string {
  return `${String(hour).padStart(2, '0')}h`;
}

function getHourRelation(
  hour: number,
  clock: { hour: number; prevHour: number; nextHour: number },
): 'prev' | 'current' | 'next' | null {
  if (hour === clock.hour) return 'current';
  if (hour === clock.prevHour) return 'prev';
  if (hour === clock.nextHour) return 'next';
  return null;
}

function HourStatusTag({ relation }: { relation: 'prev' | 'current' | 'next' }) {
  if (relation === 'current') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
        <span
          className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0"
          aria-hidden="true"
        />
        Atual
      </span>
    );
  }
  if (relation === 'prev') {
    return (
      <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500 whitespace-nowrap">
        Anterior
      </span>
    );
  }
  return (
    <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 whitespace-nowrap">
      Próximo
    </span>
  );
}

export function OverviewView({
  connection,
  overview,
  liveWatchlist,
  darkMode,
  onSelectAsset,
  onNavigate,
  onToggleMonitoring,
  onUpdateConfig,
  onInspectHour,
}: OverviewViewProps) {
  const { weeksCount, selectedWeekdays, topHoursLimit } = overview.config;
  const [marketFilter, setMarketFilter] = useState<string>('all');
  const clock = useZonedClock(overview.timezone);
  const hasAnyAnalyzed = overview.assets.length > 0;
  const isConnected = connection.state === 'connected';

  const singleSelectedDow = selectedWeekdays.length === 1 ? selectedWeekdays[0] : null;
  const isTodayIncluded = selectedWeekdays.includes(clock.dayOfWeek);
  const selectedFutureInfo =
    singleSelectedDow !== null && singleSelectedDow !== clock.dayOfWeek
      ? overview.topHoursByWeekday.find((w) => w.dayOfWeek === singleSelectedDow) ?? null
      : null;

  const handleWeekdaySelect = (val: string) => {
    if (val === 'all') {
      onUpdateConfig({ selectedWeekdays: [0, 1, 2, 3, 4, 5, 6] });
    } else if (val === 'weekdays') {
      onUpdateConfig({ selectedWeekdays: [1, 2, 3, 4, 5] });
    } else {
      onUpdateConfig({ selectedWeekdays: [Number(val)] });
    }
  };

  const filteredOverviewAssets = useMemo(() => {
    if (marketFilter === 'all') return overview.assets;
    return overview.assets.filter((a) => a.category === marketFilter);
  }, [overview.assets, marketFilter]);

  const metrics = [
    {
      label: 'Conexão IQ Option',
      value: connectionStateLabel(connection.state),
      sub: `${connection.mode === 'PRACTICE' ? 'PRACTICE/DEMO' : 'REAL'} · somente análise`,
      tone:
        connection.state === 'connected'
          ? 'text-emerald-600 dark:text-emerald-400'
          : connection.state === 'error'
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      label: 'Monitoramento',
      value: overview.monitoringActive ? 'Ativo' : 'Pausado',
      sub: `Atualizado: ${overview.lastUpdatedAt ? formatTimestampBR(overview.lastUpdatedAt, overview.timezone) : '—'}`,
      tone: overview.monitoringActive
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-amber-600 dark:text-amber-400',
    },
    {
      label: 'Ativos analisados',
      value: String(overview.totalAssetsAnalyzed),
      sub: `${overview.totalAssetsDiscovered} descobertos`,
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: 'Padrões confirmados',
      value: String(overview.totalConfirmedPatterns),
      sub: `Critério estrito ${weeksCount}/${weeksCount}`,
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Padrões descartados',
      value: String(overview.totalDiscardedPatterns),
      sub: `${overview.totalIncompletePatterns} incompletos`,
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: 'Horários recorrentes',
      value: String(overview.recurringHoursCount),
      sub: `${selectedWeekdays.length} dia(s) selecionado(s)`,
      tone: 'text-slate-900 dark:text-slate-100',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Reference weekday / future occurrence line */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {selectedFutureInfo
              ? `Próxima ocorrência: ${selectedFutureInfo.dayName}, ${formatDateBR(selectedFutureInfo.nextDate)}`
              : singleSelectedDow === clock.dayOfWeek
                ? `Acompanhamento de hoje: ${overview.referenceWeekdayName}, ${formatDateBR(overview.referenceDate)}`
                : `Referência histórica: ${overview.referenceWeekdayName}, ${formatDateBR(overview.referenceDate)}`}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            Comparando {weeksCount} semanas equivalentes:{' '}
            {(selectedFutureInfo ? selectedFutureInfo.referenceDates : overview.referenceDatesForToday)
              .map((d) => formatDateShortBR(d))
              .join(' · ')}{' '}
            ({overview.timezone})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 self-start sm:self-auto">
          {isTodayIncluded ? (
            <div className="flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Ant. {formatHourShort(clock.prevHour)}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                <span
                  className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0"
                  aria-hidden="true"
                />
                Atual {formatHourShort(clock.hour)}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span>Próx. {formatHourShort(clock.nextHour)}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
              <span className="text-slate-600 dark:text-slate-300">{clock.timeLabel}</span>
            </div>
          ) : (
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              Exibindo próximo dia futuro
            </span>
          )}
          <button
            type="button"
            onClick={() => onToggleMonitoring(!overview.monitoringActive)}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {overview.monitoringActive ? 'Pausar monitor' : 'Ativar monitor'}
          </button>
        </div>
      </div>

      {/* Analysis Configuration Strip: Auto-closing dropdowns for Weeks, Day, Market */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <DropdownSelect
          label="Quantas semanas comparar"
          value={weeksCount}
          options={WEEK_DROPDOWN_OPTIONS}
          onChange={(w) => onUpdateConfig({ weeksCount: w })}
          minWidthClass="w-full"
        />

        <DropdownSelect
          label="Dia da semana"
          value={getWeekdaySelectValue(selectedWeekdays)}
          options={DAY_PRESET_OPTIONS}
          onChange={handleWeekdaySelect}
          minWidthClass="w-full"
        />

        <DropdownSelect
          label="Mercado exibido"
          value={marketFilter}
          options={MARKET_FILTER_OPTIONS}
          onChange={setMarketFilter}
          minWidthClass="w-full"
          align="right"
        />
      </div>

      {/* 6-metric flat hairline strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#111827] divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800">
        {metrics.map((m) => (
          <div key={m.label} className="p-4 flex flex-col justify-between min-w-0">
            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">{m.label}</span>
            <span className={`font-mono tabular-nums text-xl font-semibold mt-1.5 truncate ${m.tone}`}>
              {m.value}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate font-mono tabular-nums">
              {m.sub}
            </span>
          </div>
        ))}
      </div>

      {/* Empty authentic state */}
      {!hasAnyAnalyzed && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-8 md:p-10">
          <div className="max-w-2xl">
            <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              Nenhum histórico M1 coletado ainda
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
              O Monitor de Repetição M1 não utiliza dados fictícios nem simulações. Conecte sua conta da IQ Option no ambiente{' '}
              <strong className="font-semibold text-slate-900 dark:text-slate-100">PRACTICE/DEMO</strong>, selecione os ativos desejados e inicie a coleta das {weeksCount} semanas selecionadas para visualizar padrões reais e o ranking dos horários que mais bateram.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('connection')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PlugZap className="w-4 h-4" />
                {isConnected ? 'Selecionar e sincronizar ativos' : 'Conectar à IQ Option'}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('connection')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Validar compatibilidade da rede
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Charts + Upcoming confirmed watchlist */}
      {hasAnyAnalyzed && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <div className="xl:col-span-7 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-5 flex flex-col">
            <div className="flex items-baseline justify-between gap-4 mb-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Distribuição horária de padrões confirmados ({weeksCount}/{weeksCount})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Somando os dias selecionados · separado por direção histórica
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">↑ Subiu</span>
                <span className="text-rose-600 dark:text-rose-400 font-medium">↓ Desceu</span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">– Doji</span>
              </div>
            </div>
            <div className="h-64 w-full mt-auto">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.hourlyDistribution} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={darkMode ? '#1e293b' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="hour"
                    tick={{ fontSize: 11, fill: darkMode ? '#94a3b8' : '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    interval={1}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: darkMode ? '#94a3b8' : '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: darkMode ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.04)' }}
                    contentStyle={{
                      backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                      borderColor: darkMode ? '#334155' : '#e2e8f0',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: darkMode ? '#f1f5f9' : '#0f172a',
                    }}
                  />
                  <Bar dataKey="up" name={`Subiu (${weeksCount}/${weeksCount})`} stackId="a" fill="#16a34a" />
                  <Bar dataKey="down" name={`Desceu (${weeksCount}/${weeksCount})`} stackId="a" fill="#dc2626" />
                  <Bar dataKey="doji" name={`Doji (${weeksCount}/${weeksCount})`} stackId="a" fill="#d97706" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {isTodayIncluded && (
              <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                {[
                  { h: clock.prevHour, rel: 'prev' as const, label: 'Horário anterior' },
                  { h: clock.hour, rel: 'current' as const, label: 'Horário atual' },
                  { h: clock.nextHour, rel: 'next' as const, label: 'Próximo horário' },
                ].map(({ h, rel, label }) => {
                  const bucket = overview.hourlyDistribution[h];
                  return (
                    <button
                      key={`live-slot-${rel}`}
                      type="button"
                      onClick={() => onInspectHour(clock.dayOfWeek, h)}
                      className={`text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                        rel === 'current'
                          ? 'border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/35'
                          : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-sans text-slate-500 dark:text-slate-400 truncate">
                          {label}
                        </span>
                        <HourStatusTag relation={rel} />
                      </div>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatHourShort(h)}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {bucket ? `${bucket.total} conf.` : '0 conf.'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="xl:col-span-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Próximas oportunidades históricas
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedFutureInfo
                    ? `Próxima ocorrência: ${selectedFutureInfo.dayName}, ${formatDateShortBR(selectedFutureInfo.nextDate)}`
                    : `Janela próxima de ${overview.referenceWeekdayName}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('signals')}
                className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sinais
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="overflow-x-auto flex-1">
              {liveWatchlist.length === 0 ? (
                <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                  Nenhum padrão confirmado ({weeksCount}/{weeksCount}) encontrado para a janela horária atual.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 text-left font-medium">Horário</th>
                      <th className="py-2.5 px-2 text-left font-medium">Ativo</th>
                      <th className="py-2.5 px-2 text-left font-medium">Histórico</th>
                      <th className="py-2.5 px-4 text-right font-medium">Status atual</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {liveWatchlist.slice(0, 8).map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => onSelectAsset(p.assetId)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <span>{p.timeSlot}</span>
                            {p.nextDate === clock.date ? (
                              (() => {
                                const rel = getHourRelation(p.hour, clock);
                                return rel ? <HourStatusTag relation={rel} /> : null;
                              })()
                            ) : (
                              <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500">
                                {formatDateShortBR(p.nextDate)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 font-medium text-slate-800 dark:text-slate-200">
                          {p.assetSymbol}
                        </td>
                        <td className={`py-2.5 px-2 font-medium ${directionTextClass(p.dominantDirection)}`}>
                          {directionSymbol(p.dominantDirection)} {directionLabel(p.dominantDirection)} ({p.matchCount}/{p.requiredWeeks})
                        </td>
                        <td className={`py-2.5 px-4 text-right ${liveComparisonTextClass(p.liveComparison)}`}>
                          {liveComparisonLabel(p.liveComparison)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TOP HOURS RANKING SECTION (same panel, below!) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Horários que mais bateram ({weeksCount}/{weeksCount})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Escolha quantos melhores horários deseja visualizar por dia selecionado (ex.: 20h, 21h, 23h). Clique em um horário para abrir seus padrões.
            </p>
          </div>

          <div className="shrink-0">
            <DropdownSelect
              value={topHoursLimit}
              options={TOP_HOUR_DROPDOWN_OPTIONS}
              onChange={(n) => onUpdateConfig({ topHoursLimit: n })}
              minWidthClass="min-w-[180px]"
              align="right"
            />
          </div>
        </div>

        {!hasAnyAnalyzed ? (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            Assim que o histórico M1 real for coletado, o ranking dos {topHoursLimit} melhores horários aparecerá automaticamente aqui para cada dia selecionado.
          </div>
        ) : (
          <div className="p-5 space-y-5">
            {/* Overall Top K across all selected weekdays */}
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                Top {topHoursLimit} geral (dias selecionados)
              </div>
              {overview.topHoursOverall.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Nenhum horário com padrões confirmados ({weeksCount}/{weeksCount}) nos dias selecionados.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {overview.topHoursOverall.map((entry, idx) => (
                    <button
                      key={`overall-${entry.hour}`}
                      type="button"
                      onClick={() => onInspectHour('all', entry.hour)}
                      className="text-left border border-slate-200 dark:border-slate-800 rounded-md p-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="inline-flex items-center gap-2 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                          <span>{idx + 1}º · {entry.label}</span>
                          {isTodayIncluded && (() => {
                            const rel = getHourRelation(entry.hour, clock);
                            return rel ? <HourStatusTag relation={rel} /> : null;
                          })()}
                        </span>
                        <span className="font-mono tabular-nums text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          {entry.confirmedCount} conf.
                        </span>
                      </div>
                      <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 flex items-center gap-2">
                        <span className="text-emerald-600 dark:text-emerald-400">↑ {entry.upCount}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-rose-600 dark:text-rose-400">↓ {entry.downCount}</span>
                        {entry.dojiCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-600 dark:text-amber-400">– {entry.dojiCount}</span>
                          </>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Per-weekday ranking table */}
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 text-left font-medium w-36">Dia da semana</th>
                    <th className="py-2.5 px-3 text-left font-medium">
                      Top {topHoursLimit} horário(s) que mais bateram
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {overview.topHoursByWeekday.map((row) => {
                    const isRowToday = row.dayOfWeek === clock.dayOfWeek;
                    return (
                      <tr key={row.dayOfWeek} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap align-top">
                          <div>{row.dayName}</div>
                          <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] font-normal text-slate-400 dark:text-slate-500">
                            {isRowToday ? (
                              <>
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  Hoje, {formatDateShortBR(row.nextDate)}
                                </span>
                              </>
                            ) : (
                              <span>Próx. {formatDateShortBR(row.nextDate)}</span>
                            )}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          {row.topHours.length === 0 ? (
                            <span className="text-slate-400 dark:text-slate-500">
                              Sem padrões confirmados ({weeksCount}/{weeksCount}) neste dia
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                              {row.topHours.map((h, i) => {
                                const rel = isRowToday ? getHourRelation(h.hour, clock) : null;
                                return (
                                  <button
                                    key={`${row.dayOfWeek}-${h.hour}`}
                                    type="button"
                                    onClick={() => onInspectHour(row.dayOfWeek, h.hour)}
                                    className="inline-flex items-center gap-1.5 text-xs hover:underline cursor-pointer whitespace-nowrap font-mono tabular-nums"
                                  >
                                    <span className="text-slate-400 dark:text-slate-500">{i + 1}º</span>
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                                      {h.label}
                                    </span>
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      ({h.confirmedCount})
                                    </span>
                                    {rel && <HourStatusTag relation={rel} />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Assets Summary Table */}
      {hasAnyAnalyzed && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ativos analisados individualmente
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Cada ativo mantém histórico, contagem de candles e padrões estritamente isolados.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('connection')}
              className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Gerenciar ativos
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                  <th className="py-2.5 px-4 text-left font-medium">Ativo</th>
                  <th className="py-2.5 px-3 text-left font-medium">Estado</th>
                  <th className="py-2.5 px-3 text-right font-medium">Candles M1</th>
                  <th className="py-2.5 px-3 text-right font-medium">Confirmados ({weeksCount}/{weeksCount})</th>
                  <th className="py-2.5 px-3 text-right font-medium">Descartados</th>
                  <th className="py-2.5 px-3 text-right font-medium">Horas hoje</th>
                  <th className="py-2.5 px-4 text-left font-medium">Próximo horário</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filteredOverviewAssets.map((asset) => {
                  const next = asset.nextConfirmedSlots[0];
                  return (
                    <tr
                      key={asset.assetId}
                      onClick={() => onSelectAsset(asset.assetId)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{asset.assetSymbol}</span>
                        <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                          {asset.category}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        {asset.analysisState === 'syncing' && asset.syncProgress
                          ? `Coletando (${asset.syncProgress.collected} candles)`
                          : analysisStateLabel(asset.analysisState)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {asset.candlesCount.toLocaleString('pt-BR')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                        {asset.confirmedCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {asset.discardedCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {asset.confirmedHours.length}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">
                        {next ? (
                          <span className="inline-flex items-center gap-2 text-slate-800 dark:text-slate-200">
                            <span>
                              {formatDateShortBR(next.date)} {next.timeSlot}{' '}
                              <span className={directionTextClass(next.direction)}>
                                {directionSymbol(next.direction)} {directionLabel(next.direction)}
                              </span>
                            </span>
                            {next.date === clock.date && (() => {
                              const slotHour = Number(next.timeSlot.split(':')[0]);
                              const rel = getHourRelation(slotHour, clock);
                              return rel ? <HourStatusTag relation={rel} /> : null;
                            })()}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quiet methodological honesty note */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-md px-4 py-3 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Padrões confirmados indicam exclusivamente correspondência histórica de {weeksCount} observações em {weeksCount} semanas equivalentes (sem dados ausentes). Repetições passadas não garantem o comportamento futuro do mercado. Esta plataforma é estritamente analítica e não executa operações financeiras.
      </div>
    </div>
  );
}
