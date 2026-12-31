import { useMemo, useState } from 'react';
import { Check, RefreshCw, ShieldCheck, Trash2, Unplug, X } from 'lucide-react';
import type {
  BalanceMode,
  CompatibilityReport,
  ConnectionStatus,
  IqOptionAsset,
  MonitorOverview,
} from '../types.ts';
import {
  analysisStateLabel,
  assetMatchesMarket,
  connectionStateLabel,
  formatCurrency,
  formatTimestampBR,
  getAllowedMarketsForAsset,
  isAllowedAsset,
  isAssetOpenInMarket,
  MARKET_KEYS,
  MARKET_LABELS,
} from '../utils/format.ts';
import { DropdownSelect, type DropdownOption } from './DropdownSelect.tsx';

type TradingStatusFilter = 'open' | 'all' | 'closed';

const TRADING_STATUS_OPTIONS: Array<DropdownOption<TradingStatusFilter>> = [
  { value: 'open', label: 'Em negociação agora' },
  { value: 'all', label: 'Todos (incl. fechados)' },
  { value: 'closed', label: 'Fechados agora' },
];

interface ConnectionViewProps {
  connection: ConnectionStatus;
  overview: MonitorOverview;
  assets: IqOptionAsset[];
  compatibility: CompatibilityReport | null;
  onCheckCompatibility: () => Promise<CompatibilityReport>;
  onConnectCredentials: (email: string, password: string, mode: BalanceMode) => Promise<ConnectionStatus>;
  onVerifyTwoFactor: (code: string, mode: BalanceMode) => Promise<ConnectionStatus>;
  onConnectSsid: (ssid: string, mode: BalanceMode) => Promise<ConnectionStatus>;
  onDisconnect: () => Promise<ConnectionStatus>;
  onSetBalanceMode: (mode: BalanceMode) => Promise<ConnectionStatus>;
  onRefreshAssets: () => Promise<IqOptionAsset[]>;
  onSetAssetMonitored: (assetId: number, monitored: boolean) => Promise<unknown>;
  onSyncAssetHistory: (assetId: number, daysBack?: number) => Promise<unknown>;
  onRemoveAssetData: (assetId: number) => Promise<unknown>;
  onSelectAsset: (assetId: number) => void;
}

export function ConnectionView({
  connection,
  overview,
  assets,
  compatibility,
  onCheckCompatibility,
  onConnectCredentials,
  onVerifyTwoFactor,
  onConnectSsid,
  onDisconnect,
  onSetBalanceMode,
  onRefreshAssets,
  onSetAssetMonitored,
  onSyncAssetHistory,
  onRemoveAssetData,
  onSelectAsset,
}: ConnectionViewProps) {
  const [authTab, setAuthTab] = useState<'credentials' | 'ssid'>('credentials');
  const [mode, setMode] = useState<BalanceMode>(connection.mode ?? 'PRACTICE');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ssid, setSsid] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [compatBusy, setCompatBusy] = useState(false);
  const [assetsBusy, setAssetsBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [assetSearch, setAssetSearch] = useState('');
  const [assetCategory, setAssetCategory] = useState<string>('all');
  const [tradingStatus, setTradingStatus] = useState<TradingStatusFilter>('open');
  const [visibleCount, setVisibleCount] = useState(200);
  const [syncingId, setSyncingId] = useState<number | null>(null);

  const isConnected = connection.state === 'connected';
  const needs2fa = connection.state === '2fa_required';

  const summaryById = useMemo(() => {
    return new Map(overview.assets.map((a) => [a.assetId, a]));
  }, [overview.assets]);

  const allowedAssets = useMemo(
    () => assets.filter((a) => isAllowedAsset(a)),
    [assets],
  );

  const totalOpenCount = useMemo(
    () => allowedAssets.filter((a) => isAssetOpenInMarket(a, 'all')).length,
    [allowedAssets],
  );
  const totalClosedCount = allowedAssets.length - totalOpenCount;

  const marketCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const key of MARKET_KEYS) {
      counts[key] = 0;
    }
    for (const a of allowedAssets) {
      for (const key of MARKET_KEYS) {
        if (!assetMatchesMarket(a, key)) continue;
        if (tradingStatus === 'open' && !isAssetOpenInMarket(a, key)) continue;
        if (tradingStatus === 'closed' && isAssetOpenInMarket(a, key)) continue;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return counts;
  }, [allowedAssets, tradingStatus]);

  const marketOptions: Array<DropdownOption<string>> = useMemo(() => {
    return MARKET_KEYS.map((k) => ({
      value: k,
      label: MARKET_LABELS[k] ?? k,
      hint: String(marketCounts[k] ?? 0),
    }));
  }, [marketCounts]);

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    return allowedAssets.filter((a) => {
      if (!assetMatchesMarket(a, assetCategory)) return false;
      const openHere = isAssetOpenInMarket(a, assetCategory);
      if (tradingStatus === 'open' && !openHere) return false;
      if (tradingStatus === 'closed' && openHere) return false;
      if (q && !a.symbol.toLowerCase().includes(q) && !a.rawName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allowedAssets, assetSearch, assetCategory, tradingStatus]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    setFeedback(null);
    try {
      if (needs2fa) {
        const st = await onVerifyTwoFactor(twoFactorCode, mode);
        if (st.state === 'connected') {
          setTwoFactorCode('');
          setPassword('');
          setFeedback('Autenticação 2FA concluída e sessão conectada.');
        } else if (st.state === 'error' || st.state === '2fa_required') {
          setError(st.message ?? 'Código 2FA inválido.');
        }
      } else if (authTab === 'credentials') {
        const st = await onConnectCredentials(email, password, mode);
        setPassword(''); // Always clear password from React memory immediately after send
        if (st.state === 'connected') {
          setFeedback('Conectado à IQ Option com sucesso.');
        } else if (st.state === '2fa_required') {
          setFeedback('Código 2FA solicitado pela IQ Option.');
        } else {
          setError(st.message ?? 'Não foi possível conectar.');
        }
      } else {
        const st = await onConnectSsid(ssid, mode);
        setSsid(''); // Clear SSID from React state immediately after send
        if (st.state === 'connected') {
          setFeedback('Conectado via sessão SSID com sucesso.');
        } else {
          setError(st.message ?? 'SSID inválido ou recusado.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao conectar.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompatibility = async () => {
    setCompatBusy(true);
    setError(null);
    try {
      await onCheckCompatibility();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na verificação de compatibilidade.');
    } finally {
      setCompatBusy(false);
    }
  };

  const handleRefreshAssets = async () => {
    setAssetsBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await onRefreshAssets();
      const filteredUpdated = updated.filter((a) => isAllowedAsset(a));
      const openNow = filteredUpdated.filter((a) => isAssetOpenInMarket(a, 'all')).length;
      setFeedback(
        `Lista atualizada: ${openNow} ativo(s) em negociação agora (${filteredUpdated.length} no total em OTC, Binárias e Digitais).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar ativos.');
    } finally {
      setAssetsBusy(false);
    }
  };

  const handleSync = async (assetId: number) => {
    const days = Math.min(63, Math.max(28, overview.config.weeksCount * 7 + 7));
    setSyncingId(assetId);
    setError(null);
    try {
      await onSyncAssetHistory(assetId, days);
      setFeedback(`Histórico M1 (${days}d) coletado e análise de ${overview.config.weeksCount} semanas concluída.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao coletar histórico M1.');
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Authentication Panel */}
        <div className="xl:col-span-7 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Conexão com a IQ Option
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Credenciais são processadas exclusivamente pelo servidor backend, sem exposição no navegador nem armazenamento em texto claro.
              </p>
            </div>
            <span
              className={`text-xs font-medium ${
                isConnected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : connection.state === 'error'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {connectionStateLabel(connection.state)}
            </span>
          </div>

          {error && (
            <div className="mt-4 border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs rounded-md px-4 py-3">
              {error}
            </div>
          )}
          {feedback && (
            <div className="mt-4 border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs rounded-md px-4 py-3">
              {feedback}
            </div>
          )}

          {isConnected ? (
            <div className="mt-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border border-slate-200 dark:border-slate-800 rounded-md p-4 bg-slate-50/70 dark:bg-slate-900/40 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Conta</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 mt-1 block">
                    {connection.profileName ?? connection.accountEmailMasked ?? 'Sessão autenticada'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Ambiente ativo</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1 block">
                    {connection.mode === 'PRACTICE' ? 'PRACTICE / DEMO' : 'REAL (leitura)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Saldo</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 mt-1 block">
                    {connection.activeBalance
                      ? formatCurrency(connection.activeBalance.amount, connection.activeBalance.currency)
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800">
                  {(['PRACTICE', 'REAL'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void onSetBalanceMode(m)}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                        connection.mode === m
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {m === 'PRACTICE' ? 'PRACTICE / DEMO' : 'REAL'}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void onDisconnect()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  Desconectar
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Conectado em {formatTimestampBR(connection.lastConnectedAt, overview.timezone)} · nenhuma operação financeira é executada por esta plataforma.
              </p>
            </div>
          ) : (
            <form onSubmit={handleLoginSubmit} className="mt-5 space-y-4">
              {/* Environment default PRACTICE/DEMO */}
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Ambiente da conta (padrão recomendado: PRACTICE/DEMO)
                </span>
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800">
                  {(['PRACTICE', 'REAL'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                        mode === m
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m === 'PRACTICE' ? 'PRACTICE / DEMO' : 'REAL (somente leitura)'}
                    </button>
                  ))}
                </div>
              </div>

              {!needs2fa && (
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md border border-slate-200 dark:border-slate-800 w-fit">
                  <button
                    type="button"
                    onClick={() => setAuthTab('credentials')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                      authTab === 'credentials'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    E-mail e senha
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthTab('ssid')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                      authTab === 'ssid'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Token SSID
                  </button>
                </div>
              )}

              {needs2fa ? (
                <div>
                  <label htmlFor="iq-2fa" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Código de verificação em duas etapas (2FA)
                  </label>
                  <input
                    id="iq-2fa"
                    type="text"
                    required
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="Ex.: 123456"
                    className="w-full max-w-xs px-3 py-2 text-sm font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              ) : authTab === 'credentials' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="iq-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      E-mail da IQ Option
                    </label>
                    <input
                      id="iq-email"
                      type="email"
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="seu@email.com"
                      className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="iq-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Senha
                    </label>
                    <input
                      id="iq-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="iq-ssid" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Cookie / Token de sessão SSID
                  </label>
                  <input
                    id="iq-ssid"
                    type="password"
                    required
                    value={ssid}
                    onChange={(e) => setSsid(e.target.value)}
                    placeholder="Cole o valor de ssid da sua sessão autenticada"
                    className="w-full px-3 py-2 text-sm font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Útil caso a conta exija CAPTCHA ou autenticação no navegador. O token é mantido apenas na memória do servidor.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {authBusy
                    ? 'Conectando...'
                    : needs2fa
                      ? 'Confirmar código 2FA'
                      : 'Conectar com segurança'}
                </button>
                {connection.message && !error && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">{connection.message}</span>
                )}
              </div>
            </form>
          )}
        </div>

        {/* Compatibility & Feasibility Validator */}
        <div className="xl:col-span-5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-6">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Validador de compatibilidade IQ Option
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Testa em tempo real o acesso do servidor aos endpoints HTTP v2 e WebSocket.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCompatibility}
              disabled={compatBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${compatBusy ? 'animate-spin' : ''}`} />
              {compatBusy ? 'Testando...' : 'Testar agora'}
            </button>
          </div>

          {!compatibility ? (
            <div className="pt-4 text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <p>Clique em <strong>Testar agora</strong> para verificar conectividade real com <span className="font-mono">auth.iqoption.com</span> e <span className="font-mono">wss://iqoption.com/echo/websocket</span>.</p>
            </div>
          ) : (
            <div className="pt-4 space-y-3 text-xs">
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">HTTP Auth v2 (auth.iqoption.com)</span>
                  <span className={`font-mono font-medium inline-flex items-center gap-1 ${compatibility.authEndpointReachable ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {compatibility.authEndpointReachable ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                    {compatibility.authEndpointReachable
                      ? `Acessível (${compatibility.authLatencyMs} ms)`
                      : 'Indisponível'}
                  </span>
                </div>
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">WebSocket (echo/websocket)</span>
                  <span className={`font-mono font-medium inline-flex items-center gap-1 ${compatibility.websocketEndpointReachable ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {compatibility.websocketEndpointReachable ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                    {compatibility.websocketEndpointReachable
                      ? `Acessível (${compatibility.websocketLatencyMs} ms)`
                      : 'Indisponível'}
                  </span>
                </div>
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">Armazenamento persistente servidor</span>
                  <span className={`font-mono font-medium inline-flex items-center gap-1 ${compatibility.storageReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {compatibility.storageReady ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                    {compatibility.storageReady ? 'Operacional' : 'Sem permissão'}
                  </span>
                </div>
              </div>

              {(compatibility.authError || compatibility.websocketError) && (
                <div className="text-[11px] text-rose-600 dark:text-rose-400 font-mono space-y-1">
                  {compatibility.authError && <p>Auth: {compatibility.authError}</p>}
                  {compatibility.websocketError && <p>WS: {compatibility.websocketError}</p>}
                </div>
              )}

              <ul className="space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 list-disc pl-4">
                {compatibility.notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Assets Discovery & Historical Collection Manager */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ativos disponíveis na IQ Option
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Mostrando exclusivamente os mercados OTC, Binárias e Digitais com foco nos ativos em negociação agora.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={assetSearch}
              onChange={(e) => {
                setAssetSearch(e.target.value);
                setVisibleCount(200);
              }}
              placeholder="Buscar ativo..."
              className="px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 w-40"
            />
            <DropdownSelect
              value={tradingStatus}
              options={TRADING_STATUS_OPTIONS}
              onChange={(val) => {
                setTradingStatus(val);
                setVisibleCount(200);
              }}
              minWidthClass="min-w-[180px]"
            />
            <DropdownSelect
              value={assetCategory}
              options={marketOptions}
              onChange={(val) => {
                setAssetCategory(val);
                setVisibleCount(200);
              }}
              minWidthClass="min-w-[190px]"
            />
            <button
              type="button"
              disabled={!isConnected || assetsBusy}
              onClick={handleRefreshAssets}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${assetsBusy ? 'animate-spin' : ''}`} />
              Atualizar lista
            </button>
          </div>
        </div>

        {/* Total discovered markets summary strip */}
        {allowedAssets.length > 0 && (
          <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
            <span>{filteredAssets.length} exibido(s)</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" aria-hidden="true" />
              {totalOpenCount} aberto(s) agora
            </span>
            <span aria-hidden="true">·</span>
            <span>{totalClosedCount} fechado(s)</span>
            <span aria-hidden="true">·</span>
            <span>{allowedAssets.length} total (OTC, Binárias e Digitais)</span>
          </div>
        )}

        <div className="overflow-x-auto">
          {filteredAssets.length === 0 ? (
            <div className="p-8 text-xs text-slate-500 dark:text-slate-400">
              {allowedAssets.length === 0
                ? 'Conecte-se à IQ Option acima para descobrir automaticamente os ativos de OTC, Binárias e Digitais.'
                : tradingStatus === 'open' && totalOpenCount === 0
                  ? 'Nenhum ativo está em negociação neste instante. Altere o filtro para "Todos (incl. fechados)" ou clique em "Atualizar lista".'
                  : 'Nenhum ativo corresponde à busca ou mercado selecionado.'}
            </div>
          ) : (
            <>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 text-left font-medium">Ativo</th>
                    <th className="py-2.5 px-3 text-left font-medium">Mercado</th>
                    <th className="py-2.5 px-3 text-left font-medium">Estado da análise</th>
                    <th className="py-2.5 px-3 text-right font-medium">Candles</th>
                    <th className="py-2.5 px-3 text-right font-medium">Confirmados</th>
                    <th className="py-2.5 px-3 text-center font-medium">Monitorar</th>
                    <th className="py-2.5 px-4 text-right font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {filteredAssets.slice(0, visibleCount).map((asset) => {
                    const summary = summaryById.get(asset.id);
                    const isSyncing = syncingId === asset.id || summary?.analysisState === 'syncing';
                    const openHere = isAssetOpenInMarket(asset, assetCategory);
                    const visibleMarkets = getAllowedMarketsForAsset(asset, openHere);
                    const primaryLabel =
                      MARKET_LABELS[asset.category] ??
                      (visibleMarkets[0] ? MARKET_LABELS[visibleMarkets[0]] : '—');
                    return (
                      <tr key={asset.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => summary && onSelectAsset(asset.id)}
                              className={summary ? 'hover:underline cursor-pointer' : 'cursor-default'}
                            >
                              {asset.symbol}
                            </button>
                            {openHere ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse"
                                  aria-hidden="true"
                                />
                                Aberto
                              </span>
                            ) : (
                              <span className="text-[10px] font-normal text-slate-400 whitespace-nowrap">
                                Fechado
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {primaryLabel}
                          {visibleMarkets.length > 0 && (
                            <span className="ml-1.5 text-[10px] font-mono text-slate-400 dark:text-slate-500">
                              ({visibleMarkets.map((m) => MARKET_LABELS[m] ?? m).join(', ')})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {isSyncing && summary?.syncProgress
                            ? `${summary.syncProgress.collected} candles (${summary.syncProgress.currentRangeLabel ?? '...'})`
                            : summary
                              ? analysisStateLabel(summary.analysisState)
                              : 'Não coletado'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {summary ? summary.candlesCount.toLocaleString('pt-BR') : '0'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-medium">
                          {summary ? summary.confirmedCount : '0'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Monitorar ${asset.symbol}`}
                            checked={asset.monitored}
                            onChange={(e) => void onSetAssetMonitored(asset.id, e.target.checked)}
                            className="w-4 h-4 accent-slate-900 dark:accent-slate-100 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!isConnected || isSyncing}
                              onClick={() => void handleSync(asset.id)}
                              className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                            >
                              {isSyncing
                                ? 'Coletando...'
                                : `Coletar M1 (${Math.min(63, Math.max(28, overview.config.weeksCount * 7 + 7))}d)`}
                            </button>
                            {summary && (
                              <button
                                type="button"
                                aria-label={`Limpar dados de ${asset.symbol}`}
                                onClick={() => void onRemoveAssetData(asset.id)}
                                className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredAssets.length > visibleCount && (
                <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Exibindo {visibleCount} de {filteredAssets.length} ativos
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
                      onClick={() => setVisibleCount(filteredAssets.length)}
                      className="px-3 py-1.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
                    >
                      Mostrar todos ({filteredAssets.length})
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
