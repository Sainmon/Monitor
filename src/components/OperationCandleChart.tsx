import { useMemo, useState } from 'react';
import type { CandleM1 } from '../types.ts';
import { formatPrice } from '../utils/format.ts';

interface OperationCandleChartProps {
  candles: CandleM1[];
  timezone: string;
  timeframeMinutes: number;
  activeEntryPrice?: number;
  activeEntryDirection?: 'up' | 'down';
  loading?: boolean;
}

function formatAxisTime(unixSeconds: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(unixSeconds * 1000));
  } catch {
    return new Date(unixSeconds * 1000).toTimeString().slice(0, 5);
  }
}

export function OperationCandleChart({
  candles,
  timezone,
  timeframeMinutes,
  activeEntryPrice,
  activeEntryDirection,
  loading = false,
}: OperationCandleChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const visibleCandles = useMemo(() => {
    const maxBars = 34;
    return candles.length > maxBars ? candles.slice(candles.length - maxBars) : candles;
  }, [candles]);

  const metrics = useMemo(() => {
    if (visibleCandles.length === 0) return null;
    let minPrice = Infinity;
    let maxPrice = -Infinity;
    for (const c of visibleCandles) {
      if (c.min < minPrice) minPrice = c.min;
      if (c.max > maxPrice) maxPrice = c.max;
    }
    if (activeEntryPrice !== undefined && Number.isFinite(activeEntryPrice)) {
      if (activeEntryPrice < minPrice) minPrice = activeEntryPrice;
      if (activeEntryPrice > maxPrice) maxPrice = activeEntryPrice;
    }
    const rawSpan = maxPrice - minPrice;
    const pad = rawSpan > 0 ? rawSpan * 0.14 : Math.max(minPrice * 0.0005, 0.0001);
    const low = minPrice - pad;
    const high = maxPrice + pad;
    return { low, high, span: high - low };
  }, [visibleCandles, activeEntryPrice]);

  if (loading && visibleCandles.length === 0) {
    return (
      <div className="h-[248px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
        Carregando candles reais...
      </div>
    );
  }

  if (visibleCandles.length === 0 || !metrics) {
    return (
      <div className="h-[248px] flex flex-col items-center justify-center px-6 text-center gap-1.5">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
          Sem candles M1 carregados para este ativo
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
          Conecte-se à IQ Option e colete o histórico M1 na aba Conexão IQ Option para visualizar o gráfico real.
        </span>
      </div>
    );
  }

  const W = 520;
  const H = 248;
  const padLeft = 10;
  const padRight = 74;
  const padTop = 18;
  const padBottom = 26;
  const plotW = W - padLeft - padRight;
  const plotH = H - padTop - padBottom;

  const yOf = (price: number) =>
    padTop + ((metrics.high - price) / metrics.span) * plotH;

  const step = plotW / Math.max(visibleCandles.length, 1);
  const bodyW = Math.max(3.5, Math.min(11, step * 0.62));

  const last = visibleCandles[visibleCandles.length - 1];
  const lastY = Math.max(padTop + 8, Math.min(H - padBottom - 8, yOf(last.close)));
  const lastColor = last.direction === 'down' ? '#F43F5E' : '#10B981';

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const price = metrics.high - ratio * metrics.span;
    return { y: padTop + ratio * plotH, price };
  });

  const tickIndices = Array.from(
    new Set([
      0,
      Math.floor((visibleCandles.length - 1) * 0.33),
      Math.floor((visibleCandles.length - 1) * 0.66),
      visibleCandles.length - 1,
    ]),
  ).filter((idx) => idx >= 0 && idx < visibleCandles.length);

  const inspected = hoveredIndex !== null ? visibleCandles[hoveredIndex] ?? null : null;

  return (
    <div className="relative select-none">
      {/* Compact OHLC readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 pb-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
        <span>
          {timeframeMinutes}m · {inspected ? formatAxisTime(inspected.from, timezone) : formatAxisTime(last.from, timezone)}
        </span>
        {(() => {
          const c = inspected ?? last;
          return (
            <span className="flex items-center gap-2">
              <span>A {formatPrice(c.open)}</span>
              <span>M {formatPrice(c.max)}</span>
              <span>m {formatPrice(c.min)}</span>
              <span className={c.direction === 'down' ? 'text-rose-500 font-semibold' : 'text-emerald-500 font-semibold'}>
                F {formatPrice(c.close)}
              </span>
            </span>
          );
        })()}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-[228px] sm:h-[252px] block touch-pan-y"
        role="img"
        aria-label={`Gráfico real de candles ${timeframeMinutes}m`}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {/* Horizontal dashed grid */}
        {gridLines.map((g, i) => (
          <g key={i}>
            <line
              x1={padLeft}
              y1={g.y}
              x2={W - padRight}
              y2={g.y}
              className="stroke-slate-200 dark:stroke-slate-800/80"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <text
              x={W - padRight + 8}
              y={g.y + 3}
              className="fill-slate-400 dark:fill-slate-500"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {formatPrice(g.price)}
            </text>
          </g>
        ))}

        {/* Active entry price reference line */}
        {activeEntryPrice !== undefined && Number.isFinite(activeEntryPrice) && (
          <g>
            <line
              x1={padLeft}
              y1={yOf(activeEntryPrice)}
              x2={W - padRight}
              y2={yOf(activeEntryPrice)}
              stroke={activeEntryDirection === 'down' ? '#F43F5E' : '#38BDF8'}
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />
          </g>
        )}

        {/* Candles */}
        {visibleCandles.map((c, idx) => {
          const cx = padLeft + idx * step + step / 2;
          const yHigh = yOf(c.max);
          const yLow = yOf(c.min);
          const yOpen = yOf(c.open);
          const yClose = yOf(c.close);
          const bodyTop = Math.min(yOpen, yClose);
          const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
          const color =
            c.direction === 'up'
              ? '#10B981'
              : c.direction === 'down'
                ? '#F43F5E'
                : '#94A3B8';
          const isHovered = hoveredIndex === idx;

          return (
            <g
              key={c.from}
              onMouseEnter={() => setHoveredIndex(idx)}
              onClick={() => setHoveredIndex(idx)}
              className="cursor-crosshair"
            >
              <rect
                x={cx - step / 2}
                y={padTop}
                width={step}
                height={plotH}
                fill={isHovered ? 'rgba(56, 189, 248, 0.08)' : 'transparent'}
              />
              <line
                x1={cx}
                y1={yHigh}
                x2={cx}
                y2={yLow}
                stroke={color}
                strokeWidth="1.4"
              />
              <rect
                x={cx - bodyW / 2}
                y={bodyTop}
                width={bodyW}
                height={bodyH}
                rx="1.2"
                fill={color}
              />
            </g>
          );
        })}

        {/* Current price horizontal line & right-axis tag */}
        <line
          x1={padLeft}
          y1={lastY}
          x2={W - padRight}
          y2={lastY}
          stroke={lastColor}
          strokeWidth="1"
          strokeDasharray="2 2"
          opacity="0.75"
        />
        <rect
          x={W - padRight + 4}
          y={lastY - 9}
          width={66}
          height={18}
          rx="4"
          fill={lastColor}
        />
        <text
          x={W - padRight + 37}
          y={lastY + 3.5}
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="10"
          fontWeight="600"
          fontFamily="IBM Plex Mono, monospace"
        >
          {formatPrice(last.close)}
        </text>

        {/* Bottom time axis */}
        {tickIndices.map((idx) => {
          const cx = padLeft + idx * step + step / 2;
          return (
            <text
              key={`t-${idx}`}
              x={cx}
              y={H - 8}
              textAnchor={idx === 0 ? 'start' : idx === visibleCandles.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 dark:fill-slate-500"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {formatAxisTime(visibleCandles[idx].from, timezone)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
