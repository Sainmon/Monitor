import { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Download, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import type { ConnectionStatus, MonitorOverview, OperationalSignal } from '../types.ts';
import { playSignalSound } from '../utils/alerts.ts';
import {
  exportSignalsCsv,
  formatDateBR,
  formatDateShortBR,
  formatPrice,
  signalOutcomeLabel,
  signalOutcomeTextClass,
  signalStatusLabel,
  signalVisualTone,
} from '../utils/format.ts';

interface SignalsViewProps {
  connection: ConnectionStatus;
  overview: MonitorOverview;
  signals: OperationalSignal[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  notificationsEnabled: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  onToggleNotifications: () => void;
  onResyncSignals: () => Promise<unknown>;
  onSelectAsset: (assetId: number) => void;
  onNavigateConnection: () => void;
}

const LIFECYCLE_STEPS = [
  '1. Padrão identificado',
  '2. Aguardando horário',
  '3. Oportunidade identificada',
  '4. Sinal de entrada emitido',
  '5. Operação em acompanhamento',
  '6. Sinal de saída emitido',
  '7. Resultado registrado',
];

function formatCountdown(targetUnix: number, nowUnix: number): string {
  const diff = targetUnix - nowUnix;
  if (diff <= 0) return '00:00';
  const hrs = Math.floor(diff / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  const secs = diff % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SignalsView({
  connection,
  overview,
  signals,
  soundEnabled,
  onToggleSound,
  notificationsEnabled,
  notificationPermission,
  onToggleNotifications,
  onResyncSignals,
  onSelectAsset,
  onNavigateConnection,
}: SignalsViewProps) {
  const [statusTab, setStatusTab] = useState<'active' | 'entries' | 'exits' | 'closed' | 'all'>('active');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'CALL' | 'PUT'>('all');
  const [assetFilter, setAssetFilter] = useState<string>('all');
  const [syncing, setSyncing] = useState(false);
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowUnix(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const isConnected = connection.state === 'connected';

  const highlightedSignals = useMemo(() => {
    return signals
      .filter(
        (s) =>
          s.status === 'opportunity_identified' ||
          s.status === 'entry_emitted' ||
          s.status === 'in_progress' ||
          s.status === 'exit_emitted',
      )
      .sort((a, b) => a.entryTimestamp - b.entryTimestamp);
  }, [signals]);

  const filtered = useMemo(() => {
    return signals.filter((s) => {
      if (directionFilter !== 'all' && s.direction !== directionFilter) return false;
      if (assetFilter !== 'all' && s.assetId !== Number(assetFilter)) return false;
      if (statusTab === 'active') {
        return (
          s.status === 'pattern_identified' ||
          s.status === 'waiting_time' ||
          s.status === 'opportunity_identified' ||
          s.status === 'entry_emitted' ||
          s.status === 'in_progress' ||
          s.status === 'exit_emitted'
        );
      }
      if (statusTab === 'entries') {
        return s.status === 'entry_emitted' || s.status === 'in_progress' || s.status === 'opportunity_identified';
      }
      if (statusTab === 'exits') {
        return s.status === 'exit_emitted';
      }
      if (statusTab === 'closed') {
        return s.status === 'result_recorded' || s.status === 'cancelled_unstable';
      }
      return true;
    });
  }, [signals, statusTab, directionFilter, assetFilter]);

  const handleResync = async () => {
    setSyncing(true);
    try {
      await onResyncSignals();
    } finally {
      setSyncing(false);
    }
  };

  const uniqueAssets = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of signals) map.set(s.assetId, s.assetSymbol);
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [signals]);

  return (
    <div className="space-y-6">
      {/* Header & Alert Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Sinais operacionais — Entrada e Saída M1
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Converte automaticamente padrões históricos confirmados (3/3 direcionais) em alertas de entrada (CALL/PUT) e saída (expiração M1), sem execução automática de ordens.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onToggleSound();
              if (!soundEnabled) playSignalSound('entry_call');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              soundEnabled
                ? 'border-emerald-500 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/20'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {soundEnabled ? 'Som ativo' : 'Ativar som'}
          </button>

          {soundEnabled && (
            <button
              type="button"
              onClick={() => playSignalSound('entry_call')}
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              Testar
            </button>
          )}

          <button
            type="button"
            disabled={notificationPermission === 'unsupported'}
            onClick={onToggleNotifications}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 ${
              notificationsEnabled
                ? 'border-sky-500 text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/20'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {notificationsEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            {notificationPermission === 'unsupported'
              ? 'Sem suporte'
              : notificationPermission === 'denied'
                ? 'Notif. bloqueadas'
                : notificationsEnabled
                  ? 'Alertas navegador'
                  : 'Permitir alertas'}
          </button>

          <button
            type="button"
            onClick={() => void handleResync()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Atualizar fila
          </button>
        </div>
      </div>

      {/* Safety warning if disconnected or paused */}
      {(!isConnected || !overview.monitoringActive) && (
        <div className="border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/20 rounded-md px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <span>
            {!overview.monitoringActive
              ? 'Monitoramento pausado: novos sinais de entrada não serão emitidos até retomar o monitor.'
              : 'Conexão com a IQ Option inativa: por segurança operacional, sinais de entrada só são emitidos com conexão estável e dados atualizados.'}
          </span>
          {!isConnected && (
            <button
              type="button"
              onClick={onNavigateConnection}
              className="font-semibold underline whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
            >
              Conectar IQ Option
            </button>
          )}
        </div>
      )}

      {/* Color-key legend (zero pills, clean inline typography) */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
        <span className="text-emerald-600 dark:text-emerald-400 font-medium">■ VERDE: CALL (Compra)</span>
        <span className="text-rose-600 dark:text-rose-400 font-medium">■ VERMELHO: PUT (Venda)</span>
        <span className="text-amber-600 dark:text-amber-400 font-medium">■ AMARELO: Aguardando confirmação</span>
        <span className="text-slate-500 dark:text-slate-400 font-medium">■ CINZA: Encerrado / indisponível</span>
      </div>

      {/* Highlighted Live Entry & Exit Signal Cards */}
      {highlightedSignals.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {highlightedSignals.map((s) => {
            const tone = signalVisualTone(s.status, s.direction);
            const isExit = s.status === 'exit_emitted';
            const isOpp = s.status === 'opportunity_identified';
            return (
              <div
                key={s.id}
                className={`border rounded-lg p-5 ${tone.border} ${tone.bg} transition-colors`}
              >
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-current/15">
                  <div>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      ATIVO: <strong className="text-slate-900 dark:text-slate-100">{s.assetSymbol}</strong>
                    </div>
                    <div className={`font-display text-xl font-bold mt-1 ${tone.text}`}>
                      {isExit
                        ? `ENCERRAR · ${s.direction}`
                        : `${s.direction} (${s.direction === 'CALL' ? 'COMPRA' : 'VENDA'})`}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-xs">
                    <span className="block text-slate-500 dark:text-slate-400">
                      {isExit ? 'SAÍDA' : isOpp ? 'EM' : 'EXPIRA'}
                    </span>
                    <span className={`font-semibold text-sm ${tone.text}`}>
                      {isExit
                        ? s.exitTime
                        : isOpp
                          ? formatCountdown(s.entryTimestamp, nowUnix)
                          : formatCountdown(s.exitTimestamp, nowUnix)}
                    </span>
                  </div>
                </div>

                <dl className="mt-3 space-y-1.5 text-xs font-mono tabular-nums">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400 font-sans">Entrada / Saída</dt>
                    <dd className="text-slate-900 dark:text-slate-100 font-medium">
                      {s.entryTime} → {s.exitTime} (M{s.durationMinutes})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400 font-sans">Padrão</dt>
                    <dd className="text-slate-800 dark:text-slate-200 font-sans">{s.patternLabel}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400 font-sans">Correspondência</dt>
                    <dd className="text-slate-900 dark:text-slate-100 font-medium">
                      {s.patternMatchCount}/{s.patternPresentCount} semanas
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400 font-sans">Preço ref. / atual</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {formatPrice(s.entryPrice ?? s.referencePrice)}
                      {s.exitPrice !== undefined ? ` → ${formatPrice(s.exitPrice)}` : ''}
                    </dd>
                  </div>
                </dl>

                <div className="mt-3 pt-2.5 border-t border-current/15 flex items-center justify-between gap-2 text-xs">
                  <span className={`font-semibold ${tone.text}`}>
                    {isExit ? 'ENCERRAR OPERAÇÃO' : signalStatusLabel(s.status)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectAsset(s.assetId)}
                    className="text-[11px] underline text-slate-700 dark:text-slate-300 cursor-pointer shrink-0"
                  >
                    Ver 3 semanas
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Filters & Signal Queue / History Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800 w-fit">
            {(
              [
                { id: 'active', label: 'Ativos e fila' },
                { id: 'entries', label: 'Entradas' },
                { id: 'exits', label: 'Saídas' },
                { id: 'closed', label: 'Encerrados' },
                { id: 'all', label: 'Todos' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  statusTab === t.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por direção"
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value as 'all' | 'CALL' | 'PUT')}
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-800 dark:text-slate-200"
            >
              <option value="all">CALL e PUT</option>
              <option value="CALL">Somente CALL</option>
              <option value="PUT">Somente PUT</option>
            </select>

            <select
              aria-label="Filtrar por ativo"
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-800 dark:text-slate-200"
            >
              <option value="all">Todos os ativos</option>
              {uniqueAssets.map(([id, sym]) => (
                <option key={id} value={String(id)}>
                  {sym}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => exportSignalsCsv(filtered)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-sm text-slate-500 dark:text-slate-400">
              {signals.length === 0
                ? 'Nenhum sinal operacional gerado ainda. Assim que padrões históricos confirmados (3/3 direcionais) forem identificados a partir de dados reais da IQ Option, os sinais aparecerão automaticamente aqui.'
                : 'Nenhum sinal corresponde aos filtros selecionados.'}
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 text-left font-medium">Data</th>
                  <th className="py-2.5 px-3 text-left font-medium">Ativo</th>
                  <th className="py-2.5 px-3 text-left font-medium">Sinal</th>
                  <th className="py-2.5 px-3 text-left font-medium">Entrada → Saída</th>
                  <th className="py-2.5 px-3 text-left font-medium">Ref. / 3 sem.</th>
                  <th className="py-2.5 px-3 text-right font-medium">Preço Ent. / Saída</th>
                  <th className="py-2.5 px-3 text-left font-medium">Ciclo de vida</th>
                  <th className="py-2.5 px-4 text-right font-medium">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filtered.slice(0, 200).map((s) => {
                  const isCall = s.direction === 'CALL';
                  const tone = signalVisualTone(s.status, s.direction);
                  return (
                    <tr
                      key={s.id}
                      onClick={() => onSelectAsset(s.assetId)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDateBR(s.scheduledDate)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {s.assetSymbol}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-semibold whitespace-nowrap ${
                          isCall ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {s.direction} ({isCall ? 'COMPRA' : 'VENDA'})
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {s.entryTime} → {s.exitTime}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {s.patternMatchCount}/{s.patternPresentCount} ({s.referenceDates.map((d) => formatDateShortBR(d)).join(' · ')})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatPrice(s.entryPrice ?? s.referencePrice)}
                        {s.exitPrice !== undefined ? ` / ${formatPrice(s.exitPrice)}` : ''}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap ${tone.text}`} title={s.statusNote}>
                        {signalStatusLabel(s.status)}
                      </td>
                      <td className={`py-2.5 px-4 text-right whitespace-nowrap ${signalOutcomeTextClass(s.outcome)}`}>
                        {signalOutcomeLabel(s.outcome)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Lifecycle summary strip */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-md px-4 py-3 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
          Ciclo de vida validado (M1 — expiração fixa de 1 minuto após entrada):
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {LIFECYCLE_STEPS.map((step, i) => (
            <span key={step} className="whitespace-nowrap">
              {step}
              {i < LIFECYCLE_STEPS.length - 1 && <span className="ml-2 opacity-50">→</span>}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
