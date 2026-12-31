import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Filter,
  LayoutDashboard,
  Menu,
  Moon,
  PlugZap,
  Radio,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { useMonitorApi } from './hooks/useMonitorApi.ts';
import { OverviewView } from './components/OverviewView.tsx';
import { AssetDetailView } from './components/AssetDetailView.tsx';
import { PatternsExplorerView } from './components/PatternsExplorerView.tsx';
import { LiveMonitorView } from './components/LiveMonitorView.tsx';
import { ConnectionView } from './components/ConnectionView.tsx';
import { SignalsView } from './components/SignalsView.tsx';
import { SignalPerformanceView } from './components/SignalPerformanceView.tsx';
import { connectionStateLabel, signalVisualTone } from './utils/format.ts';

type NavTab = 'overview' | 'signals' | 'performance' | 'asset' | 'patterns' | 'live' | 'connection';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
  { id: 'signals', label: 'Sinais Operacionais', icon: Radio },
  { id: 'performance', label: 'Desempenho', icon: TrendingUp },
  { id: 'asset', label: 'Análise por Ativo', icon: BarChart3 },
  { id: 'patterns', label: 'Padrões e Filtros', icon: Filter },
  { id: 'live', label: 'Tempo Real', icon: Activity },
  { id: 'connection', label: 'Conexão IQ Option', icon: PlugZap },
];

const TIMEZONES = [
  { value: 'America/Sao_Paulo', label: 'Brasília (UTC-3)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Europe/Lisbon', label: 'Lisboa' },
  { value: 'America/New_York', label: 'Nova York' },
];

export default function App() {
  const api = useMonitorApi();
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [patternPreset, setPatternPreset] = useState<{ dayOfWeek: number | 'all'; hour: number | 'all' }>({
    dayOfWeek: 'all',
    hour: 'all',
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);

  const handleInspectHour = (dayOfWeek: number | 'all', hour: number) => {
    setPatternPreset({ dayOfWeek, hour });
    setActiveTab('patterns');
    setMobileMenuOpen(false);
  };

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const handleSelectAsset = (assetId: number) => {
    setSelectedAssetId(assetId);
    setActiveTab('asset');
    setMobileMenuOpen(false);
  };

  const handleNavigate = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const activeTitle = NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? 'Visão Geral';
  const isConnected = api.connection.state === 'connected';
  const activeSignalsCount = api.signalPerformance.activeCount;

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

  const alertTone = api.activeAlert
    ? signalVisualTone(api.activeAlert.signal.status, api.activeAlert.signal.direction)
    : null;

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
                {item.id === 'signals' && activeSignalsCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] opacity-80">
                    {activeSignalsCount}
                  </span>
                )}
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

          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Modo claro' : 'Modo escuro'}
          </button>

          <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-snug">
            Gerador de sinais M1 · sem execução automática de ordens.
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
              onClick={() => handleNavigate('connection')}
              className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isConnected ? 'Gerenciar ativos' : 'Conectar IQ Option'}
            </button>
          </div>
        </header>

        {/* Active View Canvas */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {/* Global Real-Time Operational Signal Alert Strip */}
          {api.activeAlert && alertTone && (
            <div
              role="alert"
              className={`border rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${alertTone.border} ${alertTone.bg}`}
            >
              <div className="text-xs leading-relaxed">
                <span className={`font-display font-bold mr-2 ${alertTone.text}`}>
                  {api.activeAlert.kind === 'entry'
                    ? `ENTRADA ${api.activeAlert.signal.direction} (${api.activeAlert.signal.direction === 'CALL' ? 'COMPRA' : 'VENDA'})`
                    : api.activeAlert.kind === 'exit'
                      ? `SAÍDA · ENCERRAR ${api.activeAlert.signal.direction}`
                      : `OPORTUNIDADE EM BREVE · ${api.activeAlert.signal.direction}`}
                </span>
                <span className="text-slate-800 dark:text-slate-200 font-medium">
                  {api.activeAlert.signal.assetSymbol}
                </span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {api.activeAlert.signal.entryTime} → {api.activeAlert.signal.exitTime}
                </span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span className="text-slate-600 dark:text-slate-400">
                  Padrão 3/3 semanas
                </span>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => handleNavigate('signals')}
                  className={`text-xs font-semibold underline cursor-pointer ${alertTone.text}`}
                >
                  Abrir sinais
                </button>
                <button
                  type="button"
                  onClick={api.dismissAlert}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  aria-label="Dispensar alerta"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              connection={api.connection}
              overview={api.overview}
              liveWatchlist={api.liveWatchlist}
              darkMode={darkMode}
              onSelectAsset={handleSelectAsset}
              onNavigate={handleNavigate}
              onToggleMonitoring={(active) => void api.toggleMonitoring(active)}
              onUpdateConfig={(patch) => void api.updateAnalysisConfig(patch)}
              onInspectHour={handleInspectHour}
            />
          )}

          {activeTab === 'signals' && (
            <SignalsView
              connection={api.connection}
              overview={api.overview}
              signals={api.signals}
              soundEnabled={api.soundEnabled}
              onToggleSound={() => api.setSoundEnabled((prev) => !prev)}
              notificationsEnabled={api.notificationsEnabled}
              notificationPermission={api.notificationPermission}
              onToggleNotifications={() => void api.toggleNotifications()}
              onResyncSignals={api.resyncSignals}
              onSelectAsset={handleSelectAsset}
              onNavigateConnection={() => handleNavigate('connection')}
            />
          )}

          {activeTab === 'performance' && (
            <SignalPerformanceView
              performance={api.signalPerformance}
              darkMode={darkMode}
              onNavigateSignals={() => handleNavigate('signals')}
            />
          )}

          {activeTab === 'asset' && (
            <AssetDetailView
              overview={api.overview}
              connection={api.connection}
              selectedAssetId={selectedAssetId}
              onSelectAsset={handleSelectAsset}
              fetchAssetDetail={api.fetchAssetDetail}
              syncAssetHistory={api.syncAssetHistory}
              onNavigateConnection={() => handleNavigate('connection')}
            />
          )}

          {activeTab === 'patterns' && (
            <PatternsExplorerView
              overview={api.overview}
              initialDayOfWeek={patternPreset.dayOfWeek}
              initialHour={patternPreset.hour}
              fetchPatterns={api.fetchPatterns}
              onSelectAsset={handleSelectAsset}
            />
          )}

          {activeTab === 'live' && (
            <LiveMonitorView
              connection={api.connection}
              overview={api.overview}
              liveWatchlist={api.liveWatchlist}
              liveTicks={api.liveTicks}
              onToggleMonitoring={(active) => void api.toggleMonitoring(active)}
              onRefreshLive={() => void api.refreshLiveWatchlist()}
              onSelectAsset={handleSelectAsset}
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
              onSelectAsset={handleSelectAsset}
            />
          )}
        </main>
      </div>
    </div>
  );
}
