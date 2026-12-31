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

export interface ZonedDateTimeParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  dayOfWeek: number; // 0 (Dom) .. 6 (Sáb)
  date: string; // YYYY-MM-DD
  timeSlot: string; // HH:MM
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

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  formatterCache.set(timeZone, fmt);
  return fmt;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getZonedParts(unixSeconds: number, timeZone: string): ZonedDateTimeParts {
  const fmt = getFormatter(timeZone);
  const parts = fmt.formatToParts(new Date(unixSeconds * 1000));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const dayOfWeek = WEEKDAY_MAP[map.weekday] ?? 0;

  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const timeSlot = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  return { year, month, day, hour, minute, second, dayOfWeek, date, timeSlot };
}

export function formatDateBR(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function formatDateShortBR(isoDate: string): string {
  const [, m, d] = isoDate.split('-');
  if (!m || !d) return isoDate;
  return `${d}/${m}`;
}

/**
 * Adds deltaDays to a YYYY-MM-DD calendar date using pure UTC calendar math.
 */
export function addCalendarDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function getCalendarDayOfWeek(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

/**
 * Converts a local calendar date (YYYY-MM-DD) + HH:MM in the specified timeZone
 * into exact Unix seconds timestamp. Handles DST shifts by two-pass offset adjustment.
 */
export function zonedDateTimeToUnix(isoDate: string, timeSlot: string, timeZone: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [hh, mm] = timeSlot.split(':').map(Number);
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0);

  let guessSeconds = Math.floor(naiveUtcMs / 1000);
  for (let i = 0; i < 2; i++) {
    const p = getZonedParts(guessSeconds, timeZone);
    const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const offsetSeconds = Math.floor((asUtcMs - guessSeconds * 1000) / 1000);
    guessSeconds = Math.floor(naiveUtcMs / 1000) - offsetSeconds;
  }
  return guessSeconds;
}

/**
 * For a given reference date (YYYY-MM-DD) and target weekday (0..6):
 * - Computes the upcoming occurrence (`nextDate`):
 *   If referenceDate already matches targetWeekday, `nextDate` is referenceDate itself
 *   (so today's forming candles are actively tracked against the past 3 equivalent weekdays).
 *   Otherwise, it is the next calendar date with that weekday.
 * - Computes the exact 3 equivalent prior dates strictly before `nextDate`:
 *   [oldest (-21 days), middle (-14 days), newest (-7 days)].
 *   Example: ref = 2026-12-30 (Wed), targetWeekday = 3 (Wed):
 *   nextDate = 2026-12-30
 *   referenceDates = ['2026-12-09', '2026-12-16', '2026-12-23']
 */
export function getEquivalentDatesForWeekday(
  referenceDate: string,
  targetWeekday: number,
  weeksCount = 3,
): { referenceDates: string[]; nextDate: string } {
  const safeWeeks = Math.min(12, Math.max(1, Math.floor(weeksCount)));
  const refDow = getCalendarDayOfWeek(referenceDate);
  const daysUntilNext = (targetWeekday - refDow + 7) % 7;
  // If same weekday, nextDate is today (0 days away) so today's live slots monitor against past N weeks.
  const nextDate = addCalendarDays(referenceDate, daysUntilNext);
  const referenceDates: string[] = [];
  for (let w = safeWeeks; w >= 1; w--) {
    referenceDates.push(addCalendarDays(nextDate, -7 * w));
  }
  return {
    referenceDates,
    nextDate,
  };
}
