/**
 * Re-derives check-in/check-out rows from stored punches.
 *
 * Safe to re-run: each employee-day is rewritten from scratch, scoped to this
 * device so the old ZKTeco logs are untouched. Run it after changing
 * SESSION_EXCLUDE_MINORS or SESSION_DAY_BOUNDARY_HOUR.
 *
 *   npm run derive-sessions -- --days 30
 */
import { config } from "../config.js";
import { connectToDatabase, disconnectFromDatabase } from "../db/mongo.js";
import { Device } from "../db/models/Device.js";
import { Punch } from "../db/models/Punch.js";
import { deriveSessions } from "../sessions.js";

async function main() {
  const daysArg = process.argv.indexOf("--days");
  const days = daysArg !== -1 ? Number(process.argv[daysArg + 1]) : 30;

  await connectToDatabase();

  const deviceId =
    config.device.id ??
    (await Device.findOne().sort({ createdAt: 1 }).lean<{ _id: string }>())?._id;

  if (!deviceId) {
    console.error("❌ No device registered yet. Run the poller first.");
    await disconnectFromDatabase();
    process.exit(1);
  }

  const total = await Punch.countDocuments({ deviceId });
  if (total === 0) {
    console.log("No punches stored for this device yet.");
    await disconnectFromDatabase();
    return;
  }

  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);

  console.log(`🧮 Deriving sessions for "${deviceId}" over the last ${days} days…`);
  console.log(
    `   boundary ${config.sessions.dayBoundaryHour}:00, ` +
      `collapse ${config.sessions.collapseMinutes}min, ` +
      `excluding minors [${config.sessions.excludeMinors.join(", ") || "none"}]`
  );

  const result = await deriveSessions(deviceId, { from, to });

  console.log(
    `\n✅ ${result.rowsWritten} rows across ${result.daysProcessed} employee-day(s)`
  );

  if (result.incompleteDays.length > 0) {
    console.log(`\n⚠️  ${result.incompleteDays.length} day(s) with a single punch:`);
    for (const day of result.incompleteDays.slice(0, 20)) {
      console.log(`   ${day.dayKey}  employeeNo=${day.employeeNo}  (no check-out)`);
    }
    if (result.incompleteDays.length > 20) {
      console.log(`   … and ${result.incompleteDays.length - 20} more`);
    }
  }

  await disconnectFromDatabase();
}

main().catch(async (error) => {
  console.error("💥", error);
  await disconnectFromDatabase();
  process.exit(1);
});
