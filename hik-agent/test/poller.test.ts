/**
 * Poller, cursor and idempotency tests. Needs a throwaway MongoDB:
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/hik_agent_test npm run test:poller
 * Never point this at the production database — it clears its collections.
 */
process.env.HIK_HOST = "127.0.0.1";
process.env.HIK_USER = "admin";
process.env.HIK_PASS = "Correct1";
process.env.HIK_TZ_OFFSET = "+05:45";
process.env.MONGODB_URI =
  process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27017/hik_agent_test";
process.env.POLL_INTERVAL_MS = "250";
process.env.OVERLAP_MINUTES = "5";
process.env.MAX_BACKFILL_DAYS = "7";
process.env.REQUEST_GAP_MS = "5";

const BASE = "../src";
const { startMockDevice } = await import("./mock-device.js");
const { connectToDatabase, disconnectFromDatabase } = await import(`${BASE}/db/mongo.js`);
const { Device } = await import(`${BASE}/db/models/Device.js`);
const { Punch } = await import(`${BASE}/db/models/Punch.js`);
const { Poller } = await import(`${BASE}/poller.js`);
const { IsapiClient } = await import(`${BASE}/isapi/client.js`);
const { ingestEvents } = await import(`${BASE}/ingest.js`);

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name} ${detail}`); }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const { server, stats } = startMockDevice({ user: "admin", pass: "Correct1", totalEvents: 87 });
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as any).port;
process.env.HIK_PORT = String(port);

await connectToDatabase();
await Punch.deleteMany({});
await Device.deleteMany({});

const client = new IsapiClient({
  host: "127.0.0.1", port, scheme: "http", user: "admin", pass: "Correct1", requestGapMs: 5,
});
const DEVICE_ID = "TEST-DEVICE-1";
await Device.create({ _id: DEVICE_ID, name: "Test", host: "127.0.0.1" });

console.log("\n💾 Ingest idempotency");
const sample = Array.from({ length: 10 }, (_, i) => ({
  major: 5, minor: 75, time: "2026-08-25T09:14:22+05:45", serialNo: 5000 + i,
  employeeNoString: "1001", name: "Staff",
}));
const first = await ingestEvents(DEVICE_ID, sample as any, 345);
const second = await ingestEvents(DEVICE_ID, sample as any, 345);
check("first pass writes all 10", first.written === 10, `wrote ${first.written}`);
check("replaying the same batch writes 0", second.written === 0, `wrote ${second.written}`);
check("replay counts them as duplicates", second.duplicates === 10);
check("collection still holds 10", (await Punch.countDocuments({ deviceId: DEVICE_ID })) === 10);

const malformed = [
  { major: 5, minor: 75, time: "garbage", serialNo: 9001 },
  { major: 5, minor: 75, time: "2026-08-25T09:14:22+05:45" },
];
const bad = await ingestEvents(DEVICE_ID, malformed as any, 345);
check("skips rows with no usable timestamp or serial", bad.skipped === 2, `skipped ${bad.skipped}`);

const stranger = await ingestEvents(
  DEVICE_ID, [{ major: 5, minor: 44, time: "2026-08-25T10:00:00+05:45", serialNo: 7777 }] as any, 345);
check("stranger event stored with null employeeNo", stranger.written === 1);
const strangerDoc = await Punch.findOne({ serialNo: 7777 }).lean<any>();
check("  …and employeeNo really is null", strangerDoc?.employeeNo === null);
check("  …and raw payload is preserved", strangerDoc?.raw?.minor === 44);

await Punch.deleteMany({});

console.log("\n🔄 Poller cursor + overlap window");
const poller = new Poller(client, DEVICE_ID);
poller.start();
await sleep(1200);
poller.stop();

const stored = await Punch.countDocuments({ deviceId: DEVICE_ID });
check("ingested all 87 events from the device", stored === 87, `stored ${stored}`);

const deviceDoc = await Device.findById(DEVICE_ID).lean<any>();
check("cursor advanced after success", deviceDoc?.lastCursor instanceof Date);
check("lastError cleared", deviceDoc?.lastError === null);
check("consecutiveFailures reset", deviceDoc?.consecutiveFailures === 0);

const windows = stats.startTimes.map((t: string) => t);
check("repeat polls reused an overlapping window, not a fresh backfill",
  new Set(windows).size > 1, `windows ${new Set(windows).size}`);
check("no duplicate rows despite the overlap",
  (await Punch.countDocuments({ deviceId: DEVICE_ID })) === 87);

console.log("\n🧹 stop() must survive an in-flight tick");
{
  const p4 = new Poller(client, DEVICE_ID);
  p4.start();
  await sleep(60);              // stop mid-tick, while a fetch is outstanding
  p4.stop();
  const at = stats.requestCount;
  await sleep(900);             // ~3 tick intervals
  check("no further device requests after stop()", stats.requestCount - at <= 1,
    `made ${stats.requestCount - at}`);
  check("state stays stopped", p4.status.state === "stopped", p4.status.state);
}

console.log("\n🚧 Cursor must NOT advance on failure");
const cursorBefore = (await Device.findById(DEVICE_ID).lean<any>())?.lastCursor;
server.close();
await new Promise<void>((r) => server.on("close", () => r()));

const poller2 = new Poller(client, DEVICE_ID);
poller2.start();
await sleep(900);
poller2.stop();

const afterFail = await Device.findById(DEVICE_ID).lean<any>();
check("cursor unchanged after the device went away",
  String(afterFail?.lastCursor) === String(cursorBefore),
  `${afterFail?.lastCursor} vs ${cursorBefore}`);
check("failure recorded on the device row", (afterFail?.consecutiveFailures ?? 0) > 0,
  `failures ${afterFail?.consecutiveFailures}`);
check("lastError populated", typeof afterFail?.lastError === "string" && afterFail.lastError.length > 0);
check("poller kept retrying transient errors", poller2.status.state !== "halted-auth");

console.log("\n🛑 Auth failure halts the poller permanently");
const { startMockDevice: startAgain } = await import("./mock-device.js");
const second2 = startAgain({ user: "admin", pass: "DIFFERENT", totalEvents: 5 });
await new Promise<void>((r) => second2.server.listen(0, r));
const port2 = (second2.server.address() as any).port;
const badClient = new IsapiClient({
  host: "127.0.0.1", port: port2, scheme: "http", user: "admin", pass: "Correct1", requestGapMs: 5,
});
const poller3 = new Poller(badClient, DEVICE_ID);
const requestsBefore = second2.stats.requestCount;
poller3.start();
await sleep(1000);
const requestsAfter = second2.stats.requestCount;
check("state is halted-auth", poller3.status.state === "halted-auth", poller3.status.state);
check("stopped hitting the device (≤2 attempts over ~4 tick windows)",
  requestsAfter - requestsBefore <= 2, `made ${requestsAfter - requestsBefore}`);
poller3.stop();
poller3.start();
check("start() after an auth halt is refused", poller3.status.state === "halted-auth");
second2.server.close();

await Punch.deleteMany({});
await Device.deleteMany({});
await disconnectFromDatabase();

console.log(`\n${"─".repeat(50)}`);
console.log(failed === 0 ? `✅ all ${passed} checks passed` : `❌ ${failed} failed, ${passed} passed`);
process.exit(failed === 0 ? 0 : 1);
