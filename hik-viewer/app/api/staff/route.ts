import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Staff } from "@/models/Staff";
import { Department } from "@/models/Department";
import { DeviceEmployee } from "@/models/DeviceEmployee";
import { AgentError, callAgent, isAgentConfigured } from "@/lib/agent";

/** Referenced so Mongoose registers the schema before populate() runs. */
void Department;

export interface EnrolmentState {
  onDevice: boolean;
  deviceName: string | null;
  faces: number;
  cards: number;
  fingerprints: number;
  validFrom: string | null;
  validUntil: string | null;
  validEnabled: boolean;
  /** Null when everything is fine; otherwise why this person cannot clock in. */
  problem: string | null;
}

/**
 * What the terminal knows about one person, and — the part that matters —
 * whether they can actually authenticate.
 *
 * A UserInfo record with no face, card or fingerprint attached is the failure
 * mode that started all of this: the person exists on the device, taps the
 * reader, and the terminal emits an event with no `employeeNoString` because
 * nothing matched. Downstream that looks like an anonymous punch rather than
 * like a misconfigured employee, so it is named explicitly here.
 */
export function enrolmentOf(entry: Record<string, unknown> | null | undefined): EnrolmentState {
  if (!entry) {
    return {
      onDevice: false,
      deviceName: null,
      faces: 0,
      cards: 0,
      fingerprints: 0,
      validFrom: null,
      validUntil: null,
      validEnabled: false,
      problem: "Not on the terminal. Push them to the device before they can clock in.",
    };
  }

  const raw = (entry.raw ?? {}) as Record<string, unknown>;
  const faces = Number(raw.numOfFace ?? 0) || 0;
  const cards = Number(raw.numOfCard ?? 0) || 0;
  const fingerprints = Number(raw.numOfFP ?? 0) || 0;
  const active = entry.active !== false;
  const validEnabled = entry.validEnabled !== false;
  const validUntil = (entry.validEndTime as string) ?? null;

  const problem = (() => {
    if (!active) return "Removed from the terminal. Past attendance is kept.";
    if (faces + cards + fingerprints === 0) {
      return (
        "No face, card or fingerprint enrolled. The terminal cannot identify " +
        "this person, so their taps arrive as unrecognised events."
      );
    }
    // A window that has already closed stops authentication with no error
    // anywhere — the terminal simply does not know them any more.
    if (validEnabled && validUntil && new Date(validUntil).getTime() < Date.now()) {
      return `Device validity expired on ${validUntil.slice(0, 10)}. Extend it to re-enable them.`;
    }
    return null;
  })();

  return {
    onDevice: active,
    deviceName: (entry.name as string) ?? null,
    faces,
    cards,
    fingerprints,
    validFrom: (entry.validBeginTime as string) ?? null,
    validUntil,
    validEnabled,
    problem,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export async function GET(request: NextRequest) {
  await connectToDatabase();

  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Math.trunc(Number(params.get("page")) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(params.get("pageSize")) || 25)));
  const search = params.get("search")?.trim() || "";
  const departmentId = params.get("departmentId");
  const isActive = params.get("isActive");
  const isBlacklisted = params.get("isBlacklisted");
  const enrolment = params.get("enrolment"); // "ready" | "problem"
  const sortBy = params.get("sortBy") || "fullname";
  const sortOrder = params.get("sortOrder") === "desc" ? -1 : 1;

  const filter: Record<string, unknown> = {};
  if (search) {
    filter.$or = [
      { fullname: { $regex: search, $options: "i" } },
      { employeeNo: { $regex: search, $options: "i" } },
      { email: { $regex: search, $options: "i" } },
      { phone: { $regex: search, $options: "i" } },
      { position: { $regex: search, $options: "i" } },
    ];
  }
  if (departmentId) filter.department = departmentId;
  if (isActive) filter.isActive = isActive === "true";
  if (isBlacklisted) filter.isBlacklisted = isBlacklisted === "true";

  // The enrolment filter reads the device mirror, so it cannot be a Mongo
  // filter on `staff`. Everything is fetched, joined, filtered, then paged —
  // fine at the scale a single terminal serves (a few hundred people at most).
  const [people, roster] = await Promise.all([
    Staff.find(filter)
      .populate("department", "name code")
      .sort({ [sortBy]: sortOrder })
      .lean(),
    DeviceEmployee.find({}).lean(),
  ]);

  const rosterByEmployeeNo = new Map(
    roster.map((entry) => [entry.employeeNo, entry as Record<string, unknown>])
  );

  let rows = people.map((person) => ({
    id: String(person._id),
    fullname: person.fullname,
    employeeNo: person.employeeNo,
    email: person.email ?? "",
    phone: person.phone ?? "",
    address: person.address ?? "",
    department: person.department
      ? {
          id: String(person.department._id),
          name: person.department.name,
          code: person.department.code,
        }
      : null,
    position: person.position ?? "",
    joinDate: person.joinDate ?? null,
    isBlacklisted: Boolean(person.isBlacklisted),
    isActive: person.isActive !== false,
    blacklistReason: person.blacklistReason ?? "",
    enrolment: enrolmentOf(rosterByEmployeeNo.get(person.employeeNo)),
    createdAt: person.createdAt,
    updatedAt: person.updatedAt,
  }));

  if (enrolment === "ready") rows = rows.filter((row) => row.enrolment.problem === null);
  if (enrolment === "problem") rows = rows.filter((row) => row.enrolment.problem !== null);

  const total = rows.length;

  // People enrolled on the terminal with no HR record here. They generate
  // named punches that no report can attribute, so they are surfaced rather
  // than left to be noticed by accident.
  const known = new Set(people.map((person) => person.employeeNo));
  const unlinked = roster
    .filter((entry) => entry.active !== false && !known.has(entry.employeeNo))
    .map((entry) => ({
      employeeNo: entry.employeeNo,
      name: entry.name ?? null,
      enrolment: enrolmentOf(entry as Record<string, unknown>),
    }));

  return NextResponse.json({
    data: rows.slice((page - 1) * pageSize, page * pageSize),
    unlinked,
    agentConfigured: isAgentConfigured(),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}

/**
 * Creates a person here and on the terminal, in that order.
 *
 * The local record comes first so the employee number is reserved by the
 * unique index before it is spent on the device. If the device write then
 * fails, the row is rolled back — a staff record whose device counterpart does
 * not exist is worse than no record, because it looks enrolled in every list.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const fullname = typeof body.fullname === "string" ? body.fullname.trim() : "";
  const employeeNo = typeof body.employeeNo === "string" ? body.employeeNo.trim() : "";

  if (!fullname || !employeeNo) {
    return NextResponse.json(
      { error: "Full name and employee number are both required" },
      { status: 400 }
    );
  }

  if (!/^[A-Za-z0-9_-]{1,32}$/.test(employeeNo)) {
    return NextResponse.json(
      {
        error:
          "Employee number must be 1–32 characters, letters/digits/-/_ only — " +
          "it is sent to the terminal verbatim.",
      },
      { status: 400 }
    );
  }

  const pushToDevice = body.pushToDevice !== false;

  await connectToDatabase();

  let created;
  try {
    created = await Staff.create({
      fullname,
      employeeNo,
      email: typeof body.email === "string" ? body.email.trim() : undefined,
      phone: typeof body.phone === "string" ? body.phone.trim() : undefined,
      address: typeof body.address === "string" ? body.address.trim() : undefined,
      department: typeof body.department === "string" && body.department ? body.department : undefined,
      position: typeof body.position === "string" ? body.position.trim() : undefined,
      joinDate: typeof body.joinDate === "string" && body.joinDate ? new Date(body.joinDate) : null,
      isActive: typeof body.isActive === "boolean" ? body.isActive : true,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return NextResponse.json(
        { error: `Employee number "${employeeNo}" is already taken` },
        { status: 409 }
      );
    }
    throw error;
  }

  let deviceWarning: string | null = null;

  if (pushToDevice) {
    try {
      await callAgent({
        method: "POST",
        path: "/control/employees",
        body: {
          employeeNo,
          name: fullname,
          beginTime: typeof body.validFrom === "string" ? body.validFrom : undefined,
          endTime: typeof body.validUntil === "string" ? body.validUntil : undefined,
        },
      });
    } catch (error) {
      await Staff.deleteOne({ _id: created._id });

      if (error instanceof AgentError) {
        return NextResponse.json(
          {
            error: `Could not create this person on the terminal, so nothing was saved. ${error.message}`,
            deviceReason: error.deviceReason,
          },
          { status: error.status === 401 ? 502 : error.status }
        );
      }
      throw error;
    }
  } else {
    deviceWarning =
      "Saved locally only. This person cannot clock in until they exist on the terminal.";
  }

  return NextResponse.json(
    {
      data: {
        id: String(created._id),
        fullname: created.fullname,
        employeeNo: created.employeeNo,
      },
      deviceWarning,
    },
    { status: 201 }
  );
}
