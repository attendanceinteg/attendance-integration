/**
 * Builds the major/minor mapping from observed data instead of documentation
 * (spec section 4). Run it after the poller has collected a real day of events.
 *
 *   npm run minor-codes
 */
import { connectToDatabase, disconnectFromDatabase } from "../db/mongo.js";
import { Punch } from "../db/models/Punch.js";

interface Row {
  _id: { major: number; minor: number };
  count: number;
  withEmployee: number;
  firstSeen: Date;
  lastSeen: Date;
  verifyModes: string[];
  attendanceStatuses: string[];
  sample: Record<string, unknown>;
}

async function main() {
  await connectToDatabase();

  const total = await Punch.countDocuments();
  if (total === 0) {
    console.log("No punches stored yet. Let the poller run first.");
    await disconnectFromDatabase();
    return;
  }

  const rows = await Punch.aggregate<Row>([
    {
      $group: {
        _id: { major: "$major", minor: "$minor" },
        count: { $sum: 1 },
        withEmployee: { $sum: { $cond: [{ $ne: ["$employeeNo", null] }, 1, 0] } },
        firstSeen: { $min: "$punchedAt" },
        lastSeen: { $max: "$punchedAt" },
        verifyModes: { $addToSet: "$raw.currentVerifyMode" },
        attendanceStatuses: { $addToSet: "$raw.attendanceStatus" },
        sample: { $first: "$raw" },
      },
    },
    { $sort: { count: -1 } },
  ]);

  console.log(`\n📊 ${total} punches stored\n`);
  console.log("major/minor   count   w/ employee   verify modes / attendanceStatus");
  console.log("─".repeat(78));

  for (const row of rows) {
    const code = `${row._id.major}/${row._id.minor}`;
    const modes = row.verifyModes.filter(Boolean).join(", ") || "—";
    const statuses = row.attendanceStatuses.filter(Boolean).join(", ") || "—";
    console.log(
      `${code.padEnd(13)} ${String(row.count).padEnd(7)} ${String(row.withEmployee).padEnd(13)} ${modes} / ${statuses}`
    );
    console.log(
      `              ${row.firstSeen.toISOString()} → ${row.lastSeen.toISOString()}`
    );
  }

  const statuses = new Set(
    rows.flatMap((row) => row.attendanceStatuses.filter(Boolean) as string[])
  );
  console.log(`\n🎯 attendanceStatus values observed: ${[...statuses].join(", ") || "none"}`);
  if ([...statuses].every((value) => value === "undefined")) {
    console.log(
      "   Device is not in attendance mode — derive check-in/out by pairing punches\n" +
        "   per person per day (spec section 8)."
    );
  }

  console.log("\nMost common event's full payload:");
  console.log(JSON.stringify(rows[0]?.sample, null, 2));

  await disconnectFromDatabase();
}

main().catch(async (error) => {
  console.error("💥", error);
  await disconnectFromDatabase();
  process.exit(1);
});
