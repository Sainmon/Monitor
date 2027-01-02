import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { BalanceMode, PatternFilters, PatternStatus } from './src/types.ts';
import { MonitorService, type MonitorEventPayload } from './server/monitorService.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Ephemeral session tokens stored strictly in server memory (never exposed to disk or URLs).
const sessionTokens = new Set<string>();
const MAX_SESSIONS = 100;

// Simple in-memory rate limiter for auth routes
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function safeTokenMatches(candidate: string): boolean {
  const candidateBuf = Buffer.from(candidate);
  for (const stored of sessionTokens) {
    const storedBuf = Buffer.from(stored);
    if (candidateBuf.length === storedBuf.length && crypto.timingSafeEqual(candidateBuf, storedBuf)) {
      return true;
    }
  }
  return false;
}

function createSessionToken(): string {
  if (sessionTokens.size >= MAX_SESSIONS) {
    const first = sessionTokens.values().next().value;
    if (first) sessionTokens.delete(first);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  sessionTokens.add(token);
  return token;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function requireSession(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token || !safeTokenMatches(token)) {
    res.status(401).json({ error: 'Sessão inválida ou expirada. Recarregue a página.' });
    return;
  }
  next();
}

function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 12) {
    return false;
  }
  entry.count++;
  return true;
}

function parsePositiveInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isInteger(val) && val > 0) return val;
  if (typeof val === 'string' && /^\d+$/.test(val)) {
    const n = Number(val);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return undefined;
}

function parseBoundedInt(val: unknown, min: number, max: number): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) return undefined;
  return n;
}

function parseBalanceMode(val: unknown): BalanceMode {
  return val === 'REAL' ? 'REAL' : 'PRACTICE';
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(express.json({ limit: '100kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const monitor = new MonitorService();

  // Issue an in-memory session token for the SPA client
  app.post('/api/session', (_req, res) => {
    const token = createSessionToken();
    res.json({
      token,
      connection: monitor.getConnectionStatus(),
      overview: monitor.getOverview(),
      assets: monitor.getDiscoveredAssets(),
      liveWatchlist: monitor.getLiveWatchlist(),
      compatibility: monitor.getLastCompatibility(),
    });
  });

  // Compatibility & viability check against real IQ Option endpoints
  app.get('/api/iqoption/compatibility', requireSession, async (_req, res) => {
    try {
      const report = await monitor.checkCompatibility();
      res.json(report);
    } catch {
      res.status(500).json({ error: 'Falha ao executar verificação de compatibilidade.' });
    }
  });

  // IQ Option connection (credentials processed strictly on backend)
  app.post('/api/iqoption/connect', requireSession, async (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Muitas tentativas de conexão. Aguarde um minuto.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const mode = parseBalanceMode(body.mode);
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password || email.length > 200 || password.length > 300) {
      res.status(400).json({ error: 'Informe um e-mail e senha válidos.' });
      return;
    }

    const status = await monitor.connectWithCredentials(email, password, mode);
    res.json(status);
  });

  app.post('/api/iqoption/verify-2fa', requireSession, async (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const mode = parseBalanceMode(body.mode);

    if (!code || code.length > 20) {
      res.status(400).json({ error: 'Informe o código de verificação 2FA.' });
      return;
    }

    const status = await monitor.verifyTwoFactor(code, mode);
    res.json(status);
  });

  app.post('/api/iqoption/connect-ssid', requireSession, async (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!checkAuthRateLimit(ip)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const ssid = typeof body.ssid === 'string' ? body.ssid.trim() : '';
    const mode = parseBalanceMode(body.mode);

    if (!ssid || ssid.length < 8 || ssid.length > 512 || /\s/.test(ssid)) {
      res.status(400).json({ error: 'Token de sessão (SSID) inválido.' });
      return;
    }

    const status = await monitor.connectWithSsid(ssid, mode);
    res.json(status);
  });

  app.post('/api/iqoption/disconnect', requireSession, (_req, res) => {
    monitor.disconnect();
    res.json(monitor.getConnectionStatus());
  });

  app.post('/api/iqoption/mode', requireSession, (req, res) => {
    const mode = parseBalanceMode((req.body as Record<string, unknown>).mode);
    res.json(monitor.setBalanceMode(mode));
  });

  // Assets discovery & monitoring controls
  app.get('/api/assets', requireSession, (_req, res) => {
    res.json({ assets: monitor.getDiscoveredAssets() });
  });

  app.post('/api/assets/refresh', requireSession, async (_req, res) => {
    try {
      const assets = await monitor.refreshAssets();
      res.json({ assets });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar ativos.' });
    }
  });

  app.post('/api/assets/:id/monitor', requireSession, async (req, res) => {
    const assetId = parsePositiveInt(req.params.id);
    if (!assetId) {
      res.status(400).json({ error: 'ID de ativo inválido.' });
      return;
    }
    const monitored = Boolean((req.body as Record<string, unknown>).monitored);
    try {
      const assets = await monitor.setAssetMonitored(assetId, monitored);
      res.json({ assets, overview: monitor.getOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar monitoramento do ativo.' });
    }
  });

  app.post('/api/assets/:id/sync', requireSession, async (req, res) => {
    const assetId = parsePositiveInt(req.params.id);
    if (!assetId) {
      res.status(400).json({ error: 'ID de ativo inválido.' });
      return;
    }
    const daysBack = parseBoundedInt((req.body as Record<string, unknown>)?.daysBack, 14, 63) ?? 28;
    try {
      const summary = await monitor.syncAssetHistory(assetId, daysBack);
      res.json({ summary, overview: monitor.getOverview() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao sincronizar histórico.' });
    }
  });

  app.delete('/api/assets/:id/data', requireSession, (req, res) => {
    const assetId = parsePositiveInt(req.params.id);
    if (!assetId) {
      res.status(400).json({ error: 'ID de ativo inválido.' });
      return;
    }
    const overview = monitor.removeAssetData(assetId);
    res.json({ overview, assets: monitor.getDiscoveredAssets() });
  });

  app.get('/api/assets/:id/detail', requireSession, (req, res) => {
    const assetId = parsePositiveInt(req.params.id);
    if (!assetId) {
      res.status(400).json({ error: 'ID de ativo inválido.' });
      return;
    }
    const dayOfWeek = parseBoundedInt(req.query.dayOfWeek, 0, 6);
    const detail = monitor.getAssetDetail(assetId, dayOfWeek);
    res.json(detail);
  });

  app.get('/api/assets/:id/candles', requireSession, async (req, res) => {
    const assetId = parsePositiveInt(req.params.id);
    if (!assetId) {
      res.status(400).json({ error: 'ID de ativo inválido.' });
      return;
    }
    const limit = parseBoundedInt(req.query.limit, 10, 360) ?? 120;
    try {
      const candles = await monitor.fetchRecentCandles(assetId, limit);
      res.json({ assetId, candles });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao carregar candles reais.';
      res.status(500).json({ error: msg });
    }
  });

  // Overview, Patterns Explorer & Live Watchlist
  app.get('/api/overview', requireSession, (_req, res) => {
    res.json(monitor.getOverview());
  });

  app.get('/api/live', requireSession, (_req, res) => {
    res.json({ items: monitor.getLiveWatchlist() });
  });

  app.get('/api/reports/daily', requireSession, (req, res) => {
    const dateRaw =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : undefined;
    const durationMinutes =
      req.query.durationMinutes !== undefined
        ? parseBoundedInt(req.query.durationMinutes, 1, 60)
        : undefined;
    res.json(monitor.getDailyReport({ date: dateRaw, durationMinutes }));
  });

  app.get('/api/patterns', requireSession, (req, res) => {
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'all';
    const status: PatternStatus | 'all' =
      statusRaw === 'confirmed' || statusRaw === 'discarded' || statusRaw === 'incomplete'
        ? statusRaw
        : 'all';

    const dirRaw = typeof req.query.direction === 'string' ? req.query.direction : 'all';
    const direction: 'up' | 'down' | 'doji' | 'all' =
      dirRaw === 'up' || dirRaw === 'down' || dirRaw === 'doji' ? dirRaw : 'all';

    const dateRaw = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : undefined;

    const filters: PatternFilters = {
      assetId: parsePositiveInt(req.query.assetId),
      dayOfWeek: parseBoundedInt(req.query.dayOfWeek, 0, 6),
      hour: parseBoundedInt(req.query.hour, 0, 23),
      timeQuery: typeof req.query.timeQuery === 'string' ? req.query.timeQuery.slice(0, 10) : undefined,
      date: dateRaw,
      status,
      direction,
      search: typeof req.query.search === 'string' ? req.query.search.slice(0, 60) : undefined,
      limit: parseBoundedInt(req.query.limit, 1, 500) ?? 150,
      offset: parseBoundedInt(req.query.offset, 0, 500000) ?? 0,
    };

    res.json(monitor.queryPatterns(filters));
  });

  app.post('/api/monitor/toggle', requireSession, (req, res) => {
    const active = Boolean((req.body as Record<string, unknown>).active);
    res.json(monitor.setMonitoringActive(active));
  });

  app.post('/api/settings/timezone', requireSession, (req, res) => {
    const tz = typeof (req.body as Record<string, unknown>).timezone === 'string'
      ? String((req.body as Record<string, unknown>).timezone).trim()
      : '';
    try {
      res.json(monitor.setTimezone(tz));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fuso horário inválido.' });
    }
  });

  app.post('/api/settings/analysis', requireSession, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const weeksCount = body.weeksCount !== undefined ? parseBoundedInt(body.weeksCount, 2, 8) : undefined;
    if (body.weeksCount !== undefined && weeksCount === undefined) {
      res.status(400).json({ error: 'Quantidade de semanas deve estar entre 2 e 8.' });
      return;
    }

    const topHoursLimit = body.topHoursLimit !== undefined ? parseBoundedInt(body.topHoursLimit, 1, 12) : undefined;
    if (body.topHoursLimit !== undefined && topHoursLimit === undefined) {
      res.status(400).json({ error: 'Limite de melhores horários deve estar entre 1 e 12.' });
      return;
    }

    const liveDurationMinutes =
      body.liveDurationMinutes !== undefined ? parseBoundedInt(body.liveDurationMinutes, 1, 60) : undefined;
    if (body.liveDurationMinutes !== undefined && liveDurationMinutes === undefined) {
      res.status(400).json({ error: 'O limite de tempo deve estar entre 1 e 60 minutos.' });
      return;
    }

    let selectedWeekdays: number[] | undefined;
    if (body.selectedWeekdays !== undefined) {
      if (!Array.isArray(body.selectedWeekdays)) {
        res.status(400).json({ error: 'Lista de dias da semana inválida.' });
        return;
      }
      selectedWeekdays = body.selectedWeekdays
        .map((d) => parseBoundedInt(d, 0, 6))
        .filter((d): d is number => d !== undefined);
    }

    try {
      res.json(
        monitor.updateAnalysisConfig({
          weeksCount,
          selectedWeekdays,
          topHoursLimit,
          liveDurationMinutes,
        }),
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao atualizar configuração.' });
    }
  });

  const server = http.createServer(app);

  // Frontend mounting (Vite middleware in dev, dist/ in production)
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  // Real-time WebSocket server sharing port 3000 with authenticated session handshake
  // Use noServer so upgrades for Vite's /__vite_hmr path are never destroyed by our /ws server.
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });
  const authenticatedSockets = new Set<WebSocket>();

  wss.on('connection', (ws) => {
    let isAuth = false;
    const authDeadline = setTimeout(() => {
      if (!isAuth) {
        ws.close(4001, 'Auth timeout');
      }
    }, 8000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string; token?: string };
        if (!isAuth && msg.type === 'auth' && typeof msg.token === 'string' && safeTokenMatches(msg.token)) {
          isAuth = true;
          clearTimeout(authDeadline);
          authenticatedSockets.add(ws);
          ws.send(
            JSON.stringify({
              type: 'sync:initial',
              data: {
                connection: monitor.getConnectionStatus(),
                overview: monitor.getOverview(),
                assets: monitor.getDiscoveredAssets(),
                liveWatchlist: monitor.getLiveWatchlist(),
              },
            }),
          );
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authDeadline);
      authenticatedSockets.delete(ws);
    });
    ws.on('error', () => {
      clearTimeout(authDeadline);
      authenticatedSockets.delete(ws);
    });
  });

  monitor.subscribe((event: MonitorEventPayload) => {
    const serialized = JSON.stringify(event);
    for (const sock of authenticatedSockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Monitor de Repetição M1 listening on http://localhost:${PORT}`);
  });
}

void startServer();
