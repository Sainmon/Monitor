import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  Filter,
  Menu,
  Moon,
  PlugZap,
  Sun,
  X,
} from 'lucide-react';
import { useMonitorApi } from './hooks/useMonitorApi.ts';
import { LiveMonitorView } from './components/LiveMonitorView.tsx';
import { ConnectionView } from './components/ConnectionView.tsx';
import { DailyFilterView } from './components/DailyFilterView.tsx';
import { OperationView } from './components/OperationView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { connectionStateLabel } from './utils/format.ts';

type NavTab = 'connection' | 'live' | 'filter' | 'operation';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Activity }> = [
  { id: 'connection', label: 'Conexão IQ Option', icon: PlugZap },
  { id: 'live', label: 'Tempo Real', icon: Activity },
  { id: 'filter', label: 'Filtro', icon: Filter },
  { id: 'operation', label: 'Operação', icon: CandlestickChart },
];

const TIMEZONES = [
  { value: 'America/Sao_Paulo', label: 'Brasília (UTC-3)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Europe/Lisbon', label: 'Lisboa' },
  { value: 'America/New_York', label: 'Nova York' },
];

const BACKGROUND_LOGOUT_MS = 10 * 60 * 1000; // 10 minutes minimized in background
const HIDDEN_AT_KEY = 'monitor_m1_hidden_at';

export default function App() {
  const api = useMonitorApi();
  const [activeTab, setActiveTab] = useState<NavTab>('connection');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const bgTimerRef = useRef<number | null>(null);
  const connStateRef = useRef(api.connection.state);
  connStateRef.current = api.connection.state;
  const disconnectRef = useRef(api.disconnect);
  disconnectRef.current = api.disconnect;

  // Keep session alive briefly in background; after timeout, close session and return to Conexão
  useEffect(() => {
    const clearBgTimer = () => {
      if (bgTimerRef.current !== null) {
        window.clearTimeout(bgTimerRef.current);
        bgTimerRef.current = null;
      }
    };

    const forceLogoutIfExpired = () => {
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(HIDDEN_AT_KEY);
      } catch {
        raw = null;
      }
      if (!raw) return;
      const hiddenAt = Number(raw);
      if (Number.isFinite(hiddenAt) && Date.now() - hiddenAt >= BACKGROUND_LOGOUT_MS) {
        try {
          window.localStorage.removeItem(HIDDEN_AT_KEY);
        } catch {
          // ignore
        }
        if (connStateRef.current === 'connected') {
          void disconnectRef.current().catch(() => {});
        }
        setActiveTab('connection');
      } else {
        try {
          window.localStorage.removeItem(HIDDEN_AT_KEY);
        } catch {
          // ignore
        }
      }
    };

    // Check immediately when reopening the app/PWA after being closed/minimized
    forceLogoutIfExpired();

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        try {
          window.localStorage.setItem(HIDDEN_AT_KEY, String(Date.now()));
        } catch {
          // ignore
        }
        clearBgTimer();
        bgTimerRef.current = window.setTimeout(() => {
          bgTimerRef.current = null;
          if (document.visibilityState === 'hidden' && connStateRef.current === 'connected') {
            void disconnectRef.current().catch(() => {});
            setActiveTab('connection');
          }
        }, BACKGROUND_LOGOUT_MS);
      } else {
        clearBgTimer();
        forceLogoutIfExpired();
      }
    };

    const handlePageHide = () => {
      try {
        window.localStorage.setItem(HIDDEN_AT_KEY, String(Date.now()));
      } catch {
        // ignore
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearBgTimer();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const handleNavigate = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const activeTitle = NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? 'Conexão IQ Option';
  const isConnected = api.connection.state === 'connected';

  if (api.bootLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600 dark:text-slate-400">
          Iniciando Monitor de Repetição M1...
        </div>
      </div>
    );
  }

  if (api.bootError || !api.overview) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center p-6">
        <div className="max-w-md border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-6 space-y-3">
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Falha ao conectar ao servidor
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {api.bootError ?? 'Não foi possível carregar o estado inicial.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-[248px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1520] flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <span className="font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
            Monitor de Repetição M1
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            aria-label="Fechar menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div>
            <label htmlFor="tz-select" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Fuso horário de análise
            </label>
            <select
              id="tz-select"
              value={api.overview.timezone}
              onChange={(e) => void api.updateTimezone(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-800 dark:text-slate-200"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          <PWAInstallButton />

          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Modo claro' : 'Modo escuro'}
          </button>

          <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-snug">
            Plataforma analítica M1 · sem execução automática de ordens.
          </p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar (3-zone contract) */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-xs flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Abrir menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
              {activeTitle}
            </h1>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
            {isConnected && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            )}
            <span>
              {connectionStateLabel(api.connection.state)} · {api.connection.mode === 'PRACTICE' ? 'PRACTICE/DEMO' : 'REAL'}
            </span>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate(activeTab === 'connection' ? 'live' : 'connection')}
              className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'connection'
                ? 'Ver Tempo Real'
                : isConnected
                  ? 'Gerenciar ativos'
                  : 'Conectar IQ Option'}
            </button>
          </div>
        </header>

        {/* Active View Canvas */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-20 max-w-[1440px] w-full mx-auto space-y-6">

          {activeTab === 'live' && (
            <LiveMonitorView
              connection={api.connection}
              overview={api.overview}
              liveWatchlist={api.liveWatchlist}
              liveTicks={api.liveTicks}
              onToggleMonitoring={(active) => void api.toggleMonitoring(active)}
              onRefreshLive={() => api.refreshLiveWatchlist()}
              onUpdateConfig={(patch) => void api.updateAnalysisConfig(patch)}
              onNavigateConnection={() => handleNavigate('connection')}
            />
          )}

          {activeTab === 'connection' && (
            <ConnectionView
              connection={api.connection}
              overview={api.overview}
              assets={api.assets}
              compatibility={api.compatibility}
              onCheckCompatibility={api.checkCompatibility}
              onConnectCredentials={api.connectCredentials}
              onVerifyTwoFactor={api.verifyTwoFactor}
              onConnectSsid={api.connectSsid}
              onDisconnect={api.disconnect}
              onSetBalanceMode={api.setBalanceMode}
              onRefreshAssets={api.refreshAssets}
              onSetAssetMonitored={api.setAssetMonitored}
              onSyncAssetHistory={api.syncAssetHistory}
              onRemoveAssetData={api.removeAssetData}
            />
          )}
          {activeTab === 'filter' && (
            <DailyFilterView
              overview={api.overview}
              fetchDailyReport={api.fetchDailyReport}
            />
          )}
          {activeTab === 'operation' && (
            <OperationView
              connection={api.connection}
              overview={api.overview}
              liveWatchlist={api.liveWatchlist}
              liveTicks={api.liveTicks}
              fetchAssetCandles={api.fetchAssetCandles}
              onSetBalanceMode={api.setBalanceMode}
              onNavigateConnection={() => handleNavigate('connection')}
            />
          )}
        </main>

        {/* Bottom Navigation Bar */}
        <nav
          aria-label="Navegação inferior"
          className="sticky bottom-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F1520]/95 backdrop-blur-xs px-2 sm:px-4 py-2"
        >
          <div className="max-w-[1440px] mx-auto grid grid-cols-4 sm:flex sm:items-center sm:justify-center gap-1.5 sm:gap-3">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const label =
                item.id === 'connection' && !isConnected ? 'Conectar IQ' : item.label;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-3.5 py-2.5 sm:min-w-[132px] rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                  {item.id === 'connection' && isConnected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
      <OfflineIndicator />
    </div>
  );
}
