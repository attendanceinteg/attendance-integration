/**
 * The two reports corrections, held in place.
 *   npm test
 *
 * Both bugs produced plausible numbers rather than errors, which is what made
 * them survive. Each test below therefore computes the OLD behaviour alongside
 * the new one and asserts they differ — a regression that quietly reintroduced
 * either would otherwise still pass a test that only checked the new result.
 *
 * Run under TZ=Asia/Kathmandu (+05:45), the timezone the restaurant's server
 * actually sits in and the one that triggers bug 1.
 */
import { format } from "date-fns";
import {
  dayMinutes,
  groupByPersonDay,
  totalsFor,
  type AttendanceRow,
} from "../lib/attendanceMath";
import { logDayKey } from "../lib/deviceTime";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.log(`  ❌ ${name} ${detail}`);
  }
}

/**
 * `AttendanceLog.timestamp` stores local wall clock in UTC fields, so a row for
 * "18 Aug, 19:30 Nepal time" is literally 2026-08-18T19:30:00Z.
 */
function log(day: string, time: string, status: "CheckIn" | "CheckOut", userId = "1001"): AttendanceRow {
  return { userId, timestamp: new Date(`${day}T${time}:00.000Z`), status };
}

/** The day key as the old code derived it: date-fns format(), server-local. */
const oldDayKey = (timestamp: Date) => format(timestamp, "yyyy-MM-dd");

/** Hours as the old code computed them: checkOuts[i] paired with checkIns[i]. */
function oldTotalMinutes(logs: AttendanceRow[]): number {
  const checkIns = logs.filter((row) => row.status === "CheckIn").map((row) => row.timestamp);
  const checkOuts = logs.filter((row) => row.status === "CheckOut").map((row) => row.timestamp);

  let total = 0;
  for (let i = 0; i < Math.min(checkIns.length, checkOuts.length); i++) {
    const diff = checkOuts[i]!.getTime() - checkIns[i]!.getTime();
    if (diff > 0) total += diff / 60_000;
  }
  return total;
}

function main() {
  console.log(`\n🕐 Running with TZ=${process.env.TZ ?? "(host default)"}\n`);

  const offsetMinutes = -new Date("2026-08-18T12:00:00Z").getTimezoneOffset();
  const atNepalOffset = offsetMinutes === 345;
  if (!atNepalOffset) {
    console.log(
      "  ⚠️  Not running at +05:45 — the day-boundary tests still pass, but they\n" +
        "     cannot demonstrate the original bug. Use TZ=Asia/Kathmandu.\n"
    );
  }

  // ---------------------------------------------------------------- bug 1
  console.log("📅 Day boundaries are not the server's timezone");

  // Three days, each with an evening punch past 18:15 Nepal time — the window
  // where a server-local formatter rolls the date forward.
  const threeDays: AttendanceRow[] = [
    log("2026-08-18", "09:00", "CheckIn"),
    log("2026-08-18", "19:30", "CheckOut"),
    log("2026-08-19", "09:05", "CheckIn"),
    log("2026-08-19", "20:10", "CheckOut"),
    log("2026-08-20", "08:55", "CheckIn"),
    log("2026-08-20", "19:45", "CheckOut"),
  ];

  const days = groupByPersonDay(threeDays).get("1001")!;
  check("three days of punches count as three days present", days.size === 3, `got ${days.size}`);

  const oldDays = new Set(threeDays.map((row) => oldDayKey(row.timestamp)));
  if (atNepalOffset) {
    check(
      "the old server-local key really did report four — the bug is reproduced",
      oldDays.size === 4,
      `old key produced ${oldDays.size}: ${[...oldDays].join(", ")}`
    );
  }

  check(
    "a 19:30 punch stays on its own date",
    logDayKey(new Date("2026-08-18T19:30:00.000Z")) === "2026-08-18"
  );
  check(
    "so does 23:59",
    logDayKey(new Date("2026-08-18T23:59:00.000Z")) === "2026-08-18"
  );
  check(
    "and 00:01 belongs to the new day, not the old one",
    logDayKey(new Date("2026-08-19T00:01:00.000Z")) === "2026-08-19"
  );

  // ---------------------------------------------------------------- bug 2
  console.log("\n⏱️  One missed check-out does not corrupt every later day");

  // Tuesday has no check-out. Under index pairing, Wednesday's check-out gets
  // subtracted from Tuesday's check-in, and every later day slides with it.
  const withGap: AttendanceRow[] = [
    log("2026-08-18", "09:00", "CheckIn"), //  Mon 09:00 -> 17:00 = 8h
    log("2026-08-18", "17:00", "CheckOut"),
    log("2026-08-19", "09:00", "CheckIn"), //  Tue: forgot to check out
    log("2026-08-20", "09:00", "CheckIn"), //  Wed 09:00 -> 17:00 = 8h
    log("2026-08-20", "17:00", "CheckOut"),
  ];

  const gapDays = groupByPersonDay(withGap).get("1001")!;
  const totals = totalsFor(gapDays);

  check("all three days are still present", totals.daysPresent === 3, `got ${totals.daysPresent}`);
  check("the day with no check-out is reported, not hidden", totals.incompleteDays === 1);
  check(
    "the two complete days total 16 hours",
    totals.totalHours === 16,
    `got ${totals.totalHours}`
  );
  check(
    "the average divides by complete days only, so it stays 8h",
    totals.avgHoursPerDay === 8,
    `got ${totals.avgHoursPerDay}`
  );

  // 40h reported for 16h of actual work: Monday pairs correctly for 8h, then
  // Wednesday's check-out is subtracted from Tuesday's check-in for a phantom
  // 32h. The damage grows with every later day, and nothing looks wrong.
  const oldHours = oldTotalMinutes(withGap) / 60;
  check(
    "the old index pairing really did inflate this — the bug is reproduced",
    oldHours === 40,
    `old pairing produced ${oldHours}h`
  );
  check(
    "and the fix changes the answer",
    totals.totalHours !== oldHours,
    `both produced ${oldHours}h`
  );

  console.log("\n🧮 Day arithmetic");

  check(
    "a day spans first check-in to last check-out",
    dayMinutes({
      checkIns: [new Date("2026-08-18T09:00:00Z"), new Date("2026-08-18T13:00:00Z")],
      checkOuts: [new Date("2026-08-18T12:00:00Z"), new Date("2026-08-18T18:00:00Z")],
    }).minutes === 540
  );

  check(
    "a lone check-in invents no duration",
    dayMinutes({ checkIns: [new Date("2026-08-18T09:00:00Z")], checkOuts: [] }).minutes === 0
  );

  check(
    "a lone check-out is incomplete too, not a negative day",
    dayMinutes({ checkIns: [], checkOuts: [new Date("2026-08-18T17:00:00Z")] }).incomplete === true
  );

  check(
    "a check-out before the check-in never goes negative",
    dayMinutes({
      checkIns: [new Date("2026-08-18T17:00:00Z")],
      checkOuts: [new Date("2026-08-18T09:00:00Z")],
    }).minutes === 0
  );

  console.log("\n👥 People stay separate");

  const twoPeople = groupByPersonDay([
    log("2026-08-18", "09:00", "CheckIn", "1001"),
    log("2026-08-18", "17:00", "CheckOut", "1002"),
  ]);
  check("one person's check-out cannot close another's day", twoPeople.size === 2);
  check(
    "and both days read as incomplete",
    totalsFor(twoPeople.get("1001")!).incompleteDays === 1 &&
      totalsFor(twoPeople.get("1002")!).incompleteDays === 1
  );

  console.log(`\n${failed === 0 ? "🎉" : "💥"} ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
