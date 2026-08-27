import { config } from "./config.js";
import { connectToDatabase, disconnectFromDatabase } from "./db/mongo.js";
import { Device } from "./db/models/Device.js";
import { syncEmployees } from "./employeeSync.js";
import { startHealthServer } from "./health.js";
import { IsapiClient } from "./isapi/client.js";
import { IsapiAuthError } from "./isapi/errors.js";
import { getDeviceInfo, getDeviceTime } from "./isapi/system.js";
import { Poller } from "./poller.js";

async function main() {
  console.log(`\n🏭 hik-agent starting — ${config.device.host}\n`);

  await connectToDatabase();
  console.log("✅ MongoDB connected");

  const client = new IsapiClient({
    host: config.device.host,
    port: config.device.port,
    scheme: config.device.scheme,
    user: config.device.user,
    pass: config.device.pass,
    requestGapMs: config.poller.requestGapMs,
  });

  /**
   * Connectivity smoke test before anything else touches the device.
   *
   * A refused credential here must NOT exit the process. Under the pm2 or
   * systemd this is meant to run under, exiting is a restart loop: the
   * supervisor brings it straight back, it probes with the same bad password,
   * and after roughly five attempts the terminal locks the admin account for
   * ~30 minutes — taking attendance collection down for everyone. That is the
   * exact reasoning the poller already applies to a mid-poll 401; startup has
   * to behave the same way. So it stays alive with a red /health, and a human
   * fixes the password.
   */
  let info: Awaited<ReturnType<typeof getDeviceInfo>> = {};
  let authRefused: IsapiAuthError | null = null;

  try {
    info = await getDeviceInfo(client);
    console.log(
      `✅ ${info.model ?? "unknown model"} · fw ${info.firmwareVersion ?? "?"} · sn ${info.serialNumber ?? "?"}`
    );

    const time = await getDeviceTime(client, config.device.tzOffsetMinutes);
    if (time.skewSeconds !== null && Math.abs(time.skewSeconds) > 60) {
      console.warn(
        `⚠️  Device clock is off by ${time.skewSeconds}s (device says ${time.localTime}, ` +
          `tz ${time.timeZone}). Every stored timestamp will be wrong by that much — fix it.`
      );
    } else {
      console.log(`✅ Clock in sync (${time.localTime}, tz ${time.timeZone})`);
    }
  } catch (error) {
    if (!(error instanceof IsapiAuthError)) throw error;
    authRefused = error;
  }

  // Falls back to the configured id or the host: without a successful probe
  // there is no serial number to identify the terminal by.
  const deviceId = config.device.id ?? info.serialNumber ?? config.device.host;

  await Device.updateOne(
    { _id: deviceId },
    {
      $set: {
        name: config.device.name,
        host: config.device.host,
        ...(info.serialNumber ? { serialNumber: info.serialNumber } : {}),
        ...(info.model ? { model: info.model } : {}),
        ...(info.firmwareVersion ? { firmwareVersion: info.firmwareVersion } : {}),
      },
    },
    { upsert: true }
  );
  console.log(`✅ Device registered as "${deviceId}"`);

  const poller = new Poller(client, deviceId);

  if (authRefused) {
    // Halted before a single poll: /health goes red, the control API refuses
    // every write with a 409, and nothing else touches the device.
    poller.haltForAuth(authRefused);
    startHealthServer(poller, deviceId, client);
    console.error(
      "\n   Staying alive so /health can report this. Fix HIK_PASS in .env, then\n" +
        "   restart ONCE. Do not restart in a loop — each attempt spends one of the\n" +
        "   few tries left before the terminal locks the account for ~30 minutes.\n"
    );
    process.on("SIGINT", () => process.exit(0));
    process.on("SIGTERM", () => process.exit(0));
    return;
  }

  let employeeTimer: NodeJS.Timeout | null = null;

  const runEmployeeSync = async () => {
    try {
      const result = await syncEmployees(client);
      console.log(
        `👥 Roster synced: ${result.onDevice} on device` +
          (result.deactivated > 0 ? `, ${result.deactivated} deactivated` : "")
      );
    } catch (error) {
      if (error instanceof IsapiAuthError) {
        console.error("🛑 FATAL during roster sync:", error.message);
        if (employeeTimer) clearInterval(employeeTimer);
        poller.stop();
        return;
      }
      console.error("⚠️  Roster sync failed (will retry):", error);
    }
  };

  await runEmployeeSync();
  employeeTimer = setInterval(() => void runEmployeeSync(), config.employeeSync.intervalMs);

  const server = startHealthServer(poller, deviceId, client);

  poller.start();
  console.log(
    `🔄 Polling every ${config.poller.intervalMs / 1000}s ` +
      `with a ${config.poller.overlapMinutes}min overlap\n`
  );

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received — shutting down.`);
    poller.stop();
    if (employeeTimer) clearInterval(employeeTimer);
    server.close();
    await disconnectFromDatabase();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch(async (error) => {
  if (error instanceof IsapiAuthError) {
    console.error(`\n🛑 ${error.message}\n`);
    console.error("   Fix the credentials before restarting. Repeated attempts");
    console.error("   lock the device for ~30 minutes.\n");
  } else {
    console.error("\n💥 Startup failed:", error, "\n");
  }
  await disconnectFromDatabase();
  process.exit(1);
});
