import type { PatternRecord } from '../types.ts';
import { directionLabel, formatDateShortBR, formatPrice } from '../utils/format.ts';

interface CandleComparisonSvgProps {
  pattern: PatternRecord;
}

interface CandleSlot {
  label: string;
  date: string;
  direction: 'up' | 'down' | 'doji' | 'missing';
  open?: number;
  close?: number;
  min?: number;
  max?: number;
  isCurrent?: boolean;
}

export function CandleComparisonSvg({ pattern }: CandleComparisonSvgProps) {
  const totalWeeks = pattern.observations.length;
  const slots: CandleSlot[] = [
    ...pattern.observations.map((obs, idx) => ({
      ...obs,
      label: `Semana -${totalWeeks - idx}`,
      date: formatDateShortBR(obs.date),
    })),
    {
      label: pattern.currentCandle?.closed ? 'Atual (fech.)' : 'Atual',
      date: formatDateShortBR(pattern.nextDate),
      direction: pattern.currentCandle ? pattern.currentCandle.direction : 'missing',
      open: pattern.currentCandle?.open,
      close: pattern.currentCandle?.close,
      min: pattern.currentCandle?.min,
      max: pattern.currentCandle?.max,
      isCurrent: true,
    },
  ];

  // Normalize each candle independently inside its column so shapes remain readable across 3 weeks
  const svgHeight = 96;
  const padTop = 10;
  const padBottom = 10;
  const usable = svgHeight - padTop - padBottom;

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-3">
      {slots.map((slot) => {
        const hasPrices =
          slot.direction !== 'missing' &&
          slot.open !== undefined &&
          slot.close !== undefined &&
          slot.min !== undefined &&
          slot.max !== undefined;

        const isUp = slot.direction === 'up';
        const isDown = slot.direction === 'down';
        const strokeColor = isUp ? '#16a34a' : isDown ? '#dc2626' : '#d97706';

        let wickTop = svgHeight / 2;
        let wickBot = svgHeight / 2;
        let bodyTop = svgHeight / 2 - 1;
        let bodyHeight = 2;

        if (hasPrices) {
          const low = Math.min(slot.min!, slot.open!, slot.close!);
          const high = Math.max(slot.max!, slot.open!, slot.close!);
          const range = high - low;
          const mapY = (val: number) =>
            range === 0 ? svgHeight / 2 : padTop + usable - ((val - low) / range) * usable;

          wickTop = mapY(high);
          wickBot = mapY(low);
          const openY = mapY(slot.open!);
          const closeY = mapY(slot.close!);
          bodyTop = Math.min(openY, closeY);
          bodyHeight = Math.max(2, Math.abs(closeY - openY));
        }

        return (
          <div
            key={`${slot.label}-${slot.date}`}
            className="flex flex-col border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-900/60"
          >
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-slate-500 dark:text-slate-400">
                {slot.label} · <span className="font-mono">{slot.date}</span>
              </span>
              <span
                className={
                  isUp
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : isDown
                      ? 'text-rose-600 dark:text-rose-400 font-medium'
                      : slot.direction === 'doji'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-slate-400 dark:text-slate-500'
                }
              >
                {directionLabel(slot.direction)}
              </span>
            </div>

            <div className="flex items-center justify-center h-[96px] border-y border-slate-200/70 dark:border-slate-800/70">
              {hasPrices ? (
                <svg width="64" height={svgHeight} viewBox={`0 0 64 ${svgHeight}`} role="img" aria-label={`Candle ${slot.date}`}>
                  <line x1="32" y1={wickTop} x2="32" y2={wickBot} stroke={strokeColor} strokeWidth="1.5" />
                  <rect
                    x="20"
                    y={bodyTop}
                    width="24"
                    height={bodyHeight}
                    rx="1"
                    fill={strokeColor}
                  />
                </svg>
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {slot.isCurrent ? 'Aguardando vela' : 'Sem registro'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums mt-2 text-slate-500 dark:text-slate-400">
              <span>A: <strong className="text-slate-800 dark:text-slate-200 font-medium">{formatPrice(slot.open)}</strong></span>
              <span>F: <strong className="text-slate-800 dark:text-slate-200 font-medium">{formatPrice(slot.close)}</strong></span>
              <span>Mín: {formatPrice(slot.min)}</span>
              <span>Máx: {formatPrice(slot.max)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
