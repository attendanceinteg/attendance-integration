/**
 * Creates dashboard `User` records from the roster enrolled on the device.
 *
 * The dashboard resolves names via `User.biometricId === AttendanceLog.userId`,
 * so without this every row reads "Unknown" and the staff filter stays empty.
 *
 * Dry run by default — nothing is written until you pass --apply.
 *
 *   npm run import-staff              # show what would change
 *   npm run import-staff -- --apply   # commit it
 */
import { connectToDatabase, disconnectFromDatabase } from "../db/mongo.js";
import { DeviceEmployee } from "../db/models/DeviceEmployee.js";
import { User } from "../db/models/User.js";

async function main() {
  const apply = process.argv.includes("--apply");

  await connectToDatabase();

  const roster = await DeviceEmployee.find({ active: true })
    .sort({ employeeNo: 1 })
    .lean<{ employeeNo: string; name?: string }[]>();

  if (roster.length === 0) {
    console.log("Roster is empty. Run `npm run sync-employees` first.");
    await disconnectFromDatabase();
    return;
  }

  const existing = await User.find({
    biometricId: { $in: roster.map((entry) => entry.employeeNo) },
  }).lean<{ biometricId: string; fullname: string }[]>();

  const existingByBiometricId = new Map(existing.map((user) => [user.biometricId, user]));

  const toCreate = roster.filter((entry) => !existingByBiometricId.has(entry.employeeNo));
  const nameMismatches = roster.filter((entry) => {
    const user = existingByBiometricId.get(entry.employeeNo);
    return user && entry.name && user.fullname !== entry.name;
  });

  console.log(`\n📋 ${roster.length} enrolled on device, ${existing.length} already in Staff\n`);

  if (toCreate.length > 0) {
    console.log(`Would create ${toCreate.length} staff record(s):`);
    for (const entry of toCreate) {
      console.log(`   + biometricId=${entry.employeeNo}  ${entry.name ?? "(no name on device)"}`);
    }
  } else {
    console.log("Nothing to create — every enrolled employee already has a Staff record.");
  }

  // Reported, never auto-applied: the dashboard name is the curated one, and
  // device names are truncated to about 24 characters.
  if (nameMismatches.length > 0) {
    console.log(`\n⚠️  ${nameMismatches.length} name mismatch(es) — left alone, fix in the dashboard:`);
    for (const entry of nameMismatches) {
      const user = existingByBiometricId.get(entry.employeeNo)!;
      console.log(`   ${entry.employeeNo}: device "${entry.name}" vs staff "${user.fullname}"`);
    }
  }

  if (!apply) {
    console.log(`\n💡 Dry run. Re-run with --apply to create the ${toCreate.length} record(s).`);
    await disconnectFromDatabase();
    return;
  }

  let created = 0;
  for (const entry of toCreate) {
    await User.create({
      fullname: entry.name?.trim() || `Employee ${entry.employeeNo}`,
      biometricId: entry.employeeNo,
      deviceUserId: entry.employeeNo,
      isActive: true,
    });
    created++;
  }

  console.log(`\n✅ Created ${created} staff record(s).`);
  console.log("   Department, position and join date are blank — set them in the dashboard.");

  await disconnectFromDatabase();
}

main().catch(async (error) => {
  console.error("💥", error);
  await disconnectFromDatabase();
  process.exit(1);
});
