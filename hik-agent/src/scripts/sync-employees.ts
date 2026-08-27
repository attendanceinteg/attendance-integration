/**
 * One-off roster reconciliation.
 *
 *   npm run sync-employees
 */
import { config } from "../config.js";
import { connectToDatabase, disconnectFromDatabase } from "../db/mongo.js";
import { syncEmployees } from "../employeeSync.js";
import { IsapiClient } from "../isapi/client.js";

async function main() {
  await connectToDatabase();

  const client = new IsapiClient({
    host: config.device.host,
    port: config.device.port,
    scheme: config.device.scheme,
    user: config.device.user,
    pass: config.device.pass,
    requestGapMs: config.poller.requestGapMs,
  });

  const result = await syncEmployees(client);
  console.log(
    `👥 ${result.onDevice} on device, ${result.upserted} upserted, ${result.deactivated} deactivated`
  );

  await disconnectFromDatabase();
}

main().catch(async (error) => {
  console.error("💥", error);
  await disconnectFromDatabase();
  process.exit(1);
});
