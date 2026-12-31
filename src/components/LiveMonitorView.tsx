import { RefreshCw } from 'lucide-react';
import type { CandleM1, ConnectionStatus, MonitorOverview, PatternRecord } from '../types.ts';
import {
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatPrice,
  formatTimestampBR,
  liveComparisonLabel,
  liveComparisonTextClass,
} from '../utils/format.ts';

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
  onRefreshLive: () => void;
  onSelectAsset: (assetId: number) => void;
  onNavigateConnection: () => void;
}

export function LiveMonitorView({
  connection,
  overview,
  liveWatchlist,
  liveTicks,
  onToggleMonitoring,
  onRefreshLive,
  onSelectAsset,
  onNavigateConnection,
}: LiveMonitorViewProps) {
  const isConnected = connection.state === 'connected';

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Monitoramento em tempo real · {overview.referenceWeekdayName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Compara candles M1 recebidos da IQ Option com padrões históricos confirmados (3/3), diferenciando referência histórica de confirmação atual.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefreshLive}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Atualizar janela
          </button>
          <button
            type="button"
            onClick={() => onToggleMonitoring(!overview.monitoringActive)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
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

      {/* Active Confirmed Watchlist */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Horários com padrão histórico confirmado (janela -30 min a +90 min)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Atualização automática sem recarregar a página · fuso {overview.timezone}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {liveWatchlist.length} horário(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          {liveWatchlist.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              Nenhum padrão confirmado (3/3) está previsto para os próximos 90 minutos neste dia da semana.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 text-left font-medium">Horário</th>
                  <th className="py-2.5 px-3 text-left font-medium">Ativo</th>
                  <th className="py-2.5 px-3 text-left font-medium">Base histórica (3/3)</th>
                  <th className="py-2.5 px-3 text-left font-medium">Candle atual (A / F)</th>
                  <th className="py-2.5 px-3 text-left font-medium">Direção atual</th>
                  <th className="py-2.5 px-4 text-right font-medium">Comparação efetiva</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {liveWatchlist.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onSelectAsset(p.assetId)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {p.timeSlot}
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-800 dark:text-slate-200">
                      {p.assetSymbol}
                    </td>
                    <td className={`py-3 px-3 font-medium ${directionTextClass(p.dominantDirection)}`}>
                      {directionSymbol(p.dominantDirection)} {directionLabel(p.dominantDirection)} ({p.matchCount}/{p.requiredWeeks})
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {p.currentCandle
                        ? `${formatPrice(p.currentCandle.open)} / ${formatPrice(p.currentCandle.close)}`
                        : 'Aguardando abertura'}
                    </td>
                    <td className={`py-3 px-3 font-medium ${directionTextClass(p.currentCandle?.direction ?? null)}`}>
                      {p.currentCandle
                        ? `${directionSymbol(p.currentCandle.direction)} ${directionLabel(p.currentCandle.direction)}`
                        : '—'}
                    </td>
                    <td className={`py-3 px-4 text-right ${liveComparisonTextClass(p.liveComparison)}`}>
                      {liveComparisonLabel(p.liveComparison)}
                    </td>
                  </tr>
                ))}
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
                  <th className="py-2 px-3 text-right font-medium">Abertura</th>
                  <th className="py-2 px-3 text-right font-medium">Fechamento / Atual</th>
                  <th className="py-2 px-3 text-right font-medium">Mín / Máx</th>
                  <th className="py-2 px-4 text-right font-medium">Direção</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {liveTicks.slice(0, 20).map((t) => (
                  <tr key={`${t.assetId}-${t.candle.from}`}>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatTimestampBR(t.receivedAt, overview.timezone)}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                      {t.assetSymbol}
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
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Nota: uma previsão baseada em histórico (3/3) nunca garante repetição efetiva no candle atual. O sistema não realiza entradas ou operações automáticas na corretora.
      </p>
    </div>
  );
}
