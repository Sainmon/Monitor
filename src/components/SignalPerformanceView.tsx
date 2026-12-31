import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SignalBreakdownRow, SignalPerformanceSummary } from '../types.ts';

interface SignalPerformanceViewProps {
  performance: SignalPerformanceSummary;
  darkMode: boolean;
  onNavigateSignals: () => void;
}

function BreakdownTable({ title, rows }: { title: string; rows: SignalBreakdownRow[] }) {
  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      </div>
      <div className="overflow-x-auto">
        {rows.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            Sem sinais reais registrados nesta dimensão.
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 text-left font-medium">Referência</th>
                <th className="py-2.5 px-3 text-right font-medium">Total</th>
                <th className="py-2.5 px-3 text-right font-medium">CALL / PUT</th>
                <th className="py-2.5 px-3 text-right font-medium">Positivos</th>
                <th className="py-2.5 px-3 text-right font-medium">Negativos</th>
                <th className="py-2.5 px-3 text-right font-medium">Empates</th>
                <th className="py-2.5 px-4 text-right font-medium">Acerto real</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {r.label}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">{r.total}</td>
                  <td className="py-2.5 px-3 text-right text-slate-500 dark:text-slate-400">
                    {r.callCount} / {r.putCount}
                  </td>
                  <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400 font-medium">
                    {r.wins}
                  </td>
                  <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400 font-medium">
                    {r.losses}
                  </td>
                  <td className="py-2.5 px-3 text-right text-amber-600 dark:text-amber-400">{r.draws}</td>
                  <td className="py-2.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                    {r.winRatePercent === null ? '—' : `${r.winRatePercent.toFixed(1)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function SignalPerformanceView({
  performance,
  darkMode,
  onNavigateSignals,
}: SignalPerformanceViewProps) {
  const kpis = [
    { label: 'Total gerados', value: String(performance.totalSignals), tone: 'text-slate-900 dark:text-slate-100' },
    { label: 'Sinais CALL', value: String(performance.callCount), tone: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Sinais PUT', value: String(performance.putCount), tone: 'text-rose-600 dark:text-rose-400' },
    { label: 'Encerrados', value: String(performance.closedCount), tone: 'text-slate-900 dark:text-slate-100' },
    { label: 'Positivos', value: String(performance.wins), tone: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Negativos', value: String(performance.losses), tone: 'text-rose-600 dark:text-rose-400' },
    {
      label: 'Taxa de acerto',
      value: performance.winRatePercent === null ? '—' : `${performance.winRatePercent.toFixed(1)}%`,
      tone: 'text-slate-900 dark:text-slate-100',
    },
  ];

  const hasChartData = performance.byHour.some((h) => h.wins > 0 || h.losses > 0 || h.draws > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Histórico e desempenho real dos sinais
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Métricas calculadas exclusivamente a partir do fechamento real dos candles M1 recebidos após cada sinal emitido. Nenhum resultado é simulado.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateSignals}
          className="self-start sm:self-auto px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
        >
          Ver fila de sinais
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#111827] divide-y md:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800">
        {kpis.map((k) => (
          <div key={k.label} className="p-4 flex flex-col justify-between min-w-0">
            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">{k.label}</span>
            <span className={`font-mono tabular-nums text-2xl font-semibold mt-1.5 ${k.tone}`}>
              {k.value}
            </span>
          </div>
        ))}
      </div>

      {performance.totalSignals === 0 ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-8 text-sm text-slate-500 dark:text-slate-400">
          Ainda não existem sinais encerrados com resultado real. Conecte sua conta à IQ Option, colete o histórico M1 de 3 semanas e aguarde a execução do ciclo de vida dos sinais emitidos para acompanhar a taxa real de acerto.
        </div>
      ) : (
        <>
          {hasChartData && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-5">
              <div className="flex items-baseline justify-between gap-4 mb-4">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Resultados reais por horário
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Comparação entre resultados positivos, negativos e empates (Doji)
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">Positivos</span>
                  <span className="text-rose-600 dark:text-rose-400 font-medium">Negativos</span>
                  <span className="text-amber-600 dark:text-amber-400 font-medium">Empates</span>
                </div>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={performance.byHour} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={darkMode ? '#1e293b' : '#e2e8f0'} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: darkMode ? '#94a3b8' : '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: darkMode ? '#94a3b8' : '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: darkMode ? '#0f172a' : '#ffffff',
                        borderColor: darkMode ? '#334155' : '#e2e8f0',
                        borderRadius: '6px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="wins" name="Positivos" stackId="r" fill="#16a34a" />
                    <Bar dataKey="losses" name="Negativos" stackId="r" fill="#dc2626" />
                    <Bar dataKey="draws" name="Empates" stackId="r" fill="#d97706" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <BreakdownTable title="Desempenho por ativo" rows={performance.byAsset} />
            <BreakdownTable title="Desempenho por dia da semana" rows={performance.byWeekday} />
          </div>

          <BreakdownTable title="Desempenho por horário" rows={performance.byHour} />
        </>
      )}

      <p className="text-xs text-slate-500 dark:text-slate-400">
        A taxa histórica de acerto considera exclusivamente sinais com fechamento validado (positivos ÷ (positivos + negativos)). Sinais cancelados por instabilidade de conexão ou sem dados recebidos permanecem contabilizados em encerrados, sem distorcer a taxa de acerto.
      </p>
    </div>
  );
}
