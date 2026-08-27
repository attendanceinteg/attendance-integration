/**
 * Control API tests — the gates in front of the device.
 *   npm run test:control
 *
 * These routes can delete a person off the terminal and spend login attempts
 * against an account that locks after roughly five failures, so the guards
 * matter more than the happy path: no token, wrong token, and "polling already
 * halted because credentials were refused" must all stop before any request
 * reaches the device.
 */
process.env.CONTROL_TOKEN = "test-secret";
process.env.MAX_FACE_IMAGE_BYTES = "100000";
process.env.HIK_HOST = "127.0.0.1";
process.env.HIK_USER = "admin";
process.env.HIK_PASS = "Correct1";

import express from "express";
import mongoose from "mongoose";
import { startMockDevice } from "./mock-device.js";
import { IsapiClient } from "../src/isapi/client.js";
import type { Poller } from "../src/poller.js";

// Imported dynamically, not with a static `import`: ESM hoists those above the
// assignments overhead, so config.ts would read CONTROL_TOKEN before it is set
// and every route would answer 503 "control API disabled".
const { createControlRouter } = await import("../src/control.js");

// The roster re-sync after every change writes to Mongo. There is no database
// in this test, so fail those writes immediately instead of letting Mongoose
// buffer them for ten seconds — the router already treats a failed re-sync as
// non-fatal, which is exactly what is being relied on here.
mongoose.set("bufferCommands", false);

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
  const { server: device, stats } = startMockDevice({
    user: "admin",
    pass: "Correct1",
    totalEvents: 1,
  });
  await new Promise<void>((resolve) => device.listen(0, "127.0.0.1", resolve));
  const devicePort = (device.address() as { port: number }).port;

  const client = new IsapiClient({
    host: "127.0.0.1",
    port: devicePort,
    scheme: "http",
    user: "admin",
    pass: "Correct1",
    requestGapMs: 5,
  });

  let pollerState = "idle";
  const poller = { get status() { return { state: pollerState }; } } as unknown as Poller;

  const app = express();
  app.use("/control", createControlRouter({ client, poller, deviceId: "MOCK-1" }));
  const api = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => api.once("listening", () => resolve()));
  const apiPort = (api.address() as { port: number }).port;

  const call = (
    path: string,
    options: { method?: string; token?: string | null; body?: unknown } = {}
  ) =>
    fetch(`http://127.0.0.1:${apiPort}/control${path}`, {
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.token === null ? {} : { "x-control-token": options.token ?? "test-secret" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

  // Every successful change triggers a roster re-sync that writes to Mongo,
  // which is deliberately absent here. The router treats that as non-fatal;
  // the warning it logs is expected and would otherwise drown the output.
  const realError = console.error;
  console.error = () => {};

  const requestsBefore = stats.requestCount;

  console.log("\n🔐 Authentication");
  check("no token is refused", (await call("/capacity", { token: null })).status === 401);
  check("a wrong token is refused", (await call("/capacity", { token: "nope" })).status === 401);
  check(
    "a refused request never reaches the device",
    stats.requestCount === requestsBefore,
    `device saw ${stats.requestCount - requestsBefore} request(s)`
  );

  console.log("\n🛑 Halt gate");
  pollerState = "halted-auth";
  const halted = await call("/capacity");
  const haltedBody = await halted.json();
  check("a halted poller blocks every device route", halted.status === 409);
  check("the response says why, and what to do", /Fix HIK_PASS/.test(haltedBody.error));
  check(
    "no login attempt is spent while halted",
    stats.requestCount === requestsBefore,
    `device saw ${stats.requestCount - requestsBefore} request(s)`
  );
  pollerState = "idle";

  console.log("\n👤 Creating an employee");
  const created = await call("/employees", {
    method: "POST",
    body: { employeeNo: "2001", name: "Test Person" },
  });
  check("a valid create succeeds", created.status === 201, `got ${created.status}`);
  check(
    "it reached the device",
    stats.writes.some((write) => write.body?.UserInfo?.employeeNo === "2001")
  );

  const duplicate = await call("/employees", {
    method: "POST",
    body: { employeeNo: "2001", name: "Test Person" },
  });
  const duplicateBody = await duplicate.json();
  check("a device refusal becomes a 502, not a 200", duplicate.status === 502);
  check(
    "the terminal's own reason is passed through",
    duplicateBody.deviceReason === "employeeNoAlreadyExist",
    `got ${duplicateBody.deviceReason}`
  );

  console.log("\n📅 Validity windows");
  // An expired window stops someone authenticating with no error anywhere, so
  // a malformed one must be refused here rather than sent on.
  const badFormat = await call("/employees", {
    method: "POST",
    body: { employeeNo: "2002", name: "X", endTime: "2027-01-01" },
  });
  check("a malformed endTime is rejected", badFormat.status === 400);

  const backwards = await call("/employees", {
    method: "POST",
    body: {
      employeeNo: "2003",
      name: "X",
      beginTime: "2027-01-01T00:00:00",
      endTime: "2026-01-01T00:00:00",
    },
  });
  check("an endTime before beginTime is rejected", backwards.status === 400);

  console.log("\n🙂 Face upload");
  const photo = Buffer.alloc(4096, 0x7f).toString("base64");
  const enrolled = await call("/employees/2001/face", { method: "POST", body: { image: photo } });
  check("a valid photo is accepted", enrolled.status === 200, `got ${enrolled.status}`);
  check("the device received it", stats.lastFaceUpload?.record.FPID === "2001");

  const dataUrl = await call("/employees/2001/face", {
    method: "POST",
    body: { image: `data:image/jpeg;base64,${photo}` },
  });
  check("a data: URL prefix is stripped rather than corrupting the image", dataUrl.status === 200);
  check(
    "the decoded image is byte-identical either way",
    stats.lastFaceUpload?.imageBytes === 4096,
    `got ${stats.lastFaceUpload?.imageBytes}`
  );

  const uploadsBefore = stats.lastFaceUpload?.imageBytes;
  const tooBig = await call("/employees/2001/face", {
    method: "POST",
    body: { image: Buffer.alloc(200_000).toString("base64") },
  });
  // 413 from the body-parser, 400 from the route's own check — either is a
  // refusal, and which one fires depends only on where the limit bites first.
  check(
    "an oversized photo is refused",
    tooBig.status === 413 || tooBig.status === 400,
    `got ${tooBig.status}`
  );
  check("it is refused as JSON, not an HTML error page", /json/.test(tooBig.headers.get("content-type") ?? ""));
  check(
    "and never reached the device",
    stats.lastFaceUpload?.imageBytes === uploadsBefore
  );

  const garbage = await call("/employees/2001/face", { method: "POST", body: { image: "!!!" } });
  check("non-base64 input is refused", garbage.status === 400);

  const rejected = await call("/employees/2004/face", {
    method: "POST",
    body: { image: Buffer.alloc(4).toString("base64") },
  });
  const rejectedBody = await rejected.json();
  check("a photo the terminal cannot use is an error", rejected.status === 502);
  check(
    "and says why",
    rejectedBody.deviceReason === "lowFaceQuality",
    `got ${rejectedBody.deviceReason}`
  );

  console.log("\n🛑 A refused credential costs a bounded number of attempts");

  // The hazard this guards: anything that retries a rejected password — a
  // supervisor restarting a process that exited, a dev watcher reloading on a
  // file change — walks the terminal towards a 30-minute account lockout. The
  // client must spend exactly two requests (challenge + answer) and then stop,
  // no matter how many times it is called.
  const { server: strict } = startMockDevice({
    user: "admin",
    pass: "TheRealPassword",
    totalEvents: 0,
  });
  await new Promise<void>((resolve) => strict.listen(0, "127.0.0.1", resolve));
  const strictPort = (strict.address() as { port: number }).port;

  let attempts = 0;
  strict.on("request", () => {
    attempts++;
  });

  const wrongClient = new IsapiClient({
    host: "127.0.0.1",
    port: strictPort,
    scheme: "http",
    user: "admin",
    pass: "WrongPassword",
    requestGapMs: 5,
  });

  const strictApp = express();
  const strictPoller = { get status() { return { state: "idle" }; } } as unknown as Poller;
  strictApp.use(
    "/control",
    createControlRouter({ client: wrongClient, poller: strictPoller, deviceId: "MOCK-2" })
  );
  const strictApi = strictApp.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => strictApi.once("listening", () => resolve()));
  const strictApiPort = (strictApi.address() as { port: number }).port;

  const strictCall = () =>
    fetch(`http://127.0.0.1:${strictApiPort}/control/employees`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-control-token": "test-secret" },
      body: JSON.stringify({ employeeNo: "3001", name: "X" }),
    });

  const first = await strictCall();
  check("a refused credential surfaces as 502, not a hang", first.status === 502);
  const afterFirst = attempts;
  check(
    "and cost exactly 2 wire requests — the challenge and its answer",
    afterFirst === 2,
    `got ${afterFirst}`
  );

  await strictCall();
  await strictCall();
  check(
    "three more calls never exceed 2 attempts each — no runaway retry",
    attempts <= 6,
    `total attempts ${attempts}`
  );

  strictApi.close();
  strict.close();

  console.log("\n🔒 Concurrency");
  check("every device request was serialized", stats.maxConcurrent === 1, `peak ${stats.maxConcurrent}`);

  console.error = realError;
  api.close();
  device.close();
  console.log(`\n${failed === 0 ? "🎉" : "💥"} ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("💥", error);
  process.exit(1);
});
