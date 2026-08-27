# hik-agent

Attendance ingestion from a Hikvision **DS-K1T320EFWX-B** over ISAPI, built to
`hik-integration.md`.

Two tools live here:

- **`probe.mjs`** — zero-dependency on-site diagnostic. Finds the terminal,
  proves the credentials, dumps a report. Read-only.
- **`src/`** — the poller. Pulls `AcsEvent` on an overlapping window and writes
  idempotent punches to MongoDB.

---

## Quick start

```bash
npm install
cp .env.example .env      # fill in HIK_PASS and MONGODB_URI

npm run smoke             # step 2: device reachable, auth OK, clock sane
npm start                 # run the poller
```

Diagnostics:

```bash
node probe.mjs --discover              # find the device on the LAN
npm run sync-employees                 # one-off roster reconciliation
npm run import-staff                   # dry run: device roster -> dashboard Staff
npm run import-staff -- --apply        # commit it
npm run derive-sessions -- --days 30   # rebuild CheckIn/CheckOut from punches
npm run minor-codes                    # build the major/minor map from real data
curl localhost:3002/health             # sync freshness
```

Tests:

```bash
npm test                               # protocol + enrolment + control tests
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/hik_agent_test npm run test:poller
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/hik_agent_test npm run test:sessions
```

`test/mock-device.ts` is an in-process fake terminal that speaks digest auth and
pages `AcsEvent` exactly as the real one does, including its silent-empty-result
behaviour on a bad timezone offset. The poller test **clears its collections** —
never point `MONGODB_TEST_URI` at production.

---

## How it fits the existing system

```
DS-K1T320EFWX-B ──ISAPI/digest──> hik-agent ──> MongoDB Atlas <── hik-viewer
   (restaurant LAN)                (office box)                    (dashboard)
                                        ▲                              │
                                        └────── control API ───────────┘
                                             (enrolment writes)
```

The agent writes directly to Atlas rather than posting to the Next.js app, so
the cursor lives in the database as the spec requires and the dashboard being
down cannot lose punches.

### Collections

| Collection | Purpose |
|---|---|
| `devices` | One row per terminal. Holds `lastCursor` — the poll cursor. |
| `punches` | Raw events. Unique on `(deviceId, serialNo)`. |
| `deviceemployees` | Mirror of the roster enrolled on the device. |
| `attendancelogs` | Derived CheckIn/CheckOut, read by the dashboard. |

`punches` is deliberately **not** `AttendanceLog`. It is the unedited record of
what the device sent; `AttendanceLog` is the interpretation, rebuilt from it.
Keeping them apart means the interpretation can be corrected without re-fetching
history the device may already have rotated away.

---

## Decisions that deviate from the spec

**MongoDB instead of PostgreSQL.** The spec's schema is SQL, but the dashboard
is Mongoose on Atlas. The schema is ported field-for-field: `UNIQUE (device_id,
serial_no)` becomes a unique compound index, and `ON CONFLICT DO NOTHING`
becomes `$setOnInsert` + `upsert`. Introducing a second database for one
collection was not worth it.

**Digest auth written here rather than `digest-fetch`.** The spec's most
important rule is that a 401 must never be retried. That needs an exact
distinction between:

- a 401 with no `Authorization` sent → the normal challenge, answer it once
- a 401 with `Authorization` sent → credentials refused, **fatal**

Off-the-shelf digest wrappers blur those and retry, which is precisely what
locks the device. The implementation is verified against the RFC 2617 worked
example and against the mock device.

**A separate `deviceemployees` collection, not writes into `User`.** The spec's
`employees` table is device truth. Pointing it at the dashboard's `User`
collection would let an hourly reconciliation overwrite curated HR fields
(department, position, join date). The dashboard joins them on
`employeeNo === User.biometricId`.

---

## Safety properties, and where they are tested

| Property | Test |
|---|---|
| Wrong password costs exactly 2 requests, then stops forever | `isapi.test.ts`, `poller.test.ts` |
| Requests are serialized, never concurrent | `isapi.test.ts` |
| ~200ms between every wire request, challenge included | `isapi.test.ts` |
| Every query carries the `+05:45` offset | `isapi.test.ts` |
| Timestamps are device-local, independent of host timezone | `isapi.test.ts` |
| A permanent `MORE` cannot spin forever | `isapi.test.ts` |
| Replaying the overlap window writes no duplicates | `poller.test.ts` |
| The cursor never advances on failure | `poller.test.ts` |
| `stop()` holds even mid-tick | `poller.test.ts` |
| A device refusal is never read as success | `credentials.test.ts` |
| A refused photo enrols nothing, and says why | `credentials.test.ts` |
| A face photo survives multipart encoding byte for byte | `credentials.test.ts` |
| An untokened control request never reaches the device | `control.test.ts` |
| A refused credential costs 2 attempts per call, never more | `control.test.ts` |
| A halted poller spends no further login attempts | `control.test.ts` |
| An oversized photo is refused as JSON, not an HTML page | `control.test.ts` |
| Derived times render as Nepal wall clock | `sessions.test.ts` |
| A 23:45 punch stays on its own day | `sessions.test.ts` |
| Double taps collapse to one punch | `sessions.test.ts` |
| A late punch moves the check-out, leaving no stale row | `sessions.test.ts` |
| A single punch never fabricates a check-out | `sessions.test.ts` |
| ZKTeco logs survive derivation | `sessions.test.ts` |

### Why an auth failure does not exit the process

`halt()` stops polling but keeps the process alive with a red `/health`. Exiting
would be worse: under `pm2`/`systemd` the supervisor restarts, retries the same
bad credentials, and locks the device for 30 minutes. A human has to fix the
password.

**This applies to startup too.** The first probe (`getDeviceInfo`) used to
`process.exit(1)` on a refused credential, which under a supervisor is exactly
the restart loop the paragraph above argues against. Startup now takes the same
path as a mid-poll 401: register the device row with what is known, halt the
poller, serve a red `/health`, and wait for a human.

> ⚠️ **`npm run dev` is `tsx watch`.** With bad credentials in `.env`, every
> source edit reloads the process and spends another pair of login attempts on
> the terminal. While the password is wrong, stop the watcher — use `npm start`
> for a single run, or nothing at all. The staying-alive fix protects against a
> supervisor; nothing protects against a watcher told to restart.

---

## Session derivation

`punches` holds raw authentication events. The dashboard reads `AttendanceLog`,
which needs a decided `CheckIn`/`CheckOut`. `src/sessions.ts` bridges the two:

- group a person's punches by civil day at the device offset
- drop punches within `SESSION_COLLAPSE_MINUTES` of the previous one (double taps)
- first punch is the check-in, last is the check-out
- exactly one punch means the day is **incomplete** — it is reported and left
  without a check-out rather than guessed

It runs automatically after any poll that wrote new punches, and can be re-run
over any window with `npm run derive-sessions -- --days 30`.

### Two time conventions meet here

| Field | Convention |
|---|---|
| `Punch.punchedAt` | a true instant, offset preserved (spec §6) |
| `AttendanceLog.timestamp` | local wall clock stored in UTC fields |

The second one is not a choice — it is what the dashboard already does
(`formatUtcTime` reads `getUTCHours()`, and day filters are built as
`YYYY-MM-DDT00:00:00.000Z`). Derived rows follow it so the existing pages render
correctly. Everything that converts lives in `src/civilDay.ts`.

### Re-running is safe

Each employee-day is deleted and rewritten, scoped to this `deviceId` so logs
from the old ZKTeco terminal are never touched. Delete-then-insert rather than
upsert because the check-out **moves**: a noon punch is the check-out at noon
and merely a middle punch by evening.

### Tuning it

`SESSION_EXCLUDE_MINORS` is empty by design. Run `npm run minor-codes` once real
data exists, decide which codes are not attendance, set the variable, then
`npm run derive-sessions` to rewrite history.

---

## Control API — enrolment from the dashboard

`hik-viewer` cannot create a person on the terminal or enrol a face on its own,
and deliberately so. The device is single-threaded and locks the admin account
for ~30 minutes after roughly five refused logins, so **every** device write has
to funnel through the one serialized `IsapiClient` in this process. A Next.js
route handler, which can run several requests concurrently, would defeat that.

So the dashboard calls this instead, on the same port as `/health`:

```
GET    /control/capacity                            user store usage
POST   /control/sync                                re-read the roster now
GET    /control/employees/:no/credentials           live faces + cards
POST   /control/employees                           create on the device
PUT    /control/employees/:no                       rename / re-window
DELETE /control/employees/:no                       remove from the device
POST   /control/employees/:no/face                  enrol a face (base64 JSON)
DELETE /control/employees/:no/face
POST   /control/employees/:no/cards                 assign a card
DELETE /control/employees/:no/cards/:cardNo
```

Enable it by setting `CONTROL_TOKEN` in `.env`; callers present it as
`x-control-token`. **Empty disables every route** — fail closed, because these
can delete a person off the terminal and there is no undo.

Two further gates, both tested in `control.test.ts`:

- a request without a valid token never reaches the device
- while the poller is `halted-auth`, every route returns 409 rather than
  spending one of the few login attempts left before a lockout

Any change re-reads the roster afterwards, so the dashboard sees the device's
own view — including `numOfFace`, which is what distinguishes "enrolled" from
"able to authenticate".

### Why faces need multipart, and why it is hand-rolled

`FDSetUp` takes `multipart/form-data`, not JSON. `FormData` + `fetch` streams
the body, and a streamed body cannot be replayed for the digest challenge
retry; it also omits the per-part `Content-Length` some firmwares require. So
`encodeMultipart` builds a `Buffer` that can be sent twice.

### ISAPI reports failure with HTTP 200

A refused face comes back as `200` with `{"statusCode":4,
"subStatusCode":"lowFaceQuality"}`. A client that only checks the HTTP status
reports "enrolled" for someone who cannot authenticate — which is exactly the
condition that produces anonymous punches. Everything that mutates the device
goes through `assertOk()` in `src/isapi/status.ts`, and `subStatusCode` is
carried to the UI verbatim because it is the actionable half.

---

## Not built yet, on purpose

- **Attendance-rule evaluation** (late/early against `AttendanceRule`).
- **Fingerprint enrolment** — needs the person at the device.

---

## Two dashboard bugs, now fixed in hik-viewer

Both were in `attendance-viewer` and predate this work, and both changed the
numbers a restaurant would read off the Reports page. They are fixed in
`hik-viewer`; `attendance-viewer` still has them.

**1. Day counting used server-local time.** `app/api/reports/route.ts` counted
distinct days with date-fns `format()`, which is server-local, while timestamps
are stored as wall-clock-in-UTC. On a machine at +05:45 every punch after 18:15
counted towards the next day. Seeded three days of punches for one employee and
the summary reported four.

**2. Check-ins and check-outs were paired by array index.**
`app/api/reports/route.ts` paired `checkOuts[i]` with `checkIns[i]`. One
unpaired day — someone forgets to check out — shifted every later pair and
silently corrupted that person's total hours. Pairing is now per person per
day, and an unpaired day is reported as incomplete rather than guessed at.

---

## Deployment notes

- ISAPI is LAN-only. Run this on a machine on the restaurant's network with
  outbound internet for Atlas. Hik-Connect does not expose ISAPI.
- Set a **DHCP reservation** for `a4:d5:c2:75:cd:66`. A changed IP is
  indistinguishable from a dead device.
- **Run exactly one instance.** Two will fight over the cursor and hammer a
  device that cannot handle concurrency. There is no advisory lock yet.
- Point the dashboard's "last synced" indicator at `/health`; it returns 503
  once a poll is older than `STALE_AFTER_MINUTES`.
