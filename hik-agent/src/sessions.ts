import { config } from "./config.js";
import { civilDayBounds, civilDayKey, civilDaysBetween, toCivilTimestamp } from "./civilDay.js";
import { AttendanceLog } from "./db/models/AttendanceLog.js";
import { Punch } from "./db/models/Punch.js";

export interface DerivedDay {
  employeeNo: string;
  dayKey: string;
  checkIn: Date | null;
  checkOut: Date | null;
  punchCount: number;
  /** Exactly one usable punch: someone never checked out. Flagged, not guessed. */
  incomplete: boolean;
}

export interface DeriveSummary {
  daysProcessed: number;
  rowsWritten: number;
  incompleteDays: DerivedDay[];
}

/**
 * Turns raw punches into the CheckIn/CheckOut pairs the dashboard reads.
 *
 * Kept deliberately separate from ingestion: this is the layer that will
 * change once the real major/minor codes are known, and it must be safe to
 * re-run over any window without corrupting what is already there.
 */
export async function deriveSessions(
  deviceId: string,
  window: { from: Date; to: Date }
): Promise<DeriveSummary> {
  const { tzOffsetMinutes } = config.device;
  const { dayBoundaryHour, collapseMinutes, excludeMinors } = config.sessions;

  const summary: DeriveSummary = { daysProcessed: 0, rowsWritten: 0, incompleteDays: [] };

  const dayKeys = civilDaysBetween(window.from, window.to, tzOffsetMinutes, dayBoundaryHour);

  for (const dayKey of dayKeys) {
    const { start, end } = civilDayBounds(dayKey, tzOffsetMinutes, dayBoundaryHour);

    // The whole day is reloaded, not just the poll window, so a punch arriving
    // late still re-decides that day's check-out.
    const punches = await Punch.find({
      deviceId,
      punchedAt: { $gte: start, $lt: end },
      employeeNo: { $ne: null },
    })
      .sort({ punchedAt: 1 })
      .lean<{ employeeNo: string; punchedAt: Date; minor: number }[]>();

    if (punches.length === 0) continue;

    const byEmployee = new Map<string, Date[]>();
    for (const punch of punches) {
      if (excludeMinors.includes(punch.minor)) continue;
      const list = byEmployee.get(punch.employeeNo) ?? [];
      list.push(punch.punchedAt);
      byEmployee.set(punch.employeeNo, list);
    }

    for (const [employeeNo, timestamps] of byEmployee) {
      const kept = collapse(timestamps, collapseMinutes);
      const derived: DerivedDay = {
        employeeNo,
        dayKey,
        checkIn: kept[0] ?? null,
        checkOut: kept.length >= 2 ? kept[kept.length - 1]! : null,
        punchCount: kept.length,
        incomplete: kept.length === 1,
      };

      if (derived.incomplete) summary.incompleteDays.push(derived);

      summary.rowsWritten += await writeDay(deviceId, derived, start, end, tzOffsetMinutes);
      summary.daysProcessed++;
    }
  }

  return summary;
}

/**
 * Drops punches that land within `collapseMinutes` of the previous kept one.
 * People double-tap and the terminal records every attempt.
 */
function collapse(timestamps: Date[], collapseMinutes: number): Date[] {
  const windowMs = collapseMinutes * 60_000;
  const kept: Date[] = [];

  for (const timestamp of timestamps) {
    const previous = kept[kept.length - 1];
    if (previous && timestamp.getTime() - previous.getTime() < windowMs) continue;
    kept.push(timestamp);
  }

  return kept;
}

/**
 * Rewrites one employee-day.
 *
 * Delete-then-insert rather than upsert because the check-out moves as the day
 * goes on: a 12:00 punch is the check-out at noon and merely a middle punch by
 * evening. The delete is scoped to this device so logs from the old ZKTeco
 * terminal are never touched.
 */
async function writeDay(
  deviceId: string,
  derived: DerivedDay,
  dayStart: Date,
  dayEnd: Date,
  offsetMinutes: number
): Promise<number> {
  await AttendanceLog.deleteMany({
    userId: derived.employeeNo,
    deviceId,
    timestamp: {
      $gte: toCivilTimestamp(dayStart, offsetMinutes),
      $lt: toCivilTimestamp(dayEnd, offsetMinutes),
    },
  });

  const rows: { userId: string; timestamp: Date; status: "CheckIn" | "CheckOut"; deviceId: string }[] = [];

  if (derived.checkIn) {
    rows.push({
      userId: derived.employeeNo,
      timestamp: toCivilTimestamp(derived.checkIn, offsetMinutes),
      status: "CheckIn",
      deviceId,
    });
  }
  if (derived.checkOut) {
    rows.push({
      userId: derived.employeeNo,
      timestamp: toCivilTimestamp(derived.checkOut, offsetMinutes),
      status: "CheckOut",
      deviceId,
    });
  }

  if (rows.length === 0) return 0;

  await AttendanceLog.insertMany(rows, { ordered: false });
  return rows.length;
}

export { civilDayKey };
