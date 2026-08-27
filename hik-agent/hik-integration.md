# Hikvision Attendance Integration — Implementation Spec

Build a Node.js service that polls a Hikvision access control terminal over
ISAPI, stores attendance punches, and exposes them for a dashboard.

This document is a spec, not a tutorial. Everything below has been verified
against the live device.

---

## 1. Device facts (verified)

| Field | Value |
|---|---|
| Model | `DS-K1T320EFWX-B` |
| Firmware | `V3.5.20` (build 241227) |
| Device type | `ACS` / `accessControlTerminal` |
| IP | `192.168.100.95` (DHCP — **needs a reservation**) |
| MAC | `a4:d5:c2:75:cd:66` |
| Gateway | `192.168.100.1` |
| Subnet | `255.255.255.0` |
| Auth | HTTP **Digest**, username `admin` |
| Timezone | Set to `CST-5:45:00` = UTC+05:45 (Nepal) |
| Time mode | `manual` |

Credentials come from env vars: `HIK_HOST`, `HIK_USER`, `HIK_PASS`.
Never hardcode them.

---

## 2. Protocol basics

- Base URL: `http://192.168.100.95`
- All calls use **HTTP Digest auth**. In Node use `digest-fetch`, or
  `urllib`/`axios` with a digest interceptor. Basic auth will not work.
- Endpoints accept `?format=json` for JSON in/out. Without it you get XML.
  Some endpoints (`/ISAPI/System/*`) are XML-only.
- The device is single-threaded and slow. Do not issue concurrent requests.
  Serialize everything and put ~200ms between paged calls.

### Lockout behaviour — important

After ~5 failed auth attempts the device locks the account for ~30 minutes.
A 401 response body includes `retryLoginTime` (attempts remaining) and
`lockStatus`.

The poller **must** treat 401 as fatal:

- Stop polling immediately.
- Do not retry with the same credentials.
- Log loudly / alert.

A retry loop on bad credentials will lock the device and take down attendance
collection for everyone. This is the single most dangerous failure mode in
this integration.

---

## 3. Endpoints in use

```
GET  /ISAPI/System/deviceInfo                        # XML — model, firmware, serial
GET  /ISAPI/System/time                              # XML — verify timezone
PUT  /ISAPI/System/time                              # XML — set timezone/clock
POST /ISAPI/AccessControl/UserInfo/Record?format=json    # create employee
PUT  /ISAPI/AccessControl/UserInfo/Modify?format=json    # update employee
POST /ISAPI/AccessControl/UserInfo/Search?format=json    # list employees
POST /ISAPI/AccessControl/UserInfo/Delete?format=json    # delete employee
POST /ISAPI/AccessControl/AcsEvent?format=json           # attendance events
```

---

## 4. Fetching attendance events

### Request

`POST /ISAPI/AccessControl/AcsEvent?format=json`

```json
{
  "AcsEventCond": {
    "searchID": "poller-1",
    "searchResultPosition": 0,
    "maxResults": 30,
    "major": 0,
    "minor": 0,
    "startTime": "2026-08-25T00:00:00+05:45",
    "endTime": "2026-08-25T23:59:59+05:45"
  }
}
```

### Rules that will bite you if ignored

1. **Timestamps must carry the `+05:45` offset.** A missing or wrong offset
   returns an empty result set, not an error. Silent failure.
2. **`maxResults` is capped around 30** regardless of what you send.
3. **`searchID` must stay constant across all pages of one search**, and
   should change between separate searches.
4. `major: 0, minor: 0` returns all event types. Filter in your own code, not
   on the device — it's easier to debug and the code sets vary by firmware.

### Response shape

```json
{
  "AcsEvent": {
    "searchID": "poller-1",
    "responseStatusStrg": "MORE",
    "numOfMatches": 30,
    "totalMatches": 87,
    "InfoList": [
      {
        "major": 5,
        "minor": 38,
        "time": "2026-08-25T09:14:22+05:45",
        "serialNo": 1042,
        "employeeNoString": "1001",
        "name": "Nishan",
        "currentVerifyMode": "cardOrFaceOrFp",
        "attendanceStatus": "undefined",
        "mask": "no"
      }
    ]
  }
}
```

Not every field appears on every event. Treat everything except
`serialNo`, `time`, `major`, and `minor` as optional and guard accordingly.
Events with no `employeeNoString` (stranger / failed auth) are normal.

### Pagination

Loop while `responseStatusStrg === "MORE"`, advancing
`searchResultPosition` by `numOfMatches` each time. Values are `OK` (done),
`MORE` (keep going), `NO MATCH` (empty).

Cap the loop (e.g. 500 iterations) so a firmware quirk can't spin forever.

### `minor` codes

Do **not** hardcode a mapping from documentation. Collect a day of real
events, group by `minor`, and build the mapping from what this device
actually emits. Store the raw `major`/`minor` on every row so the mapping can
be corrected later without re-fetching.

---

## 5. Polling design

### Overlapping window + idempotent writes

```
every 30s:
  from = lastCursor - 5 minutes
  to   = now
  fetch all pages in [from, to]
  upsert each event
  lastCursor = now      # ONLY on success
```

- The 5-minute overlap covers clock skew and events written slightly late.
- Overlap is safe **only** because writes are idempotent. See below.
- On any error, leave `lastCursor` untouched. The next tick widens the window
  and recovers automatically. Never advance the cursor in a `finally`.

### Deduplication key

`(device_id, serial_no)` — unique index, `ON CONFLICT DO NOTHING`.

`serialNo` is a per-device counter. It is **not** globally unique, and it
**resets on factory reset**. Since this device was just factory reset, the
counter is starting from a low number again. If you ever reset it again, either
wipe the punch table or add a reset-generation column. Do not assume
monotonicity across resets.

### Cursor persistence

Store `lastCursor` in the database, not in memory. On restart, resume from
the stored value (bounded to at most ~7 days back so a long outage doesn't
trigger a massive backfill in one tick).

---

## 6. Schema

```sql
CREATE TABLE devices (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  host         TEXT NOT NULL,
  last_cursor  TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  last_error   TEXT
);

CREATE TABLE employees (
  employee_no  TEXT PRIMARY KEY,   -- matches ISAPI employeeNoString
  name         TEXT NOT NULL,
  active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE punches (
  id            BIGSERIAL PRIMARY KEY,
  device_id     TEXT NOT NULL REFERENCES devices(id),
  serial_no     BIGINT NOT NULL,
  employee_no   TEXT,              -- nullable: failed/stranger events
  punched_at    TIMESTAMPTZ NOT NULL,
  major         INT NOT NULL,
  minor         INT NOT NULL,
  raw           JSONB NOT NULL,    -- keep the whole event
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (device_id, serial_no)
);

CREATE INDEX ON punches (employee_no, punched_at DESC);
CREATE INDEX ON punches (punched_at DESC);
```

Store `punched_at` as `TIMESTAMPTZ`. The device sends a proper offset — parse
it, don't strip it. Render in Asia/Kathmandu at the presentation layer only.

Keep `raw` — when the `minor` mapping turns out wrong, it's the difference
between a SQL update and re-fetching history the device may have already
rotated away.

---

## 7. Employee provisioning

### Create

`POST /ISAPI/AccessControl/UserInfo/Record?format=json`

```json
{
  "UserInfo": {
    "employeeNo": "1001",
    "name": "Nishan",
    "userType": "normal",
    "Valid": {
      "enable": true,
      "beginTime": "2026-01-01T00:00:00",
      "endTime": "2036-01-01T00:00:00",
      "timeType": "local"
    }
  }
}
```

- `employeeNo` is a **string** in JSON even when numeric. It comes back as
  `employeeNoString` on events.
- Use the staff IDs from the existing HR/company system. Do not let the device
  auto-number — `employeeNo` is the only join key between device and database.
- `Valid.endTime` far in the future; an expired validity silently stops the
  user from authenticating.

### Face enrollment

Faces are enrolled at the keypad (Menu → User → select ID → Face). Remote
enrollment via `/ISAPI/Intelligent/FDLib` exists but is fiddly; keypad
enrollment is the pragmatic choice for a small team.

### List

`POST /ISAPI/AccessControl/UserInfo/Search?format=json`

```json
{
  "UserInfoSearchCond": {
    "searchID": "sync-1",
    "searchResultPosition": 0,
    "maxResults": 30
  }
}
```

Same pagination rules as `AcsEvent`. Run this on a schedule to reconcile the
`employees` table with what's actually on the device.

---

## 8. Deriving attendance from punches

The device emits raw authentication events, not check-in/check-out pairs.
`attendanceStatus` is usually `undefined` unless attendance mode is
configured on the device, so derive sessions in the application:

- Group a person's punches by local calendar day (Asia/Kathmandu).
- First punch of the day = check-in, last = check-out.
- Collapse punches within a short window (e.g. 2 minutes) — people
  double-tap, and the device happily records both.
- A single punch in a day = incomplete, flag it rather than guessing.
- Night shifts crossing midnight break the calendar-day assumption. If those
  exist, define the day boundary at e.g. 04:00 instead of 00:00.

Keep this logic in one module, separate from the poller. It will change more
often than the ingestion code.

---

## 9. Health and observability

The worst failure is silent: poller stops, nobody notices, attendance data is
missing for a week.

- Update `devices.last_seen_at` on every successful poll.
- Surface on the dashboard: "last synced X minutes ago", red if > 5 minutes.
- Alert on consecutive failures, on any 401, and on cursor lag.
- Log the request URL, status, and `responseStatusStrg` for each fetch.

The device is on **Wi-Fi** (SSID `NTFiber-hS...`), which will drop
occasionally. The overlapping-window design absorbs this, but the health
check is what tells you when a drop became permanent.

---

## 10. Deployment notes

- ISAPI is reachable only on the LAN. If the dashboard backend is hosted
  off-site, run the poller on an office machine and have it push to the
  backend, or connect the two with a VPN / Tailscale. Hik-Connect does **not**
  expose ISAPI and is not a solution for this.
- Set a **DHCP reservation** for `a4:d5:c2:75:cd:66` on the router at
  `192.168.100.1`. A changed IP looks identical to a dead device.
- Run exactly one poller instance. Two instances will fight over the cursor
  and hammer a device that can't handle concurrency. If deploying multiple
  replicas, use an advisory lock.

---

## 11. Security

- Biometric attendance data. Keep the device off the public internet; do not
  port-forward it.
- Rotate the admin password and store it in env/secret storage only.
- Consider a dedicated non-admin ISAPI account for the poller so a lockout
  doesn't cost you device admin access — but test it against
  `/ISAPI/System/deviceInfo` first, since some firmware restricts ISAPI to
  `admin`.
- Don't log credentials, and don't log full event payloads containing face
  images to a shared log sink.

---

## 12. Build order

1. `digest-fetch` client wrapper with 401-is-fatal handling.
2. `GET /ISAPI/System/deviceInfo` as a connectivity smoke test.
3. Paged `AcsEvent` fetcher with the `MORE` loop.
4. Schema + idempotent upsert.
5. Poller loop with persisted cursor and overlap window.
6. Employee sync from `UserInfo/Search`.
7. Session derivation (check-in/out).
8. REST endpoints for the dashboard.
9. Health endpoint + last-synced indicator.

Ship steps 1–5 first and let it collect real data for a day before writing
any of the interpretation logic. The `minor` code mapping should be written
from observed data, not from documentation.