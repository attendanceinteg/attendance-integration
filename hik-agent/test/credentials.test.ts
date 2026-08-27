/**
 * Enrolment tests against the mock terminal.
 *   npm run test:credentials
 *
 * The property worth protecting here is that a device refusal is NEVER read as
 * success. ISAPI answers a rejected face with HTTP 200 and a status document,
 * so a client that only checks the HTTP code reports "enrolled" for a person
 * who cannot authenticate — which is precisely the failure that produces
 * anonymous punches with no employeeNo.
 */
import { startMockDevice } from "./mock-device.js";
import { IsapiClient } from "../src/isapi/client.js";
import { IsapiRequestError } from "../src/isapi/errors.js";
import { addCard, deleteFace, findFaces, setFace } from "../src/isapi/credentials.js";
import { createUser, deleteUser } from "../src/isapi/userInfo.js";
import { subStatusOf } from "../src/isapi/status.js";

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

async function expectThrow(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
}

async function main() {
  const { server, stats } = startMockDevice({ user: "admin", pass: "Correct1", totalEvents: 1 });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;

  const client = new IsapiClient({
    host: "127.0.0.1",
    port,
    scheme: "http",
    user: "admin",
    pass: "Correct1",
    requestGapMs: 5,
  });

  // A real JPEG is irrelevant to the mock; only the byte count matters, and it
  // has to clear the size the mock treats as an unusable photo.
  const photo = Buffer.alloc(4096, 0x7f);

  console.log("\n👤 User records");
  await createUser(client, { employeeNo: "1001", name: "Nishan Gautam" });
  const created = stats.writes.find((write) => write.path === "UserInfo/Record");
  check("createUser sends employeeNo as a string", created?.body.UserInfo.employeeNo === "1001");
  check(
    "createUser sends a validity window the device will accept",
    created?.body.UserInfo.Valid?.enable === true &&
      /^\d{4}-\d{2}-\d{2}T/.test(created?.body.UserInfo.Valid?.endTime)
  );

  const duplicate = await expectThrow(() =>
    createUser(client, { employeeNo: "1001", name: "Nishan Gautam" })
  );
  check("a 200-with-error body is raised, not swallowed", duplicate instanceof IsapiRequestError);
  check(
    "the device's own reason survives to the caller",
    subStatusOf(duplicate) === "employeeNoAlreadyExist",
    `got ${subStatusOf(duplicate)}`
  );

  console.log("\n🙂 Face enrolment");
  check("nobody is enrolled to begin with", (await findFaces(client, "1001")).length === 0);

  await setFace(client, { employeeNo: "1001", image: photo, name: "Nishan Gautam" });
  const upload = stats.lastFaceUpload;
  check("the multipart body reaches the device intact", upload !== null);
  check("FPID is the employee number — the join key back to punches", upload?.record.FPID === "1001");
  check("the face library is the terminal's local one", upload?.record.FDID === "1" && upload?.record.faceLibType === "blackFD");
  check("the image survives encoding byte for byte", upload?.imageBytes === photo.length, `got ${upload?.imageBytes}`);
  check("the image part declares an image content type", upload?.contentType === "image/jpeg");
  check("the face is now findable", (await findFaces(client, "1001")).length === 1);

  const rejected = await expectThrow(() =>
    setFace(client, { employeeNo: "1002", image: Buffer.alloc(4) })
  );
  check("an unusable photo is an error, not a silent no-op", rejected instanceof IsapiRequestError);
  check(
    "the operator is told why the photo was refused",
    subStatusOf(rejected) === "lowFaceQuality",
    `got ${subStatusOf(rejected)}`
  );
  check("a refused photo enrols nothing", (await findFaces(client, "1002")).length === 0);

  await deleteFace(client, "1001");
  check("deleteFace removes the enrolment", (await findFaces(client, "1001")).length === 0);

  console.log("\n💳 Cards");
  await addCard(client, { employeeNo: "1001", cardNo: "0012345678" });
  const card = stats.writes.find((write) => write.path === "CardInfo/Record");
  check("cardNo is sent as a string, preserving leading zeros", card?.body.CardInfo.cardNo === "0012345678");
  check("the card is bound to the employee", card?.body.CardInfo.employeeNo === "1001");

  console.log("\n🗑️  Deletion");
  await deleteUser(client, "1001");
  const deleted = stats.writes.find((write) => write.path === "UserInfo/Delete");
  check("deleteUser targets by employee number", deleted?.body.UserInfoDetail.mode === "byEmployeeNo");
  check(
    "deleteUser names the right person",
    deleted?.body.UserInfoDetail.EmployeeNoList[0].employeeNo === "1001"
  );

  console.log("\n🔒 Concurrency");
  check("every request was serialized", stats.maxConcurrent === 1, `peak ${stats.maxConcurrent}`);

  server.close();
  console.log(`\n${failed === 0 ? "🎉" : "💥"} ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("💥", error);
  process.exit(1);
});
