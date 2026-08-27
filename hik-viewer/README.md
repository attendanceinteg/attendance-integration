# hik-viewer

Attendance dashboard and credential enrolment for the Hikvision
**DS-K1T320EFWX-B**.

A fork of `attendance-viewer`, retargeted from the ZKTeco data model to this
terminal's. The original still runs against the old device's data and is
untouched.

```bash
npm install
cp .env.example .env      # MONGODB_URI, and HIK_AGENT_TOKEN to enable enrolment
npm run dev
```

---

## Why this is a separate app

`attendance-viewer` was built around a ZKTeco terminal, which hands out its own
numeric user id. The dashboard stored that as `User.biometricId` — a free-typed
string with no relationship to anything the device would confirm.

A Hikvision terminal works the other way round. **You** assign the employee
number, and it becomes:

- the `employeeNo` of the person's `UserInfo` record on the device
- the `FPID` their enrolled face is filed under
- the `employeeNoString` on every event they generate
- the `userId` on every derived attendance row

It is the only thing joining a punch to a human, and it only exists because
someone put it on the device. That single change pulls the whole staff model
with it, which is why this is a fork rather than a flag.

The other half is credentials. The ZKTeco model had nowhere to represent a
face, a card, or a validity window, because enrolment happened on the device
itself. Here it happens from this dashboard.

---

## The failure this app is built to make visible

A `UserInfo` record with **no credential attached authenticates nobody**.

The terminal still records the attempt. But with nothing to match against it
emits an event with no `employeeNoString`, so:

- no attendance can be derived from it
- on an attendance page the person simply is not there that day
- which is indistinguishable from someone who stayed home

That is a silent, total loss of attendance for that person, and nothing in a
conventional dashboard shows it. So it is named in three places here:

| Where | What it shows |
|---|---|
| **Staff** | "Cannot clock in", with the reason, per person. Filterable. |
| **Events** | Unrecognised attempts as their own event kind, counted per range. |
| **Terminal** | Unrecognised attempts over the last 7 days. |

A run of them seconds apart is one person tapping repeatedly and failing.

---

## Architecture

```
DS-K1T320EFWX-B ──ISAPI/digest──> hik-agent ──> MongoDB Atlas <── hik-viewer
   (restaurant LAN)                (office box)                    (this app)
                                        ▲                              │
                                        └────── control API ───────────┘
                                             (enrolment writes)
```

**This app never speaks ISAPI.** Every device write goes through hik-agent's
control API. That is not indirection for its own sake: the terminal is
single-threaded, and it locks the admin account for ~30 minutes after roughly
five refused logins. hik-agent holds the one client that serializes requests
and treats a 401 as fatal. A Next.js route handler — which can run several
requests concurrently — would defeat both protections and could take attendance
collection down for half an hour.

### Collections

| Collection | Owner | Purpose |
|---|---|---|
| `staff` | this app | HR records, keyed on `employeeNo` |
| `departments`, `attendancerules` | this app | shared with the old dashboard |
| `punches` | hik-agent | raw events, unique on `(deviceId, serialNo)` |
| `deviceemployees` | hik-agent | mirror of the terminal's roster |
| `attendancelogs` | hik-agent | derived CheckIn/CheckOut |
| `devices` | hik-agent | one row per terminal, holds the poll cursor |

`staff` is a **new** collection, not the old `users`. Those records are keyed on
ZKTeco ids (`1`, `4`, `6`) that mean nothing to a Hikvision employee number
(`1001`); merging them would silently mis-attribute attendance.

### Legacy data is scoped out

`attendancelogs` still holds rows from the retired ZKTeco terminal
(`deviceId: 192.168.1.201`). Every attendance and report query is filtered to
`deviceId ∈ devices`, and only hik-agent writes `devices` — so there is no
hardcoded list to fall out of date. With no terminal registered this matches
nothing rather than everything: an empty dashboard is a visible problem,
silently folded-in ZKTeco history is not.

---

## Two bugs fixed on the way

Both were in `attendance-viewer` and changed the numbers a restaurant reads off
the Reports page.

**Day counting used server-local time.** `AttendanceLog.timestamp` stores local
wall clock in UTC fields, but day keys were built with date-fns `format()`,
which is server-local. On a host at +05:45 every log after 18:15 counted
towards the next day — three days of punches reported as four days present.
Day keys now read UTC fields (`lib/deviceTime.ts`).

**Check-ins and check-outs were paired by array index.** `checkOuts[i]` was
matched with `checkIns[i]` across the whole range, so one day where someone
forgot to check out shifted every later pair — subtracting Monday's check-in
from Tuesday's check-out, and corrupting that person's total from then on.
Pairing is now per person per day: first check-in to last check-out. A day with
no check-out contributes no hours and is **reported as incomplete** rather than
guessed at, in its own Reports column.

The same index-pairing existed a second time in the calendar view's client-side
`getWorkingHours`. That is gone; the API decides.

Both fixes are pinned by `npm test`, which runs under `TZ=Asia/Kathmandu` — the
restaurant's own offset, and the one that triggers the first bug. Each test
computes the **old** behaviour alongside the new one and asserts they differ, so
a regression that quietly reintroduced either cannot pass:

```
the old server-local key really did report four — the bug is reproduced
the old index pairing really did inflate this — the bug is reproduced
```

For the record, the second bug was worse than "shifted": three days containing
16 hours of real work reported **40 hours**, and the error compounds with every
later day.

---

## Enrolment

Set `HIK_AGENT_TOKEN` to hik-agent's `CONTROL_TOKEN`. Until then every write
route fails closed with a 503 that says so, and the Staff page shows a banner —
the dashboard stays fully usable read-only.

From **Staff → Credentials** you can, against the live terminal:

- create and remove a person, employee number assigned here
- enrol or replace a face photo
- assign and remove cards
- set the validity window

The photo is sent to the terminal and **not stored in this database** — the
device is the only thing that needs it.

When the terminal refuses something it says why, and that reason is carried
all the way to the UI rather than flattened into "failed": `lowFaceQuality`
means retake the photo, `faceDataDuplicate` means that face is already filed
under a different employee number.

### Ordering, and what happens when a write half-succeeds

Creating a person writes the local record first, so the employee number is
reserved by the unique index before it is spent on the device. If the device
write then fails, **the local row is rolled back** — a staff record whose device
counterpart does not exist is worse than no record, because it looks enrolled
in every list.

Deleting is the reverse: the device delete has to succeed first, otherwise
someone stays able to open the door with no record of them anywhere. There is
an explicit "leave them on the terminal" option for when that is what you mean.

Editing is deliberately more forgiving — an HR edit is kept even if the name
push fails, with a warning, because the device mirror being briefly behind is
not worth discarding the edit.

`employeeNo` is **not editable**. Every punch already recorded refers to it.

---

## Pages

| Page | What it is for |
|---|---|
| **Attendance** | Derived check-ins and check-outs |
| **Events** | Raw terminal events — the only page that shows what attendance is missing |
| **Staff** | HR records, enrolment state, and credential management |
| **Departments**, **Rules** | Unchanged from the original |
| **Reports** | Summary / daily / calendar, with the fixes above |
| **Terminal** | Whether collection is actually running |

---

## Not done yet, on purpose

- **Authentication.** There is none. This is a LAN dashboard that can delete
  people off a door terminal — do not expose it to the internet as it stands.
- **Fingerprint enrolment.** The terminal reports fingerprint counts and the UI
  shows them, but enrolling one requires the person at the device.
- **Attendance-rule evaluation.** Rules are stored and edited; nothing scores
  late or early against them yet.
- **Bulk import.** People on the terminal with no staff record are listed on the
  Staff page and added one at a time.
