import type {
  CandleDirection,
  ConnectionState,
  LiveComparisonStatus,
  PatternStatus,
} from '../types.ts';

export const DAY_NAMES_PT: readonly string[] = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export const DAY_NAMES_SHORT_PT: readonly string[] = [
  'Dom',
  'Seg',
  'Ter',
  'Qua',
  'Qui',
  'Sex',
  'Sáb',
];

export const ALLOWED_MARKET_KEYS = ['otc', 'binary', 'digital'] as const;

export const MARKET_KEYS: readonly string[] = [
  'all',
  'otc',
  'binary',
  'digital',
];

export const MARKET_LABELS: Record<string, string> = {
  all: 'Todos os mercados',
  otc: 'OTC',
  binary: 'Binárias',
  digital: 'Digitais',
};

const ALLOWED_SET = new Set<string>(ALLOWED_MARKET_KEYS);

export function isAllowedAsset(asset: {
  category: string;
  isOtc?: boolean;
  marketTypes?: string[];
}): boolean {
  if (asset.isOtc || ALLOWED_SET.has(asset.category)) return true;
  if (Array.isArray(asset.marketTypes)) {
    return asset.marketTypes.some((m) => ALLOWED_SET.has(m));
  }
  return false;
}

export function getAllowedMarketsForAsset(asset: {
  category: string;
  isOtc?: boolean;
  marketTypes?: string[];
  openMarkets?: string[];
}, openOnly = false): string[] {
  const source =
    openOnly && Array.isArray(asset.openMarkets) && asset.openMarkets.length > 0
      ? asset.openMarkets
      : asset.marketTypes ?? [];
  const result = new Set<string>();
  for (const m of source) {
    if (ALLOWED_SET.has(m)) result.add(m);
  }
  if (asset.isOtc) result.add('otc');
  if (ALLOWED_SET.has(asset.category)) result.add(asset.category);
  return Array.from(result);
}

export function assetMatchesMarket(
  asset: { category: string; isOtc?: boolean; marketTypes?: string[] },
  marketKey: string,
): boolean {
  if (marketKey === 'all') return isAllowedAsset(asset);
  if (marketKey === 'otc') {
    return Boolean(asset.isOtc || asset.category === 'otc' || asset.marketTypes?.includes('otc'));
  }
  return asset.category === marketKey || Boolean(asset.marketTypes?.includes(marketKey));
}

export function isAssetOpenInMarket(
  asset: { enabled?: boolean; openMarkets?: string[]; marketTypes?: string[]; category: string; isOtc?: boolean },
  marketKey: string,
): boolean {
  if (marketKey === 'all') {
    if (Array.isArray(asset.openMarkets)) {
      return asset.openMarkets.some((m) => ALLOWED_SET.has(m));
    }
    return Boolean(asset.enabled) && isAllowedAsset(asset);
  }
  if (Array.isArray(asset.openMarkets)) {
    return asset.openMarkets.includes(marketKey);
  }
  return Boolean(asset.enabled) && assetMatchesMarket(asset, marketKey);
}

export function formatDateBR(isoDate?: string): string {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function formatDateShortBR(isoDate?: string): string {
  if (!isoDate) return '—';
  const [, m, d] = isoDate.split('-');
  if (!m || !d) return isoDate;
  return `${d}/${m}`;
}

export function formatTimestampBR(ms?: number | null, timeZone = 'America/Sao_Paulo'): string {
  if (!ms) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleTimeString('pt-BR');
  }
}

export function formatPrice(price?: number): string {
  if (price === undefined || !Number.isFinite(price)) return '—';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  return price.toFixed(5);
}

export function formatCurrency(amount: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function directionLabel(dir: CandleDirection | null): string {
  switch (dir) {
    case 'up':
      return 'Subiu';
    case 'down':
      return 'Desceu';
    case 'doji':
      return 'Doji';
    case 'missing':
      return 'Ausente';
    default:
      return '—';
  }
}

export function directionSymbol(dir: CandleDirection | null): string {
  switch (dir) {
    case 'up':
      return '↑';
    case 'down':
      return '↓';
    case 'doji':
      return '–';
    case 'missing':
      return '○';
    default:
      return '·';
  }
}

export function directionTextClass(dir: CandleDirection | null): string {
  switch (dir) {
    case 'up':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'down':
      return 'text-rose-600 dark:text-rose-400';
    case 'doji':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-slate-400 dark:text-slate-500';
  }
}

export function statusLabel(status: PatternStatus): string {
  switch (status) {
    case 'confirmed':
      return 'Confirmado';
    case 'discarded':
      return 'Descartado';
    case 'incomplete':
      return 'Incompleto';
  }
}

export function statusTextClass(status: PatternStatus): string {
  switch (status) {
    case 'confirmed':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold';
    case 'discarded':
      return 'text-slate-500 dark:text-slate-400';
    case 'incomplete':
      return 'text-amber-600 dark:text-amber-400';
  }
}

export function liveComparisonLabel(status: LiveComparisonStatus): string {
  switch (status) {
    case 'waiting':
      return 'Aguardando';
    case 'forming':
      return 'Em formação';
    case 'matched':
      return 'Correspondeu';
    case 'diverged':
      return 'Divergiu';
    case 'doji':
      return 'Doji';
  }
}

export function liveComparisonTextClass(status: LiveComparisonStatus): string {
  switch (status) {
    case 'matched':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold';
    case 'diverged':
      return 'text-rose-600 dark:text-rose-400 font-semibold';
    case 'forming':
      return 'text-sky-600 dark:text-sky-400 font-medium';
    case 'doji':
      return 'text-amber-600 dark:text-amber-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function connectionStateLabel(state: ConnectionState): string {
  switch (state) {
    case 'connected':
      return 'Conectado';
    case 'connecting':
      return 'Conectando';
    case '2fa_required':
      return 'Aguardando 2FA';
    case 'reconnecting':
      return 'Reconectando';
    case 'error':
      return 'Erro de conexão';
    default:
      return 'Desconectado';
  }
}

export function analysisStateLabel(state: string): string {
  switch (state) {
    case 'analyzed':
      return 'Analisado (3+ sem.)';
    case 'partial':
      return 'Histórico parcial';
    case 'syncing':
      return 'Coletando M1...';
    case 'error':
      return 'Erro na coleta';
    default:
      return 'Pendente';
  }
}

export function exportPatternsCsv(rows: Array<{
  assetSymbol: string;
  dayName: string;
  timeSlot: string;
  observations: Array<{ date: string; direction: CandleDirection; open?: number; close?: number }>;
  requiredWeeks?: number;
  matchCount: number;
  presentCount: number;
  dominantDirection: CandleDirection | null;
  status: PatternStatus;
  nextDate: string;
  liveComparison: LiveComparisonStatus;
}>): void {
  const weeks = Math.max(1, rows[0]?.observations.length ?? 3);
  const weekHeaders: string[] = [];
  for (let i = 0; i < weeks; i++) {
    weekHeaders.push(`Data -${weeks - i}`, `Direção -${weeks - i}`);
  }
  const header = [
    'Ativo',
    'Dia da Semana',
    'Horário',
    ...weekHeaders,
    'Correspondências',
    'Presentes',
    'Direção Dominante',
    'Status',
    'Próxima Data',
    'Comparação Atual',
  ];

  const escapeCsv = (v: string | number) => {
    const str = String(v);
    if (/[",\n;]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };

  const lines = [header.join(';')];
  for (const r of rows) {
    const totalW = r.requiredWeeks ?? r.observations.length;
    const obsCells: string[] = [];
    for (let i = 0; i < weeks; i++) {
      const o = r.observations[i];
      obsCells.push(formatDateBR(o?.date), directionLabel(o?.direction ?? 'missing'));
    }
    lines.push(
      [
        r.assetSymbol,
        r.dayName,
        r.timeSlot,
        ...obsCells,
        `${r.matchCount}/${totalW}`,
        `${r.presentCount}/${totalW}`,
        directionLabel(r.dominantDirection),
        statusLabel(r.status),
        formatDateBR(r.nextDate),
        liveComparisonLabel(r.liveComparison),
      ]
        .map(escapeCsv)
        .join(';'),
    );
  }

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `monitor-repeticao-m1-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
