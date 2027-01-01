import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  BalanceMode,
  CandleM1,
  ConnectionStatus,
  IqOptionAsset,
  MonitorOverview,
} from '../types.ts';
import {
  directionLabel,
  directionSymbol,
  directionTextClass,
  formatCurrency,
  formatPrice,
  formatTimestampBR,
  isAllowedAsset,
  isAssetOpenInMarket,
  MARKET_LABELS,
} from '../utils/format.ts';
import { DropdownSelect, type DropdownOption } from './DropdownSelect.tsx';
import { OperationCandleChart } from './OperationCandleChart.tsx';

interface LiveTickEntry {
  assetId: number;
  assetSymbol: string;
  candle: CandleM1;
  receivedAt: number;
}

interface RegisteredOperation {
  id: string;
  assetId: number;
  assetSymbol: string;
  direction: 'up' | 'down';
  amount: number;
  currency: string;
  durationMinutes: number;
  entryPrice: number;
  openedAt: number; // unix seconds
  closesAt: number; // unix seconds
  closePrice?: number;
  status: 'open' | 'won' | 'lost' | 'tie' | 'no_data';
}

interface OperationViewProps {
  connection: ConnectionStatus;
  overview: MonitorOverview;
  assets: IqOptionAsset[];
  liveTicks: LiveTickEntry[];
  fetchAssetCandles: (assetId: number, limit?: number) => Promise<{ assetId: number; candles: CandleM1[] }>;
  onSetBalanceMode: (mode: BalanceMode) => Promise<ConnectionStatus>;
  onNavigateConnection: () => void;
}

const STORAGE_KEY = 'monitor_m1_registered_ops_v1';
const EXPIRATION_OPTIONS = [1, 2, 3, 5, 10, 15, 30, 60];
const TIMEFRAME_OPTIONS = [1, 2, 5];

function loadSavedOps(): RegisteredOperation[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function aggregateCandles(m1: CandleM1[], timeframeMinutes: number): CandleM1[] {
  if (timeframeMinutes <= 1) return m1;
  const bucketSec = timeframeMinutes * 60;
  const buckets = new Map<number, CandleM1[]>();
  for (const c of m1) {
    const key = Math.floor(c.from / bucketSec) * bucketSec;
    const arr = buckets.get(key);
    if (arr) arr.push(c);
    else buckets.set(key, [c]);
  }
  const result: CandleM1[] = [];
  for (const [key, list] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
    const first = list[0];
    const last = list[list.length - 1];
    let min = first.min;
    let max = first.max;
    for (const c of list) {
      if (c.min < min) min = c.min;
      if (c.max > max) max = c.max;
    }
    result.push({
      from: key,
      to: key + bucketSec,
      open: first.open,
      close: last.close,
      min,
      max,
      direction: last.close > first.open ? 'up' : last.close < first.open ? 'down' : 'doji',
    });
  }
  return result;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function OperationView({
  connection,
  overview,
  assets,
  liveTicks,
  fetchAssetCandles,
  onSetBalanceMode,
  onNavigateConnection,
}: OperationViewProps) {
  const isConnected = connection.state === 'connected';
  const currency = connection.activeBalance?.currency ?? 'USD';

  // Prioritized asset list: assets with real stored candles first, then open OTC/Binárias/Digitais
  const selectableAssets = useMemo(() => {
    const withCandlesIds = new Set(overview.assets.filter((s) => s.candlesCount > 0).map((s) => s.assetId));
    const byId = new Map<number, { id: number; symbol: string; category: string; isOpen: boolean; hasCandles: boolean }>();

    for (const s of overview.assets) {
      byId.set(s.assetId, {
        id: s.assetId,
        symbol: s.assetSymbol,
        category: MARKET_LABELS[s.category] ?? s.category,
        isOpen: isAssetOpenInMarket(
          {
            enabled: s.enabled,
            openMarkets: s.openMarkets,
            marketTypes: s.marketTypes,
            category: s.category,
            isOtc: s.isOtc,
          },
          'all',
        ),
        hasCandles: s.candlesCount > 0,
      });
    }

    for (const a of assets) {
      if (!isAllowedAsset(a)) continue;
      if (!byId.has(a.id)) {
        byId.set(a.id, {
          id: a.id,
          symbol: a.symbol,
          category: MARKET_LABELS[a.category] ?? a.category,
          isOpen: isAssetOpenInMarket(a, 'all'),
          hasCandles: withCandlesIds.has(a.id),
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => {
      if (a.hasCandles !== b.hasCandles) return a.hasCandles ? -1 : 1;
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [overview.assets, assets]);

  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [timeframeMinutes, setTimeframeMinutes] = useState<number>(1);
  const [expirationIdx, setExpirationIdx] = useState<number>(() => {
    const idx = EXPIRATION_OPTIONS.indexOf(overview.config.liveDurationMinutes ?? 1);
    return idx >= 0 ? idx : 0;
  });
  const [amount, setAmount] = useState<number>(10);
  const [feedTab, setFeedTab] = useState<'ops' | 'ticks'>('ops');

  const [candles, setCandles] = useState<CandleM1[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [ops, setOps] = useState<RegisteredOperation[]>(() => loadSavedOps());
  const [nowSeconds, setNowSeconds] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (selectedAssetId === null && selectableAssets.length > 0) {
      setSelectedAssetId(selectableAssets[0].id);
    }
  }, [selectableAssets, selectedAssetId]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSeconds(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ops.slice(0, 100)));
    } catch {
      // Ignore storage quota errors
    }
  }, [ops]);

  const loadCandles = useCallback(
    async (assetId: number) => {
      setChartLoading(true);
      try {
        const res = await fetchAssetCandles(assetId, 160);
        setCandles(res.candles);
      } catch {
        setCandles([]);
      } finally {
        setChartLoading(false);
      }
    },
    [fetchAssetCandles],
  );

  useEffect(() => {
    if (selectedAssetId !== null) {
      void loadCandles(selectedAssetId);
    }
  }, [selectedAssetId, loadCandles]);

  // Merge incoming real-time WebSocket M1 ticks for the active asset directly onto the chart
  useEffect(() => {
    if (selectedAssetId === null || liveTicks.length === 0) return;
    const latestTick = liveTicks.find((t) => t.assetId === selectedAssetId);
    if (!latestTick) return;
    setCandles((prev) => {
      const idx = prev.findIndex((c) => c.from === latestTick.candle.from);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = latestTick.candle;
        return next;
      }
      if (prev.length === 0 || latestTick.candle.from > prev[prev.length - 1].from) {
        return [...prev.slice(-159), latestTick.candle];
      }
      return prev;
    });
  }, [liveTicks, selectedAssetId]);

  // Settle any expired registered operations strictly using real candle close prices
  useEffect(() => {
    const hasExpired = ops.some((o) => o.status === 'open' && nowSeconds >= o.closesAt);
    if (!hasExpired) return;

    setOps((prev) =>
      prev.map((o) => {
        if (o.status !== 'open' || nowSeconds < o.closesAt) return o;
        // Look up latest real price from liveTicks or loaded candles for this asset
        const tick = liveTicks.find(
          (t) => t.assetId === o.assetId && t.candle.from <= o.closesAt && t.candle.to >= o.closesAt - 60,
        );
        const candleMatch =
          o.assetId === selectedAssetId
            ? [...candles]
                .reverse()
                .find((c) => c.from <= o.closesAt)
            : undefined;
        const closePrice = tick?.candle.close ?? candleMatch?.close;

        if (closePrice === undefined) {
          return { ...o, status: 'no_data' };
        }
        if (closePrice === o.entryPrice) {
          return { ...o, closePrice, status: 'tie' };
        }
        const won =
          o.direction === 'up' ? closePrice > o.entryPrice : closePrice < o.entryPrice;
        return { ...o, closePrice, status: won ? 'won' : 'lost' };
      }),
    );
  }, [nowSeconds, ops, liveTicks, candles, selectedAssetId]);

  const selectedAsset = selectableAssets.find((a) => a.id === selectedAssetId) ?? null;
  const assetOptions: Array<DropdownOption<number>> = useMemo(
    () =>
      selectableAssets.map((a) => ({
        value: a.id,
        label: a.symbol,
        hint: a.hasCandles ? (a.isOpen ? 'Aberto · M1' : a.category) : a.isOpen ? 'Aberto' : a.category,
      })),
    [selectableAssets],
  );

  const displayedCandles = useMemo(
    () => aggregateCandles(candles, timeframeMinutes),
    [candles, timeframeMinutes],
  );

  const sentiment = useMemo(() => {
    const sample = displayedCandles.slice(-34);
    let up = 0;
    let down = 0;
    for (const c of sample) {
      if (c.direction === 'up') up++;
      else if (c.direction === 'down') down++;
    }
    const total = up + down;
    if (total === 0) return { upPct: 50, downPct: 50, hasData: false };
    const upPct = Math.round((up / total) * 100);
    return { upPct, downPct: 100 - upPct, hasData: true };
  }, [displayedCandles]);

  const latestPrice = candles.length > 0 ? candles[candles.length - 1].close : undefined;
  const expirationMinutes = EXPIRATION_OPTIONS[expirationIdx] ?? 1;

  const activeOpForAsset = useMemo(
    () => ops.find((o) => o.status === 'open' && o.assetId === selectedAssetId),
    [ops, selectedAssetId],
  );

  const handleRegister = (direction: 'up' | 'down') => {
    if (!selectedAsset || latestPrice === undefined) return;
    const now = Math.floor(Date.now() / 1000);
    const safeAmount = Math.max(1, Number.isFinite(amount) ? amount : 1);
    const entry: RegisteredOperation = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      assetId: selectedAsset.id,
      assetSymbol: selectedAsset.symbol,
      direction,
      amount: safeAmount,
      currency,
      durationMinutes: expirationMinutes,
      entryPrice: latestPrice,
      openedAt: now,
      closesAt: now + expirationMinutes * 60,
      status: 'open',
    };
    setOps((prev) => [entry, ...prev].slice(0, 100));
    setFeedTab('ops');
  };

  const todayStats = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const cutoffSec = Math.floor(todayStart.getTime() / 1000);
    let total = 0;
    let won = 0;
    let lost = 0;
    for (const o of ops) {
      if (o.openedAt >= cutoffSec) total++;
      if (o.status === 'won') won++;
      else if (o.status === 'lost') lost++;
    }
    const decided = won + lost;
    const hitRate = decided > 0 ? Math.round((won / decided) * 100) : null;
    return { total, won, lost, decided, hitRate };
  }, [ops]);

  return (
    <div className="max-w-xl mx-auto space-y-3.5">
      {/* Compact Account Balance Card */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5 text-emerald-500" />
          </div>
          <div className="min-w-0">
            <div className="font-mono tabular-nums text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100 leading-tight truncate">
              {isConnected && connection.activeBalance
                ? formatCurrency(connection.activeBalance.amount, connection.activeBalance.currency)
                : 'Não conectado'}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {isConnected && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0" />
              )}
              <span>
                {isConnected
                  ? connection.mode === 'PRACTICE'
                    ? 'Conta PRACTICE / DEMO'
                    : 'Conta REAL (leitura)'
                  : 'Conecte sua conta IQ Option'}
              </span>
            </div>
          </div>
        </div>

        {isConnected ? (
          <div className="inline-flex items-center p-0.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F17] shrink-0">
            {(['PRACTICE', 'REAL'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => void onSetBalanceMode(m)}
                className={`px-2 py-1 text-[10px] font-medium rounded cursor-pointer transition-colors ${
                  connection.mode === m
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {m === 'PRACTICE' ? 'DEMO' : 'REAL'}
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={onNavigateConnection}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shrink-0 cursor-pointer"
          >
            Conectar
          </button>
        )}
      </div>

      {/* Asset Selector + Timeframe Controls */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] px-3.5 py-3 flex items-center justify-between gap-2.5">
        <div className="flex-1 min-w-0">
          {selectableAssets.length > 0 && selectedAssetId !== null ? (
            <DropdownSelect
              value={selectedAssetId}
              options={assetOptions}
              onChange={(id) => setSelectedAssetId(id)}
              minWidthClass="w-full"
            />
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 px-1">
              Nenhum ativo disponível ainda
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {TIMEFRAME_OPTIONS.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframeMinutes(tf)}
              className={`px-2.5 py-2 text-[11px] font-mono font-medium rounded-md border transition-colors cursor-pointer ${
                timeframeMinutes === tf
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-100'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              {tf}m
            </button>
          ))}
          <button
            type="button"
            disabled={selectedAssetId === null || chartLoading}
            onClick={() => selectedAssetId !== null && void loadCandles(selectedAssetId)}
            aria-label="Atualizar gráfico"
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${chartLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Real M1 Candlestick Chart Card */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <OperationCandleChart
          candles={displayedCandles}
          timezone={overview.timezone}
          timeframeMinutes={timeframeMinutes}
          activeEntryPrice={activeOpForAsset?.entryPrice}
          activeEntryDirection={activeOpForAsset?.direction}
          loading={chartLoading}
        />

        {/* Real Bullish / Bearish Balance Bar */}
        <div className="px-3.5 pb-3 pt-1 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums font-medium">
            <span className="text-rose-500">↓ {sentiment.hasData ? `${sentiment.downPct}%` : '—'}</span>
            <span className="text-[10px] font-sans text-slate-400 dark:text-slate-500">
              Proporção dos últimos candles reais
            </span>
            <span className="text-emerald-500">{sentiment.hasData ? `${sentiment.upPct}%` : '—'} ↑</span>
          </div>
          <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
            {sentiment.hasData && (
              <>
                <div
                  className="bg-rose-500 h-full transition-all duration-300"
                  style={{ width: `${sentiment.downPct}%` }}
                />
                <div
                  className="bg-emerald-500 h-full transition-all duration-300"
                  style={{ width: `${sentiment.upPct}%` }}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile One-Handed Entry Controls */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] p-3.5 space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          {/* Expiration Stepper */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between px-1.5 py-1.5">
            <button
              type="button"
              disabled={expirationIdx <= 0}
              onClick={() => setExpirationIdx((i) => Math.max(0, i - 1))}
              className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
              aria-label="Diminuir tempo"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-center leading-tight">
              <span className="block text-[10px] text-slate-500 dark:text-slate-400">Tempo</span>
              <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                {expirationMinutes} min
              </span>
            </div>
            <button
              type="button"
              disabled={expirationIdx >= EXPIRATION_OPTIONS.length - 1}
              onClick={() => setExpirationIdx((i) => Math.min(EXPIRATION_OPTIONS.length - 1, i + 1))}
              className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
              aria-label="Aumentar tempo"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Amount Stepper */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between px-1.5 py-1.5">
            <button
              type="button"
              onClick={() => setAmount((v) => Math.max(1, v - (v >= 50 ? 10 : 1)))}
              className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Diminuir valor"
            >
              <Minus className="w-4 h-4" />
            </button>
            <div className="text-center leading-tight min-w-0">
              <label htmlFor="op-amount" className="block text-[10px] text-slate-500 dark:text-slate-400">
                Valor ({currency})
              </label>
              <input
                id="op-amount"
                type="number"
                min={1}
                step={1}
                value={amount}
                onChange={(e) => setAmount(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 text-center bg-transparent font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setAmount((v) => v + (v >= 50 ? 10 : 1))}
              className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Aumentar valor"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Big Mobile-Friendly PUT / CALL Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={!selectedAsset || latestPrice === undefined}
            onClick={() => handleRegister('down')}
            className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-md bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-display text-sm font-semibold transition-all disabled:opacity-40 cursor-pointer"
          >
            <ArrowDown className="w-4 h-4 shrink-0" />
            Abaixo
          </button>
          <button
            type="button"
            disabled={!selectedAsset || latestPrice === undefined}
            onClick={() => handleRegister('up')}
            className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-display text-sm font-semibold transition-all disabled:opacity-40 cursor-pointer"
          >
            <ArrowUp className="w-4 h-4 shrink-0" />
            Acima
          </button>
        </div>

        <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-snug">
          {latestPrice !== undefined
            ? `Registro local no preço real (${formatPrice(latestPrice)}) · sem envio automático de ordem.`
            : 'Colete candles M1 de um ativo para liberar o registro pelo preço real.'}
        </p>
      </div>

      {/* 4-Metric Summary Strip */}
      <div className="grid grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#111827] divide-x divide-slate-200 dark:divide-slate-800 text-center">
        <div className="py-3 px-1">
          <span className="block font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
            {todayStats.total}
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Hoje</span>
        </div>
        <div className="py-3 px-1">
          <span className="block font-mono tabular-nums text-base font-semibold text-emerald-600 dark:text-emerald-400">
            {todayStats.won}
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Bateram</span>
        </div>
        <div className="py-3 px-1">
          <span className="block font-mono tabular-nums text-base font-semibold text-rose-600 dark:text-rose-400">
            {todayStats.lost}
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Não bateram</span>
        </div>
        <div className="py-3 px-1">
          <span className="block font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
            {todayStats.hitRate !== null ? `${todayStats.hitRate}%` : '—'}
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Taxa real</span>
        </div>
      </div>

      {/* Compact Tabbed Feed: Registered Operations / Live M1 Ticks */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFeedTab('ops')}
              className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                feedTab === 'ops'
                  ? 'border-sky-500 text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 dark:text-slate-400'
              }`}
            >
              Operações ({ops.length})
            </button>
            <button
              type="button"
              onClick={() => setFeedTab('ticks')}
              className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                feedTab === 'ticks'
                  ? 'border-sky-500 text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 dark:text-slate-400'
              }`}
            >
              Recebidos ({liveTicks.length})
            </button>
          </div>
          {feedTab === 'ops' && ops.length > 0 && (
            <button
              type="button"
              onClick={() => setOps([])}
              className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
              aria-label="Limpar registros"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          {feedTab === 'ops' ? (
            ops.length === 0 ? (
              <div className="p-5 text-xs text-center text-slate-500 dark:text-slate-400">
                Toque em <strong>Abaixo</strong> ou <strong>Acima</strong> para registrar e acompanhar entradas pelo preço real.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-3 text-left font-medium">Ativo</th>
                    <th className="py-2 px-2 text-left font-medium">Entrada</th>
                    <th className="py-2 px-2 text-right font-medium">Preço</th>
                    <th className="py-2 px-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {ops.slice(0, 20).map((o) => {
                    const remaining = o.closesAt - nowSeconds;
                    return (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {o.assetSymbol}
                          <span className="block text-[10px] font-mono text-slate-400">
                            {o.durationMinutes}m · {formatCurrency(o.amount, o.currency)}
                          </span>
                        </td>
                        <td className={`py-2.5 px-2 font-medium whitespace-nowrap ${directionTextClass(o.direction)}`}>
                          {directionSymbol(o.direction)} {o.direction === 'up' ? 'Acima' : 'Abaixo'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatPrice(o.entryPrice)}
                          {o.closePrice !== undefined && (
                            <span className="block text-[10px] text-slate-400">
                              → {formatPrice(o.closePrice)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap font-medium">
                          {o.status === 'open' && (
                            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
                              {formatCountdown(remaining)}
                            </span>
                          )}
                          {o.status === 'won' && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Bateu</span>
                          )}
                          {o.status === 'lost' && (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">Não bateu</span>
                          )}
                          {o.status === 'tie' && (
                            <span className="text-amber-600 dark:text-amber-400">Empate</span>
                          )}
                          {o.status === 'no_data' && (
                            <span className="text-slate-400">Sem preço</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : liveTicks.length === 0 ? (
            <div className="p-5 text-xs text-center text-slate-500 dark:text-slate-400">
              Aguardando candles M1 em tempo real da IQ Option.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3 text-left font-medium">Recebido</th>
                  <th className="py-2 px-2 text-left font-medium">Ativo</th>
                  <th className="py-2 px-2 text-left font-medium">Status M1</th>
                  <th className="py-2 px-3 text-right font-medium">Atual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {liveTicks.slice(0, 15).map((t) => {
                  const isClosed = nowSeconds >= t.candle.to;
                  return (
                    <tr
                      key={`${t.assetId}-${t.candle.from}`}
                      onClick={() => setSelectedAssetId(t.assetId)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <td className="py-2 px-3 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatTimestampBR(t.receivedAt, overview.timezone)}
                      </td>
                      <td className="py-2 px-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {t.assetSymbol}
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        {isClosed ? (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Fechado</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
                            Aberto ({formatCountdown(t.candle.to - nowSeconds)})
                          </span>
                        )}
                      </td>
                      <td className={`py-2 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap ${directionTextClass(t.candle.direction)}`}>
                        {formatPrice(t.candle.close)}
                        <span className="ml-1 text-[10px] opacity-75">
                          {directionLabel(t.candle.direction).slice(0, 1)}
                        </span>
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
