/**
 * Two time conventions meet in this database, and mixing them up is the single
 * easiest way to produce attendance numbers that are quietly wrong:
 *
 *   `Punch.punchedAt`          a true instant — the device's +05:45 offset was
 *                              applied when hik-agent stored it
 *   `AttendanceLog.timestamp`  local wall clock stored in UTC fields, which is
 *                              what the shared date helpers read back
 *
 * Everything that converts between them lives here, so no route has to
 * remember which one it is holding.
 */

/** Device wall-clock offset. Must match HIK_TZ_OFFSET in hik-agent. */
export const DEVICE_OFFSET = process.env.DEVICE_TZ_OFFSET || "+05:45";

export function offsetMinutes(offset: string = DEVICE_OFFSET): number {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset.trim());
  if (!match) return 0;
  const total = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -total : total;
}

/**
 * Shifts a true instant so its UTC fields read as device-local wall clock —
 * the representation `formatUtcTime` and `timestampToBs` expect.
 */
export function toCivil(instant: Date): Date {
  return new Date(instant.getTime() + offsetMinutes() * 60_000);
}

/** The `YYYY-MM-DD` civil day a true instant falls on, at the device offset. */
export function civilDayKey(instant: Date): string {
  return toCivil(instant).toISOString().slice(0, 10);
}

/**
 * A `punchedAt` range covering whole civil days, inclusive at both ends.
 *
 * Built from the offset rather than from UTC: at +05:45 a UTC-based day
 * boundary puts every punch after 18:15 on the wrong date.
 */
export function punchDayRange(from?: string | null, to?: string | null) {
  const range: Record<string, Date> = {};
  if (from) range.$gte = new Date(`${from}T00:00:00.000${DEVICE_OFFSET}`);
  if (to) range.$lte = new Date(`${to}T23:59:59.999${DEVICE_OFFSET}`);
  return range;
}

/**
 * The same range for `AttendanceLog.timestamp`, which is already civil time in
 * UTC fields and so is bounded at UTC midnight.
 */
export function logDayRange(from?: string | null, to?: string | null) {
  const range: Record<string, Date> = {};
  if (from) range.$gte = new Date(`${from}T00:00:00.000Z`);
  if (to) range.$lte = new Date(`${to}T23:59:59.999Z`);
  return range;
}

/**
 * The civil day of an `AttendanceLog.timestamp`.
 *
 * Reads UTC fields on purpose. The bug this replaces used date-fns `format()`,
 * which is server-local: on a host at +05:45 every log after 18:15 was counted
 * against the following day, inflating "days present".
 */
export function logDayKey(timestamp: Date | string): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}
