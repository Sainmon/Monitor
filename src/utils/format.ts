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

export function signalStatusLabel(status: import('../types.ts').SignalLifecycleStatus): string {
  switch (status) {
    case 'pattern_identified':
      return 'Padrão identificado';
    case 'waiting_time':
      return 'Aguardando horário';
    case 'opportunity_identified':
      return 'Oportunidade identificada';
    case 'entry_emitted':
      return 'Sinal de entrada emitido';
    case 'in_progress':
      return 'Operação em acompanhamento';
    case 'exit_emitted':
      return 'Sinal de saída emitido';
    case 'result_recorded':
      return 'Resultado registrado';
    case 'cancelled_unstable':
      return 'Indisponível / cancelado';
  }
}

export function signalOutcomeLabel(outcome: import('../types.ts').SignalOutcome): string {
  switch (outcome) {
    case 'win':
      return 'Positivo';
    case 'loss':
      return 'Negativo';
    case 'draw':
      return 'Empate (Doji)';
    case 'no_data':
      return 'Sem dados';
    default:
      return 'Pendente';
  }
}

export function signalOutcomeTextClass(outcome: import('../types.ts').SignalOutcome): string {
  switch (outcome) {
    case 'win':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold';
    case 'loss':
      return 'text-rose-600 dark:text-rose-400 font-semibold';
    case 'draw':
      return 'text-amber-600 dark:text-amber-400 font-medium';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function signalVisualTone(
  status: import('../types.ts').SignalLifecycleStatus,
  direction: import('../types.ts').SignalDirection,
): { border: string; text: string; bg: string } {
  if (status === 'result_recorded' || status === 'cancelled_unstable' || status === 'exit_emitted') {
    return {
      border: 'border-slate-300 dark:border-slate-700',
      text: 'text-slate-600 dark:text-slate-300',
      bg: 'bg-slate-100/70 dark:bg-slate-800/40',
    };
  }
  if (status === 'opportunity_identified' || status === 'waiting_time' || status === 'pattern_identified') {
    return {
      border: 'border-amber-400/70 dark:border-amber-600/60',
      text: 'text-amber-700 dark:text-amber-300',
      bg: 'bg-amber-50/70 dark:bg-amber-950/20',
    };
  }
  if (direction === 'CALL') {
    return {
      border: 'border-emerald-500/80 dark:border-emerald-500/70',
      text: 'text-emerald-700 dark:text-emerald-300',
      bg: 'bg-emerald-50/80 dark:bg-emerald-950/25',
    };
  }
  return {
    border: 'border-rose-500/80 dark:border-rose-500/70',
    text: 'text-rose-700 dark:text-rose-300',
    bg: 'bg-rose-50/80 dark:bg-rose-950/25',
  };
}

export function exportSignalsCsv(rows: import('../types.ts').OperationalSignal[]): void {
  const header = [
    'Ativo',
    'Dia da Semana',
    'Data',
    'Direção',
    'Entrada',
    'Saída',
    'Duração (min)',
    'Padrão',
    'Correspondências',
    'Preço Referência',
    'Preço Entrada',
    'Preço Saída',
    'Status',
    'Resultado',
    'Observação',
  ];
  const esc = (v: string | number | undefined) => {
    const str = v === undefined ? '' : String(v);
    return /[",\n;]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [header.join(';')];
  for (const s of rows) {
    lines.push(
      [
        s.assetSymbol,
        s.dayName,
        formatDateBR(s.scheduledDate),
        s.direction === 'CALL' ? 'CALL (COMPRA)' : 'PUT (VENDA)',
        s.entryTime,
        s.exitTime,
        s.durationMinutes,
        s.patternLabel,
        `${s.patternMatchCount}/${s.patternPresentCount}`,
        formatPrice(s.referencePrice),
        formatPrice(s.entryPrice),
        formatPrice(s.exitPrice),
        signalStatusLabel(s.status),
        signalOutcomeLabel(s.outcome),
        s.statusNote ?? '',
      ]
        .map(esc)
        .join(';'),
    );
  }
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sinais-operacionais-m1-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

