import crypto from 'node:crypto';
import WebSocket from 'ws';
import type {
  BalanceInfo,
  BalanceMode,
  CandleM1,
  CompatibilityReport,
  ConnectionStatus,
  IqOptionAsset,
} from '../src/types.ts';

const AUTH_LOGIN_URL = 'https://auth.iqoption.com/api/v2/login';
const AUTH_VERIFY_2FA_URL = 'https://auth.iqoption.com/api/v2/verify/2fa';
const WS_ENDPOINTS = [
  'wss://iqoption.com/echo/websocket',
  'wss://ws.iqoption.com/echo/websocket',
];

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface IqOptionClientEvents {
  onStatusChange: (status: ConnectionStatus) => void;
  onAssetsDiscovered: (assets: IqOptionAsset[], replaceCatalog?: boolean) => void;
  onLiveCandle: (assetId: number, candle: CandleM1) => void;
}

function maskEmail(email?: string): string | undefined {
  if (!email) return undefined;
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}${'*'.repeat(Math.max(2, user.length - visible.length))}@${domain}`;
}

function normalizeSymbol(raw: string): { symbol: string; isOtc: boolean } {
  const upper = raw.trim().toUpperCase();
  const isOtc = upper.includes('OTC') || upper.endsWith('-OTC') || upper.endsWith('_OTC');
  const cleaned = upper
    .replace(/^(FRONT\.|BIN\.|DIG\.|CFD\.|FX\.|CRYPTO\.)/, '')
    .replace(/[-_]?OP$/i, '')
    .replace(/[-_]?OTC$/i, '')
    .replace(/^#/, '');
  if (/^[A-Z]{6}$/.test(cleaned)) {
    const base = cleaned.slice(0, 3);
    const quote = cleaned.slice(3, 6);
    return {
      symbol: isOtc ? `${base}/${quote} OTC` : `${base}/${quote}`,
      isOtc,
    };
  }
  return {
    symbol: isOtc ? `${cleaned} OTC` : cleaned,
    isOtc,
  };
}

function normalizeMarketType(rawMarket: string): string {
  const m = rawMarket.trim().toLowerCase();
  if (m === 'binary-option' || m === 'binary') return 'binary';
  if (m === 'digital-option' || m === 'digital') return 'digital';
  return m;
}

const ALLOWED_MARKETS = new Set<string>(['binary', 'digital']);

function categorizeAllowedAsset(
  isOtc: boolean,
  marketType: string,
): 'otc' | 'binary' | 'digital' {
  if (isOtc) return 'otc';
  if (marketType === 'digital') return 'digital';
  return 'binary';
}

function toUnixSeconds(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num > 1_000_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
}

/**
 * Evaluates IQ Option schedule windows to determine if an instrument is actively trading right now.
 * Returns null if no schedule array is provided.
 */
function isScheduleOpenNow(schedule: unknown, nowSeconds: number): boolean | null {
  if (!Array.isArray(schedule) || schedule.length === 0) return null;
  let sawValidWindow = false;
  for (const entry of schedule) {
    let start: number | null = null;
    let end: number | null = null;
    if (Array.isArray(entry) && entry.length >= 2) {
      start = toUnixSeconds(entry[0]);
      end = toUnixSeconds(entry[1]);
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      start = toUnixSeconds(obj.open ?? obj.from ?? obj.start);
      end = toUnixSeconds(obj.close ?? obj.to ?? obj.end);
    }
    if (start !== null && end !== null) {
      sawValidWindow = true;
      if (nowSeconds >= start && nowSeconds <= end) {
        return true;
      }
    }
  }
  return sawValidWindow ? false : null;
}

function isInstrumentOpenNow(item: Record<string, unknown>, nowSeconds: number): boolean {
  if (item.is_suspended === true) return false;
  if (item.enabled === false) return false;
  if (item.is_open === false) return false;
  if (item.is_active === false) return false;

  const scheduleOpen = isScheduleOpenNow(item.schedule, nowSeconds);
  if (scheduleOpen !== null) return scheduleOpen;

  if (item.is_open === true) return true;
  return true;
}

function extractNumericActiveId(item: Record<string, unknown>, fallbackKey?: string): number {
  const candidates = [item.active_id, item.underlying_id, item.id, fallbackKey];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return 0;
}

function parseSsidFromSetCookie(headers: Headers): string | null {
  const anyHeaders = headers as unknown as { getSetCookie?: () => string[] };
  const cookies = typeof anyHeaders.getSetCookie === 'function'
    ? anyHeaders.getSetCookie()
    : [headers.get('set-cookie') ?? ''];

  for (const line of cookies) {
    const match = /(?:^|[;,]\s*)ssid=([^;\s]+)/i.exec(line);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export async function runCompatibilityCheck(storageAccessible: boolean, serverTimezone: string): Promise<CompatibilityReport> {
  const checkedAt = Date.now();
  const notes: string[] = [];

  let authEndpointReachable = false;
  let authStatusCode: number | undefined;
  let authLatencyMs: number | undefined;
  let authError: string | undefined;

  const authStart = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(AUTH_LOGIN_URL, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://iqoption.com',
        'User-Agent': USER_AGENT,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    authLatencyMs = Date.now() - authStart;
    authStatusCode = res.status;
    authEndpointReachable = res.status > 0;
  } catch (err) {
    authLatencyMs = Date.now() - authStart;
    authError = err instanceof Error ? err.message : 'Falha de rede ao contatar auth.iqoption.com';
  }

  let websocketEndpointReachable = false;
  let websocketLatencyMs: number | undefined;
  let websocketError: string | undefined;

  const wsStart = Date.now();
  try {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(WS_ENDPOINTS[0], {
        handshakeTimeout: 7000,
        headers: {
          Origin: 'https://iqoption.com',
          'User-Agent': USER_AGENT,
        },
      });
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Tempo limite excedido no handshake WebSocket.'));
      }, 7500);

      ws.once('open', () => {
        clearTimeout(timer);
        ws.close();
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    websocketLatencyMs = Date.now() - wsStart;
    websocketEndpointReachable = true;
  } catch (err) {
    websocketLatencyMs = Date.now() - wsStart;
    websocketError = err instanceof Error ? err.message : 'Falha ao abrir WebSocket com IQ Option';
  }

  notes.push('A IQ Option não oferece API pública oficial; a conexão utiliza os endpoints HTTP v2 e WebSocket de sessão.');
  notes.push('Se a conta possuir 2FA ativado, utilize a etapa de verificação ou informe o token de sessão (SSID) obtido no navegador.');
  notes.push('Credenciais e tokens nunca são expostos ao frontend nem gravados em texto claro no servidor.');
  notes.push('O ambiente PRACTICE/DEMO é selecionado por padrão. Nenhuma operação financeira é executada automaticamente.');

  if (!authEndpointReachable || !websocketEndpointReachable) {
    notes.push('Se o servidor de hospedagem bloquear saída para domínios externos da corretora, a conexão real exigirá ambiente com saída liberada.');
  }

  return {
    checkedAt,
    authEndpointReachable,
    authStatusCode,
    authLatencyMs,
    authError,
    websocketModuleReady: typeof WebSocket === 'function',
    websocketEndpointReachable,
    websocketLatencyMs,
    websocketError,
    storageReady: storageAccessible,
    storagePathAccessible: storageAccessible,
    serverTimezone,
    notes,
  };
}

export class IqOptionClient {
  private events: IqOptionClientEvents;
  private ws: WebSocket | null = null;
  private ssid: string | null = null;
  private twoFactorToken: string | null = null;
  private lastEmail: string | undefined;
  private manualDisconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private subscribedAssets = new Set<number>();
  private pending = new Map<string, PendingRequest>();
  private status: ConnectionStatus = {
    state: 'disconnected',
    mode: 'PRACTICE',
    balances: [],
    reconnectAttempts: 0,
  };

  constructor(events: IqOptionClientEvents) {
    this.events = events;
  }

  public getStatus(): ConnectionStatus {
    return { ...this.status, balances: [...this.status.balances] };
  }

  public isConnected(): boolean {
    return this.status.state === 'connected' && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private updateStatus(patch: Partial<ConnectionStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      twoFactorTokenPresent: Boolean(this.twoFactorToken),
    };
    this.events.onStatusChange(this.getStatus());
  }

  public setMode(mode: BalanceMode): void {
    const targetType = mode === 'PRACTICE' ? 4 : 1;
    const match = this.status.balances.find((b) => b.type === targetType);
    this.updateStatus({
      mode,
      activeBalance: match ?? this.status.activeBalance,
    });
  }

  public async connectWithCredentials(email: string, password: string, mode: BalanceMode = 'PRACTICE'): Promise<ConnectionStatus> {
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.lastEmail = email.trim();
    this.twoFactorToken = null;

    this.updateStatus({
      state: 'connecting',
      mode,
      accountEmailMasked: maskEmail(this.lastEmail),
      message: 'Autenticando na IQ Option...',
      reconnectAttempts: 0,
    });

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(AUTH_LOGIN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Origin: 'https://iqoption.com',
          Referer: 'https://iqoption.com/',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          identifier: email.trim(),
          password,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      let payload: Record<string, unknown> = {};
      try {
        payload = (await res.json()) as Record<string, unknown>;
      } catch {
        // Non-JSON response (e.g. challenge/WAF)
      }

      if (payload.code === 'verify' && typeof payload.token === 'string') {
        this.twoFactorToken = payload.token;
        this.updateStatus({
          state: '2fa_required',
          message: 'Verificação em duas etapas (2FA) exigida pela IQ Option. Informe o código enviado.',
        });
        return this.getStatus();
      }

      const ssidFromHeader = parseSsidFromSetCookie(res.headers);
      const ssidFromBody = typeof payload.ssid === 'string' ? payload.ssid : null;
      const ssid = ssidFromBody ?? ssidFromHeader;

      if (!res.ok || !ssid) {
        const errMsg =
          typeof payload.message === 'string'
            ? payload.message
            : typeof payload.code === 'string'
              ? `Código retornado: ${payload.code}`
              : res.status === 403
                ? 'Acesso recusado (verifique credenciais ou desafio anti-bot da IQ Option; você também pode conectar via SSID).'
                : `Falha na autenticação (HTTP ${res.status}).`;
        this.updateStatus({
          state: 'error',
          message: errMsg,
        });
        return this.getStatus();
      }

      this.ssid = ssid;
      await this.openWebSocketAndAuthorize(mode);
      return this.getStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro de rede ao autenticar na IQ Option.';
      this.updateStatus({
        state: 'error',
        message: msg,
      });
      return this.getStatus();
    }
  }

  public async verifyTwoFactor(code: string, mode: BalanceMode = 'PRACTICE'): Promise<ConnectionStatus> {
    if (!this.twoFactorToken) {
      this.updateStatus({
        state: 'error',
        message: 'Nenhum desafio 2FA ativo. Inicie o login novamente.',
      });
      return this.getStatus();
    }

    this.updateStatus({
      state: 'connecting',
      mode,
      message: 'Validando código 2FA...',
    });

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(AUTH_VERIFY_2FA_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Origin: 'https://iqoption.com',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          code: code.trim(),
          token: this.twoFactorToken,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      let payload: Record<string, unknown> = {};
      try {
        payload = (await res.json()) as Record<string, unknown>;
      } catch {
        // Non-JSON response
      }

      const ssid = (typeof payload.ssid === 'string' ? payload.ssid : null) ?? parseSsidFromSetCookie(res.headers);

      if (!res.ok || !ssid) {
        this.updateStatus({
          state: '2fa_required',
          message: typeof payload.message === 'string' ? payload.message : 'Código 2FA inválido ou expirado.',
        });
        return this.getStatus();
      }

      this.twoFactorToken = null;
      this.ssid = ssid;
      await this.openWebSocketAndAuthorize(mode);
      return this.getStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro de rede ao validar 2FA.';
      this.updateStatus({
        state: 'error',
        message: msg,
      });
      return this.getStatus();
    }
  }

  public async connectWithSsid(ssid: string, mode: BalanceMode = 'PRACTICE'): Promise<ConnectionStatus> {
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.twoFactorToken = null;
    this.ssid = ssid.trim();
    this.updateStatus({
      state: 'connecting',
      mode,
      accountEmailMasked: undefined,
      message: 'Conectando via token de sessão (SSID)...',
      reconnectAttempts: 0,
    });
    await this.openWebSocketAndAuthorize(mode);
    return this.getStatus();
  }

  private async openWebSocketAndAuthorize(mode: BalanceMode): Promise<void> {
    this.closeSocketOnly();
    let lastError: Error | null = null;

    for (const endpoint of WS_ENDPOINTS) {
      try {
        await this.connectSocketEndpoint(endpoint, mode);
        return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    this.updateStatus({
      state: 'error',
      message: lastError ? `Não foi possível abrir WebSocket IQ Option: ${lastError.message}` : 'Falha ao conectar WebSocket IQ Option.',
    });
  }

  private connectSocketEndpoint(endpoint: string, mode: BalanceMode): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (!this.ssid) {
        reject(new Error('Sessão SSID ausente.'));
        return;
      }

      const ws = new WebSocket(endpoint, {
        handshakeTimeout: 10000,
        headers: {
          Origin: 'https://iqoption.com',
          'User-Agent': USER_AGENT,
        },
      });

      this.ws = ws;
      let settled = false;
      const authTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.terminate();
          reject(new Error('Tempo limite ao validar sessão WebSocket.'));
        }
      }, 12000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ name: 'ssid', msg: this.ssid }));
      });

      ws.on('message', (data) => {
        this.handleRawMessage(data.toString('utf8'), () => {
          if (!settled) {
            settled = true;
            clearTimeout(authTimeout);
            this.updateStatus({
              state: 'connected',
              mode,
              endpointUsed: endpoint,
              lastConnectedAt: Date.now(),
              lastSyncAt: Date.now(),
              reconnectAttempts: 0,
              message: `Conectado ao ambiente ${mode === 'PRACTICE' ? 'PRACTICE/DEMO' : 'REAL'} (somente leitura e análise).`,
            });
            // Re-subscribe live candles if reconnecting
            for (const assetId of this.subscribedAssets) {
              this.sendSubscribeCandle(assetId);
            }
            resolve();
          }
        }, (authErr) => {
          if (!settled) {
            settled = true;
            clearTimeout(authTimeout);
            ws.close();
            reject(authErr);
          }
        });
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(authTimeout);
          reject(err);
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        this.rejectAllPending(new Error('Conexão WebSocket encerrada.'));
        if (!this.manualDisconnect && this.ssid && this.status.state === 'connected') {
          this.scheduleReconnect();
        }
      });
    });
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const nextAttempt = this.status.reconnectAttempts + 1;
    if (nextAttempt > 5) {
      this.updateStatus({
        state: 'error',
        message: 'Conexão perdida após 5 tentativas de reconexão. Reconecte manualmente.',
      });
      return;
    }

    const delayMs = Math.min(30000, 1500 * Math.pow(2, nextAttempt - 1));
    this.updateStatus({
      state: 'reconnecting',
      reconnectAttempts: nextAttempt,
      message: `Reconectando à IQ Option (tentativa ${nextAttempt}/5)...`,
    });

    this.reconnectTimer = setTimeout(() => {
      if (!this.manualDisconnect && this.ssid) {
        void this.openWebSocketAndAuthorize(this.status.mode);
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private handleRawMessage(
    raw: string,
    onAuthSuccess?: () => void,
    onAuthFailure?: (err: Error) => void,
  ): void {
    let msg: { name?: string; request_id?: string; msg?: unknown; status?: number };
    try {
      msg = JSON.parse(raw) as { name?: string; request_id?: string; msg?: unknown; status?: number };
    } catch {
      return;
    }

    if (msg.request_id && this.pending.has(msg.request_id)) {
      const waiter = this.pending.get(msg.request_id)!;
      clearTimeout(waiter.timer);
      this.pending.delete(msg.request_id);
      if (msg.status && msg.status >= 4000) {
        waiter.reject(new Error(`IQ Option retornou erro (status ${msg.status}) para ${msg.name ?? 'requisição'}.`));
      } else {
        waiter.resolve(msg.msg);
      }
      return;
    }

    switch (msg.name) {
      case 'profile': {
        const prof = msg.msg as Record<string, unknown> | boolean | null;
        if (!prof || typeof prof !== 'object') {
          onAuthFailure?.(new Error('Sessão SSID inválida ou expirada.'));
          return;
        }
        const rawBalances = Array.isArray(prof.balances) ? prof.balances : [];
        const balances: BalanceInfo[] = rawBalances
          .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
          .map((b) => ({
            id: Number(b.id),
            type: Number(b.type),
            currency: typeof b.currency === 'string' ? b.currency : 'USD',
            amount: Number(b.amount ?? 0),
            mode: (Number(b.type) === 4 ? 'PRACTICE' : 'REAL') as BalanceMode,
          }))
          .filter((b) => b.type === 4 || b.type === 1);

        const targetType = this.status.mode === 'PRACTICE' ? 4 : 1;
        const activeBalance = balances.find((b) => b.type === targetType) ?? balances[0];
        const profileName = [prof.first_name, prof.last_name].filter((s) => typeof s === 'string' && s).join(' ') || undefined;
        const emailFromProfile = typeof prof.email === 'string' ? maskEmail(prof.email) : this.status.accountEmailMasked;

        this.status = {
          ...this.status,
          balances,
          activeBalance,
          profileName,
          accountEmailMasked: emailFromProfile,
        };
        onAuthSuccess?.();
        this.events.onStatusChange(this.getStatus());
        break;
      }

      case 'timeSync': {
        this.status.lastSyncAt = Date.now();
        break;
      }

      case 'candle-generated': {
        const data = msg.msg as Record<string, unknown> | undefined;
        if (!data || typeof data.active_id !== 'number') return;
        const size = Number(data.size ?? 60);
        if (size !== 60) return;
        const from = Number(data.from);
        const open = Number(data.open);
        const close = Number(data.close);
        const min = Number(data.min);
        const max = Number(data.max);
        const volume = typeof data.volume === 'number' ? data.volume : undefined;
        if (!Number.isFinite(from) || !Number.isFinite(open) || !Number.isFinite(close)) return;

        const flooredFrom = Math.floor(from / 60) * 60;
        const candle: CandleM1 = {
          from: flooredFrom,
          to: flooredFrom + 60,
          open,
          close,
          min: Number.isFinite(min) ? min : Math.min(open, close),
          max: Number.isFinite(max) ? max : Math.max(open, close),
          volume,
          direction: close > open ? 'up' : close < open ? 'down' : 'doji',
        };
        this.status.lastSyncAt = Date.now();
        this.events.onLiveCandle(data.active_id, candle);
        break;
      }

      case 'initialization-data': {
        const assets = this.parseInitializationAssets(msg.msg);
        if (assets.length > 0) {
          this.events.onAssetsDiscovered(assets);
        }
        break;
      }

      default:
        break;
    }
  }

  private upsertDiscoveredAsset(
    byId: Map<number, IqOptionAsset>,
    id: number,
    rawName: string,
    rawMarketType: string,
    openNow: boolean,
  ): void {
    if (!Number.isInteger(id) || id <= 0 || !rawName) return;
    const marketType = normalizeMarketType(rawMarketType);
    if (!ALLOWED_MARKETS.has(marketType) && marketType !== 'otc') return;

    const { symbol, isOtc } = normalizeSymbol(rawName);
    const classified = categorizeAllowedAsset(isOtc, marketType);
    const existing = byId.get(id);

    if (existing) {
      const markets = new Set(existing.marketTypes ?? []);
      if (ALLOWED_MARKETS.has(marketType)) markets.add(marketType);
      if (isOtc) markets.add('otc');
      existing.marketTypes = Array.from(markets);

      const openSet = new Set(existing.openMarkets ?? []);
      if (openNow) {
        if (ALLOWED_MARKETS.has(marketType)) openSet.add(marketType);
        if (isOtc) openSet.add('otc');
      }
      existing.openMarkets = Array.from(openSet);
      existing.enabled = existing.openMarkets.length > 0;

      if (isOtc) {
        existing.isOtc = true;
        existing.category = 'otc';
      }
      return;
    }

    const markets = new Set<string>();
    if (ALLOWED_MARKETS.has(marketType)) markets.add(marketType);
    if (isOtc) markets.add('otc');

    const openMarkets = openNow ? Array.from(markets) : [];

    byId.set(id, {
      id,
      symbol,
      rawName,
      category: classified,
      marketTypes: Array.from(markets),
      openMarkets,
      isOtc,
      enabled: openNow,
      monitored: false,
    });
  }

  private parseInitializationAssets(raw: unknown, nowSeconds = Math.floor(Date.now() / 1000)): IqOptionAsset[] {
    if (!raw || typeof raw !== 'object') return [];
    const data = raw as Record<string, unknown>;
    const byId = new Map<number, IqOptionAsset>();

    // Collect strictly from Binary and Digital sections (OTC assets inside them are automatically tagged)
    const allowedSections = ['binary', 'digital'];

    for (const section of allowedSections) {
      const group = data[section] as Record<string, unknown> | undefined;
      if (!group || typeof group !== 'object') continue;
      const actives = (group.actives ?? group.instruments) as Record<string, unknown> | undefined;
      if (!actives || typeof actives !== 'object') continue;

      for (const [idStr, itemRaw] of Object.entries(actives)) {
        const item = itemRaw as Record<string, unknown> | undefined;
        if (!item) continue;
        const id = extractNumericActiveId(item, idStr);
        if (!id) continue;
        const name =
          typeof item.name === 'string' && item.name
            ? item.name
            : typeof item.ticker === 'string' && item.ticker
              ? item.ticker
              : typeof item.description === 'string' && item.description
                ? item.description
                : '';
        if (!name) continue;
        const openNow = isInstrumentOpenNow(item, nowSeconds);
        this.upsertDiscoveredAsset(byId, id, name, section, openNow);
      }
    }

    return Array.from(byId.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  private sendRequest(name: string, body: Record<string, unknown>, version = '2.0', timeoutMs = 15000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket da IQ Option não está conectado.'));
        return;
      }
      const requestId = `req_${crypto.randomBytes(6).toString('hex')}`;
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Tempo limite excedido para ${name}.`));
      }, timeoutMs);

      this.pending.set(requestId, { resolve, reject, timer });

      this.ws.send(
        JSON.stringify({
          name: 'sendMessage',
          request_id: requestId,
          msg: {
            name,
            version,
            body,
          },
        }),
      );
    });
  }

  private async sendRequestWithFallbackVersions(
    name: string,
    body: Record<string, unknown>,
    versions: string[],
    timeoutMs = 15000,
  ): Promise<unknown | null> {
    for (const version of versions) {
      try {
        const res = await this.sendRequest(name, body, version, timeoutMs);
        if (res && typeof res === 'object') return res;
      } catch {
        // Try next version
      }
    }
    return null;
  }

  public async fetchAvailableAssets(): Promise<IqOptionAsset[]> {
    const byId = new Map<number, IqOptionAsset>();
    const nowSeconds = Math.floor(Date.now() / 1000);

    // 1. Binary & Digital (including their OTC assets) via get-initialization-data
    const initData = await this.sendRequestWithFallbackVersions(
      'get-initialization-data',
      {},
      ['3.0', '4.0', '2.0'],
      20000,
    );
    if (initData) {
      for (const a of this.parseInitializationAssets(initData, nowSeconds)) {
        const allMarkets = a.marketTypes ?? [a.category];
        const openSet = new Set(a.openMarkets ?? []);
        for (const m of allMarkets) {
          this.upsertDiscoveredAsset(byId, a.id, a.rawName, m, openSet.has(m));
        }
      }
    }

    // 2. Digital Options (all underlying assets with real-time schedule check)
    const digitalRaw = await this.sendRequestWithFallbackVersions(
      'digital-option-instruments.get-underlying-list',
      { filter_suspended: false },
      ['1.0', '3.0'],
      18000,
    );
    const underlying = (digitalRaw as { underlying?: Array<Record<string, unknown>> } | null)?.underlying;
    if (Array.isArray(underlying)) {
      for (const item of underlying) {
        const id = extractNumericActiveId(item);
        const name = typeof item.name === 'string' ? item.name : typeof item.ticker === 'string' ? item.ticker : '';
        const openNow = isInstrumentOpenNow(item, nowSeconds);
        this.upsertDiscoveredAsset(byId, id, name, 'digital', openNow);
      }
    }

    // 3. Fallback digital-option instruments list
    const digitalInstrumentsRes = await this.sendRequestWithFallbackVersions(
      'get-instruments',
      { type: 'digital-option' },
      ['4.0', '3.0', '2.0'],
      15000,
    );
    const digitalInstruments = (digitalInstrumentsRes as { instruments?: Array<Record<string, unknown>> } | null)?.instruments;
    if (Array.isArray(digitalInstruments)) {
      for (const item of digitalInstruments) {
        const id = extractNumericActiveId(item);
        const name =
          typeof item.name === 'string'
            ? item.name
            : typeof item.ticker === 'string'
              ? item.ticker
              : typeof item.id_name === 'string'
                ? item.id_name
                : '';
        const openNow = isInstrumentOpenNow(item, nowSeconds);
        this.upsertDiscoveredAsset(byId, id, name, 'digital', openNow);
      }
    }

    // 4. Top-assets feed strictly for Binary and Digital
    for (const instType of ['binary-option', 'digital-option'] as const) {
      const topRaw = await this.sendRequestWithFallbackVersions(
        'get-top-assets',
        { instrument_type: instType },
        ['1.2', '1.0'],
        10000,
      );
      const rows = Array.isArray((topRaw as { data?: unknown } | null)?.data)
        ? ((topRaw as { data: Array<Record<string, unknown>> }).data)
        : Array.isArray(topRaw)
          ? (topRaw as Array<Record<string, unknown>>)
          : [];
      for (const item of rows) {
        const id = extractNumericActiveId(item);
        const name =
          typeof item.name === 'string'
            ? item.name
            : typeof item.ticker === 'string'
              ? item.ticker
              : typeof item.active_name === 'string'
                ? item.active_name
                : '';
        if (!id || !name) continue;
        if (!byId.has(id)) {
          this.upsertDiscoveredAsset(
            byId,
            id,
            name,
            instType,
            isInstrumentOpenNow(item, nowSeconds),
          );
        }
      }
    }

    const list = Array.from(byId.values()).sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.symbol.localeCompare(b.symbol);
    });

    if (list.length > 0) {
      this.events.onAssetsDiscovered(list, true);
    }
    return list;
  }

  /**
   * Fetches up to 1000 M1 candles ending at `endFromTimeSeconds`.
   */
  public async fetchCandlesBatch(
    assetId: number,
    endFromTimeSeconds: number,
    count = 1000,
  ): Promise<CandleM1[]> {
    const safeCount = Math.min(1000, Math.max(1, count));
    const response = await this.sendRequest(
      'get-candles',
      {
        active_id: assetId,
        size: 60,
        to: endFromTimeSeconds,
        count: safeCount,
      },
      '2.0',
      18000,
    );

    const rawCandles = (response as { candles?: Array<Record<string, unknown>> })?.candles;
    if (!Array.isArray(rawCandles)) return [];

    const candles: CandleM1[] = [];
    for (const c of rawCandles) {
      const from = Number(c.from);
      const open = Number(c.open);
      const close = Number(c.close);
      const min = Number(c.min);
      const max = Number(c.max);
      const volume = typeof c.volume === 'number' ? c.volume : undefined;
      if (!Number.isFinite(from) || !Number.isFinite(open) || !Number.isFinite(close)) continue;
      const flooredFrom = Math.floor(from / 60) * 60;
      candles.push({
        from: flooredFrom,
        to: flooredFrom + 60,
        open,
        close,
        min: Number.isFinite(min) ? min : Math.min(open, close),
        max: Number.isFinite(max) ? max : Math.max(open, close),
        volume,
        direction: close > open ? 'up' : close < open ? 'down' : 'doji',
      });
    }
    return candles;
  }

  private sendSubscribeCandle(assetId: number): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        name: 'subscribeMessage',
        msg: {
          name: 'candle-generated',
          params: {
            routingFilters: {
              active_id: assetId,
              size: 60,
            },
          },
        },
      }),
    );
  }

  public subscribeLiveCandles(assetId: number): void {
    this.subscribedAssets.add(assetId);
    this.sendSubscribeCandle(assetId);
  }

  public unsubscribeLiveCandles(assetId: number): void {
    this.subscribedAssets.delete(assetId);
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        name: 'unsubscribeMessage',
        msg: {
          name: 'candle-generated',
          params: {
            routingFilters: {
              active_id: assetId,
              size: 60,
            },
          },
        },
      }),
    );
  }

  private rejectAllPending(err: Error): void {
    for (const [id, waiter] of this.pending.entries()) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
      this.pending.delete(id);
    }
  }

  private closeSocketOnly(): void {
    if (this.ws) {
      this.ws.removeAllListeners();
      try {
        this.ws.terminate();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
    this.rejectAllPending(new Error('Conexão encerrada.'));
  }

  public disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.ssid = null;
    this.twoFactorToken = null;
    this.subscribedAssets.clear();
    this.updateStatus({
      state: 'disconnected',
      accountEmailMasked: undefined,
      profileName: undefined,
      balances: [],
      activeBalance: undefined,
      reconnectAttempts: 0,
      message: 'Desconectado com segurança. Credenciais removidas da memória.',
    });
  }
}
