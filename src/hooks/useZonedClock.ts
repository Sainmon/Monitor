import { useEffect, useState } from 'react';

export interface ZonedClock {
  date: string; // YYYY-MM-DD
  dayOfWeek: number; // 0 (Dom) .. 6 (Sáb)
  hour: number; // 0..23
  minute: number; // 0..59
  prevHour: number; // 0..23
  nextHour: number; // 0..23
  timeLabel: string; // HH:MM
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function readZonedClock(timeZone: string): ZonedClock {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts = fmt.formatToParts(new Date());
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const year = map.year ?? '1970';
  const month = map.month ?? '01';
  const day = map.day ?? '01';
  const hour = Number(map.hour ?? 0) % 24;
  const minute = Number(map.minute ?? 0);
  const dayOfWeek = WEEKDAY_MAP[map.weekday] ?? 0;

  return {
    date: `${year}-${month}-${day}`,
    dayOfWeek,
    hour,
    minute,
    prevHour: (hour + 23) % 24,
    nextHour: (hour + 1) % 24,
    timeLabel: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Lightweight real-time clock formatted in the configured monitor timezone.
 */
export function useZonedClock(timeZone: string): ZonedClock {
  const [clock, setClock] = useState<ZonedClock>(() => readZonedClock(timeZone));

  useEffect(() => {
    setClock(readZonedClock(timeZone));
    const id = window.setInterval(() => {
      setClock(readZonedClock(timeZone));
    }, 5000);
    return () => window.clearInterval(id);
  }, [timeZone]);

  return clock;
}
