import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AssetAnalysisSummary,
  BalanceMode,
  CandleM1,
  CompatibilityReport,
  ConnectionStatus,
  IqOptionAsset,
  MonitorOverview,
  OperationalSignal,
  PatternFilters,
  PatternRecord,
  SignalAlertEvent,
  SignalPerformanceSummary,
} from '../types.ts';
import {
  getNotificationPermission,
  playSignalSound,
  requestBrowserNotificationPermission,
  showBrowserSignalNotification,
} from '../utils/alerts.ts';

interface LiveTickEntry {
  assetId: number;
  assetSymbol: string;
  candle: CandleM1;
  receivedAt: number;
}

const DEFAULT_CONNECTION: ConnectionStatus = {
  state: 'disconnected',
  mode: 'PRACTICE',
  balances: [],
  reconnectAttempts: 0,
};

const EMPTY_PERFORMANCE: SignalPerformanceSummary = {
  totalSignals: 0,
  callCount: 0,
  putCount: 0,
  activeCount: 0,
  closedCount: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  noData: 0,
  winRatePercent: null,
  byAsset: [],
  byWeekday: [],
  byHour: [],
};

export function useMonitorApi() {
  const tokenRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [connection, setConnection] = useState<ConnectionStatus>(DEFAULT_CONNECTION);
  const [overview, setOverview] = useState<MonitorOverview | null>(null);
  const [assets, setAssets] = useState<IqOptionAsset[]>([]);
  const [liveWatchlist, setLiveWatchlist] = useState<PatternRecord[]>([]);
  const [liveTicks, setLiveTicks] = useState<LiveTickEntry[]>([]);
  const [signals, setSignals] = useState<OperationalSignal[]>([]);
  const [signalPerformance, setSignalPerformance] = useState<SignalPerformanceSummary>(EMPTY_PERFORMANCE);
  const [activeAlert, setActiveAlert] = useState<SignalAlertEvent | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );
  const [compatibility, setCompatibility] = useState<CompatibilityReport | null>(null);

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const notificationsEnabledRef = useRef(notificationsEnabled);
  notificationsEnabledRef.current = notificationsEnabled;

  const assetsRef = useRef<IqOptionAsset[]>([]);
  assetsRef.current = assets;

  const authFetch = useCallback(async <T,>(url: string, options: RequestInit = {}): Promise<T> => {
    const token = tokenRef.current;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) ?? {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, { ...options, headers });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const errMsg =
        json && typeof json === 'object' && 'error' in json && typeof (json as { error: unknown }).error === 'string'
          ? (json as { error: string }).error
          : `Erro HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    return json as T;
  }, []);

  const connectSocket = useCallback((token: string, attempt = 0) => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      // Authenticate via first frame — never expose session token in URL query string
      ws.send(JSON.stringify({ type: 'auth', token }));
      setWsConnected(true);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as { type: string; data: unknown };
        switch (msg.type) {
          case 'sync:initial': {
            const payload = msg.data as {
              connection: ConnectionStatus;
              overview: MonitorOverview;
              assets: IqOptionAsset[];
              liveWatchlist: PatternRecord[];
              signals: OperationalSignal[];
              signalPerformance: SignalPerformanceSummary;
            };
            setConnection(payload.connection);
            setOverview(payload.overview);
            setAssets(payload.assets);
            setLiveWatchlist(payload.liveWatchlist);
            setSignals(payload.signals ?? []);
            setSignalPerformance(payload.signalPerformance ?? EMPTY_PERFORMANCE);
            break;
          }
          case 'signals:updated': {
            const payload = msg.data as {
              signals: OperationalSignal[];
              performance: SignalPerformanceSummary;
            };
            setSignals(payload.signals);
            setSignalPerformance(payload.performance);
            break;
          }
          case 'signal:alert': {
            const alert = msg.data as SignalAlertEvent;
            if (alert.kind === 'opportunity' || alert.kind === 'entry' || alert.kind === 'exit') {
              setActiveAlert(alert);
              if (soundEnabledRef.current) {
                const soundKind =
                  alert.kind === 'entry'
                    ? alert.signal.direction === 'CALL'
                      ? 'entry_call'
                      : 'entry_put'
                    : alert.kind;
                playSignalSound(soundKind);
              }
              if (notificationsEnabledRef.current) {
                showBrowserSignalNotification(alert);
              }
            }
            break;
          }
          case 'connection:status':
            setConnection(msg.data as ConnectionStatus);
            break;
          case 'assets:updated':
            setAssets(msg.data as IqOptionAsset[]);
            break;
          case 'overview:updated':
            setOverview(msg.data as MonitorOverview);
            break;
          case 'analysis:progress': {
            const summary = msg.data as AssetAnalysisSummary;
            setOverview((prev) => {
              if (!prev) return prev;
              const idx = prev.assets.findIndex((a) => a.assetId === summary.assetId);
              const nextAssets =
                idx >= 0
                  ? prev.assets.map((a) => (a.assetId === summary.assetId ? summary : a))
                  : [...prev.assets, summary];
              return { ...prev, assets: nextAssets };
            });
            break;
          }
          case 'candle:live': {
            const payload = msg.data as {
              assetId: number;
              candle: CandleM1;
              updatedPatterns: PatternRecord[];
            };
            const matchedAsset = assetsRef.current.find((a) => a.id === payload.assetId);
            const symbol = matchedAsset?.symbol ?? `ID ${payload.assetId}`;

            setLiveTicks((prev) => [
              { assetId: payload.assetId, assetSymbol: symbol, candle: payload.candle, receivedAt: Date.now() },
              ...prev.filter((t) => !(t.assetId === payload.assetId && t.candle.from === payload.candle.from)),
            ].slice(0, 40));

            if (payload.updatedPatterns.length > 0) {
              setLiveWatchlist((prev) => {
                const byId = new Map(prev.map((item) => [item.id, item]));
                for (const p of payload.updatedPatterns) {
                  if (p.status === 'confirmed') {
                    byId.set(p.id, p);
                  }
                }
                return Array.from(byId.values()).sort((a, b) => a.nextTimestamp - b.nextTimestamp);
              });
            }
            break;
          }
          default:
            break;
        }
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      if (tokenRef.current && attempt < 8) {
        const delay = Math.min(15000, 1000 * Math.pow(1.6, attempt));
        reconnectTimerRef.current = setTimeout(() => {
          if (tokenRef.current) {
            connectSocket(tokenRef.current, attempt + 1);
          }
        }, delay);
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function boot() {
      try {
        const res = await fetch('/api/session', { method: 'POST' });
        if (!res.ok) throw new Error('Falha ao inicializar sessão do servidor.');
        const data = (await res.json()) as {
          token: string;
          connection: ConnectionStatus;
          overview: MonitorOverview;
          assets: IqOptionAsset[];
          liveWatchlist: PatternRecord[];
          signals?: OperationalSignal[];
          signalPerformance?: SignalPerformanceSummary;
          compatibility: CompatibilityReport | null;
        };
        if (!active) return;
        tokenRef.current = data.token;
        setConnection(data.connection);
        setOverview(data.overview);
        setAssets(data.assets);
        setLiveWatchlist(data.liveWatchlist);
        setSignals(data.signals ?? []);
        setSignalPerformance(data.signalPerformance ?? EMPTY_PERFORMANCE);
        setCompatibility(data.compatibility);
        setBootLoading(false);
        connectSocket(data.token);
      } catch (err) {
        if (!active) return;
        setBootError(err instanceof Error ? err.message : 'Erro ao conectar ao servidor.');
        setBootLoading(false);
      }
    }
    void boot();

    return () => {
      active = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connectSocket]);

  const checkCompatibility = useCallback(async () => {
    const report = await authFetch<CompatibilityReport>('/api/iqoption/compatibility');
    setCompatibility(report);
    return report;
  }, [authFetch]);

  const connectCredentials = useCallback(
    async (email: string, password: string, mode: BalanceMode) => {
      const status = await authFetch<ConnectionStatus>('/api/iqoption/connect', {
        method: 'POST',
        body: JSON.stringify({ email, password, mode }),
      });
      setConnection(status);
      return status;
    },
    [authFetch],
  );

  const verifyTwoFactor = useCallback(
    async (code: string, mode: BalanceMode) => {
      const status = await authFetch<ConnectionStatus>('/api/iqoption/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ code, mode }),
      });
      setConnection(status);
      return status;
    },
    [authFetch],
  );

  const connectSsid = useCallback(
    async (ssid: string, mode: BalanceMode) => {
      const status = await authFetch<ConnectionStatus>('/api/iqoption/connect-ssid', {
        method: 'POST',
        body: JSON.stringify({ ssid, mode }),
      });
      setConnection(status);
      return status;
    },
    [authFetch],
  );

  const disconnect = useCallback(async () => {
    const status = await authFetch<ConnectionStatus>('/api/iqoption/disconnect', { method: 'POST' });
    setConnection(status);
    return status;
  }, [authFetch]);

  const setBalanceMode = useCallback(
    async (mode: BalanceMode) => {
      const status = await authFetch<ConnectionStatus>('/api/iqoption/mode', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      setConnection(status);
      return status;
    },
    [authFetch],
  );

  const refreshAssets = useCallback(async () => {
    const data = await authFetch<{ assets: IqOptionAsset[] }>('/api/assets/refresh', { method: 'POST' });
    setAssets(data.assets);
    return data.assets;
  }, [authFetch]);

  const setAssetMonitored = useCallback(
    async (assetId: number, monitored: boolean) => {
      const data = await authFetch<{ assets: IqOptionAsset[]; overview: MonitorOverview }>(
        `/api/assets/${assetId}/monitor`,
        {
          method: 'POST',
          body: JSON.stringify({ monitored }),
        },
      );
      setAssets(data.assets);
      setOverview(data.overview);
      return data;
    },
    [authFetch],
  );

  const syncAssetHistory = useCallback(
    async (assetId: number, daysBack = 28) => {
      const data = await authFetch<{ summary: AssetAnalysisSummary; overview: MonitorOverview }>(
        `/api/assets/${assetId}/sync`,
        {
          method: 'POST',
          body: JSON.stringify({ daysBack }),
        },
      );
      setOverview(data.overview);
      return data.summary;
    },
    [authFetch],
  );

  const removeAssetData = useCallback(
    async (assetId: number) => {
      const data = await authFetch<{ overview: MonitorOverview; assets: IqOptionAsset[] }>(
        `/api/assets/${assetId}/data`,
        { method: 'DELETE' },
      );
      setOverview(data.overview);
      setAssets(data.assets);
      return data;
    },
    [authFetch],
  );

  const fetchAssetDetail = useCallback(
    async (assetId: number, dayOfWeek?: number) => {
      const qs = dayOfWeek !== undefined ? `?dayOfWeek=${dayOfWeek}` : '';
      return authFetch<{ summary: AssetAnalysisSummary | null; patterns: PatternRecord[] }>(
        `/api/assets/${assetId}/detail${qs}`,
      );
    },
    [authFetch],
  );

  const fetchPatterns = useCallback(
    async (filters: PatternFilters) => {
      const params = new URLSearchParams();
      if (filters.assetId !== undefined) params.set('assetId', String(filters.assetId));
      if (filters.dayOfWeek !== undefined) params.set('dayOfWeek', String(filters.dayOfWeek));
      if (filters.hour !== undefined) params.set('hour', String(filters.hour));
      if (filters.timeQuery) params.set('timeQuery', filters.timeQuery);
      if (filters.date) params.set('date', filters.date);
      if (filters.status && filters.status !== 'all') params.set('status', filters.status);
      if (filters.direction && filters.direction !== 'all') params.set('direction', filters.direction);
      if (filters.search) params.set('search', filters.search);
      if (filters.limit !== undefined) params.set('limit', String(filters.limit));
      if (filters.offset !== undefined) params.set('offset', String(filters.offset));
      return authFetch<{ items: PatternRecord[]; total: number }>(`/api/patterns?${params.toString()}`);
    },
    [authFetch],
  );

  const toggleMonitoring = useCallback(
    async (active: boolean) => {
      const next = await authFetch<MonitorOverview>('/api/monitor/toggle', {
        method: 'POST',
        body: JSON.stringify({ active }),
      });
      setOverview(next);
      return next;
    },
    [authFetch],
  );

  const updateTimezone = useCallback(
    async (timezone: string) => {
      const next = await authFetch<MonitorOverview>('/api/settings/timezone', {
        method: 'POST',
        body: JSON.stringify({ timezone }),
      });
      setOverview(next);
      return next;
    },
    [authFetch],
  );

  const updateAnalysisConfig = useCallback(
    async (patch: { weeksCount?: number; selectedWeekdays?: number[]; topHoursLimit?: number }) => {
      const next = await authFetch<MonitorOverview>('/api/settings/analysis', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      setOverview(next);
      return next;
    },
    [authFetch],
  );

  const refreshLiveWatchlist = useCallback(async () => {
    const data = await authFetch<{ items: PatternRecord[] }>('/api/live');
    setLiveWatchlist(data.items);
  }, [authFetch]);

  const resyncSignals = useCallback(async () => {
    const data = await authFetch<{ signals: OperationalSignal[]; performance: SignalPerformanceSummary }>(
      '/api/signals/sync',
      { method: 'POST' },
    );
    setSignals(data.signals);
    setSignalPerformance(data.performance);
    return data;
  }, [authFetch]);

  const toggleNotifications = useCallback(async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      setNotificationsEnabled(true);
    }
  }, [notificationsEnabled]);

  const dismissAlert = useCallback(() => {
    setActiveAlert(null);
  }, []);

  return {
    bootLoading,
    bootError,
    wsConnected,
    connection,
    overview,
    assets,
    liveWatchlist,
    liveTicks,
    signals,
    signalPerformance,
    activeAlert,
    soundEnabled,
    setSoundEnabled,
    notificationsEnabled,
    notificationPermission,
    toggleNotifications,
    dismissAlert,
    compatibility,
    checkCompatibility,
    connectCredentials,
    verifyTwoFactor,
    connectSsid,
    disconnect,
    setBalanceMode,
    refreshAssets,
    setAssetMonitored,
    syncAssetHistory,
    removeAssetData,
    fetchAssetDetail,
    fetchPatterns,
    toggleMonitoring,
    updateTimezone,
    updateAnalysisConfig,
    refreshLiveWatchlist,
    resyncSignals,
  };
}
