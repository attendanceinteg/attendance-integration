/**
 * Session derivation tests. Needs a throwaway MongoDB:
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/hik_agent_test npm run test:sessions
 * Clears its collections — never point this at production.
 */
process.env.HIK_HOST = "127.0.0.1";
process.env.HIK_USER = "admin";
process.env.HIK_PASS = "x";
process.env.HIK_TZ_OFFSET = "+05:45";
process.env.SESSION_COLLAPSE_MINUTES = "2";
process.env.SESSION_EXCLUDE_MINORS = "44";
process.env.MONGODB_URI =
  process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27017/hik_agent_test";

const { connectToDatabase, disconnectFromDatabase } = await import("../src/db/mongo.js");
const { Punch } = await import("../src/db/models/Punch.js");
const { AttendanceLog } = await import("../src/db/models/AttendanceLog.js");
const { deriveSessions } = await import("../src/sessions.js");
const { civilDayKey, civilDayBounds, civilDaysBetween, toCivilTimestamp } = await import(
  "../src/civilDay.js"
);

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name} ${detail}`); }
};

const NPT = 345; // +05:45
const DEVICE = "HIK-TEST";
const OTHER_DEVICE = "192.168.1.201"; // the old ZKTeco terminal

/** Builds the instant for a Nepal wall-clock time. */
const npt = (day: string, time: string) => new Date(`${day}T${time}+05:45`);

let serial = 1;
const punch = (employeeNo: string | null, at: Date, minor = 75, deviceId = DEVICE) => ({
  deviceId, serialNo: serial++, employeeNo, punchedAt: at, major: 5, minor,
  raw: { minor, time: at.toISOString() },
});

async function main() {
  console.log("\n📅 Civil-day arithmetic at +05:45");
  check("09:14 NPT is that calendar day",
    civilDayKey(npt("2026-08-25", "09:14:22"), NPT) === "2026-08-25");
  check("23:50 NPT stays on its own day (03:50 UTC next day)",
    civilDayKey(npt("2026-08-25", "23:50:00"), NPT) === "2026-08-25",
    civilDayKey(npt("2026-08-25", "23:50:00"), NPT));
  check("00:30 NPT is the new day with boundary 0",
    civilDayKey(npt("2026-08-26", "00:30:00"), NPT, 0) === "2026-08-26");
  check("00:30 NPT belongs to the previous day with boundary 4 (night shift)",
    civilDayKey(npt("2026-08-26", "00:30:00"), NPT, 4) === "2026-08-25",
    civilDayKey(npt("2026-08-26", "00:30:00"), NPT, 4));
  check("03:59 NPT with boundary 4 still previous day",
    civilDayKey(npt("2026-08-26", "03:59:00"), NPT, 4) === "2026-08-25");
  check("04:01 NPT with boundary 4 is the new day",
    civilDayKey(npt("2026-08-26", "04:01:00"), NPT, 4) === "2026-08-26");

  const bounds = civilDayBounds("2026-08-25", NPT);
  check("day starts at 00:00 NPT = 18:15Z the day before",
    bounds.start.toISOString() === "2026-08-24T18:15:00.000Z", bounds.start.toISOString());
  check("day is exactly 24h", bounds.end.getTime() - bounds.start.getTime() === 86_400_000);
  check("a punch at 00:00 NPT falls inside its own day",
    npt("2026-08-25", "00:00:00") >= bounds.start && npt("2026-08-25", "00:00:00") < bounds.end);
  check("a punch at 23:59 NPT falls inside its own day",
    npt("2026-08-25", "23:59:59") >= bounds.start && npt("2026-08-25", "23:59:59") < bounds.end);

  check("civilDaysBetween covers both ends",
    civilDaysBetween(npt("2026-08-24", "10:00:00"), npt("2026-08-26", "10:00:00"), NPT).join() ===
      "2026-08-24,2026-08-25,2026-08-26");
  check("a same-day window yields one day",
    civilDaysBetween(npt("2026-08-25", "01:00:00"), npt("2026-08-25", "22:00:00"), NPT).length === 1);

  await connectToDatabase();
  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});

  console.log("\n🧮 Deriving check-in / check-out");
  await Punch.insertMany([
    punch("1001", npt("2026-08-25", "09:14:22")),
    punch("1001", npt("2026-08-25", "13:02:00")),
    punch("1001", npt("2026-08-25", "18:31:10")),
  ]);

  let result = await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  check("wrote 2 rows for a 3-punch day", result.rowsWritten === 2, `wrote ${result.rowsWritten}`);
  check("not flagged incomplete", result.incompleteDays.length === 0);

  let rows = await AttendanceLog.find({ userId: "1001" }).sort({ timestamp: 1 }).lean<any[]>();
  check("first row is CheckIn", rows[0]?.status === "CheckIn");
  check("last row is CheckOut", rows[1]?.status === "CheckOut");
  check("CheckIn is the earliest punch, not the middle one",
    rows[0]?.timestamp.getTime() === toCivilTimestamp(npt("2026-08-25", "09:14:22"), NPT).getTime());
  check("CheckOut is the latest punch",
    rows[1]?.timestamp.getTime() === toCivilTimestamp(npt("2026-08-25", "18:31:10"), NPT).getTime());

  console.log("\n🕐 Stored in the dashboard's wall-clock-as-UTC convention");
  check("CheckIn renders as 09:14 via getUTCHours (what formatUtcTime does)",
    rows[0]!.timestamp.getUTCHours() === 9 && rows[0]!.timestamp.getUTCMinutes() === 14,
    `${rows[0]!.timestamp.getUTCHours()}:${rows[0]!.timestamp.getUTCMinutes()}`);
  check("CheckOut renders as 18:31",
    rows[1]!.timestamp.getUTCHours() === 18 && rows[1]!.timestamp.getUTCMinutes() === 31);
  check("the day filter `>=T00:00Z and <=T23:59Z` selects it",
    rows[0]!.timestamp >= new Date("2026-08-25T00:00:00.000Z") &&
    rows[0]!.timestamp <= new Date("2026-08-25T23:59:59.999Z"));

  console.log("\n👆 Double-tap collapse");
  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});
  await Punch.insertMany([
    punch("1002", npt("2026-08-25", "09:00:00")),
    punch("1002", npt("2026-08-25", "09:00:40")),  // same press
    punch("1002", npt("2026-08-25", "09:01:30")),  // still within 2 min of 09:00
    punch("1002", npt("2026-08-25", "17:00:00")),
  ]);
  result = await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  rows = await AttendanceLog.find({ userId: "1002" }).sort({ timestamp: 1 }).lean<any[]>();
  check("three taps at 09:00 count once", rows.length === 2, `got ${rows.length}`);
  check("CheckIn is the first tap, 09:00", rows[0]?.timestamp.getUTCHours() === 9);
  check("CheckOut is 17:00", rows[1]?.timestamp.getUTCHours() === 17);

  console.log("\n⚠️  A single punch is flagged, never guessed");
  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});
  await Punch.insertMany([punch("1003", npt("2026-08-25", "09:30:00"))]);
  result = await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  rows = await AttendanceLog.find({ userId: "1003" }).lean<any[]>();
  check("writes only a CheckIn", rows.length === 1 && rows[0]?.status === "CheckIn");
  check("reports the day as incomplete",
    result.incompleteDays.length === 1 && result.incompleteDays[0]?.employeeNo === "1003");
  check("does not fabricate a CheckOut",
    !rows.some((row) => row.status === "CheckOut"));

  console.log("\n🔁 Re-running after a later punch arrives");
  await Punch.insertMany([punch("1003", npt("2026-08-25", "19:00:00"))]);
  result = await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  rows = await AttendanceLog.find({ userId: "1003" }).sort({ timestamp: 1 }).lean<any[]>();
  check("now has exactly 2 rows, not 3", rows.length === 2, `got ${rows.length}`);
  check("CheckOut moved to 19:00", rows[1]?.timestamp.getUTCHours() === 19);
  check("no longer incomplete", result.incompleteDays.length === 0);

  // The middle-punch trap: a noon punch is the check-out at noon and merely a
  // middle punch by evening. Upserting instead of rewriting would leave both.
  await Punch.insertMany([punch("1003", npt("2026-08-25", "12:00:00"))]);
  await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  rows = await AttendanceLog.find({ userId: "1003" }).sort({ timestamp: 1 }).lean<any[]>();
  check("a newly-arrived middle punch does not become a stale CheckOut",
    rows.length === 2 && rows[1]?.timestamp.getUTCHours() === 19, `got ${rows.length} rows`);

  console.log("\n🚫 Exclusions");
  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});
  await Punch.insertMany([
    punch("1004", npt("2026-08-25", "08:00:00"), 44), // excluded minor
    punch("1004", npt("2026-08-25", "09:00:00"), 75),
    punch("1004", npt("2026-08-25", "17:00:00"), 75),
    punch(null, npt("2026-08-25", "10:00:00"), 75),   // stranger event
  ]);
  await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  rows = await AttendanceLog.find({ userId: "1004" }).sort({ timestamp: 1 }).lean<any[]>();
  check("excluded minor 44 is not the CheckIn", rows[0]?.timestamp.getUTCHours() === 9,
    `got ${rows[0]?.timestamp.getUTCHours()}`);
  check("stranger punch created no row", (await AttendanceLog.countDocuments()) === 2);

  console.log("\n🛡️  Old ZKTeco logs are never touched");
  await AttendanceLog.deleteMany({});
  await Punch.deleteMany({});
  await AttendanceLog.create({
    userId: "1005", deviceId: OTHER_DEVICE,
    timestamp: new Date("2026-08-25T08:00:00.000Z"), status: "CheckIn",
  });
  await Punch.insertMany([
    punch("1005", npt("2026-08-25", "09:00:00")),
    punch("1005", npt("2026-08-25", "18:00:00")),
  ]);
  await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-25", "23:59:59"),
  });
  check("the ZKTeco row survives",
    (await AttendanceLog.countDocuments({ deviceId: OTHER_DEVICE })) === 1);
  check("the Hikvision rows were written alongside it",
    (await AttendanceLog.countDocuments({ deviceId: DEVICE })) === 2);

  console.log("\n🌙 Punch just before midnight");
  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});
  await Punch.insertMany([
    punch("1006", npt("2026-08-25", "14:00:00")),
    punch("1006", npt("2026-08-25", "23:45:00")),
  ]);
  await deriveSessions(DEVICE, {
    from: npt("2026-08-25", "00:00:00"), to: npt("2026-08-26", "02:00:00"),
  });
  rows = await AttendanceLog.find({ userId: "1006" }).sort({ timestamp: 1 }).lean<any[]>();
  check("23:45 stays on the 25th, not pushed to the 26th",
    rows.length === 2 && rows[1]!.timestamp.toISOString().startsWith("2026-08-25"),
    rows[1]?.timestamp.toISOString());
  check("and renders as 23:45", rows[1]?.timestamp.getUTCHours() === 23);

  await Punch.deleteMany({});
  await AttendanceLog.deleteMany({});
  await disconnectFromDatabase();

  console.log(`\n${"─".repeat(50)}`);
  console.log(failed === 0 ? `✅ all ${passed} checks passed` : `❌ ${failed} failed, ${passed} passed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error("💥", e); process.exit(1); });
