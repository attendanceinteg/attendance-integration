/**
 * Turning a flat list of check-ins and check-outs into days and hours.
 *
 * Extracted from the reports route so it can be tested without a database or
 * an HTTP request — the two corrections below are the whole reason this file
 * exists, and both were invisible bugs that produced plausible-looking numbers
 * rather than errors.
 */
import { logDayKey } from "@/lib/deviceTime";

export interface PersonDay {
  checkIns: Date[];
  checkOuts: Date[];
}

export interface AttendanceRow {
  userId: string;
  timestamp: Date;
  status: string;
}

/**
 * Groups logs into one bucket per person per civil day.
 *
 * The day key reads UTC fields deliberately. `AttendanceLog.timestamp` holds
 * local wall clock in UTC fields, so a server-local formatter — which is what
 * this used to use — shifts the boundary by the host's offset: on a machine at
 * +05:45 every log after 18:15 was counted against the following day, and
 * three days of punches reported as four days present.
 */
export function groupByPersonDay(
  logs: AttendanceRow[]
): Map<string, Map<string, PersonDay>> {
  const byPerson = new Map<string, Map<string, PersonDay>>();

  for (const log of logs) {
    let days = byPerson.get(log.userId);
    if (!days) {
      days = new Map();
      byPerson.set(log.userId, days);
    }

    const key = logDayKey(log.timestamp);
    let day = days.get(key);
    if (!day) {
      day = { checkIns: [], checkOuts: [] };
      days.set(key, day);
    }

    if (log.status === "CheckIn") day.checkIns.push(log.timestamp);
    else day.checkOuts.push(log.timestamp);
  }

  return byPerson;
}

/**
 * Hours worked on one day: first check-in to last check-out.
 *
 * Pairing is per day, never by array index across the whole range. The old
 * index pairing matched `checkOuts[i]` with `checkIns[i]`, so a single day
 * where someone forgot to check out shifted every later pair by one and
 * silently corrupted that person's total from then on — a check-out from
 * Tuesday subtracted from a check-in on Monday.
 *
 * A day with a check-in and no check-out contributes no hours and is counted
 * as incomplete, which is reported rather than guessed at.
 */
export function dayMinutes(day: PersonDay): { minutes: number; incomplete: boolean } {
  if (day.checkIns.length === 0) {
    // A check-out with no check-in: real, and equally not something to invent
    // a duration for.
    return { minutes: 0, incomplete: true };
  }
  if (day.checkOuts.length === 0) return { minutes: 0, incomplete: true };

  const first = Math.min(...day.checkIns.map((date) => date.getTime()));
  const last = Math.max(...day.checkOuts.map((date) => date.getTime()));
  const minutes = (last - first) / 60_000;

  return { minutes: minutes > 0 ? minutes : 0, incomplete: false };
}

export interface PersonTotals {
  daysPresent: number;
  incompleteDays: number;
  checkIns: number;
  checkOuts: number;
  totalMinutes: number;
  totalHours: number;
  avgHoursPerDay: number;
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Totals for one person over the whole range.
 *
 * The average divides by *complete* days. Dividing by every day present would
 * drag the figure down every time someone forgets to check out, which reads as
 * "they worked less" rather than "we do not know".
 */
export function totalsFor(days: Map<string, PersonDay>): PersonTotals {
  let totalMinutes = 0;
  let incompleteDays = 0;
  let checkIns = 0;
  let checkOuts = 0;

  for (const day of days.values()) {
    const { minutes, incomplete } = dayMinutes(day);
    totalMinutes += minutes;
    if (incomplete) incompleteDays++;
    checkIns += day.checkIns.length;
    checkOuts += day.checkOuts.length;
  }

  const daysPresent = days.size;
  const completeDays = daysPresent - incompleteDays;

  return {
    daysPresent,
    incompleteDays,
    checkIns,
    checkOuts,
    totalMinutes: round(totalMinutes),
    totalHours: round(totalMinutes / 60),
    avgHoursPerDay: completeDays > 0 ? round(totalMinutes / completeDays / 60) : 0,
  };
}
