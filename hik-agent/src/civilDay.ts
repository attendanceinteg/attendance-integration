/**
 * Civil-day arithmetic at the device's offset.
 *
 * Two different time conventions meet in this project:
 *
 *   `Punch.punchedAt`         a true instant (spec section 6)
 *   `AttendanceLog.timestamp` local wall clock stored in UTC fields, which is
 *                             what the dashboard already renders and filters
 *
 * Everything that converts between them lives here.
 */

const pad = (value: number) => String(value).padStart(2, "0");
const DAY_MS = 86_400_000;

/**
 * Shifts a true instant so its UTC fields read as device-local wall clock —
 * the representation `AttendanceLog` uses.
 */
export function toCivilTimestamp(instant: Date, offsetMinutes: number): Date {
  return new Date(instant.getTime() + offsetMinutes * 60_000);
}

/**
 * The calendar day a punch belongs to, as `YYYY-MM-DD`.
 *
 * `dayBoundaryHour` exists for night shifts: with a boundary of 4, a punch at
 * 01:30 counts towards the previous day rather than opening a new one.
 */
export function civilDayKey(
  instant: Date,
  offsetMinutes: number,
  dayBoundaryHour = 0
): string {
  const shifted = toCivilTimestamp(instant, offsetMinutes);
  if (shifted.getUTCHours() < dayBoundaryHour) {
    shifted.setTime(shifted.getTime() - DAY_MS);
  }
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** The instant a civil day starts and ends, for querying `punchedAt`. */
export function civilDayBounds(
  dayKey: string,
  offsetMinutes: number,
  dayBoundaryHour = 0
): { start: Date; end: Date } {
  const [year, month, day] = dayKey.split("-").map(Number);
  const startCivil = Date.UTC(year!, month! - 1, day!, dayBoundaryHour, 0, 0, 0);
  const start = new Date(startCivil - offsetMinutes * 60_000);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** Every civil day touched by a window, inclusive. */
export function civilDaysBetween(
  from: Date,
  to: Date,
  offsetMinutes: number,
  dayBoundaryHour = 0
): string[] {
  const days: string[] = [];
  const firstKey = civilDayKey(from, offsetMinutes, dayBoundaryHour);
  const lastKey = civilDayKey(to, offsetMinutes, dayBoundaryHour);

  let cursor = civilDayBounds(firstKey, offsetMinutes, dayBoundaryHour).start;
  const guard = 400; // a window wider than a year is a bug, not a backfill

  for (let i = 0; i < guard; i++) {
    const key = civilDayKey(cursor, offsetMinutes, dayBoundaryHour);
    days.push(key);
    if (key === lastKey) break;
    cursor = new Date(cursor.getTime() + DAY_MS);
  }

  return days;
}
