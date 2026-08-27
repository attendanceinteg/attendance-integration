/**
 * ISAPI protocol tests against an in-process mock terminal.
 *   npm run test:isapi
 */
import { randomUUID } from "node:crypto";
import { startMockDevice } from "./mock-device.js";
import { IsapiClient } from "../src/isapi/client.js";
import { IsapiAuthError } from "../src/isapi/errors.js";
import { getDeviceInfo } from "../src/isapi/system.js";
import { fetchEvents } from "../src/isapi/acsEvent.js";
import { toIsapiTime, fromIsapiTime, formatOffset } from "../src/isapi/time.js";
import { paginate } from "../src/isapi/pagination.js";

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

async function main() {
  // ---------------------------------------------------------- time
  console.log("\n⏰ Time formatting (the silent-failure hotspot)");
  const instant = new Date("2026-08-25T03:29:22.000Z"); // 09:14:22 at +05:45
  check("toIsapiTime renders device wall clock + offset",
    toIsapiTime(instant, 345) === "2026-08-25T09:14:22+05:45",
    `got ${toIsapiTime(instant, 345)}`);
  check("formatOffset(345) === +05:45", formatOffset(345) === "+05:45");
  check("formatOffset(-330) === -05:30", formatOffset(-330) === "-05:30");
  check("roundtrip preserves the instant",
    fromIsapiTime(toIsapiTime(instant, 345), 345)!.getTime() === instant.getTime());
  check("naive timestamp is read at the device offset, not the host's",
    fromIsapiTime("2026-08-25T09:14:22", 345)!.toISOString() === "2026-08-25T03:29:22.000Z",
    `got ${fromIsapiTime("2026-08-25T09:14:22", 345)!.toISOString()}`);
  check("rejects garbage", fromIsapiTime("not-a-date", 345) === null);

  // ---------------------------------------------------------- pagination
  console.log("\n📄 Pagination");
  const collect = async (pages: any[], cap = 500) => {
    let i = 0;
    const out: number[] = [];
    for await (const item of paginate<number>(async () => pages[Math.min(i++, pages.length - 1)], cap)) {
      out.push(item);
    }
    return out;
  };
  check("walks MORE until OK",
    (await collect([
      { items: [1, 2], status: "MORE", numOfMatches: 2, totalMatches: 5 },
      { items: [3, 4], status: "MORE", numOfMatches: 2, totalMatches: 5 },
      { items: [5], status: "OK", numOfMatches: 1, totalMatches: 5 },
    ])).join() === "1,2,3,4,5");
  check("NO MATCH yields nothing",
    (await collect([{ items: [], status: "NO MATCH", numOfMatches: 0, totalMatches: 0 }])).length === 0);
  check("a permanent MORE with no progress cannot spin",
    (await collect([{ items: [], status: "MORE", numOfMatches: 0, totalMatches: 99 }])).length === 0);
  check("case/space tolerant on 'no match'",
    (await collect([{ items: [], status: "no  match", numOfMatches: 0, totalMatches: 0 }])).length === 0);

  // ---------------------------------------------------------- live client
  console.log("\n🔌 Digest client against mock device");
  const { server, stats } = startMockDevice({ user: "admin", pass: "Correct1", totalEvents: 87 });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;

  const client = new IsapiClient({
    host: "127.0.0.1", port, scheme: "http", user: "admin", pass: "Correct1", requestGapMs: 200,
  });

  const info = await getDeviceInfo(client);
  check("digest handshake succeeds", info.model === "DS-K1T320EFWX-B", `got ${info.model}`);
  check("parses serial from XML", info.serialNumber === "DS-K1T320EFWX20240101AACH123");

  const events: any[] = [];
  const searchId = randomUUID();
  for await (const event of fetchEvents(client, {
    startTime: new Date("2026-08-25T00:00:00Z"),
    endTime: new Date("2026-08-25T23:59:59Z"),
    searchId, offsetMinutes: 345, pageSize: 30, pageCap: 500,
  })) events.push(event);

  check("fetched all 87 events across pages", events.length === 87, `got ${events.length}`);
  check("searchID constant across pages", new Set(stats.searchIds).size === 1);
  check("positions advance 0,30,60", stats.positions.join() === "0,30,60", `got ${stats.positions.join()}`);
  check("every startTime carried +05:45", stats.startTimes.every((t) => t.endsWith("+05:45")));
  check("never issued concurrent requests", stats.maxConcurrent === 1, `max ${stats.maxConcurrent}`);
  check("respected the ~200ms request gap", stats.gaps.every((g) => g >= 195), `gaps ${stats.gaps}`);
  check("events with no employeeNoString are preserved",
    events.some((e) => e.employeeNoString === undefined));

  // ---------------------------------------------------------- 401 is fatal
  console.log("\n🛑 Wrong password must be fatal, not retried");
  const before = stats.requestCount;
  const badClient = new IsapiClient({
    host: "127.0.0.1", port, scheme: "http", user: "admin", pass: "WRONG", requestGapMs: 10,
  });

  let caught: unknown = null;
  try {
    await getDeviceInfo(badClient);
  } catch (error) {
    caught = error;
  }
  const attempts = stats.requestCount - before;

  check("throws IsapiAuthError", caught instanceof IsapiAuthError);
  check("stops after exactly 2 attempts (challenge + answer)", attempts === 2, `made ${attempts}`);
  check("surfaces retryLoginTime from the 401 body",
    (caught as IsapiAuthError)?.retryLoginTime === 3,
    `got ${(caught as IsapiAuthError)?.retryLoginTime}`);
  check("message warns against retrying",
    /Not retrying/.test((caught as Error).message));

  // A second call must also not silently retry with cached bad state.
  const before2 = stats.requestCount;
  await getDeviceInfo(badClient).catch(() => {});
  check("a repeat call still costs at most 2 attempts",
    stats.requestCount - before2 <= 2, `made ${stats.requestCount - before2}`);

  server.close();

  console.log(`\n${"─".repeat(50)}`);
  console.log(failed === 0 ? `✅ all ${passed} checks passed` : `❌ ${failed} failed, ${passed} passed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error("💥", e); process.exit(1); });
