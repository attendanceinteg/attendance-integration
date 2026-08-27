/**
 * Step 2 of the build order: prove connectivity and auth before anything else.
 * Touches the device only — no database required.
 *
 *   npm run smoke
 */
import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { fetchEvents } from "../isapi/acsEvent.js";
import { IsapiClient } from "../isapi/client.js";
import { IsapiAuthError } from "../isapi/errors.js";
import { getDeviceInfo, getDeviceTime } from "../isapi/system.js";
import { fetchUsers } from "../isapi/userInfo.js";

async function main() {
  const client = new IsapiClient({
    host: config.device.host,
    port: config.device.port,
    scheme: config.device.scheme,
    user: config.device.user,
    pass: config.device.pass,
    requestGapMs: config.poller.requestGapMs,
  });

  console.log(`🔌 ${client.describe} as "${config.device.user}"\n`);

  const info = await getDeviceInfo(client);
  console.log("Device");
  console.log(`  model      ${info.model}`);
  console.log(`  firmware   ${info.firmwareVersion} (${info.firmwareReleasedDate})`);
  console.log(`  serial     ${info.serialNumber}   ← default deviceId`);
  console.log(`  mac        ${info.macAddress}`);

  const time = await getDeviceTime(client, config.device.tzOffsetMinutes);
  console.log("\nClock");
  console.log(`  device     ${time.localTime}  (tz ${time.timeZone}, mode ${time.timeMode})`);
  console.log(
    `  skew       ${time.skewSeconds}s ` +
      (time.skewSeconds !== null && Math.abs(time.skewSeconds) > 60
        ? "⚠️  FIX THIS — every stored timestamp inherits this error"
        : "✅")
  );

  const users: string[] = [];
  for await (const user of fetchUsers(client, {
    searchId: randomUUID(),
    pageSize: config.poller.pageSize,
    pageCap: 20,
  })) {
    users.push(`${user.employeeNo} (${user.name ?? "no name"})`);
  }
  console.log(`\nRoster       ${users.length} enrolled`);
  for (const user of users.slice(0, 10)) console.log(`  ${user}`);
  if (users.length > 10) console.log(`  … and ${users.length - 10} more`);

  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86_400_000);
  const codes = new Map<string, number>();
  let count = 0;
  let firstEvent: unknown = null;

  for await (const event of fetchEvents(client, {
    startTime: from,
    endTime: to,
    searchId: randomUUID(),
    offsetMinutes: config.device.tzOffsetMinutes,
    pageSize: config.poller.pageSize,
    pageCap: 50,
  })) {
    count++;
    if (!firstEvent) firstEvent = event;
    const key = `${event.major}/${event.minor}`;
    codes.set(key, (codes.get(key) ?? 0) + 1);
  }

  console.log(`\nEvents       ${count} in the last 7 days`);
  for (const [code, total] of [...codes].sort((a, b) => b[1] - a[1])) {
    console.log(`  major/minor ${code.padEnd(8)} ×${total}`);
  }

  if (firstEvent) {
    console.log("\nSample event");
    console.log(JSON.stringify(firstEvent, null, 2));
  } else {
    console.log(
      "\n⚠️  No events returned. If the device has definitely been used, check that\n" +
        `   HIK_TZ_OFFSET (${config.device.tzOffset}) matches the device timezone —\n` +
        "   a wrong offset returns an empty set rather than an error."
    );
  }

  console.log("\n✅ Smoke test passed.");
}

main().catch((error) => {
  if (error instanceof IsapiAuthError) {
    console.error(`\n🛑 ${error.message}\n`);
  } else {
    console.error("\n💥", error, "\n");
  }
  process.exit(1);
});
